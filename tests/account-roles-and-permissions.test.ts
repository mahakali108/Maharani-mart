/**
 * Business Admin / Chartered Accountant — role routing, permission matrix and
 * pure account rules.
 *
 * These are the fast, deterministic assertions about what each role MAY do.
 * The database-level proof (RLS, triggers, invitation consumption) lives in
 * tests/accounts-invitations-db.test.ts and tests/ca-authorization-db.test.ts,
 * which EXECUTE the migrations rather than reading them.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BUSINESS_ADMIN_ADMIN_PATHS,
  ROLE_HOME,
  ROLE_LABELS,
  homeForRole,
  isRoleAllowedForPath,
  isSupportedRole,
  matchesPathPrefix,
  type UserRole,
} from '@/lib/auth/roles';
import { can, permissionsForRole } from '@/lib/permissions/permissions';
import {
  CA_PREPARATION_DISCLAIMER,
  assertNotSelfAccountAction,
  findCaReport,
  invitationState,
  isInvitationUsable,
  normalizeInviteEmail,
  validateInviteInput,
  validateReportPeriod,
} from '@/lib/accounts/rules';

const NOW = new Date('2026-12-08T10:00:00Z');

describe('roles are recognised and routed', () => {
  it('recognises both new roles as supported', () => {
    expect(isSupportedRole('business_admin')).toBe(true);
    expect(isSupportedRole('chartered_accountant')).toBe(true);
    // The retired seller role is still refused.
    expect(isSupportedRole('seller')).toBe(false);
    expect(isSupportedRole('owner')).toBe(false);
  });

  it('routes each role to a distinct home', () => {
    expect(homeForRole('business_admin')).toBe('/admin/dashboard');
    expect(homeForRole('chartered_accountant')).toBe('/ca/reports');
    expect(ROLE_HOME.retailer).toBe('/retailer/home');
    expect(ROLE_LABELS.business_admin).toContain('AJAY GENERAL');
    expect(ROLE_LABELS.chartered_accountant).toBe('Chartered Accountant');
  });
});

describe('Business Admin is confined to the operational allowlist', () => {
  const allowed = ['/admin/dashboard', '/admin/products', '/admin/orders', '/admin/inventory', '/admin/returns'];
  const denied = [
    '/admin/control-center',
    '/admin/database-management',
    '/admin/system-usage',
    '/admin/team',
    '/admin/pricing',
    '/admin/pricing/wholesale',
    '/admin/memberships',
    '/admin/wallets',
    '/admin/content',
    '/admin/branding',
    '/admin/storefront',
    '/admin/app-distribution',
    '/admin/command-center',
    '/admin/accounts',
    '/admin/audit-logs',
    '/admin/coupons',
    '/admin/targets',
    '/admin/commissions',
    '/admin/areas',
    '/admin/cleanup',
  ];

  it.each(allowed)('admits %s', (path) => {
    expect(isRoleAllowedForPath('business_admin', path)).toBe(true);
  });

  it.each(denied)('refuses %s', (path) => {
    expect(isRoleAllowedForPath('business_admin', path)).toBe(false);
  });

  it('is an allowlist: the list is explicit and non-empty', () => {
    expect(BUSINESS_ADMIN_ADMIN_PATHS.length).toBeGreaterThan(5);
    expect(matchesPathPrefix('/admin/products/123/edit', BUSINESS_ADMIN_ADMIN_PATHS)).toBe(true);
    expect(matchesPathPrefix('/admin/productsX', BUSINESS_ADMIN_ADMIN_PATHS)).toBe(false);
  });

  it('does not narrow the owner or a plain admin', () => {
    for (const role of ['super_admin', 'admin'] as UserRole[]) {
      expect(isRoleAllowedForPath(role, '/admin/control-center')).toBe(true);
      expect(isRoleAllowedForPath(role, '/admin/database-management')).toBe(true);
    }
  });
});

describe('Chartered Accountant has one surface and no operational route', () => {
  it('may open the CA reports surface', () => {
    expect(isRoleAllowedForPath('chartered_accountant', '/ca/reports')).toBe(true);
  });

  it.each(['/admin/dashboard', '/admin/products', '/admin/orders', '/admin/control-center', '/retailer/home', '/staff/dashboard'])(
    'refuses %s',
    (path) => {
      expect(isRoleAllowedForPath('chartered_accountant', path)).toBe(false);
    }
  );

  it('is refused by every operational role for /ca', () => {
    for (const role of ['retailer', 'salesman', 'staff', 'business_admin'] as UserRole[]) {
      expect(isRoleAllowedForPath(role, '/ca/reports')).toBe(false);
    }
  });
});

describe('permission matrix', () => {
  it('gives the CA exactly two read-only permissions', () => {
    const permissions = permissionsForRole('chartered_accountant');
    expect(permissions).toEqual(['finance.reports.view', 'finance.reports.export']);
    expect(can('chartered_accountant', 'finance.reports.view')).toBe(true);
    expect(can('chartered_accountant', 'finance.reports.export')).toBe(true);
  });

  it.each([
    'products.view',
    'products.edit',
    'products.create',
    'pricing.manage',
    'inventory.manage',
    'orders.view.all',
    'orders.cancel',
    'retailers.view',
    'retailers.manage_wallet',
    'coins.manage',
    'team.manage',
    'accounts.invite',
    'accounts.manage',
    'database.manage',
    'system_usage.view',
    'content.manage',
  ] as const)('refuses the CA %s', (permission) => {
    expect(can('chartered_accountant', permission)).toBe(false);
  });

  it.each([
    'products.view',
    'products.edit',
    'inventory.manage',
    'orders.view.all',
    'orders.dispatch',
    'retailers.view',
    'collections.record',
    'reports.view.all',
    'support.manage',
  ] as const)('allows the Business Admin %s', (permission) => {
    expect(can('business_admin', permission)).toBe(true);
  });

  it.each([
    // Platform ownership / security
    'team.manage',
    'accounts.invite',
    'accounts.manage',
    'database.manage',
    'system_usage.view',
    'content.manage',
    'cleanup.view',
    // Money configuration that must stay an owner decision
    'products.create',
    'products.view_cost',
    'pricing.manage',
    'coins.manage',
    'master_data.manage',
    // Store-wide presentation / payroll
    'banners.manage',
    'targets.manage',
    'commissions.manage',
  ] as const)('refuses the Business Admin %s', (permission) => {
    expect(can('business_admin', permission)).toBe(false);
  });

  it('keeps account invitation and database control with the Super Admin only', () => {
    expect(can('super_admin', 'accounts.invite')).toBe(true);
    expect(can('admin', 'accounts.invite')).toBe(false);
    expect(can('business_admin', 'accounts.invite')).toBe(false);
    expect(can('chartered_accountant', 'accounts.invite')).toBe(false);
    expect(can('super_admin', 'database.manage')).toBe(true);
    expect(can('admin', 'database.manage')).toBe(false);
    expect(can('business_admin', 'database.manage')).toBe(false);
  });
});

describe('invitation rules', () => {
  it('normalises a real address and rejects malformed input', () => {
    expect(normalizeInviteEmail('  Owner.CA@Example.COM ')).toBe('owner.ca@example.com');
    expect(normalizeInviteEmail('not-an-email')).toBeNull();
    expect(normalizeInviteEmail('')).toBeNull();
    expect(normalizeInviteEmail(null)).toBeNull();
  });

  it('accepts only the two separated roles', () => {
    for (const role of ['business_admin', 'chartered_accountant']) {
      const result = validateInviteInput({ email: 'person@example.com', role, hours: 72 });
      expect(result.ok).toBe(true);
    }
    for (const role of ['super_admin', 'admin', 'staff', 'salesman', 'retailer', 'seller', '', null]) {
      const result = validateInviteInput({ email: 'person@example.com', role, hours: 72 });
      expect(result.ok).toBe(false);
    }
  });

  it('bounds the expiry window', () => {
    expect(validateInviteInput({ email: 'a@b.co', role: 'business_admin', hours: 0 }).ok).toBe(false);
    expect(validateInviteInput({ email: 'a@b.co', role: 'business_admin', hours: 169 }).ok).toBe(false);
    expect(validateInviteInput({ email: 'a@b.co', role: 'business_admin', hours: 168 }).ok).toBe(true);
  });

  it('reports a terminal state before expiry', () => {
    const base = { expires_at: '2026-12-10T00:00:00Z', consumed_at: null, revoked_at: null };
    expect(invitationState(base, NOW)).toBe('pending');
    expect(isInvitationUsable(base, NOW)).toBe(true);

    expect(invitationState({ ...base, consumed_at: '2026-12-08T09:00:00Z' }, NOW)).toBe('consumed');
    expect(invitationState({ ...base, revoked_at: '2026-12-08T09:00:00Z' }, NOW)).toBe('revoked');
    expect(invitationState({ ...base, expires_at: '2026-12-07T00:00:00Z' }, NOW)).toBe('expired');
    expect(isInvitationUsable({ ...base, expires_at: '2026-12-07T00:00:00Z' }, NOW)).toBe(false);
  });

  it('refuses a self-directed account action', () => {
    expect(() => assertNotSelfAccountAction('user-1', 'user-1', 'deactivate')).toThrow(/your own account/i);
    expect(() => assertNotSelfAccountAction('user-1', 'user-2', 'deactivate')).not.toThrow();
  });
});

describe('CA report definitions', () => {
  it('exposes exactly the vetted preparation reports', () => {
    expect(findCaReport('sales-register')?.rpc).toBe('ca_sales_register');
    expect(findCaReport('gst-preparation-pack')?.rpc).toBe('ca_gst_preparation_pack');
    expect(findCaReport('anything-else')).toBeNull();
  });

  it('states preparation-only wording', () => {
    expect(CA_PREPARATION_DISCLAIMER).toContain('NOT a filed GST return');
    expect(CA_PREPARATION_DISCLAIMER).toContain('NOT a GSTN submission');
    expect(CA_PREPARATION_DISCLAIMER).toContain('TCS');
  });

  it('displays the required preparation-only line on the CA reports page', () => {
    // The owner-facing contract (and docs/PR155_D10_ACCOUNT_VERIFICATION.md)
    // promises the UI states this exact line on every CA report surface.
    const page = readFileSync('app/ca/reports/page.tsx', 'utf8');
    expect(page).toContain('Preparation data only — not filed returns.');
    expect(page).toContain('{CA_PREPARATION_DISCLAIMER}');
    expect(page).toContain('preparation_only');
  });

  it('bounds the report period', () => {
    expect(validateReportPeriod('2026-04-01', '2026-06-30').ok).toBe(true);
    expect(validateReportPeriod('2026-06-30', '2026-04-01').ok).toBe(false);
    expect(validateReportPeriod('2026-01-01', '2027-06-01').ok).toBe(false);
    expect(validateReportPeriod('', '2026-04-30').ok).toBe(false);
    expect(validateReportPeriod('2026-13-01', '2026-04-30').ok).toBe(false);
  });
});
