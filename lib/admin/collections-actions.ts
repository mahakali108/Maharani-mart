'use server';

/**
 * Admin controls over `payment_collections` — HISTORY AND REJECTION ONLY.
 *
 * What this file used to do, and why it no longer may:
 *   `verifyCollectionAction` wrote a `PAYMENT_CREDIT` into
 *   `retailer_wallet_ledger` (idempotency key `collection:<id>`) and flipped the
 *   collection to `verified`. Because a coin balance is
 *   `funding_paise - outstanding_paise`, and a credit reduces `outstanding`,
 *   verifying a collection RESTORED spendable Coins. The platform therefore
 *   received a customer's money and paid for the customer's next discount.
 *   The customer pays the seller of the goods directly and Maha Bazar collects
 *   nothing, so that path had to go. Restoring the marketplace (0126) does not
 *   restore it: a per-seller collection ledger is still platform money.
 *
 * What remains:
 *   * `rejectCollectionAction` — a rejection credits nothing and adds nothing.
 *     It exists so a queue that already contains pending rows can still be
 *     cleared honestly rather than left looking actionable forever. Migration
 *     0120 constrains the database write to a rejection-only transition.
 *   * `verifyCollectionAction` — a refusing stub, so the admin UI and any stale
 *     client get a readable answer instead of a raw policy denial.
 *
 * The removed path is replaced, for the real business need, by recording that
 * the SELLER received the payment (an attestation that holds no balance):
 * see `order_payment_confirmations`.
 */

import { revalidatePath } from 'next/cache';

import { requireUser } from '@/lib/auth/session';
import { can } from '@/lib/permissions/permissions';
import { createClient } from '@/lib/supabase/server';

export type CollectionVerifyResult = { error: string } | { success: true; message?: string };

interface CollectionRow {
  id: string;
  retailer_id: string;
  amount_paise: number;
  method: string;
  status: string;
  ledger_entry_id: string | null;
}

async function fetchCollection(
  supabase: Awaited<ReturnType<typeof createClient>>,
  collectionId: string
): Promise<CollectionRow | { error: string }> {
  const { data } = await supabase
    .from('payment_collections')
    .select('id, retailer_id, amount_paise, method, status, ledger_entry_id')
    .eq('id', collectionId)
    .maybeSingle<CollectionRow>();
  if (!data) return { error: 'Collection not found.' };
  return data;
}

function revalidateCollectionPaths(retailerId: string) {
  revalidatePath('/admin/collections');
  revalidatePath(`/admin/retailers/${retailerId}`);
  revalidatePath('/retailer/account/ledger');
  revalidatePath('/retailer/ledger');
  revalidatePath('/salesman/collections');
}

/**
 * REMOVED and not restored by 0126: verifying a collection.
 *
 * Verification wrote a `PAYMENT_CREDIT` (idempotency key `collection:<id>`), which
 * reduced the shop's `outstanding` and therefore RESTORED spendable Coins. That
 * made the platform the collector of customer money and the funder of the
 * discount on the next order — the exact contradiction the business model
 * forbids: the customer pays Ajay General directly and Maha Bazar receives
 * nothing.
 *
 * Kept as a refusing stub so the admin queue and any stale client get a clear
 * answer rather than a raw RLS denial. Migration 0120 closes the write path as
 * well (`forbid_collection_verification` + `forbid_payment_credit_entries`), so
 * this is a courtesy, not the control.
 */
/* eslint-disable-next-line @typescript-eslint/no-unused-vars -- the parameter is
   the retired signature; it is unused because the function must do nothing. */
export async function verifyCollectionAction(_collectionId: string): Promise<CollectionVerifyResult> {
  return {
    error:
      'Verifying a collection is no longer possible: Maha Bazar never collects customer payments, so there is nothing to verify and no coins to credit. Ask Ajay General to confirm the customer paid them directly.',
  };
}

/** Reject a pending collection (nothing is credited). */
export async function rejectCollectionAction(collectionId: string, reason: string): Promise<CollectionVerifyResult> {
  const user = await requireUser();
  if (!can(user.role, 'collections.verify')) {
    return { error: 'Only finance/admin can reject collections.' };
  }

  const trimmed = (reason ?? '').trim();
  if (trimmed.length < 3 || trimmed.length > 500) {
    return { error: 'Provide a rejection reason of 3–500 characters.' };
  }

  const supabase = (await createClient());
  const found = await fetchCollection(supabase, collectionId);
  if ('error' in found) return { error: found.error };
  const collection = found;

  if (collection.status !== 'pending') {
    return { error: `This collection was already ${collection.status}.` };
  }

  const { data: claimed, error } = await supabase
    .from('payment_collections')
    .update({
      status: 'rejected',
      verified_by: user.id,
      verified_at: new Date().toISOString(),
      notes: `REJECTED: ${trimmed}`,
    } as never)
    .eq('id', collection.id)
    .eq('status', 'pending')
    .select('id')
    .maybeSingle<{ id: string }>();
  if (error) return { error: error.message };
  if (!claimed) return { error: 'This collection was already handled — refresh the queue.' };

  revalidateCollectionPaths(collection.retailer_id);
  return { success: true, message: 'Collection rejected — nothing was credited.' };
}
