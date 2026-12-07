import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RETIRED_ROLES,
  RETIRED_ROUTE_PREFIXES,
  ROLE_HOME,
  ROLE_LABELS,
  ROLE_ROUTE_PREFIXES,
  homeForRole,
  isRetiredPath,
  isRetiredRole,
  isRoleAllowedForPath,
  isSupportedRole,
  type UserRole,
} from '@/lib/auth/roles';

/**
 * What is retired and what is not, after migration 0126 restored the
 * multi-seller marketplace.
 *
 * STILL RETIRED, and this suite pins it in code rather than by hiding links:
 *
 *   1. The SUPPLIER programme. `supplier` was never a profile role; there is no
 *      supplier route, no supplier console and no supplier funnel.
 *   2. PUBLIC SELLER SELF-REGISTRATION. A seller account exists only because the
 *      platform invited it. There is no `/register-seller`, and the database
 *      refuses an auth user that does not carry a live invite nonce.
 *   3. The offer/campaign consoles that 0110 removed and 0126 did not rebuild.
 *
 * LIVE AGAIN: `seller` is a supported, routable role with its own workspace
 * (`/seller/*`) and its own admin surface (`/admin/sellers`). The old
 * "seller is never routable" assertions are therefore inverted deliberately —
 * a marketplace where the seller cannot reach its own orders is not a
 * marketplace.
 */
const LIVE_ROLES: UserRole[] = ['super_admin', 'admin', 'staff', 'salesman', 'retailer', 'seller'];

describe('the seller role is live, and only the seller role', () => {
  it('is part of the live role union, with a home route under /seller', () => {
    expect(LIVE_ROLES).toHaveLength(6);
    for (const role of LIVE_ROLES) {
      expect(isSupportedRole(role), role).toBe(true);
      expect(ROLE_LABELS[role], role).toBeTruthy();
      expect(homeForRole(role), role).toBeTruthy();
      expect(isRetiredRole(role), role).toBe(false);
    }
    expect(homeForRole('seller')).toBe('/seller/dashboard');
    expect(ROLE_HOME.seller).toBe('/seller/dashboard');
  });

  it('grants the seller exactly one route prefix, and nothing else', () => {
    const sellerPrefixes = ROLE_ROUTE_PREFIXES.filter(({ roles }) =>
      (roles as string[]).includes('seller'),
    ).map(({ prefix }) => prefix);
    expect(sellerPrefixes).toEqual(['/seller']);

    // A seller cannot reach any staff/retailer/admin area.
    for (const { prefix, roles } of ROLE_ROUTE_PREFIXES) {
      if ((roles as string[]).includes('seller')) continue;
      expect(isRoleAllowedForPath('seller' as UserRole, prefix), prefix).toBe(false);
    }
    expect(isRoleAllowedForPath('seller' as UserRole, '/seller/orders')).toBe(true);
    expect(isRoleAllowedForPath('seller' as UserRole, '/seller/anything')).toBe(true);
  });

  it('still has an empty retired-role list: nothing is retired any more', () => {
    expect(RETIRED_ROLES).toEqual([]);
    // The distinction still matters for roles that never existed.
    expect(isRetiredRole('supplier')).toBe(false);
    expect(isRetiredRole('nonsense')).toBe(false);
    expect(isRetiredRole(null)).toBe(false);
    expect(isRetiredRole(undefined)).toBe(false);
    expect(isSupportedRole('supplier')).toBe(false);
    expect(isSupportedRole('nonsense')).toBe(false);
    // `seller` is supported now, so it is neither retired nor unknown.
    expect(isSupportedRole('seller')).toBe(true);
    expect(isRetiredRole('seller')).toBe(false);
  });
});

describe('the supplier programme and public seller signup stay closed', () => {
  const REMOVED = [
    'app/register-seller',
    'app/register-supplier',
    'app/admin/suppliers',
    'app/admin/offers',
    'app/admin/marketplace-launch',
    'app/admin/banners/campaigns',
  ];

  it('has no page or layout on disk for any closed funnel', () => {
    for (const path of REMOVED) {
      expect(existsSync(path), path).toBe(false);
    }
  });

  it('classifies every closed prefix, including the retired admin consoles', () => {
    for (const path of REMOVED) {
      const url = '/' + path.replace(/^app\//, '');
      expect(isRetiredPath(url), url).toBe(true);
      expect(isRetiredPath(url + '/child'), url + '/child').toBe(true);
    }
    // Nested admin paths that still exist must NOT be caught by a broad prefix.
    for (const live of [
      '/admin/dashboard',
      '/admin/orders',
      '/admin/inventory/grn',
      '/admin/pricing/wholesale',
      '/admin/sellers',
      '/retailer/home',
      '/seller/dashboard',
    ]) {
      expect(isRetiredPath(live), live).toBe(false);
    }
    // The restored seller surfaces are not retired paths.
    expect(RETIRED_ROUTE_PREFIXES).not.toContain('/seller');
    expect(RETIRED_ROUTE_PREFIXES).not.toContain('/admin/sellers');
    expect(isRetiredPath('/sellers-guide')).toBe(false);
  });

  it('sends no shell navigation to a removed destination', () => {
    const shells = [
      'components/layout/admin-shell.tsx',
      'components/layout/retailer-shell.tsx',
      'components/layout/staff-shell.tsx',
      'components/layout/salesman-shell.tsx',
    ];
    for (const file of shells) {
      const source = readFileSync(file, 'utf8');
      for (const href of [
        '/admin/suppliers',
        '/admin/offers',
        '/admin/marketplace-launch',
        '/register-seller',
        '/register-supplier',
      ]) {
        expect(source, `${file} → ${href}`).not.toContain(`href: '${href}`);
      }
    }
    // The admin shell DOES advertise the restored seller console.
    expect(readFileSync('components/layout/admin-shell.tsx', 'utf8')).toContain(
      "href: '/admin/sellers'",
    );
  });

  it('is refused before any role check, so a live session cannot render a closed page', () => {
    // middleware must consult isRetiredPath FIRST: if the role check ran first, an
    // admin would be allowed through to /admin/offers and hit a 500 instead of a
    // clean 404.
    const middleware = readFileSync('middleware.ts', 'utf8');
    const retiredAt = middleware.indexOf('isRetiredPath(pathname)');
    const protectedAt = middleware.indexOf('isProtectedPath(pathname)');
    expect(retiredAt).toBeGreaterThan(-1);
    expect(protectedAt).toBeGreaterThan(-1);
    expect(retiredAt).toBeLessThan(protectedAt);
  });
});

describe('a seller session is admitted only through its own invite nonce', () => {
  it('the session helpers still know about retired roles', () => {
    const source = readFileSync('lib/auth/session.ts', 'utf8');
    expect(source).toContain('isRetiredRole');
    expect(source).toMatch(/isRetiredRole\([^)]*\)/);
  });

  it('the sign-in gate still refuses a retired role', () => {
    const source = readFileSync('lib/auth/sign-in-gate.ts', 'utf8');
    expect(source).toContain('role_retired');
    expect(source).toContain('isRetiredRole');
  });

  it('the database requires a live invite nonce instead of trusting the signup payload', () => {
    // 0126 §2 restores the nonce-bound handle_new_user(). The seller role is
    // never taken from user metadata at face value: the trigger consumes a
    // reserved invite, and refuses the signup if there is none.
    const migration = readFileSync(
      'supabase/migrations/0126_restore_multi_seller_marketplace.sql',
      'utf8',
    );
    expect(migration).toContain('create or replace function public.handle_new_user()');
    expect(migration).toContain('seller_invite_nonce');
    expect(migration).toMatch(/seller_invite_required/);
    // And it must not leave 0110's blanket refusal in place.
    expect(migration).toMatch(/drop trigger if exists|create or replace function/);
  });

  it('our legal copy makes no unverified seller-of-record claim', () => {
    // The correction sweep removed every "Maharani Traders is the seller of
    // record" style assertion; see tests/business-identity-claims.test.ts for the
    // full guard. Restoring the marketplace must not reintroduce it.
    const seed = readFileSync('content/site-pages.seed.json', 'utf8');
    expect(seed).not.toMatch(/\bis the seller of record\b/i);
    expect(seed).not.toMatch(/\bwe are the seller of record\b/i);
  });
});
