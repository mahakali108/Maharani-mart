/**
 * Server-side identity resolution for NEON business operations.
 *
 * THE ORDER OF OPERATIONS IS THE SECURITY PROPERTY
 * ------------------------------------------------
 *   1. VERIFY the Supabase access token (GoTrue / `getUser()`). A token that the
 *      Supabase server does not accept produces no identity at all — a decoded
 *      JWT is never trusted on its own.
 *   2. READ the role and account status from `identity.accounts` in NEON, keyed
 *      by the verified `auth.users.id`. The request body, cookies other than the
 *      Supabase session cookie, and JWT `user_metadata` are NOT consulted.
 *   3. REFUSE an inactive/suspended/deactivated account, or a retired role.
 *   4. AUTHORIZE the specific business permission (`business-access.ts`).
 *   5. Only then may a route touch Neon.
 *
 * NO AUTO-PROVISIONING: a verified Supabase user with no Neon account is refused
 * with `account_not_provisioned`. The owner's instruction is that accounts are
 * not created, invited or activated automatically; provisioning is a separate,
 * explicit step (docs/neon/MIGRATION_GUIDE.md § Accounts).
 *
 * This module is `server-only`; the authorization MATRIX it calls is pure and is
 * unit-tested in tests/neon-authorization.test.ts.
 */
import 'server-only';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';

import {
  authorizeBusinessAction,
  type BusinessPermission,
  type AuthorizationReason,
  type AuthorizationDecision,
} from '@/lib/auth/business-access';
import type { UserRole } from '@/lib/auth/roles';
import { db } from '@/lib/db/client';
import { getAccount, type NeonAccount } from '@/lib/db/repositories/identity';
import { requireSupabaseEnv } from '@/lib/supabase/env';
import { createClient as createServerSupabaseClient } from '@/lib/supabase/server';

export class BusinessAccessError extends Error {
  readonly status: number;
  readonly reason: AuthorizationReason | 'identity_unverified' | 'account_not_provisioned';
  readonly publicMessage: string;

  constructor(
    status: number,
    reason: BusinessAccessError['reason'],
    publicMessage = 'You are not authorized to perform this action.'
  ) {
    super(publicMessage);
    this.name = 'BusinessAccessError';
    this.status = status;
    this.reason = reason;
    this.publicMessage = publicMessage;
  }
}

export interface VerifiedUser {
  id: string;
  email: string | null;
  phone: string | null;
}

/**
 * Verifies the caller with the Supabase auth server.
 *
 * `accessToken` is used for mobile/API clients (Bearer token); when it is absent
 * the httpOnly session cookie is used, which is what the web app sends. In BOTH
 * cases verification is server-side — no token is decoded locally.
 */
export async function verifySupabaseRequest(
  accessToken?: string | null
): Promise<{ user: VerifiedUser; emailVerifiedAt: Date | null } | null> {
  if (accessToken) {
    const { url, anonKey } = requireSupabaseEnv();
    const client = createSupabaseClient(url, anonKey, {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser(accessToken);
    if (error || !data.user) return null;
    return {
      user: {
        id: data.user.id,
        email: data.user.email ?? null,
        phone: data.user.phone ?? null,
      },
      emailVerifiedAt: data.user.email_confirmed_at ? new Date(data.user.email_confirmed_at) : null,
    };
  }

  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) return null;
  return {
    user: {
      id: data.user.id,
      email: data.user.email ?? null,
      phone: data.user.phone ?? null,
    },
    emailVerifiedAt: data.user.email_confirmed_at ? new Date(data.user.email_confirmed_at) : null,
  };
}

/** Extracts a Bearer token from an API request, or null. */
export function bearerToken(request: { headers: { get(name: string): string | null } }): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export interface BusinessIdentity {
  userId: string;
  role: UserRole;
  status: NeonAccount['status'];
  isActive: boolean;
  email: string | null;
  fullName: string;
}

/**
 * Verifies the request and loads the authoritative Neon account.
 * Throws `BusinessAccessError` (401/403) — never returns a partial identity.
 */
export async function requireBusinessIdentity(options: { accessToken?: string | null } = {}): Promise<BusinessIdentity> {
  const verified = await verifySupabaseRequest(options.accessToken);
  if (!verified) {
    throw new BusinessAccessError(401, 'identity_unverified', 'Please sign in to continue.');
  }

  const account = await getAccount(db, verified.user.id);
  if (!account) {
    throw new BusinessAccessError(
      403,
      'account_not_provisioned',
      'Your sign-in is valid, but no business account is provisioned for it. Please contact the business owner.'
    );
  }
  if (!account.isActive || account.status !== 'active') {
    throw new BusinessAccessError(403, 'account_inactive', 'This account is not active.');
  }

  return {
    userId: account.userId,
    role: account.role,
    status: account.status,
    isActive: account.isActive,
    email: account.email,
    fullName: account.fullName,
  };
}

/** Step 4: authorize one business permission, or throw 403. */
export function assertBusinessPermission(identity: BusinessIdentity, permission: BusinessPermission): void {
  const decision: AuthorizationDecision = authorizeBusinessAction(identity, permission);
  if (!decision.allowed) {
    throw new BusinessAccessError(403, decision.reason);
  }
}

/**
 * The one helper every Neon-backed route/action should start with:
 * verify → read role from Neon → check status → authorize.
 */
export async function requireBusinessPermission(
  permission: BusinessPermission,
  options: { accessToken?: string | null } = {}
): Promise<BusinessIdentity> {
  const identity = await requireBusinessIdentity(options);
  assertBusinessPermission(identity, permission);
  return identity;
}
