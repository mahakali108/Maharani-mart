/**
 * The business authorization matrix, executed.
 *
 * These tests are the specification for the owner-confirmed role limits. They are
 * pure (no database, no network), so they run in milliseconds and cannot be
 * skipped by a missing environment variable — the one thing a security test must
 * never be.
 */
import { describe, expect, it } from 'vitest';

import {
  BUSINESS_PERMISSIONS,
  authorizeBusinessAction,
  can,
  isReadOnlyRole,
  permissionsForRole,
  type BusinessPermission,
} from '@/lib/auth/business-access';
import type { UserRole } from '@/lib/auth/roles';

const ALL_ROLES: UserRole[] = [
  'super_admin',
  'admin',
  'business_admin',
  'chartered_accountant',
  'staff',
  'salesman',
  'retailer',
];

const active = (role: string) => ({ userId: '11111111-1111-4111-8111-111111111111', role, status: 'active' });

describe('role matrix invariants', () => {
  it('grants only declared permissions, for every role', () => {
    for (const role of ALL_ROLES) {
      for (const permission of permissionsForRole(role)) {
        expect(BUSINESS_PERMISSIONS).toContain(permission);
      }
    }
  });

  it('gives the sole Super Admin every permission', () => {
    expect([...permissionsForRole('super_admin')].sort()).toEqual([...BUSINESS_PERMISSIONS].sort());
  });

  it('keeps platform ownership and account management away from Business Admin', () => {
    const permissions = permissionsForRole('business_admin');
    for (const forbidden of ['platform.security', 'accounts.manage', 'settings.write'] as BusinessPermission[]) {
      expect(permissions, `business_admin must not hold ${forbidden}`).not.toContain(forbidden);
    }
    // …while retaining the operational footprint AJAY GENERAL needs.
    for (const allowed of ['catalog.write', 'inventory.write', 'orders.write', 'payments.write'] as BusinessPermission[]) {
      expect(permissions).toContain(allowed);
    }
  });

  it('keeps the legacy admin role out of platform security and account management', () => {
    const permissions = permissionsForRole('admin');
    expect(permissions).not.toContain('platform.security');
    expect(permissions).not.toContain('accounts.manage');
  });

  it('makes the Chartered Accountant strictly read-only', () => {
    expect(isReadOnlyRole('chartered_accountant')).toBe(true);
    const permissions = permissionsForRole('chartered_accountant');
    const mutations = permissions.filter((permission) =>
      /(\.write$|\.manage$|platform\.security)/.test(permission)
    );
    expect(mutations).toEqual([]);
    // Reporting and registers only.
    expect([...permissions].sort()).toEqual(
      ['invoices.read', 'orders.read.all', 'payments.read', 'reports.read'].sort()
    );
  });

  it('limits the retailer to their own data', () => {
    const permissions = permissionsForRole('retailer');
    expect(permissions).toContain('orders.read.own');
    expect(permissions).not.toContain('orders.read.all');
    expect(permissions).not.toContain('orders.write');
    expect(permissions).not.toContain('accounts.manage');
  });
});

describe('authorizeBusinessAction', () => {
  it('refuses an unauthenticated caller with no role information', () => {
    expect(authorizeBusinessAction(null, 'catalog.read').reason).toBe('unauthenticated');
    expect(authorizeBusinessAction({ userId: null, role: 'super_admin', status: 'active' }, 'catalog.read')).toEqual({
      allowed: false,
      reason: 'unauthenticated',
    });
  });

  it('ignores a role that is not a live platform role', () => {
    // `seller` still exists in the database enum; it has no power anywhere.
    expect(authorizeBusinessAction(active('seller'), 'orders.read.all').reason).toBe('role_unsupported');
    expect(authorizeBusinessAction(active('root'), 'orders.read.all').reason).toBe('role_unsupported');
  });

  it('refuses an inactive account even for a Super Admin', () => {
    expect(
      authorizeBusinessAction({ userId: 'u', role: 'super_admin', status: 'suspended' }, 'platform.security')
    ).toEqual({ allowed: false, reason: 'account_inactive' });
    expect(
      authorizeBusinessAction({ userId: 'u', role: 'super_admin', status: 'active', isActive: false }, 'reports.read')
    ).toEqual({ allowed: false, reason: 'account_inactive' });
  });

  it('denies the CA every mutation, including catalogue, stock, orders and invoices', () => {
    const ca = active('chartered_accountant');
    for (const permission of [
      'catalog.write',
      'inventory.write',
      'orders.write',
      'payments.write',
      'invoices.write',
      'settings.write',
      'accounts.manage',
    ] as BusinessPermission[]) {
      expect(authorizeBusinessAction(ca, permission), `CA must not ${permission}`).toEqual({
        allowed: false,
        reason: 'permission_denied',
      });
    }
    expect(can(ca, 'reports.read')).toBe(true);
  });

  it('denies Business Admin the platform and account surfaces', () => {
    const ba = active('business_admin');
    for (const permission of ['platform.security', 'accounts.manage', 'settings.write'] as BusinessPermission[]) {
      expect(authorizeBusinessAction(ba, permission).allowed).toBe(false);
    }
    expect(can(ba, 'orders.write')).toBe(true);
  });

  it('does not let a request-body role escalate a customer', () => {
    // A payload claiming `role: 'super_admin'` is irrelevant: authorization runs
    // against the identity loaded from Neon, which says `retailer`.
    const spoofed = { ...active('retailer'), claimedRole: 'super_admin' };
    expect(authorizeBusinessAction(spoofed, 'accounts.manage').allowed).toBe(false);
    expect(authorizeBusinessAction(spoofed, 'orders.read.all').allowed).toBe(false);
    expect(authorizeBusinessAction(spoofed, 'orders.create').allowed).toBe(true);
  });

  it('gives staff and salesmen orders only, never payments or settings', () => {
    for (const role of ['staff', 'salesman'] as UserRole[]) {
      expect(can(active(role), 'orders.read.all')).toBe(true);
      expect(can(active(role), 'payments.write')).toBe(false);
      expect(can(active(role), 'settings.write')).toBe(false);
      expect(can(active(role), 'accounts.manage')).toBe(false);
    }
  });
});
