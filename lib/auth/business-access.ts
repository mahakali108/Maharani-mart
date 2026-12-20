/**
 * Business authorization matrix — the single place that decides what a role may
 * do with NEON business data.
 *
 * This module is PURE (no imports, no I/O), so the matrix is executed by
 * tests/neon-authorization.test.ts instead of being asserted as source text.
 * The server-side guard (`lib/auth/business-identity.ts`) verifies the Supabase
 * identity, reads this role from Neon, and then calls
 * `authorizeBusinessAction()` here. An API route MUST NOT decide from anything
 * else — in particular not from a `role` field in the request body.
 *
 * OWNER-CONFIRMED ROLE LIMITS ENCODED BELOW
 * -----------------------------------------
 *   super_admin (Ayush Kumar, sole owner)
 *       platform ownership + security. The only role that may change accounts or
 *       platform security settings.
 *   admin (legacy operational admin)
 *       operations, but NOT platform security and NOT account/role management.
 *   business_admin (AJAY GENERAL — Ajay Kumar)
 *       catalogue, stock, orders, collections, reports. NO platform ownership, NO
 *       Super Admin surface, NO unrestricted user management, NO security config.
 *   chartered_accountant
 *       READ-ONLY: registers, reports and tax-preparation data. No catalogue,
 *       stock, order, invoice, payment or user mutation of any kind.
 *   staff / salesman
 *       operational order handling only.
 *   retailer (customer)
 *       their OWN orders and invoices, and placing an order. Ownership is
 *       enforced again in the repository (`retailer_id = verified userId`).
 */
import type { UserRole } from '@/lib/auth/roles';

export const BUSINESS_PERMISSIONS = [
  'catalog.read',
  'catalog.write',
  'inventory.read',
  'inventory.write',
  'orders.read.own',
  'orders.read.all',
  'orders.create',
  'orders.write',
  'payments.read',
  'payments.write',
  'invoices.read',
  'invoices.write',
  'reports.read',
  'settings.write',
  'accounts.manage',
  'platform.security',
] as const;

export type BusinessPermission = (typeof BUSINESS_PERMISSIONS)[number];

const ALL: readonly BusinessPermission[] = BUSINESS_PERMISSIONS;

const BUSINESS_ADMIN: readonly BusinessPermission[] = [
  'catalog.read',
  'catalog.write',
  'inventory.read',
  'inventory.write',
  'orders.read.all',
  'orders.write',
  'payments.read',
  'payments.write',
  'invoices.read',
  'reports.read',
];

/**
 * Chartered Accountant: read-only by construction. Note what is absent —
 * `invoices.write`, `payments.write`, `catalog.write`, `inventory.write`,
 * `orders.write`, `settings.write`, `accounts.manage`. There is no code path
 * below that grants the CA a mutation, and the repo tests assert this list
 * contains no `.write`/`.manage` permission at all.
 */
const CHARTERED_ACCOUNTANT: readonly BusinessPermission[] = [
  'orders.read.all',
  'payments.read',
  'invoices.read',
  'reports.read',
];

const STAFF: readonly BusinessPermission[] = ['catalog.read', 'inventory.read', 'orders.read.all', 'orders.write'];
const SALESMAN: readonly BusinessPermission[] = ['catalog.read', 'orders.read.all', 'orders.create'];
const RETAILER: readonly BusinessPermission[] = ['catalog.read', 'orders.read.own', 'orders.create', 'invoices.read'];

export const ROLE_BUSINESS_PERMISSIONS: Record<UserRole, readonly BusinessPermission[]> = {
  super_admin: ALL,
  // Legacy admin: operations and configuration, but platform ownership and
  // account management belong to the sole Super Admin.
  admin: ALL.filter(
    (permission) => permission !== 'platform.security' && permission !== 'accounts.manage'
  ) as readonly BusinessPermission[],
  business_admin: BUSINESS_ADMIN,
  chartered_accountant: CHARTERED_ACCOUNTANT,
  staff: STAFF,
  salesman: SALESMAN,
  retailer: RETAILER,
};

export type AuthorizationReason =
  | 'allowed'
  | 'unauthenticated'
  | 'account_inactive'
  | 'role_unsupported'
  | 'permission_denied';

export interface AuthorizationDecision {
  allowed: boolean;
  reason: AuthorizationReason;
}

/** The minimum an identity must expose to be authorized. */
export interface AuthorizableIdentity {
  userId: string | null | undefined;
  role: string | null | undefined;
  status: string | null | undefined;
  isActive?: boolean | null;
}

const LIVE_ROLES: readonly UserRole[] = [
  'super_admin',
  'admin',
  'staff',
  'salesman',
  'business_admin',
  'chartered_accountant',
  'retailer',
];

function isLiveRole(role: string | null | undefined): role is UserRole {
  return typeof role === 'string' && (LIVE_ROLES as readonly string[]).includes(role);
}

/**
 * Decides one action. Order of checks is deliberate: an unauthenticated caller is
 * told nothing about roles, and a suspended account fails before a permission is
 * even consulted — so a suspended Super Admin has no power.
 */
export function authorizeBusinessAction(
  identity: AuthorizableIdentity | null | undefined,
  permission: BusinessPermission
): AuthorizationDecision {
  if (!identity?.userId) return { allowed: false, reason: 'unauthenticated' };
  if (!isLiveRole(identity.role)) return { allowed: false, reason: 'role_unsupported' };
  if (identity.status !== 'active' || identity.isActive === false) {
    return { allowed: false, reason: 'account_inactive' };
  }
  if (!ROLE_BUSINESS_PERMISSIONS[identity.role].includes(permission)) {
    return { allowed: false, reason: 'permission_denied' };
  }
  return { allowed: true, reason: 'allowed' };
}

/** Convenience boolean for templates/tests; never used for a security decision alone. */
export function can(identity: AuthorizableIdentity | null | undefined, permission: BusinessPermission): boolean {
  return authorizeBusinessAction(identity, permission).allowed;
}

/** True when the role is read-only with respect to BUSINESS data. */
export function isReadOnlyRole(role: string | null | undefined): boolean {
  return role === 'chartered_accountant';
}

/**
 * The permissions a Chartered Accountant may ever hold. Exported so an audit
 * script/test can prove no mutation was granted by a future edit.
 */
export function permissionsForRole(role: UserRole): readonly BusinessPermission[] {
  return ROLE_BUSINESS_PERMISSIONS[role];
}
