/**
 * Central definition of user roles and where each role is routed.
 * This is the single source of truth for role-based routing — both
 * middleware.ts and any server component that needs to redirect a
 * user should import from here rather than hardcoding strings.
 *
 * PLATFORM MODEL: Maha Bazar by Maharani is a MULTI-SELLER MARKETPLACE.
 * `retailer` is the customer role; `seller` is an independently verified
 * marketplace seller with its own identity, products, stock and applicable
 * invoice configuration. `super_admin`/`admin` run the platform, and `staff` /
 * `salesman` remain untouched internal operational roles.
 *
 * HISTORY THAT MUST NOT BE RE-BROKEN
 *   A now-reversed single-seller phase retired `seller` and would refuse it at
 *   every entry point (migration 0110, plus `RETIRED_ROLES` below). The owner reversed
 *   that model on 6 December 2026 and migration 0126 restored the marketplace.
 *   `seller` is therefore a SUPPORTED role again, with its own `/seller` route
 *   group. Supporting it is not the same as inheriting anything: a seller's
 *   verification, tax approval, stock and orders are its own, enforced in the
 *   database by `seller_members`-scoped RLS and by the per-seller compliance
 *   triggers. Nothing in this file confers another seller's data on anyone.
 *
 *   A seller account still cannot be self-registered: it is created only by a
 *   Super Admin invitation and consumed only by a one-use nonce (0126).
 */

export type UserRole = 'super_admin' | 'admin' | 'staff' | 'salesman' | 'retailer' | 'seller';

/**
 * Role values that still exist in the database enum but are no longer part of
 * the platform. Kept as a separate, explicit list so a future reader cannot
 * mistake them for a typo or a live role.
 *
 * CURRENTLY EMPTY, AND WHY THAT IS DELIBERATE
 *   `seller` was the only entry here. It was retired by migration 0110 and is
 *   SUPPORTED again since migration 0126 restored the multi-seller marketplace.
 *   The list and `isRetiredRole()` are kept because the refusal machinery is
 *   still wired into sign-in, middleware and `requireUser()`: a future role
 *   retirement should reuse it rather than delete it. An empty list means no
 *   role is refused on sight, which is the correct, honest state today.
 *
 * `supplier` was never a `profiles.role` value: supplier applications were
 * anonymous submissions into their own tables and never created an account, so
 * there is no supplier role to refuse.
 */
export const RETIRED_ROLES = [] as const;
export type RetiredRole = (typeof RETIRED_ROLES)[number];

/** True when a database `profiles.role` is a retired, no-longer-supported value. */
export function isRetiredRole(role: string | null | undefined): role is RetiredRole {
  return typeof role === 'string' && (RETIRED_ROLES as readonly string[]).includes(role);
}

/** True when the value is one of the live platform roles. */
export function isSupportedRole(role: string | null | undefined): role is UserRole {
  return (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'staff' ||
    role === 'salesman' ||
    role === 'retailer' ||
    role === 'seller'
  );
}

export const ROLE_HOME: Record<UserRole, string> = {
  super_admin: '/admin/dashboard',
  admin: '/admin/dashboard',
  staff: '/staff/dashboard',
  salesman: '/salesman/dashboard',
  retailer: '/retailer/home',
  seller: '/seller/dashboard',
};

/**
 * Maps a URL path prefix to the roles allowed to access it.
 * Order matters: first matching prefix wins.
 */
export const ROLE_ROUTE_PREFIXES: { prefix: string; roles: UserRole[] }[] = [
  { prefix: '/admin', roles: ['super_admin', 'admin'] },
  { prefix: '/staff', roles: ['staff', 'admin', 'super_admin'] },
  { prefix: '/salesman', roles: ['salesman', 'admin', 'super_admin'] },
  { prefix: '/retailer', roles: ['retailer'] },
  // A seller's own workspace. Scoped by seller_members in RLS, so this prefix
  // admits a seller to the WORKSPACE, never to another seller's data.
  { prefix: '/seller', roles: ['seller'] },
];

/**
 * Path prefixes that must NEVER resolve to a live page.
 *
 * `/seller` was here while the single-seller model was in force; migration 0126
 * restored the marketplace and the workspace, so it is now a supported route.
 * What remains: the public self-registration funnels (a seller account comes
 * only from a Super Admin invitation) and the supplier/offer consoles that have
 * no page. Listing them means a stale bookmark answers cleanly instead of
 * erroring, and a test can assert they stay gone.
 */
export const RETIRED_ROUTE_PREFIXES = [
  // Public self-registration funnels stay closed. A seller account is created
  // only by a Super Admin invitation, never by a signup page.
  '/register-seller',
  '/register-supplier',
  // Marketplace administration that no longer has a page. These are listed so a
  // stale bookmark, an old email link or a remembered URL answers with a clean
  // "not available" instead of a stack trace, and so a test can assert that the
  // routes stay gone.
  // Seller administration is live again (0126); the supplier programme is not.
  '/admin/suppliers',
  '/admin/offers',
  '/admin/marketplace-launch',
  '/admin/banners/campaigns',
  '/admin/ad-campaigns',
] as const;

export function isRetiredPath(pathname: string): boolean {
  return RETIRED_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'));
}

export function isRoleAllowedForPath(role: UserRole, pathname: string): boolean {
  const match = ROLE_ROUTE_PREFIXES.find((r) => pathname.startsWith(r.prefix));
  if (!match) return true; // path isn't role-restricted
  return match.roles.includes(role);
}

export function homeForRole(role: UserRole): string {
  return ROLE_HOME[role] ?? '/login';
}

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  staff: 'Staff',
  salesman: 'Salesman',
  retailer: 'Retailer',
  seller: 'Seller',
};
