'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { recordSuperAdminAudit } from '@/lib/admin/super-admin-audit';
import { createStaffAction, type TeamFormState } from '@/lib/admin/team-actions';
import {
  DIRECT_CREATE_ACCOUNTS,
  DIRECT_CREATE_ROLE_LABELS,
  privilegedProfilePhone,
  type DirectCreateAccountType,
} from '@/lib/accounts/rules';

/**
 * Direct Super Admin account creation from the Staff Add screen — the owner
 * requirement: Ajay Kumar (AJAY GENERAL Business Admin) and the Chartered
 * Accountant are added like staff, with the password typed by the owner.
 * NO invitation email, NO invitation acceptance, NO link.
 *
 * SEVEN SERVER-SIDE CHECKS, in this order — none of them is the UI:
 *   1. Staff/salesman types delegate to the existing `createStaffAction`,
 *      which requires `team.manage` (admin + super_admin only — a Business
 *      Admin, a CA or plain staff calling directly is refused there).
 *   2. Privileged types call `requireSuperAdmin()` FIRST: an authenticated,
 *      active Super Admin, checked against the profile row on every request.
 *      Business Admin / CA / staff callers are refused before any parsing.
 *   3. The account TYPE is validated by a closed zod enum — the role is
 *      mapped server-side from the type through DIRECT_CREATE_ACCOUNTS;
 *      a client-supplied `role` field is never read for privileged types,
 *      and `super_admin` is not a member of any accepted enum.
 *   4. The email must equal the owner-pinned address for that type, and the
 *      password confirmation must match — both checked server-side.
 *   5. Rate limit: at most 5 privileged creation attempts per Super Admin
 *      per 15 minutes, counted from the append-only super_admin_audit_logs
 *      (rows can never be deleted, so the counter cannot be reset).
 *   6. The database RPC `create_account_invite` re-checks
 *      `current_user_role() = 'super_admin'` itself and reserves the one-time
 *      authorization row (0129); `handle_new_user()` consumes it and assigns
 *      the role — roles never come from user_metadata. Migration 0131's
 *      partial unique index makes a second business_admin/chartered_accountant
 *      impossible even under a race.
 *   7. `auth.admin.createUser()` runs ONLY here, server-side, with the
 *      owner-typed password; the service-role key never leaves the server.
 *      The password is passed to the Auth API in memory and is NEVER logged,
 *      audited, put in a URL, or written to profiles/application tables.
 *      The email is confirmed at creation (email_confirm: true) — the same
 *      policy the existing staff flow uses; no confirmation email is sent.
 *
 * Partial-failure safety (compensating workflow):
 *   - invite reserved + createUser fails  → the invite row is deleted, a
 *     retry starts clean;
 *   - createUser succeeds + role mismatch → the auth user is deleted
 *     (profiles cascades) and the action fails loudly; a mis-roled
 *     privileged account never survives;
 *   - every attempt (success or audited failure) leaves an append-only
 *     super_admin_audit_logs row with creator, target email and role.
 *
 * CSRF: this is a Next.js Server Action ('use server') — Next validates the
 * Origin/Host header of every action POST, so a cross-site form post cannot
 * invoke it. Defense-in-depth: requireSuperAdmin + the RPC's own role check
 * + RLS (no API write policy on account_invites).
 */

export type AccountFormState = {
  error?: string;
  /** Rendered once after a successful creation. Never contains a password. */
  created?: {
    fullName: string;
    email: string;
    roleLabel: string;
    status: string;
  };
} | null;

const privilegedSchema = z.object({
  accountType: z.enum(['business_admin', 'chartered_accountant']),
  fullName: z.string().trim().min(2, 'Enter a full name.'),
  email: z.string().email('Enter a valid email address.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.'),
  confirmPassword: z.string().min(1, 'Re-enter the password to confirm it.'),
});

/** Attempts per Super Admin per window, counted from append-only audit rows. */
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export async function createAccountAction(
  prevState: AccountFormState,
  formData: FormData
): Promise<AccountFormState> {
  const accountType = String(formData.get('accountType') ?? 'staff');

  // Staff / salesman keep the existing, unchanged creation path (invite +
  // handle_new_user, team.manage guard, phone uniqueness checks).
  if (accountType === 'staff' || accountType === 'salesman') {
    return createStaffAction(prevState as TeamFormState, formData);
  }

  // Privileged types: Super Admin only — checked before any validation so a
  // Business Admin, CA or staff member learns nothing from the error shape.
  const actor = await requireSuperAdmin();

  // Closed set: the role is derived from this type server-side. `super_admin`
  // (or any forged value) is refused before the schema even runs.
  if (accountType !== 'business_admin' && accountType !== 'chartered_accountant') {
    return { error: 'Choose a valid account type.' };
  }

  const parsed = privilegedSchema.safeParse({
    accountType,
    fullName: formData.get('fullName'),
    email: formData.get('email'),
    password: formData.get('password'),
    confirmPassword: formData.get('confirmPassword'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  const { fullName, password, confirmPassword } = parsed.data;
  const email = parsed.data.email.trim().toLowerCase();
  const role = parsed.data.accountType as DirectCreateAccountType;

  if (password !== confirmPassword) {
    return { error: 'Passwords do not match.' };
  }

  // The address is owner-pinned, never client-chosen.
  const pinned = DIRECT_CREATE_ACCOUNTS[role];
  if (email !== pinned.email) {
    return {
      error: `The ${DIRECT_CREATE_ROLE_LABELS[role]} must use the owner-supplied address (${pinned.email}).`,
    };
  }

  const supabase = await createClient();

  // 5) Rate limit — append-only audit rows, so it cannot be reset by deleting
  // anything. Counts this Super Admin's invite/creation attempts (successful
  // or failed) in the window.
  const cutoff = new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString();
  const { count: recentAttempts } = await supabase
    .from('super_admin_audit_logs' as never)
    .select('id', { count: 'exact', head: true } as never)
    .eq('actor_id', actor.id)
    .in('action', ['ACCOUNT_INVITE_CREATED', 'ADMIN_ACCOUNT_CREATED'])
    .gte('created_at', cutoff);
  if ((recentAttempts ?? 0) >= RATE_LIMIT_MAX) {
    return {
      error: `Rate limit: at most ${RATE_LIMIT_MAX} privileged accounts may be created per 15 minutes. Wait a few minutes and try again.`,
    };
  }

  // Friendly duplicate-role pre-check (the hard guarantee is 0131's partial
  // unique index, which still refuses a concurrent second insert).
  const { data: existingRoleProfile } = await supabase
    .from('profiles' as never)
    .select('id')
    .eq('role', role)
    .maybeSingle();
  if (existingRoleProfile) {
    return {
      error: `A ${DIRECT_CREATE_ROLE_LABELS[role]} account already exists. Manage it from Accounts & Access instead of creating another.`,
    };
  }

  const adminClient = createServiceRoleClient();

  // Clear any stale, unconsumed invite for this pinned address (a crashed
  // earlier attempt, or an invitation the owner superseded). Consumed and
  // revoked rows — the audit trail — are never touched.
  await adminClient
    .from('account_invites' as never)
    .delete()
    .eq('email', pinned.email)
    .is('consumed_at', null)
    .is('revoked_at', null);

  // 6) Reserve the one-time authorization (the RPC re-checks Super Admin in
  // PostgreSQL and writes its own ACCOUNT_INVITE_CREATED audit row).
  const { data: inviteId, error: inviteError } = await supabase.rpc(
    'create_account_invite' as never,
    {
      p_email: pinned.email,
      p_role: role,
      p_expires_hours: 1,
      p_label: pinned.label,
    } as never
  );
  if (inviteError || !inviteId) {
    const message = inviteError?.message ?? '';
    if (message.includes('ACCOUNT_INVITE_') || message.includes('Super Admin authorization required')) {
      return { error: message };
    }
    return {
      error:
        'The account could not be authorised. Nothing was created; check the address and try again.',
    };
  }

  // 7) Create the auth user with the owner-typed password — server-side only.
  //    handle_new_user() (0129) consumes the invite and assigns the role; the
  //    placeholder phone keeps profiles.phone UNIQUE without weakening it.
  const { data: created, error: createError } = await adminClient.auth.admin.createUser({
    email: pinned.email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName, phone: privilegedProfilePhone(role) },
  });

  if (createError || !created?.user) {
    // Compensate: remove the reserved invite so a retry starts clean.
    await adminClient.from('account_invites' as never).delete().eq('id', String(inviteId));
    const message = (createError?.message ?? '').toLowerCase();
    if (
      message.includes('already registered') ||
      message.includes('already been registered') ||
      message.includes('already exists')
    ) {
      return { error: 'An account with this email already exists.' };
    }
    if (message.includes('phone_already_registered')) {
      return { error: 'That internal phone placeholder is already in use. Nothing was created.' };
    }
    return {
      error: `The account could not be created (${createError?.message ?? 'unknown error'}). The authorisation was removed; nothing was left behind.`,
    };
  }

  // Verify the trigger applied the invited role — fail loudly and roll back
  // rather than leave a privileged account without its role.
  const { data: profile } = await adminClient
    .from('profiles' as never)
    .select('role, full_name, is_active')
    .eq('id', created.user.id)
    .maybeSingle<{ role: string; full_name: string; is_active: boolean }>();
  if (profile?.role !== role) {
    await adminClient.auth.admin.deleteUser(created.user.id);
    return {
      error:
        'The account was created without the requested role and has been rolled back. Nothing is active; investigate before retrying.',
    };
  }

  // Append-only audit: creator, target email, assigned role, timestamp.
  // The password is deliberately absent from this payload.
  await recordSuperAdminAudit(supabase, {
    actorId: actor.id,
    actorRole: actor.role,
    action: 'ADMIN_ACCOUNT_CREATED',
    targetProfileId: created.user.id,
    afterData: {
      email: pinned.email,
      role,
      full_name: fullName,
      flow: 'direct_staff_add',
    },
    reason:
      'Direct Super Admin account creation from the Staff Add screen (password set by the owner; no invitation email sent).',
  });

  revalidatePath('/admin/team');

  return {
    created: {
      fullName,
      email: pinned.email,
      roleLabel: DIRECT_CREATE_ROLE_LABELS[role],
      status: 'Active — email confirmed',
    },
  };
}
