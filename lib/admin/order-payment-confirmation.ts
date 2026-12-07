'use server';

/**
 * Recording that the SELLER received an order's payment.
 *
 * The customer pays the seller of the goods directly and Maha Bazar collects
 * nothing. That leaves a real operational need — reconciliation of
 * cash-on-delivery — which this action serves WITHOUT creating a platform
 * receivable, a wallet, or a Coins credit. The confirmation names the seller
 * whose money it was, so one seller's receipt is never booked against another.
 *
 * The distinction this file must never blur:
 *   * WHO received the money: the seller of those goods, by its own name.
 *   * WHO recorded it: an administrator, on the seller's word.
 *   * WHAT it is: an attestation. It moves no balance, credits no Coins, settles
 *     nothing, and cannot be edited or deleted afterwards.
 *
 * The old path is closed (migration 0120): `payment_collections` cannot be
 * inserted into and `PAYMENT_CREDIT` cannot be written by anyone, so
 * "payment received" can no longer become customer spending power.
 */

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';
import { notifyOrderEvent } from '@/lib/notifications/notify';
import { throwIfReadFailed } from '@/lib/supabase/read-guard';

export type PaymentConfirmationResult = { error: string } | { success: true; message: string };

const METHOD_LABELS: Record<string, string> = {
  cash_on_delivery: 'cash on delivery',
  cash: 'cash',
  upi: 'UPI',
  bank_transfer: 'bank transfer',
  cheque: 'cheque',
  other: 'other',
};

const confirmSchema = z.object({
  orderId: z.string().uuid(),
  method: z.enum(['cash_on_delivery', 'cash', 'upi', 'bank_transfer', 'cheque', 'other']),
  /** Rupees, as the admin enters it. Converted to paise below. */
  amountRupees: z.number().positive().max(100_000_000),
  referenceNote: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((value) => (value ? value : null)),
  note: z.string().trim().min(3).max(500),
});

export interface PaymentConfirmationInput {
  orderId: string;
  method: 'cash_on_delivery' | 'cash' | 'upi' | 'bank_transfer' | 'cheque' | 'other';
  amountRupees: number;
  referenceNote?: string;
  note: string;
}

/**
 * Record the seller's confirmation that they received an order's payment.
 *
 * Deliberately admin-only and deliberately narrow:
 *   * the order must exist (a failed read is reported as a failure, never as
 *     "no confirmation");
 *   * the amount may not exceed the order total (also enforced in the database);
 *   * one confirmation per order (unique order_id) — a retry is refused rather
 *     than quietly double-recorded;
 *   * the caller is recorded as `confirmed_by`, so the audit trail names who
 *     accepted the seller's word.
 */
export async function recordSellerPaymentConfirmationAction(
  input: PaymentConfirmationInput
): Promise<PaymentConfirmationResult> {
  const admin = await requirePermission('orders.approve');

  const parsed = confirmSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid confirmation details.' };
  }
  const { orderId, method, amountRupees, referenceNote, note } = parsed.data;

  const supabase = await createClient();

  const { data: order, error: orderError } = await supabase
    .from('orders')
    .select('id, order_number, grand_total, retailer_id')
    .eq('id', orderId)
    .maybeSingle<{ id: string; order_number: string; grand_total: number; retailer_id: string }>();
  throwIfReadFailed(orderError, 'Order');
  if (!order) return { error: 'Order not found.' };

  const amountPaise = Math.round(amountRupees * 100);
  const grandTotalPaise = Math.round(Number(order.grand_total) * 100);

  if (amountPaise <= 0) return { error: 'Enter the amount the seller received.' };
  if (amountPaise > grandTotalPaise) {
    return {
      error: `The seller cannot have received more than the order total (₹${Number(order.grand_total).toFixed(2)}).`,
    };
  }

  const { data: existing } = await supabase
    .from('order_payment_confirmations')
    .select('id')
    .eq('order_id', orderId)
    .maybeSingle<{ id: string }>();
  if (existing) {
    return {
      error:
        'A payment confirmation is already recorded for this order. Records of money received are never edited — contact support if it needs correcting.',
    };
  }

  const { error } = await supabase.from('order_payment_confirmations').insert({
    order_id: orderId,
    confirmed_by: admin.id,
    method,
    amount_confirmed_paise: amountPaise,
    reference_note: referenceNote,
    note,
  } as never);

  if (error) {
    if (error.code === '23505') {
      return { error: 'A payment confirmation is already recorded for this order.' };
    }
    // The database also enforces the ceiling; surface its reason verbatim so the
    // admin is never told a vague failure for a specific rule.
    if (/exceeds the order total/i.test(error.message)) {
      return {
        error: `The seller cannot have received more than the order total (₹${Number(order.grand_total).toFixed(2)}).`,
      };
    }
    return { error: error.message };
  }

  // The customer is told the SELLER confirmed their payment — not that Maha Bazar
  // received it, because it did not.
  await notifyOrderEvent({
    recipientId: order.retailer_id,
    title: 'Payment confirmed by the seller',
    body: `Ajay General has confirmed receiving ₹${amountRupees.toFixed(2)} for order ${order.order_number} by ${
      METHOD_LABELS[method] ?? method
    }. Maha Bazar did not collect this payment.`,
    linkUrl: `/retailer/orders/${orderId}`,
  });

  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath(`/retailer/orders/${orderId}`);
  return {
    success: true,
    message: `Recorded: Ajay General confirmed receiving ₹${amountRupees.toFixed(2)} directly from the customer.`,
  };
}
