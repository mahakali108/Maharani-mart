'use server';

/**
 * DISABLED in the single-seller model: recording a field collection.
 *
 * A salesman recorded money "collected" from a shop; an admin then verified it
 * and the shop's coin balance rose. Two things were wrong with that:
 *   1. The platform was taking customer money, which the business model forbids —
 *      the customer pays Ajay General directly.
 *   2. Verification restored spendable Coins (see lib/admin/collections-actions.ts),
 *      so cash received funded the customer's next discount.
 *
 * This action is now a refusing stub rather than a deleted export: any stale
 * client bundle, deep link or leftover form gets an explicit answer, and the
 * signature stays discoverable so nobody "re-implements" it by accident.
 * Migration 0120 closes the underlying INSERT on `payment_collections` for every
 * role, and the photo-proof/`collections.record` machinery it used is no longer
 * reachable from any UI.
 *
 * If a future business model reintroduces platform-side collection, that is a
 * model change requiring a new migration and a rewrite of the Coins policy —
 * not a re-enable of this function.
 */

export type CollectionActionResult = { error: string } | { success: true; message?: string };

export interface CollectionInput {
  retailerId: string;
  amountRupees: number;
  method: 'cash' | 'bank_transfer' | 'upi' | 'cheque' | 'other';
  referenceNumber?: string;
  notes?: string;
  proofUrl?: string | null;
  orderId?: string | null;
}

/* eslint-disable-next-line @typescript-eslint/no-unused-vars -- the parameter is
   the retired signature; it is unused because the function must do nothing. */
export async function recordCollectionAction(_input: CollectionInput): Promise<CollectionActionResult> {
  return {
    error:
      'Recording a collection is no longer possible: Maha Bazar does not collect customer payments. The customer pays Ajay General directly, and an administrator records the seller\'s confirmation on the order instead.',
  };
}
