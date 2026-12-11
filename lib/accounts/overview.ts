/**
 * Pure state model for the Accounts & Access overview reads (/admin/accounts).
 *
 * The production incident this module exists for: migration 0129 was never
 * applied to the live database, so `rpc('super_admin_account_overview')`
 * failed with PostgREST PGRST202 ("Could not find the function … in the
 * schema cache") and the page printed that raw database message — while a
 * failed invitations read was rendered as a legitimate "No invitations yet."
 * and the count footer happily displayed 0 · 0.
 *
 * Everything here is pure so the four required states can be asserted
 * directly, without a database or a browser:
 *
 *   1. ready + rows          — real accounts, real counts;
 *   2. ready + zero rows     — genuine empty state (the ONLY place zero is
 *                              allowed to be shown);
 *   3. not_deployed          — the object does not exist yet (0129 pending);
 *   4. permission_denied     — caller is not the Super Admin;
 *   5. database_error        — anything else, with a diagnostic reference.
 *
 * The raw database message NEVER becomes user-facing copy: it is logged
 * server-side and folded into a stable diagnostic reference instead, so a
 * schema/SQL detail cannot leak into the UI while support can still pin the
 * exact failure from the reference code.
 */
import type { UserRole } from '@/lib/auth/roles';

export interface OverviewRow {
  user_id: string;
  email: string | null;
  role: UserRole;
  is_active: boolean;
  created_at: string;
  last_sign_in_at: string | null;
}

/** The subset of a supabase/PostgREST error this module needs. */
export interface AccountsReadErrorLike {
  code?: string | null;
  message?: string | null;
}

export type AccountsReadSubject = 'overview' | 'invitations';

export type AccountsFailureKind = 'not_deployed' | 'permission_denied' | 'database_error';

export interface AccountsFailure {
  kind: AccountsFailureKind;
  /** Short human title. Never contains the raw database message. */
  title: string;
  /** What the reader should do next. Never contains the raw database message. */
  guidance: string;
  /**
   * Stable diagnostic reference for support: error code (or a deterministic
   * hash of the message when no code exists) plus the database object —
   * never row data, credentials or SQL internals.
   */
  reference: string;
}

/** PostgREST / Postgres codes that mean "the object is not there (yet)". */
const NOT_DEPLOYED_CODES = new Set(['PGRST202', '42883', '42P01']);
const PERMISSION_CODES = new Set(['42501']);

const NOT_DEPLOYED_MESSAGE =
  /could not find the (function|table)|schema cache|function .* does not exist|relation .* does not exist/i;
const PERMISSION_MESSAGE =
  /permission denied|insufficient privilege|row-level security|Super Admin authorization required/i;

const OBJECTS: Record<AccountsReadSubject, { qualified: string; label: string }> = {
  overview: { qualified: 'public.super_admin_account_overview', label: 'account overview' },
  invitations: { qualified: 'public.account_invites', label: 'invitations' },
};

/** Deterministic 8-hex reference for errors that carry no Postgres code. */
function stableHash(value: string): string {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0').slice(0, 8);
}

function isNotDeployed(error: AccountsReadErrorLike): boolean {
  if (error.code && NOT_DEPLOYED_CODES.has(error.code)) return true;
  return NOT_DEPLOYED_MESSAGE.test(error.message ?? '');
}

function isPermissionDenied(error: AccountsReadErrorLike): boolean {
  if (error.code && PERMISSION_CODES.has(error.code)) return true;
  return PERMISSION_MESSAGE.test(error.message ?? '');
}

/**
 * Classify a failed accounts read into one of the three user-facing failure
 * states. The raw `message` is used ONLY for classification and (when no code
 * exists) for a stable hash — it is never returned to the caller, so it can
 * never be rendered.
 */
export function classifyAccountsFailure(
  error: AccountsReadErrorLike,
  subject: AccountsReadSubject
): AccountsFailure {
  const object = OBJECTS[subject];
  const code = error.code?.trim() || null;

  if (isPermissionDenied(error)) {
    return {
      kind: 'permission_denied',
      title: 'Permission denied — Super Admin only',
      guidance:
        subject === 'overview'
          ? 'Only the platform Owner / Super Admin (Ayush Kumar) may read the account overview. Sign in with that account and try again.'
          : 'Only the platform Owner / Super Admin (Ayush Kumar) may list invitations. Sign in with that account and try again.',
      reference: `${code ?? '42501'} · ${object.qualified}`,
    };
  }

  if (isNotDeployed(error)) {
    return {
      kind: 'not_deployed',
      title:
        subject === 'overview'
          ? 'Account overview is not deployed in this database'
          : 'Invitations are not deployed in this database',
      guidance:
        subject === 'overview'
          ? 'Migration 0129 (account invitations and CA reporting) has not been applied here, so the super_admin_account_overview function does not exist. The database owner must apply the pending migration window — reloading the PostgREST cache cannot create a missing function.'
          : 'Migration 0129 (account invitations and CA reporting) has not been applied here, so the account_invites table does not exist. The database owner must apply the pending migration window before invitations can be listed.',
      reference: `${code ?? 'PGRST202'} · ${object.qualified} · migration 0129`,
    };
  }

  // Without a Postgres code the reference is a deterministic hash of the
  // message, prefixed per subject so support can tell the two reads apart.
  const fallback = `${subject === 'overview' ? 'OVW' : 'INV'}-${stableHash(error.message ?? 'no-message')}`;
  return {
    kind: 'database_error',
    title: `Database error — ${object.label} could not be loaded`,
    guidance:
      'The read failed for an unexpected reason and nothing was changed. Try again; if it keeps failing, share the diagnostic reference below with the developer.',
    reference: `${code ?? fallback} · ${object.qualified}`,
  };
}

/** Real counts, computed only from a successful response. */
export function overviewCounts(accounts: readonly OverviewRow[]): {
  total: number;
  businessAdmins: number;
  accountants: number;
} {
  return {
    total: accounts.length,
    businessAdmins: accounts.filter((row) => row.role === 'business_admin').length,
    accountants: accounts.filter((row) => row.role === 'chartered_accountant').length,
  };
}
