import type { UserRole } from '@/lib/auth/roles';

/**
 * Central permissions engine — the single source of truth for "can
 * this role do this action" checks in Server Components, Server
 * Actions, and route handlers. This is a defense-in-depth layer:
 * Postgres RLS (supabase/migrations/0001_init.sql) is the real
 * enforcement boundary and can never be bypassed by a UI bug, but
 * checking here too lets the UI hide actions a role can't perform
 * and gives a clean, typed place to reason about the permission
 * matrix documented in docs/role_permission_matrix.md.
 */

export type Permission =
  | 'products.view'
  | 'products.view_cost'
  | 'products.create'
  | 'products.edit'
  | 'products.delete'
  /** 0130: write a product *draft* (name, category, packs, proposals only). */
  | 'products.draft'
  /** 0130: approve a submitted draft and publish products/product_packs. */
  | 'products.publish'
  | 'master_data.manage'
  | 'pricing.manage'
  | 'inventory.view'
  | 'inventory.manage'
  | 'orders.view.all'
  | 'orders.view.own'
  | 'orders.create'
  | 'orders.approve'
  | 'orders.assign'
  | 'orders.cancel'
  | 'orders.dispatch'
  | 'orders.deliver'
  | 'orders.return.request'
  | 'orders.return.manage'
  | 'deliveries.view.all'
  | 'deliveries.view.assigned'
  | 'deliveries.execute'
  | 'deliveries.assign'
  | 'collections.record'
  | 'collections.verify'
  | 'returns.request'
  | 'returns.manage'
  | 'inventory.adjust'
  | 'retailers.view'
  | 'retailers.approve'
  | 'retailers.edit'
  | 'retailers.suspend'
  | 'retailers.assign_salesman'
  | 'retailers.manage_wallet'
  /**
   * 🪙 COINS: the one permission that allows a coin balance to change by hand.
   * Held by admin + super_admin ONLY — staff and salesman must never be able
   * to top up, adjust, reverse or otherwise move a shop's coins.
   */
  | 'coins.manage'
  | 'team.manage'
  | 'targets.manage'
  | 'commissions.manage'
  | 'followups.manage.own'
  | 'notifications.broadcast'
  | 'reports.view.all'
  | 'reports.view.area'
  | 'reports.view.own'
  | 'banners.manage'
  | 'routes.manage.own'
  | 'routes.manage.all'
  | 'command_center.view'
  | 'dashboard.view'
  /** Admin-only data-retention status page (/admin/cleanup). Dry-run only. */
  | 'cleanup.view'
  | 'support.manage'
  | 'content.manage'
  /** Super Admin-only Supabase usage & limits dashboard (/admin/system-usage). */
  | 'system_usage.view'
  /** Super Admin-only database browsing/export/deletion control (/admin/database-management). */
  | 'database.manage'
  /**
   * 📊 CHARTERED ACCOUNTANT: read the vetted GST/tax PREPARATION reports
   * (/ca/reports). Read-only by design — the role holds no write permission at
   * all, and migration 0128 additionally denies it direct table access.
   */
  | 'finance.reports.view'
  /** Download the same preparation reports as CSV for the CA's own working papers. */
  | 'finance.reports.export'
  /**
   * 🔐 SUPER ADMIN: invite/revoke the separated Business Admin and CA accounts.
   * Deliberately its own permission rather than reusing 'team.manage', so it can
   * be reasoned about (and tested) on its own.
   */
  | 'accounts.invite'
  /** Deactivate / reactivate a non-owner account, with a recorded reason. */
  | 'accounts.manage';

const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  super_admin: [
    'products.view', 'products.view_cost', 'products.create', 'products.edit', 'products.delete', 'master_data.manage',
    'pricing.manage', 'inventory.view', 'inventory.manage', 'inventory.adjust',
    'orders.view.all', 'orders.create', 'orders.approve', 'orders.assign', 'orders.cancel', 'orders.dispatch',
    'orders.deliver', 'orders.return.manage', 'returns.manage',
    'deliveries.view.all', 'deliveries.view.assigned', 'deliveries.execute', 'deliveries.assign', 'collections.record', 'collections.verify',
    'retailers.view', 'retailers.approve', 'retailers.edit', 'retailers.suspend', 'retailers.assign_salesman', 'retailers.manage_wallet', 'coins.manage',
    'team.manage', 'targets.manage', 'commissions.manage', 'notifications.broadcast',
    'reports.view.all', 'banners.manage', 'routes.manage.all',
    'command_center.view', 'dashboard.view', 'cleanup.view', 'support.manage',
    'content.manage', 'system_usage.view', 'database.manage',
    // 0128/0129: the owner invites and manages the separated accounts, and may
    // read the same CA preparation reports for oversight.
    'accounts.invite', 'accounts.manage', 'finance.reports.view', 'finance.reports.export',
    // 0130: the owner approves and publishes Business Admin product drafts.
    'products.draft', 'products.publish',
  ],
  admin: [
    'products.view', 'products.view_cost', 'products.create', 'products.edit', 'products.delete', 'master_data.manage',
    'pricing.manage', 'inventory.view', 'inventory.manage', 'inventory.adjust',
    'orders.view.all', 'orders.create', 'orders.approve', 'orders.assign', 'orders.cancel', 'orders.dispatch',
    'orders.deliver', 'orders.return.manage', 'returns.manage',
    'deliveries.view.all', 'deliveries.view.assigned', 'deliveries.execute', 'deliveries.assign', 'collections.record', 'collections.verify',
    'retailers.view', 'retailers.approve', 'retailers.edit', 'retailers.suspend', 'retailers.assign_salesman', 'retailers.manage_wallet', 'coins.manage',
    'targets.manage', 'commissions.manage', 'notifications.broadcast',
    'reports.view.all', 'banners.manage', 'routes.manage.all', 'dashboard.view', 'cleanup.view', 'support.manage',
    // Admin may read the CA preparation reports, but may NOT invite accounts:
    // account creation for business_admin / chartered_accountant is a Super
    // Admin (owner) action only. No 'database.manage' / 'system_usage.view'.
    'finance.reports.view', 'finance.reports.export',
  ],
  /**
   * AJAY GENERAL BUSINESS ADMIN — the proprietor's operational role.
   *
   * Granted: catalogue operations, stock/inventory, GRN (supplier purchase
   * entries), orders and fulfilment, customer records needed to operate them,
   * payment entries, support and business reports.
   *
   * Deliberately NOT granted (all are admin/super-admin decisions):
   *   products.create, pricing.manage, products.view_cost,
   *   master_data.manage (areas / taxonomy ownership), coins.manage,
   *   team.manage, targets.manage, commissions.manage, banners.manage,
   *   content.manage, system_usage.view, database.manage, accounts.invite,
   *   accounts.manage, products.publish.
   *
   * GRANTED by 0130: 'products.draft' — he proposes a product (name, category,
   * brand, unit, description, pack notes, images) and may record *proposals* for
   * HSN and MRP that are never copied into products automatically. Submitting
   * hands it to the owner; approving and publishing stay with the Super Admin,
   * and the RPCs plus migration 0052's column guard enforce that in the DB.
   *
   * Server-side this is backed by the database: migration 0128 adds the role to
   * `is_staff_or_above()` (the operational RLS tier) but NOT to
   * `is_admin_or_above()`, so migration 0052's column guard still refuses
   * price / cost / GST-rate / HSN / SKU changes from a Business Admin session.
   */
  business_admin: [
    'products.view', 'products.edit',
    'inventory.view', 'inventory.manage', 'inventory.adjust',
    'orders.view.all', 'orders.create', 'orders.approve', 'orders.assign', 'orders.cancel',
    'orders.dispatch', 'orders.deliver', 'orders.return.manage', 'returns.manage',
    'deliveries.view.all', 'deliveries.view.assigned', 'deliveries.execute', 'deliveries.assign',
    'collections.record', 'retailers.view', 'retailers.edit', 'retailers.manage_wallet',
    'notifications.broadcast', 'reports.view.all', 'dashboard.view', 'support.manage',
    // 0130: draft only. No 'products.publish', no 'pricing.manage' — approval
    // and price/GST/HSN/cost/SKU decisions are the owner's.
    'products.draft',
  ],
  /**
   * CHARTERED ACCOUNTANT — read-only, and nothing else.
   *
   * The CA holds exactly two permissions, both read-only. It has no product,
   * pricing, stock, order, invoice, user or payment permission, so every Server
   * Action guard refuses it; migration 0128's RESTRICTIVE policy refuses it at
   * the table layer as well; and migration 0129's report functions assert the
   * role themselves.
   */
  chartered_accountant: ['finance.reports.view', 'finance.reports.export'],
  staff: [
    // No 'products.create' / 'pricing.manage': creating a product or pack
    // sets its price, and price / GST / HSN / SKU / tiers / coupons / schemes
    // are Admin-only (migration 0052 enforces the same in RLS + triggers).
    // 'products.edit' covers operational fields only (see products-actions).
    'products.view', 'products.edit', 'master_data.manage',
    'inventory.view', 'inventory.manage', 'inventory.adjust',
    'orders.view.all', 'orders.create', 'orders.approve', 'orders.assign', 'orders.cancel', 'orders.dispatch',
    'orders.return.manage', 'returns.manage',
    'deliveries.view.assigned', 'deliveries.execute', 'deliveries.assign', 'collections.record',
    'retailers.view', 'reports.view.area', 'retailers.manage_wallet',
  ],
  salesman: [
    'products.view',
    'orders.view.own', 'orders.create', 'orders.deliver',
    'deliveries.view.assigned', 'deliveries.execute', 'collections.record',
    'retailers.view', 'reports.view.own', 'routes.manage.own', 'followups.manage.own',
  ],
  retailer: [
    'products.view',
    'orders.view.own', 'orders.create', 'orders.cancel', 'orders.return.request', 'returns.request',
    'reports.view.own',
  ],
};

/**
 * `products.view_cost` gates purchase cost and margin. It is deliberately NOT
 * held by staff or salesman even though staff can edit operational product
 * fields:
 * migration 0025 revokes `SELECT (cost_price)` from anon/authenticated at the
 * database level, so the admin-only cost accessors return NULL for them
 * anyway. The permission exists so the UI hides the column rather than
 * rendering an empty one.
 */
export function can(role: UserRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/**
 * The role's permission list, for surfaces that must REPORT capabilities
 * instead of checking one at a time (the mobile `/session` bootstrap sends it
 * so the Android app never keeps its own copy of the role matrix). Read-only
 * view of the same table every `can()` call uses — the server still re-checks
 * every operation, so a client that ignores or forges this list changes nothing.
 */
export function permissionsForRole(role: UserRole): Permission[] {
  return [...(ROLE_PERMISSIONS[role] ?? [])];
}

export function canAny(role: UserRole, permissions: Permission[]): boolean {
  return permissions.some((p) => can(role, p));
}

export function canAll(role: UserRole, permissions: Permission[]): boolean {
  return permissions.every((p) => can(role, p));
}

/**
 * Throws if the role lacks the permission — use in Server Actions as
 * a guard clause before mutating data, so an unauthorized attempt
 * fails loudly instead of silently no-op'ing.
 */
export function assertPermission(role: UserRole, permission: Permission): void {
  if (!can(role, permission)) {
    throw new Error(`Role "${role}" does not have permission "${permission}".`);
  }
}
