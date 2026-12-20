/**
 * Payment collection records.
 *
 * DUPLICATE-PAYMENT PREVENTION
 * ----------------------------
 * Three independent guards, because a double-recorded payment corrupts the
 * customer ledger and is expensive to unwind:
 *   1. `idempotency_key` (UNIQUE, supplied by the server for one operator action);
 *   2. `(order_id, reference_number)` (UNIQUE, so the same UPI/cheque reference
 *      cannot be booked twice against an order);
 *   3. the repository returns the EXISTING row (`duplicate: true`) instead of
 *      raising on a replay, so a retried request is idempotent rather than an
 *      error the UI would report as a failure.
 *
 * `ON CONFLICT DO NOTHING` is deliberately target-less: it covers whichever
 * unique constraint matched, and (unlike catching a unique violation) it does
 * not poison the surrounding transaction.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import { toNumber } from '@/lib/db/sql';
import type { Queryable } from '@/lib/db/types';

export const PAYMENT_METHODS = ['cash', 'upi', 'bank_transfer', 'cheque', 'card', 'credit_note'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['pending', 'verified', 'rejected', 'reversed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export interface RecordPaymentInput {
  retailerId: string;
  orderId?: string | null;
  /** Always paise. A rupee amount must be converted before it reaches here. */
  amountPaise: number;
  method: PaymentMethod;
  referenceNumber?: string | null;
  idempotencyKey: string;
  collectedBy: string;
  notes?: string | null;
  proofUrl?: string | null;
}

export interface RecordPaymentResult {
  paymentId: string;
  duplicate: boolean;
  status: PaymentStatus;
}

interface PaymentRow {
  id: string;
  status: PaymentStatus;
  amount_paise: string | number;
}

export async function recordPayment(db: Queryable, input: RecordPaymentInput): Promise<RecordPaymentResult> {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise <= 0) {
    throw new BusinessRuleError('invalid_amount', 'A payment amount must be a positive whole number of paise.');
  }
  if (!PAYMENT_METHODS.includes(input.method)) {
    throw new BusinessRuleError('invalid_payment_method', 'That payment method is not recognised.');
  }
  if (!input.idempotencyKey || input.idempotencyKey.length > 120) {
    throw new BusinessRuleError('idempotency_key_required', 'A payment record needs an idempotency key.');
  }

  const inserted = await db.query<PaymentRow>(
    `insert into business.payment_collections
       (retailer_id, order_id, collected_by, amount_paise, method, reference_number,
        notes, proof_url, status, idempotency_key)
     values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, $8, 'pending', $9)
     on conflict do nothing
     returning id, status, amount_paise`,
    [
      input.retailerId,
      input.orderId ?? null,
      input.collectedBy,
      input.amountPaise,
      input.method,
      input.referenceNumber?.trim() || null,
      input.notes ?? null,
      input.proofUrl ?? null,
      input.idempotencyKey,
    ]
  );

  if (inserted[0]) {
    return { paymentId: inserted[0].id, duplicate: false, status: inserted[0].status };
  }

  // No row inserted means a unique constraint matched. Return the original
  // record; do NOT silently create a second collection.
  const [existing] = await db.query<PaymentRow>(
    `select id, status, amount_paise
       from business.payment_collections
      where idempotency_key = $1
         or ($2::uuid is not null and order_id = $2::uuid and reference_number = $3)
      order by created_at
      limit 1`,
    [input.idempotencyKey, input.orderId ?? null, input.referenceNumber?.trim() || null]
  );

  if (!existing) {
    // A conflict we cannot explain: fail closed rather than pretend success.
    throw new BusinessRuleError('payment_conflict', 'This payment conflicts with an existing record.', 409);
  }
  if (toNumber(existing.amount_paise) !== input.amountPaise) {
    throw new BusinessRuleError(
      'payment_amount_mismatch',
      'A payment with this reference was already recorded for a different amount.',
      409
    );
  }
  return { paymentId: existing.id, duplicate: true, status: existing.status };
}

/**
 * Marks a payment verified. Verification is attributable: the verifier and the
 * time are written together with the status (a table CHECK enforces it), and a
 * verifier may not verify the payment they recorded.
 */
export async function verifyPayment(
  db: Queryable,
  input: { paymentId: string; verifiedBy: string }
): Promise<{ status: PaymentStatus }> {
  const [payment] = await db.query<{ collected_by: string | null; status: PaymentStatus }>(
    `select collected_by, status from business.payment_collections where id = $1::uuid for update`,
    [input.paymentId]
  );
  if (!payment) throw new BusinessRuleError('payment_not_found', 'That payment record does not exist.', 404);
  if (payment.status !== 'pending') {
    throw new BusinessRuleError('payment_not_pending', `A ${payment.status} payment cannot be verified.`, 409);
  }
  if (payment.collected_by && payment.collected_by === input.verifiedBy) {
    throw new BusinessRuleError(
      'segregation_of_duties',
      'The person who recorded a payment cannot also verify it.',
      403
    );
  }

  await db.query(
    `update business.payment_collections
        set status = 'verified', verified_by = $2::uuid, verified_at = now()
      where id = $1::uuid`,
    [input.paymentId, input.verifiedBy]
  );
  return { status: 'verified' };
}

export interface PaymentSummary {
  id: string;
  orderId: string | null;
  amountPaise: number;
  method: string;
  status: PaymentStatus;
  referenceNumber: string | null;
  createdAt: string;
}

/** Payments recorded against one customer, newest first (bounded). */
export async function listCustomerPayments(
  db: Queryable,
  options: { retailerId: string; limit?: number }
): Promise<PaymentSummary[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 50), 200));
  const rows = await db.query<{
    id: string;
    order_id: string | null;
    amount_paise: string | number;
    method: string;
    status: PaymentStatus;
    reference_number: string | null;
    created_at: Date | string;
  }>(
    `select id, order_id, amount_paise, method, status, reference_number, created_at
       from business.payment_collections
      where retailer_id = $1::uuid
      order by created_at desc, id
      limit $2`,
    [options.retailerId, limit]
  );
  return rows.map((row) => ({
    id: row.id,
    orderId: row.order_id,
    amountPaise: toNumber(row.amount_paise),
    method: row.method,
    status: row.status,
    referenceNumber: row.reference_number,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}
