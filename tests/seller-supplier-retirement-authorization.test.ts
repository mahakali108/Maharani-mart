import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  RETIRED_ROLES,
  RETIRED_ROUTE_PREFIXES,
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
 * What is retired and what is not, after migration 0127 re-established the
 * single-seller, own-inventory model.
 *
 * STILL RETIRED:
 *
 *   1. The SUPPLIER programme. `supplier` was never a profile role; there is no
 *      supplier route, no supplier console and no supplier funnel.
 *   2. The SELLER role. `seller` is a retired role: AJAY GENERAL
 *      (proprietorship) is the only legal seller and invoice issuer, and no
 *      independent seller may list or sell through the website.
 *
 * NEVER LIVE:
 *
 *   3. PUBLIC SELLER SELF-REGISTRATION. No `/register-seller`, no `/seller/*`
 *      workspace, no `/admin/sellers` console.
 *   4. The offer/campaign consoles that 0110 removed.
 */

const LIVE_ROLES: UserRole[] = ['super_admin', 'admin', 'staff', 'salesman', 'retailer'];

describe('the seller role is retired, and nothing else is', () => {
  it('is not part of the live role union', () => {
    expect(LIVE_ROLES).toHaveLength(5);
    expect(LIVE_ROLES).not.toContain('seller');
    for (const role of LIVE_ROLES) {
      expect(isSupportedRole(role), role).toBe(true);
      expect(ROLE_LABELS[role], role).toBeTruthy();
      expect(homeForRole(role), role).toBeTruthy();
      expect(isRetiredRole(role), role).toBe(false);
    }
    // seller is retired: unsupported, not routable, falls back to /login.
    expect(isSupportedRole('seller')).toBe(false);
    expect(isRetiredRole('seller')).toBe(true);
    expect(homeForRole('seller' as UserRole)).toBe('/login');
    expect(ROLE_LABELS['seller' as UserRole]).toBeUndefined();
  });

  it('has no route prefix for the seller role', () => {
    const sellerPrefixes = ROLE_ROUTE_PREFIXES.filter(({ roles }) =>
      (roles as string[]).includes('seller'),
    ).map(({ prefix }) => prefix);
    expect(sellerPrefixes).toEqual([]);

    // A retired role cannot reach any path — isRetiredPath catches it first.
    for (const { prefix } of ROLE_ROUTE_PREFIXES) {
      expect(isRoleAllowedForPath('seller' as UserRole, prefix), prefix).toBe(false);
    }
    expect(isRetiredPath('/seller/orders')).toBe(true);
    expect(isRetiredPath('/seller/anything')).toBe(true);
    expect(isRetiredPath('/admin/sellers')).toBe(true);
  });

  it('retires the seller role only', () => {
    expect(RETIRED_ROLES).toEqual(['seller']);
    // The distinction still matters for roles that never existed.
    expect(isRetiredRole('supplier')).toBe(false);
    expect(isRetiredRole('nonsense')).toBe(false);
    expect(isRetiredRole(null)).toBe(false);
    expect(isRetiredRole(undefined)).toBe(false);
    expect(isSupportedRole('supplier')).toBe(false);
    expect(isSupportedRole('nonsense')).toBe(false);
  });
});

describe('seller routes and surfaces are retired', () => {
  it('lists seller prefixes as retired', () => {
    expect(RETIRED_ROUTE_PREFIXES).toContain('/seller');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/admin/sellers');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/register-seller');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/register-supplier');
  });

  it('classifies every closed prefix as a retired path', () => {
    for (const prefix of ['/seller', '/admin/sellers', '/register-seller', '/register-supplier']) {
      expect(isRetiredPath(prefix), prefix).toBe(true);
      expect(isRetiredPath(prefix + '/child'), prefix + '/child').toBe(true);
    }
    // Nested admin paths that still exist must NOT be caught by a broad prefix.
    for (const live of [
      '/admin/dashboard',
      '/admin/orders',
      '/admin/inventory/grn',
      '/admin/pricing/wholesale',
      '/retailer/home',
    ]) {
      expect(isRetiredPath(live), live).toBe(false);
    }
    expect(isRetiredPath('/sellers-guide')).toBe(false);
  });

  it('has no page or layout on disk for any closed funnel', () => {
    const REMOVED = [
      'app/register-seller',
      'app/register-supplier',
      'app/admin/suppliers',
      'app/admin/offers',
      'app/admin/marketplace-launch',
      'app/admin/banners/campaigns',
      'app/seller',
      'app/admin/sellers',
    ];
    for (const path of REMOVED) {
      expect(existsSync(path), path).toBe(false);
    }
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
        '/admin/sellers',
      ]) {
        expect(source, `${file} → ${href}`).not.toContain(`href: '${href}`);
      }
    }
    // The admin shell does NOT advertise a seller console — there is none.
    expect(readFileSync('components/layout/admin-shell.tsx', 'utf8')).not.toContain(
      "/admin/sellers",
    );
  });

  it('is refused before any role check, so a stale session cannot render a retired page', () => {
    const middleware = readFileSync('middleware.ts', 'utf8');
    const retiredAt = middleware.indexOf('isRetiredPath(pathname)');
    const protectedAt = middleware.indexOf('isProtectedPath(pathname)');
    expect(retiredAt).toBeGreaterThan(-1);
    expect(protectedAt).toBeGreaterThan(-1);
    expect(retiredAt).toBeLessThan(protectedAt);
  });
});

describe('a seller session is never admitted', () => {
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

  it('the database requires no seller signup path at all', () => {
    // 0127 §4 replaces handle_new_user() with a retailer-only version.
    // No nonce-bound seller signup branch exists.
    const migration = readFileSync('supabase/migrations/0127_single_seller_own_inventory.sql', 'utf8');
    expect(migration).toContain('create or replace function public.handle_new_user()');
    // The seller invitation branch is removed: no seller_invite_nonce consumption.
    expect(migration).not.toMatch(/seller_invite_nonce/);
  });

  it('our legal copy never claims the platform is the seller of record', () => {
    const seed = readFileSync('content/site-pages.seed.json', 'utf8');
    expect(seed).not.toMatch(/\bis the seller of record\b/i);
    expect(seed).not.toMatch(/\bwe are the seller of record\b/i);
  });
});
