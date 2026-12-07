'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';
import { rupeesToPaise } from '@/lib/retailer/wallet';

const setLimitSchema = z.object({
  retailerId: z.string().uuid(),
  creditLimitRupees: z.number().min(0).max(10000000),
  reason: z.string().min(5).max(500),
  allowOverdue: z.boolean().optional(),
  overdueLimitRupees: z.number().min(0).max(10000000).optional(),
});

const adjustmentSchema = z.object({
  retailerId: z.string().uuid(),
  amountRupees: z.number().min(0.01).max(10000000),
  direction: z.enum(['credit', 'debit']),
  transactionType: z.enum(['MANUAL_CREDIT', 'MANUAL_DEBIT', 'ADJUSTMENT', 'REFUND_CREDIT']),
  reason: z.string().min(5).max(500),
  notes: z.string().max(500).optional(),
  idempotencyKey: z.string().max(100).optional(),
});

export type WalletActionResult = { success: true; message?: string } | { error: string };

function generateIdempotencyKey(prefix: string, retailerId: string): string {
  return `${prefix}:${retailerId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
}

export async function setCreditLimitAction(
  retailerId: string,
  creditLimitRupees: number,
  reason: string,
  options?: { allowOverdue?: boolean; overdueLimitRupees?: number; confirmBelowOutstanding?: boolean }
): Promise<WalletActionResult> {
  await requirePermission('coins.manage');
  const parsed = setLimitSchema.safeParse({
    retailerId,
    creditLimitRupees,
    reason,
    allowOverdue: options?.allowOverdue,
    overdueLimitRupees: options?.overdueLimitRupees,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };

  const supabase = (await createClient());
  const user = await supabase.auth.getUser();
  const userId = user.data.user?.id;
  if (!userId) return { error: 'Not authenticated.' };

  const limitPaise = rupeesToPaise(creditLimitRupees);
  const overduePaise = rupeesToPaise(options?.overdueLimitRupees ?? 0);

  // Authoritative outstanding from the wallet RPC (falls back server-side).
  const { data: outstandingData } = await (
    supabase as unknown as { rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown }> }
  ).rpc('get_retailer_outstanding_paise', {
    p_retailer_id: retailerId,
  });
  const outstandingPaise = Number(outstandingData ?? 0);

  // A limit reduction that pushes the account over-limit must never be applied
  // silently: it requires an explicit Admin confirmation of the consequence
  // (or an approved overdue policy).
  if (limitPaise < outstandingPaise && !options?.allowOverdue && !options?.confirmBelowOutstanding) {
    return {
      error: `Coin funding ₹${creditLimitRupees.toFixed(2)} is below the ₹${(outstandingPaise / 100).toFixed(
        2
      )} this shop has already spent. Confirm below the spent balance to continue.`,
    };
  }

  // Upsert credit account
  const { data: existing } = await supabase
    .from('retailer_credit_accounts')
    .select('id, credit_limit_paise')
    .eq('retailer_id', retailerId)
    .maybeSingle<{ id: string; credit_limit_paise: number }>();

  if (existing) {
    const { error } = await supabase
      .from('retailer_credit_accounts')
      .update({
        credit_limit_paise: limitPaise,
        allow_overdue: options?.allowOverdue ?? false,
        overdue_limit_paise: overduePaise,
        updated_by: userId,
        notes: reason,
      } as never)
      .eq('id', existing.id);
    if (error) return { error: error.message };
  } else {
    const { error } = await supabase.from('retailer_credit_accounts').insert({
      retailer_id: retailerId,
      credit_limit_paise: limitPaise,
      allow_overdue: options?.allowOverdue ?? false,
      overdue_limit_paise: overduePaise,
      created_by: userId,
      updated_by: userId,
      notes: reason,
    } as never);
    if (error) return { error: error.message };
  }

  revalidatePath(`/admin/retailers/${retailerId}`);
  revalidatePath(`/admin/wallets`);
  revalidatePath(`/admin/wallets/${retailerId}`);
  return { success: true, message: `Coin funding set to ₹${creditLimitRupees.toFixed(2)}` };
}

/**
 * REMOVED and not restored by 0126: recording a payment against the shop.
 *
 * This action inserted a `PAYMENT_CREDIT` into `retailer_wallet_ledger`, which
 * reduces `outstanding`, which in turn RESTORES spendable Coins
 * (`balance = funding - outstanding`). It was the platform's largest
 * money->Coins channel, and the admin UI labelled it "Add coins (record a
 * top-up)" — describing Coins as a payment balance, which the business model
 * forbids: the customer pays Ajay General directly and Maha Bazar receives
 * nothing.
 *
 * It is kept as a refusing stub, rather than deleted, for two reasons:
 *   * any stale client bundle still calling it gets a clear message instead of a
 *     database error, and
 *   * migration 0120 now rejects the underlying write anyway, so leaving a
 *     dead-but-correct signature documents that the capability was closed on
 *     purpose rather than forgotten.
 *
 * Promotional adjustments (`recordAdjustmentAction` below) remain: they are the
 * supported way to make a goodwill coin grant, they carry a mandatory reason,
 * and they are explicitly not a payment.
 */
/* eslint-disable @typescript-eslint/no-unused-vars -- the parameters are the
   RETIRED signature: they are kept so the refusal still type-checks for callers
   that have not been updated yet, and they are deliberately unused because the
   function must not touch anything. */
export async function recordPaymentAction(
  _retailerId: string,
  _amountRupees: number,
  _paymentMethod?: unknown,
  _paymentDate?: string,
  _referenceNumber?: string,
  _notes?: string,
  _idempotencyKey?: string
): Promise<WalletActionResult> {
  return {
    error:
      'Recording a payment against a shop is no longer supported: customers pay the seller directly and Maha Bazar collects no money. To give a promotional coin grant, use an adjustment (reason required).',
  };
}

export async function recordAdjustmentAction(
  retailerId: string,
  amountRupees: number,
  direction: 'credit' | 'debit',
  transactionType: 'MANUAL_CREDIT' | 'MANUAL_DEBIT' | 'ADJUSTMENT' | 'REFUND_CREDIT',
  reason: string,
  notes?: string,
  idempotencyKey?: string
): Promise<WalletActionResult> {
  await requirePermission('coins.manage');
  const parsed = adjustmentSchema.safeParse({
    retailerId,
    amountRupees,
    direction,
    transactionType,
    reason,
    notes,
    idempotencyKey,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid adjustment data.' };

  const supabase = (await createClient());
  const user = await supabase.auth.getUser();
  const userId = user.data.user?.id;
  if (!userId) return { error: 'Not authenticated.' };

  const amountPaise = rupeesToPaise(amountRupees);
  const key = idempotencyKey || generateIdempotencyKey('adj', retailerId);

  const { data: existing } = await supabase
    .from('retailer_wallet_ledger')
    .select('id')
    .eq('idempotency_key', key)
    .maybeSingle<{ id: string }>();
  if (existing) return { error: 'Duplicate adjustment detected.' };

  const { data: account } = await supabase
    .from('retailer_credit_accounts')
    .select('id')
    .eq('retailer_id', retailerId)
    .maybeSingle<{ id: string }>();

  const { error } = await supabase.from('retailer_wallet_ledger').insert({
    retailer_id: retailerId,
    account_id: account?.id ?? null,
    transaction_type: transactionType,
    amount_paise: amountPaise,
    direction,
    reference_type: 'adjustment',
    description: `${transactionType.replace(/_/g, ' ')}: ₹${amountRupees.toFixed(2)} — ${reason}`,
    reason,
    created_by: userId,
    notes: notes ?? null,
    idempotency_key: key,
    metadata: {
      adjustment_type: transactionType,
    },
  } as never);

  if (error) {
    if (error.code === '23505') return { error: 'Duplicate adjustment.' };
    return { error: error.message };
  }

  revalidatePath(`/admin/retailers/${retailerId}`);
  revalidatePath(`/admin/wallets`);
  revalidatePath(`/admin/wallets/${retailerId}`);
  return { success: true, message: `Adjustment of ₹${amountRupees.toFixed(2)} recorded.` };
}

export async function reverseTransactionAction(
  transactionId: string,
  retailerId: string,
  reason: string
): Promise<WalletActionResult> {
  await requirePermission('coins.manage');
  const normalizedReason = reason.trim();
  if (normalizedReason.length < 5 || normalizedReason.length > 500) {
    return { error: 'Reason must be 5 to 500 characters.' };
  }
  const supabase = await createClient();
  // One DB transaction locks the account and original, validates prior
  // history, and appends the compensating entry without flagging the original.
  // Order debits, payments, and refunds require their own reviewed workflows.
  const { error } = await supabase.rpc('reverse_manual_wallet_adjustment' as never, {
    p_retailer_id: retailerId,
    p_transaction_id: transactionId,
    p_reason: normalizedReason,
  } as never);
  if (error) return { error: 'Reversal could not be confirmed. Check the ledger and contact support before retrying.' };
  revalidatePath(`/admin/wallets/${retailerId}`);
  revalidatePath('/admin/wallets');
  revalidatePath('/retailer/account/ledger');
  return { success: true, message: 'Manual adjustment reversed.' };
}

/**
 * REMOVED and not restored by 0126: net-15/net-30 settlement terms.
 *
 * Payment terms describe when the platform is owed money. Maha Bazar is never
 * owed money — the customer pays the seller of the goods — so there is no due date to
 * compute and no receivable to schedule. Migration 0120 makes
 * `retailer_credit_accounts.payment_terms_days` unwritable so this cannot be
 * reintroduced through a data path either.
 *
 * Kept as a refusing stub so the (now-removed) admin form and any stale client
 * get an honest message instead of a silent no-op.
 */
export async function setPaymentTermsAction(
  _retailerId: string,
  _paymentTermsDays: number | null,
  _reason: string
): Promise<WalletActionResult> {
  return {
    error:
      'Payment terms are no longer used: Maha Bazar does not extend credit or collect payments. The customer pays Ajay General directly.',
  };
}
/* eslint-enable @typescript-eslint/no-unused-vars */
