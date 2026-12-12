'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { recordSuperAdminAudit } from '@/lib/admin/super-admin-audit';
import {
  assertNotSelfAccountAction,
  normalizeAccountReason,
  sha256Hex,
  validateInviteInput,
} from '@/lib/accounts/rules';

/**
 * Server Actions for the separated Business Admin / Chartered Accountant
 * accounts.
 *
 * SIX INDEPENDENT CHECKS, IN THIS ORDER — none of them is the UI:
 *   1. `requireSuperAdmin()` — an authenticated, active Super Admin. A Business
 *      Admin or a CA calling this action directly is refused here.
 *   2. `validateInviteInput()` — only a real address and one of the two
 *      separated roles; never an invented address, never `super_admin`.
 *   3. the database RPC (`create_account_invite` / `revoke_account_invite`)
 *      re-checks `current_user_role() = 'super_admin'` itself — a forged call
 *      that somehow skipped step 1 still fails in PostgreSQL.
 *   4. the invitation is one-time, expiring and revocable by construction
 *      (0129 table constraints + handle_new_user consumption).
 *   5. every mutation writes an append-only `super_admin_audit_logs` row.
 *   6. the service-role client is used ONLY server-side, and only to ask the
 *      Auth server for a one-time invitation link. No service-role key, token
 *      or password ever reaches the browser.
 *
 * NO ACCOUNT IS CREATED and NO EMAIL IS SENT unless the owner provides the real
 * address here. The generated link is returned to the Super Admin ONCE and is
 * never stored by this application.
 */

export interface AccountActionResult {
  error?: string;
  success?: string;
  /** Shown exactly once, immediately after creation. Never persisted. */
  invitationLink?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createAccountInviteAction(
  _prevState: AccountActionResult | null,
  formData: FormData
): Promise<AccountActionResult> {
  const actor = await requireSuperAdmin();

  const validated = validateInviteInput({
    email: String(formData.get('email') ?? ''),
    role: String(formData.get('role') ?? ''),
    hours: Number(formData.get('hours') ?? 72),
  });
  if (!validated.ok) return { error: validated.error };

  const label = String(formData.get('label') ?? '').trim().slice(0, 120) || null;

  // 0) The one-time nonce that PROVES this invitation at signup (0133).
  //    32 random bytes, generated server-side, never stored in clear: only its
  //    sha256 is written to account_invites.invite_nonce_hash, and the raw
  //    value travels only to the Auth Admin API as user_metadata. It never
  //    reaches the browser, a log, a URL or the audit trail. Without it the
  //    signup trigger cannot tell an invited address from a stranger typing
  //    somebody else's address — the Auth server is the caller in both cases.
  const inviteNonce = randomBytes(32).toString('hex');

  // 1) Reserve the invitation in the database (Super Admin re-checked there).
  const supabase = await createClient();
  const { data: inviteId, error: inviteError } = await supabase.rpc(
    'create_account_invite' as never,
    {
      p_email: validated.email,
      p_role: validated.role,
      p_expires_hours: validated.hours,
      p_label: label,
      p_nonce_hash: await sha256Hex(inviteNonce),
    } as never
  );
  if (inviteError || !inviteId) {
    return {
      error:
        inviteError?.message?.includes('ACCOUNT_INVITE_')
          ? inviteError.message
          : 'The invitation could not be created. Nothing was sent; check the address and try again.',
    };
  }

  // 2) Ask the Auth server for a ONE-TIME invitation link. The account is
  //    created by GoTrue, so `handle_new_user()` consumes the invitation and
  //    assigns the invited role atomically (migration 0129).
  let invitationLink: string | undefined;
  try {
    const adminClient = createServiceRoleClient();
    const origin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, '') ?? '';
    const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
      type: 'invite',
      email: validated.email,
      // 0133: the ONLY proof the signup trigger accepts. generateLink writes it
      // into the new auth row's user_metadata before the INSERT, so the trigger
      // can verify it in the same statement — `invited_at` is written later and
      // can never be used for this.
      options: {
        redirectTo: `${origin}/auth/callback?next=/login`,
        data: { account_invite_nonce: inviteNonce },
      },
    });

    if (linkError) {
      // Leave the invitation in place so the Super Admin can retry with the
      // same link request; nothing has been emailed.
      return {
        error: `The invitation was recorded but the Auth server did not issue a link (${linkError.message}). Nothing was sent. Revoke it and retry, or check the Supabase email/auth settings.`,
      };
    }
    invitationLink = linkData.properties?.action_link ?? undefined;
  } catch (error) {
    return {
      error: `The invitation was recorded but the privileged Auth client is unavailable (${(error as Error).message}). Nothing was sent.`,
    };
  }

  // 3) Record that the link was issued. Deliberately does NOT store the link.
  try {
    const adminClient = createServiceRoleClient();
    await adminClient
      .from('account_invites' as never)
      .update({ invitation_sent_at: new Date().toISOString() } as never)
      .eq('id' as never, inviteId as never);
  } catch {
    // Non-fatal: the invitation row is authoritative; the timestamp is evidence.
  }

  await recordSuperAdminAudit(supabase, {
    actorId: actor.id,
    actorRole: actor.role,
    action: 'ACCOUNT_INVITE_LINK_ISSUED',
    afterData: { invite_id: inviteId, role: validated.role },
    reason: 'Super Admin issued a one-time invitation link for a separated account',
  });

  revalidatePath('/admin/accounts');
  return {
    success: `Invitation created for ${validated.role === 'business_admin' ? 'the AJAY GENERAL Business Admin' : 'the Chartered Accountant'}. Share the link below privately — it is shown once and expires in ${validated.hours} hours.`,
    invitationLink,
  };
}

export async function revokeAccountInviteAction(
  _prevState: AccountActionResult | null,
  formData: FormData
): Promise<AccountActionResult> {
  const actor = await requireSuperAdmin();

  const inviteId = String(formData.get('inviteId') ?? '');
  if (!UUID_RE.test(inviteId)) return { error: 'That invitation reference is not valid.' };
  const normalizedReason = normalizeAccountReason(String(formData.get('reason') ?? ''));
  if (!normalizedReason) {
    return { error: 'Record why the invitation is being revoked (at least 4 characters).' };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc('revoke_account_invite' as never, {
    p_invite_id: inviteId,
    p_reason: normalizedReason,
  } as never);

  if (error) {
    return { error: error.message.includes('ACCOUNT_INVITE_') ? error.message : 'The invitation could not be revoked.' };
  }

  await recordSuperAdminAudit(supabase, {
    actorId: actor.id,
    actorRole: actor.role,
    action: 'ACCOUNT_INVITE_REVOKED',
    afterData: { invite_id: inviteId },
    reason: normalizedReason,
  });

  revalidatePath('/admin/accounts');
  return { success: 'Invitation revoked. It can no longer create an account.' };
}

/**
 * Deactivate / reactivate a NON-OWNER account.
 *
 * The database (0052 + 0128) independently refuses a non-Super-Admin caller, a
 * self-change and a change to a Super Admin's own row — so this action is a
 * readable front end, not the enforcement.
 */
export async function setAccountActiveAction(
  _prevState: AccountActionResult | null,
  formData: FormData
): Promise<AccountActionResult> {
  const actor = await requireSuperAdmin();

  const input = {
    userId: String(formData.get('userId') ?? ''),
    active: String(formData.get('active') ?? '') === 'true',
    reason: String(formData.get('reason') ?? ''),
  };

  if (!UUID_RE.test(input.userId)) return { error: 'That account reference is not valid.' };
  assertNotSelfAccountAction(actor.id, input.userId, input.active ? 'reactivate' : 'deactivate');

  const reason = normalizeAccountReason(input.reason);
  if (!reason) return { error: 'Record why the account status is changing (at least 4 characters).' };

  const supabase = await createClient();
  const { data: target, error: readError } = await supabase
    .from('profiles' as never)
    .select('role, is_active' as never)
    .eq('id' as never, input.userId as never)
    .maybeSingle<{ role: string; is_active: boolean }>();

  if (readError || !target) return { error: 'That account could not be found.' };
  if (target.role === 'super_admin') {
    return { error: 'A Super Admin account cannot be deactivated from this screen.' };
  }
  if (target.is_active === input.active) {
    return { error: input.active ? 'This account is already active.' : 'This account is already deactivated.' };
  }

  const { error } = await supabase
    .from('profiles' as never)
    .update({ is_active: input.active } as never)
    .eq('id' as never, input.userId as never);

  if (error) return { error: error.message };

  await recordSuperAdminAudit(supabase, {
    actorId: actor.id,
    actorRole: actor.role,
    action: input.active ? 'ACCOUNT_REACTIVATED' : 'ACCOUNT_DEACTIVATED',
    targetProfileId: input.userId,
    beforeData: { is_active: target.is_active },
    afterData: { is_active: input.active },
    reason,
  });

  revalidatePath('/admin/accounts');
  return { success: input.active ? 'Account reactivated.' : 'Account deactivated. Existing sessions lose access on their next request.' };
}
