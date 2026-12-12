/**
 * Pure rules for the separated Business Admin / Chartered Accountant accounts.
 *
 * Everything here is testable without a database, a Supabase client or
 * `next/*`: the Server Actions in `actions.ts` call these, and the DB-side
 * equivalents live in migrations 0128/0129. Keeping the rules pure means the
 * negative cases (wrong role, expired invitation, self-deactivation, missing
 * reason) can be asserted directly instead of inferred from UI behaviour.
 */

export const INVITABLE_ROLES = ['business_admin', 'chartered_accountant'] as const;
export type InvitableRole = (typeof INVITABLE_ROLES)[number];

// ---------------------------------------------------------------------------
// Direct Super Admin account creation (Staff Add screen) — owner requirement:
// the owner types the password himself, no invitation email is sent, and the
// two addresses are PINNED: they are never taken from client input.
// ---------------------------------------------------------------------------

/** The only two privileged account types the direct-creation flow accepts. */
export type DirectCreateAccountType = InvitableRole;

/** The account-type selector's values (Staff is handled by createStaffAction). */
export const DIRECT_CREATE_ACCOUNT_TYPES = ['staff', 'business_admin', 'chartered_accountant'] as const;

export const DIRECT_CREATE_ROLE_LABELS: Record<DirectCreateAccountType, string> = {
  business_admin: 'AJAY GENERAL Business Admin',
  chartered_accountant: 'Chartered Accountant (CA)',
};

export const DIRECT_CREATE_ACCOUNTS: Record<
  DirectCreateAccountType,
  { email: string; fullName: string; label: string | null }
> = {
  business_admin: {
    email: 'maharaniownerb2b@gmail.com',
    fullName: 'Ajay Kumar',
    label: 'AJAY GENERAL',
  },
  chartered_accountant: {
    email: 'maharanicab2b@gmail.com',
    fullName: '',
    label: null,
  },
};

/**
 * Internal placeholder written to `profiles.phone` for the two privileged
 * accounts. `profiles.phone` is UNIQUE NOT NULL (0001) and that constraint is
 * the retailer/staff phone-collision backstop, so it is deliberately NOT
 * weakened: each privileged role gets its own distinct placeholder instead.
 * No registration or staff form can ever submit these values — every phone
 * input in the app is validated against a 10-digit Indian mobile pattern
 * first — so they cannot collide with a real number or with each other.
 */
export function privilegedProfilePhone(role: DirectCreateAccountType): string {
  return `__privileged_${role}__`;
}

export const INVITE_ROLE_LABELS: Record<InvitableRole, string> = {
  business_admin: 'AJAY GENERAL — Business Admin',
  chartered_accountant: 'Chartered Accountant (read-only)',
};

/** 72 hours is the default; the database refuses anything above 7 days. */
export const DEFAULT_INVITE_HOURS = 72;
export const MAX_INVITE_HOURS = 168;

/**
 * Deliberately conservative: one @, no whitespace, a dot in the domain. The
 * address is NEVER generated here — the owner supplies it. This only rejects
 * obviously malformed input before it reaches the database constraint.
 */
export function normalizeInviteEmail(value: string | null | undefined): string | null {
  const email = (value ?? '').trim().toLowerCase();
  if (!email || email.length > 320) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return null;
  return email;
}

export function isInvitableRole(value: unknown): value is InvitableRole {
  return typeof value === 'string' && (INVITABLE_ROLES as readonly string[]).includes(value);
}

/**
 * Only a real email, a real separated role and a bounded expiry get through.
 * `super_admin` / `admin` / `staff` / `salesman` / `retailer` / `seller` are
 * refused: platform ownership and internal operations are not invitation roles.
 */
export function validateInviteInput(input: {
  email: string | null | undefined;
  role: string | null | undefined;
  hours: number | null | undefined;
}): { ok: true; email: string; role: InvitableRole; hours: number } | { ok: false; error: string } {
  const email = normalizeInviteEmail(input.email);
  if (!email) {
    return { ok: false, error: 'Enter the real, verified email address the owner supplied for this person.' };
  }
  if (!isInvitableRole(input.role)) {
    return {
      ok: false,
      error: 'Only the AJAY GENERAL Business Admin or the Chartered Accountant can be invited from this screen.',
    };
  }
  const hours = input.hours ?? DEFAULT_INVITE_HOURS;
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_INVITE_HOURS) {
    return { ok: false, error: `Choose an expiry between 1 and ${MAX_INVITE_HOURS} hours.` };
  }
  return { ok: true, email, role: input.role, hours };
}

export type InvitationState = 'pending' | 'consumed' | 'revoked' | 'expired';

export interface InvitationLike {
  expires_at: string;
  consumed_at: string | null;
  revoked_at: string | null;
}

/**
 * Order matters: consumed/revoked are terminal facts, so they are reported
 * before expiry. An expired row is NOT usable and must never be presented as an
 * active invitation.
 */
export function invitationState(invite: InvitationLike, now: Date = new Date()): InvitationState {
  if (invite.consumed_at) return 'consumed';
  if (invite.revoked_at) return 'revoked';
  return new Date(invite.expires_at).getTime() > now.getTime() ? 'pending' : 'expired';
}

export function isInvitationUsable(invite: InvitationLike, now: Date = new Date()): boolean {
  return invitationState(invite, now) === 'pending';
}

/** A required, human-readable reason for a destructive account action. */
export const MIN_ACCOUNT_REASON_LENGTH = 4;

export function normalizeAccountReason(reason: string | null | undefined): string | null {
  const trimmed = (reason ?? '').trim();
  if (trimmed.length < MIN_ACCOUNT_REASON_LENGTH) return null;
  return trimmed.slice(0, 500);
}

/**
 * Separation of duties: no account may deactivate, reactivate or re-role
 * itself. Mirrors the database trigger from 0128 and the Control Center rule
 * from 0052-era `assertNotSelf`.
 */
export function assertNotSelfAccountAction(
  actorId: string,
  targetId: string,
  action: 'deactivate' | 'reactivate' | 'role'
): void {
  if (actorId === targetId) {
    throw new Error(
      `You cannot ${action} your own account. Ask another Super Admin (or use the documented bootstrap) to do it.`
    );
  }
}

/** Roles whose accounts this screen may deactivate/reactivate. Super Admin is excluded. */
export function isManageableAccountRole(role: string): boolean {
  return (
    role === 'business_admin' ||
    role === 'chartered_accountant' ||
    role === 'admin' ||
    role === 'staff' ||
    role === 'salesman' ||
    role === 'retailer'
  );
}

// ---------------------------------------------------------------------------
// CA preparation reports
// ---------------------------------------------------------------------------

export const CA_REPORTS = [
  {
    key: 'sales-register',
    rpc: 'ca_sales_register',
    title: 'Sales register',
    description: 'Order-level outward supply records (order documents, not tax invoices).',
    rowKey: 'rows',
  },
  {
    key: 'hsn-summary',
    rpc: 'ca_hsn_summary',
    title: 'HSN / tax summary',
    description: 'Recorded HSN code and recorded GST percentage, grouped per order line.',
    rowKey: 'rows',
  },
  {
    key: 'purchase-register',
    rpc: 'ca_purchase_register',
    title: 'Purchase register',
    description: 'Confirmed Goods Received Notes with recorded cost. No supplier GST data is recorded.',
    rowKey: 'rows',
  },
  {
    key: 'credit-debit-notes',
    rpc: 'ca_credit_debit_notes',
    title: 'Credit / debit note preparation',
    description: 'Approved return events as credit-note PREPARATION. No statutory note has been issued.',
    rowKey: 'rows',
  },
  {
    key: 'gst-preparation-pack',
    rpc: 'ca_gst_preparation_pack',
    title: 'GSTR-1 / GSTR-3B preparation pack',
    description: 'Preparation pack only. Not a filed return; no GSTN integration.',
    rowKey: null,
  },
] as const;

export type CaReportKey = (typeof CA_REPORTS)[number]['key'];

export function findCaReport(key: string): (typeof CA_REPORTS)[number] | null {
  return CA_REPORTS.find((report) => report.key === key) ?? null;
}

/** CSV columns for the flat reports. The preparation pack is not flat. */
export const CA_REPORT_CSV_COLUMNS: Record<string, string[]> = {
  'sales-register': [
    'order_number',
    'order_date',
    'status',
    'taxable_value',
    'gst_amount_recorded',
    'order_total',
    'document_type',
    'statutory_tax_invoice',
  ],
  'hsn-summary': ['hsn_code', 'hsn_recorded', 'gst_percent_recorded', 'quantity', 'taxable_value', 'gst_amount_recorded'],
  'purchase-register': [
    'grn_number',
    'received_date',
    'status',
    'supplier_reference',
    'supplier_invoice_reference',
    'line_count',
    'quantity',
    'recorded_cost_value',
    'purchase_gst_available',
  ],
  'credit-debit-notes': [
    'order_number',
    'return_request_id',
    'decided_date',
    'status',
    'units_returned',
    'recorded_value',
    'document_type',
    'statutory_credit_note',
  ],
};

/**
 * A period is required and bounded, so a CSV cannot become an unbounded export.
 * Dates are inclusive calendar dates in Asia/Kolkata (the report functions do
 * the same conversion).
 */
export function validateReportPeriod(
  from: string | null | undefined,
  to: string | null | undefined
): { ok: true; from: string; to: string } | { ok: false; error: string } {
  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
  if (!from || !to || !isDate(from) || !isDate(to)) {
    return { ok: false, error: 'Choose a from and to date (YYYY-MM-DD).' };
  }
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  if (toMs < fromMs) return { ok: false, error: 'The end date must be on or after the start date.' };
  if (toMs - fromMs > 400 * 24 * 60 * 60 * 1000) {
    return { ok: false, error: 'Choose a period of at most 400 days.' };
  }
  return { ok: true, from, to };
}

/**
 * The wording every CA surface must carry. Kept here so the page, the CSV
 * header row and the tests all use the SAME sentence.
 */
export const CA_PREPARATION_DISCLAIMER =
  'Preparation data for Chartered Accountant review. It is NOT a filed GST return, NOT a GSTN submission, and NOT a statutory tax invoice. Section 52 TCS applicability remains pending written CA determination.';

/**
 * sha256 hex of the invitation nonce (0133).
 *
 * The nonce is 32 random bytes generated inside the server action; only this
 * digest is ever written to the database, and the raw nonce travels only to the
 * Auth Admin API as `user_metadata.account_invite_nonce`. `handle_new_user()`
 * recomputes the digest at signup and refuses the invitation if it differs, so
 * an address reservation alone can never mint a privileged profile.
 *
 * Pure and dependency-free (`node:crypto` is server-only and this module is
 * imported by client components for the label maps), implemented with WebCrypto
 * so it also runs under `vitest` without a Next.js runtime.
 */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
