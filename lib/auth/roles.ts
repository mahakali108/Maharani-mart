/**
 * Central definition of user roles and where each role is routed.
 * This is the single source of truth for role-based routing — both
 * middleware.ts and any server component that needs to redirect a
 * user should import from here rather than hardcoding strings.
 *
 * PLATFORM MODEL: Maha Bazar by Maharani is a SINGLE-SELLER, OWN-INVENTORY
 * STORE. `retailer` is the customer role. `super_admin`/`admin` run the
 * platform, and `staff`/`salesman` are internal operational roles.
 *
 * There is NO `seller` role: AJAY GENERAL (proprietorship) is the only legal
 * seller and invoice issuer, and it sells its own stock — there are no
 * independent sellers, no seller dashboards, no seller offers and no
 * marketplace. The `seller` value still exists in the database enum because
 * historical rows hold it, but it is REFUSED at every entry point (sign-in,
 * middleware, `requireUser()`), exactly like the earlier single-seller phase
 * (migrations 0110/0118). Re-creating a seller account is closed by the
 * signup path and by the absent `sellers` INSERT policy (migration 0127).
 */

export type UserRole =
  | 'super_admin'
  | 'admin'
  | 'staff'
  | 'salesman'
  | 'business_admin'
  | 'chartered_accountant'
  | 'retailer';

/**
 * Role values that still exist in the database enum but are no longer part of
 * the platform. Kept as a separate, explicit list so a future reader cannot
 * mistake them for a typo or a live role.
 *
 * `seller` is the only entry. It was retired by migration 0110, briefly
 * restored by migration 0126, and is retired AGAIN by migration 0127 because
 * the owner has confirmed a single-seller, own-inventory model: AJAY GENERAL
 * is the only legal seller, and no independent seller may list or sell through
 * the website. `isRetiredRole()` refuses it at sign-in, in middleware and in
 * `requireUser()`, so a stale JWT can never reach a seller surface.
 *
 * `supplier` was never a `profiles.role` value: supplier applications were
 * anonymous submissions into their own tables and never created an account, so
 * there is no supplier role to refuse. Supplier records remain separate from
 * seller identity (migration 0127 keeps that separation).
 */
export const RETIRED_ROLES = ['seller'] as const;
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
    role === 'business_admin' ||
    role === 'chartered_accountant' ||
    role === 'retailer'
  );
}

export const ROLE_HOME: Record<UserRole, string> = {
  super_admin: '/admin/dashboard',
  admin: '/admin/dashboard',
  // AJAY GENERAL's business operator works INSIDE the existing operational
  // admin screens — but only the allowlisted ones below. There is no second
  // admin console, so the shop is not duplicated.
  business_admin: '/admin/dashboard',
  staff: '/staff/dashboard',
  salesman: '/salesman/dashboard',
  // The Chartered Accountant has exactly one surface: read-only preparation
  // reports. No operational page is reachable.
  chartered_accountant: '/ca/reports',
  retailer: '/retailer/home',
};

/**
 * Business Admin's ENTIRE admin footprint.
 *
 * This is an allowlist, not a denylist: a new `/admin/*` page is NOT reachable
 * by `business_admin` until it is added here deliberately. That is what keeps
 * Control Center, Database Management, System Usage, user/team management,
 * pricing & schemes, wallets, memberships, areas master data and website
 * content out of reach even if a page forgets its own permission guard.
 *
 * `middleware.ts`, `app/admin/layout.tsx` and the sidebar all read this one
 * list (`isPathAllowedForRole`), so navigation cannot advertise a page the
 * server would refuse.
 */
export const BUSINESS_ADMIN_ADMIN_PATHS = [
  '/admin/dashboard',
  // Catalogue & stock
  '/admin/products',
  '/admin/catalog',
  '/admin/inventory',
  '/admin/warehouses',
  // Sales, fulfilment & customer records needed to operate them
  '/admin/orders',
  '/admin/delivered',
  '/admin/returns',
  '/admin/retailers',
  '/admin/retailer-applications',
  '/admin/collections',
  // Reporting, compliance evidence and customer support
  '/admin/reports',
  '/admin/compliance',
  '/admin/support',
  '/admin/follow-ups',
  '/admin/visits',
  '/admin/notifications',
] as const;

/** True when `pathname` is inside one of `prefixes` (exact or child path). */
export function matchesPathPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'));
}

/**
 * Maps a URL path prefix to the roles allowed to access it.
 * Order matters: first matching prefix wins.
 */
export const ROLE_ROUTE_PREFIXES: { prefix: string; roles: UserRole[] }[] = [
  // `business_admin` is admitted to the /admin PREFIX only; the allowlist in
  // isPathAllowedForRole() narrows it to BUSINESS_ADMIN_ADMIN_PATHS.
  { prefix: '/admin', roles: ['super_admin', 'admin', 'business_admin'] },
  // Read-only Chartered Accountant reporting. super_admin/admin may view the
  // same preparation data for oversight; no operational role may.
  { prefix: '/ca', roles: ['chartered_accountant', 'super_admin', 'admin'] },
  { prefix: '/staff', roles: ['staff', 'admin', 'super_admin'] },
  { prefix: '/salesman', roles: ['salesman', 'admin', 'super_admin'] },
  { prefix: '/retailer', roles: ['retailer'] },
];

/**
 * Path prefixes that must NEVER resolve to a live page.
 *
 * The seller workspace (`/seller/*`) and seller administration
 * (`/admin/sellers`) belonged to the multi-seller marketplace that migration
 * 0126 restored and migration 0127 reverses. They stay listed so a stale
 * bookmark answers with a clean 404 instead of implying a seller channel
 * exists, and so a test can assert they stay gone.
 *
 * Public self-registration funnels also stay closed: AJAY GENERAL is the only
 * seller and it is not created by any signup page.
 */
export const RETIRED_ROUTE_PREFIXES = [
  // Public self-registration funnels stay closed. There is no seller signup:
  // AJAY GENERAL is the only seller and no independent seller account exists.
  '/register-seller',
  '/register-supplier',
  // The multi-seller seller workspace and its admin surface have no page.
  '/seller',
  '/admin/sellers',
  // Marketplace administration that never had a page.
  '/admin/suppliers',
  '/admin/offers',
  '/admin/marketplace-launch',
  '/admin/banners/campaigns',
  '/admin/ad-campaigns',
] as const;

export function isRetiredPath(pathname: string): boolean {
  return RETIRED_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'));
}

/**
 * Prefix-level admission ONLY (no Business Admin allowlist). Used by a layout
 * component, which cannot know the exact request pathname: the per-path
 * allowlist is enforced by `middleware.ts` for every request, and by each
 * page's own `requirePermission(...)` guard.
 */
export function isRoleAdmittedToPrefix(role: UserRole, prefix: string): boolean {
  const match = ROLE_ROUTE_PREFIXES.find((r) => prefix === r.prefix || prefix.startsWith(r.prefix));
  if (!match) return true;
  return match.roles.includes(role);
}

export function isRoleAllowedForPath(role: UserRole, pathname: string): boolean {
  const match = ROLE_ROUTE_PREFIXES.find((r) => pathname.startsWith(r.prefix));
  if (!match) return true; // path isn't role-restricted
  if (!match.roles.includes(role)) return false;

  // Business Admin is confined to the operational allowlist. Every other
  // admitted role keeps the historical prefix-wide access.
  if (role === 'business_admin' && pathname.startsWith('/admin')) {
    return matchesPathPrefix(pathname, BUSINESS_ADMIN_ADMIN_PATHS);
  }
  return true;
}

export function homeForRole(role: UserRole): string {
  return ROLE_HOME[role] ?? '/login';
}

export const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'Super Admin',
  admin: 'Admin',
  staff: 'Staff',
  'business_admin': 'AJAY GENERAL Business Admin',
  'chartered_accountant': 'Chartered Accountant',
  salesman: 'Salesman',
  retailer: 'Retailer',
};
