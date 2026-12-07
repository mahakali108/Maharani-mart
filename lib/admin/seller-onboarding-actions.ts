'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';

/**
 * SELLER ONBOARDING (multi-seller marketplace, migration 0126)
 * ===========================================================
 * A seller is an INDEPENDENT business that trades on this marketplace under its
 * own name, GSTIN/PAN, stock and invoice configuration. It is never a department
 * of the platform, and it never inherits the platform's or another seller's
 * verification.
 *
 * WHY THIS IS INVITATION-ONLY
 *   0126 re-opened seller creation, but deliberately not public registration. A
 *   stranger who signs up with a reserved email address still fails: the signup
 *   trigger only consumes a `seller_account_invites` row whose one-use
 *   SHA-256 nonce is presented in the signup metadata. This action is the trusted
 *   server side that mints that nonce, exactly as `createStaffAction` does for
 *   staff accounts.
 *
 * WHAT THIS ACTION DOES **NOT** DO
 *   It does not verify anybody. Creating a seller produces a `pending` business
 *   record with NO approved `seller_compliance_reviews` row, which means
 *   `seller_is_trade_eligible()` is false and the database refuses that seller's
 *   offers (0086 trigger). Verification is a separate, evidenced review, and a
 *   seller can never supply it for itself.
 *
 *   It does not record a GSTIN as "verified". A GSTIN typed here is a claim the
 *   seller made; only the business-identity review evidences it.
 */

const registerSellerSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(2, 'Enter the seller’s registered business name.')
    .max(160, 'The business name is too long.'),
  contactName: z
    .string()
    .trim()
    .min(2, 'Enter the name of the person who will own this account.')
    .max(120, 'The contact name is too long.'),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number.'),
  /**
   * Optional, and NEVER treated as verified. Format-checked only so an obvious
   * typo is caught; the review workflow is what establishes the fact.
   */
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/, 'A GSTIN must be 15 characters in the standard format.')
    .optional()
    .or(z.literal('')),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, 'A PAN must be 10 characters in the standard format.')
    .optional()
    .or(z.literal('')),
  addressLine: z.string().trim().max(300, 'The address is too long.').optional().or(z.literal('')),
});

export type SellerFormState = { error?: string; createdSellerId?: string; invited?: boolean } | null;

/**
 * Creates a PENDING seller business record and reserves its invitation.
 *
 * Runs the database's own `reserve_seller_invite()` RPC rather than inserting
 * rows directly: that function is SECURITY DEFINER, requires a Super Admin, and
 * writes the seller row and the invitation row in ONE transaction under a
 * business-name/email uniqueness check. Re-implementing it here would be a second
 * source of truth for the same rule.
 */
export async function registerSellerAction(
  _prevState: SellerFormState,
  formData: FormData,
): Promise<SellerFormState> {
  // Throws (redirects) for a caller without the permission. The RPC re-checks
  // Super Admin status itself, so this is the friendly failure, not the control.
  await requirePermission('sellers.manage');

  const parsed = registerSellerSchema.safeParse({
    businessName: formData.get('businessName'),
    contactName: formData.get('contactName'),
    email: formData.get('email'),
    phone: formData.get('phone'),
    gstin: formData.get('gstin') ?? '',
    pan: formData.get('pan') ?? '',
    addressLine: formData.get('addressLine') ?? '',
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Check the seller details and try again.' };
  }
  const { businessName, contactName, email, phone, gstin, pan, addressLine } = parsed.data;

  const supabase = await createClient();
  const { data: sellerId, error } = await supabase.rpc(
    'reserve_seller_invite' as never,
    {
      p_email: email,
      p_business_name: businessName,
      p_contact_name: contactName,
      p_phone: phone,
      p_gstin: gstin || null,
      p_pan: pan || null,
      p_address_line: addressLine || null,
    } as never,
  );

  if (error) {
    // The RPC raises 23505 with a stable token when the email is already
    // reserved. Surface that as a sentence rather than a raw Postgres message.
    if (/SELLER_EMAIL_ALREADY_RESERVED|duplicate key/i.test(error.message)) {
      return { error: 'A seller already uses this email address. Each seller needs its own address.' };
    }
    if (/Super Admin authorization required/i.test(error.message)) {
      return { error: 'Only a Super Admin can add a seller.' };
    }
    return { error: 'The seller could not be created. Please try again.' };
  }

  revalidatePath('/admin/sellers');
  return { createdSellerId: typeof sellerId === 'string' ? sellerId : undefined, invited: false };
}

/**
 * Sends (or re-sends) the invitation for an existing PENDING seller.
 *
 * Two steps, in this order and never the reverse:
 *   1. `claim_seller_invite_attempt()` mints a fresh one-use nonce. It enforces
 *      the cooldown and attempt limit inside the database, so a compromised
 *      admin session cannot spam invitations.
 *   2. The auth user is created with that nonce in its metadata. The signup
 *      trigger consumes the invitation and creates the `seller` profile plus the
 *      `seller_members` owner row — the ONLY path that can produce a seller
 *      account.
 *
 * The nonce never leaves the server: it goes straight into the Auth Admin call
 * and is not returned to the browser or logged.
 */
export async function inviteSellerAction(
  _prevState: SellerFormState,
  formData: FormData,
): Promise<SellerFormState> {
  await requirePermission('sellers.manage');

  const sellerId = String(formData.get('sellerId') ?? '');
  if (!z.string().uuid().safeParse(sellerId).success) {
    return { error: 'Select a seller to invite.' };
  }

  const supabase = await createClient();
  const { data: claimed, error: claimError } = await supabase.rpc(
    'claim_seller_invite_attempt' as never,
    { p_seller_id: sellerId } as never,
  );
  if (claimError) {
    if (/Wait before retrying/i.test(claimError.message)) {
      return { error: 'An invitation was just sent. Wait two minutes before trying again.' };
    }
    if (/attempt limit/i.test(claimError.message)) {
      return { error: 'This seller has hit the invitation attempt limit. Try again tomorrow.' };
    }
    if (/has an Auth account|no pending invitation/i.test(claimError.message)) {
      return { error: 'This seller either already has an account or has no pending invitation.' };
    }
    return { error: 'The invitation could not be prepared. Please try again.' };
  }

  const invite = claimed as { email?: string; nonce?: string } | null;
  if (!invite?.email || !invite.nonce) {
    return { error: 'The invitation could not be prepared. Please try again.' };
  }

  const adminClient = createServiceRoleClient();
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email: invite.email,
    email_confirm: false,
    user_metadata: { account_type: 'seller', seller_invite_nonce: invite.nonce },
  });

  if (createError) {
    if (/already registered|already exists/i.test(createError.message)) {
      return { error: 'An account with this email already exists. Check the seller record.' };
    }
    if (/seller_invite_required/i.test(createError.message)) {
      // The nonce did not match — the claim was consumed or superseded. This is
      // a real inconsistency worth surfacing rather than hiding.
      return { error: 'The invitation was rejected by the database. Re-send it from this screen.' };
    }
    return { error: createError.message };
  }

  // Confirm the trigger actually produced a seller. A silent mis-creation would
  // leave an account that can sign in with no seller workspace.
  if (created.user) {
    const { data: profile } = await adminClient
      .from('profiles')
      .select('role')
      .eq('id', created.user.id)
      .maybeSingle<{ role: string }>();
    if (profile?.role !== 'seller') {
      return {
        error:
          'The account was created but is not a seller account. Do not use it — inspect the profile before retrying.',
      };
    }
  }

  revalidatePath('/admin/sellers');
  return { createdSellerId: sellerId, invited: true };
}

/**
 * Suspends or reinstates a seller's right to trade.
 *
 * Deliberately limited to `suspended` <-> `pending`. It does NOT activate a
 * seller: activation is granted only by the evidenced compliance review
 * (`seller_compliance_reviews` approved by a Super Admin), and the 0086 trigger
 * refuses `status = 'active'` without one. Offering an "activate" button here
 * would imply an approval path that bypasses the evidence.
 */
export async function setSellerSuspensionAction(
  _prevState: SellerFormState,
  formData: FormData,
): Promise<SellerFormState> {
  await requirePermission('sellers.manage');

  const sellerId = String(formData.get('sellerId') ?? '');
  const suspend = String(formData.get('suspend') ?? '') === 'true';
  const reason = String(formData.get('reason') ?? '').trim();

  if (!z.string().uuid().safeParse(sellerId).success) {
    return { error: 'Select a seller.' };
  }
  if (suspend && reason.length < 3) {
    return { error: 'Record why this seller is being suspended.' };
  }

  const supabase = await createClient();
  const { data: seller } = await supabase
    .from('sellers' as never)
    .select('id, status')
    .eq('id', sellerId)
    .maybeSingle<{ id: string; status: string }>();
  if (!seller) return { error: 'That seller no longer exists.' };

  if (suspend) {
    if (seller.status !== 'active') {
      return { error: 'Only an active seller can be suspended.' };
    }
    const { error } = await supabase
      .from('sellers' as never)
      .update({
        status: 'suspended',
        suspension_reason: reason,
        suspended_at: new Date().toISOString(),
      } as never)
      .eq('id', sellerId);
    if (error) return { error: 'The seller could not be suspended. Please try again.' };
  } else {
    if (seller.status !== 'suspended') {
      return { error: 'Only a suspended seller can be reinstated.' };
    }
    // Back to `pending`, NOT `active`: reinstatement restores the record, and
    // trading resumes only if the compliance review is still approved and
    // unexpired. The 0086 activation trigger is the authority on that.
    const { error } = await supabase
      .from('sellers' as never)
      .update({ status: 'pending', suspension_reason: null, suspended_at: null } as never)
      .eq('id', sellerId);
    if (error) return { error: 'The seller could not be reinstated. Please try again.' };
  }

  revalidatePath('/admin/sellers');
  revalidatePath(`/admin/sellers/${sellerId}`);
  return { createdSellerId: sellerId };
}
