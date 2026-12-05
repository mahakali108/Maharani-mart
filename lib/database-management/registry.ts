/**
 * Allowlisted table registry for /admin/database-management.
 *
 * This registry is the ONLY source of tables/columns the database
 * management surface can touch. There is no free-form SQL and no
 * client-supplied table name is ever interpolated into a query without
 * passing through this allowlist first.
 *
 * Protection levels:
 *  - 'protected': permanent deletion is ALWAYS refused server-side.
 *    Financial, legal, audit, security and compliance records live here.
 *    Use archive/correction workflows instead.
 *  - 'archive_only': no permanent deletion from this surface; records can
 *    be deactivated/archived and restored where a status column exists.
 *  - 'deletable': permanent deletion is allowed only through the
 *    preview → backup → typed-confirmation → audited-execution flow.
 */

import { createHash } from 'node:crypto';

export type ProtectionLevel = 'protected' | 'archive_only' | 'deletable';

export interface RelatedTable {
  table: string;
  /** Foreign-key column on the related table pointing at this table's id. */
  foreignKey: string;
  label: string;
}

export interface TableDefinition {
  table: string;
  label: string;
  category: string;
  description: string;
  protection: ProtectionLevel;
  /** Columns the search box may filter on (allowlist). */
  searchableColumns: string[];
  /** Column used for status filtering, when the table has one. */
  statusColumn?: string;
  /** Column used for date-range filtering. */
  dateColumn?: string;
  /** Boolean column used for archive (false) / restore (true). */
  archiveColumn?: string;
  /** Status value used for archive, when archiveColumn is a status enum. */
  archiveStatusValue?: string;
  /** Media reference columns whose storage files are affected by deletion. */
  mediaColumns?: string[];
  /** Columns redacted in browse/detail/export output (secrets, PII). */
  sensitiveColumns: string[];
  related: RelatedTable[];
  /** Why permanent deletion is refused (for protected/archive_only). */
  protectionReason?: string;
}

const REDACTED = ['password', 'password_hash', 'encrypted_password', 'token', 'otp', 'secret', 'api_key', 'service_role_key'];

export const TABLE_REGISTRY: TableDefinition[] = [
  {
    table: 'products',
    label: 'Products',
    category: 'Catalog',
    description: 'Product master records. Deleting a product cascades packs/images in the database; order history is preserved by foreign keys.',
    protection: 'deletable',
    searchableColumns: ['name', 'barcode', 'hsn_code'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    mediaColumns: [],
    sensitiveColumns: ['cost_price'],
    related: [
      { table: 'product_packs', foreignKey: 'product_id', label: 'Product packs' },
      { table: 'product_images', foreignKey: 'product_id', label: 'Product images' },
      { table: 'order_items', foreignKey: 'product_id', label: 'Order items (history)' },
      { table: 'inventory_stock', foreignKey: 'product_id', label: 'Inventory stock' },
    ],
  },
  {
    table: 'brands',
    label: 'Brands',
    category: 'Catalog',
    description: 'Brand master records with logo media.',
    protection: 'deletable',
    searchableColumns: ['name'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    mediaColumns: ['logo_url', 'cover_url'],
    sensitiveColumns: [],
    related: [{ table: 'products', foreignKey: 'brand_id', label: 'Products using this brand' }],
  },
  {
    table: 'categories',
    label: 'Categories',
    category: 'Catalog',
    description: 'Category master records (hierarchical).',
    protection: 'deletable',
    searchableColumns: ['name'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    mediaColumns: ['image_url'],
    sensitiveColumns: [],
    related: [
      { table: 'products', foreignKey: 'category_id', label: 'Products in this category' },
      { table: 'categories', foreignKey: 'parent_id', label: 'Subcategories' },
    ],
  },
  {
    table: 'banners',
    label: 'Banners',
    category: 'Content',
    description: 'Storefront banners with archive/restore lifecycle.',
    protection: 'deletable',
    searchableColumns: ['title', 'campaign_name'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    archiveColumn: 'status',
    archiveStatusValue: 'archived',
    mediaColumns: ['image_url', 'image_url_mobile', 'image_url_android', 'image_url_pwa'],
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'coupons',
    label: 'Coupons',
    category: 'Pricing & Schemes',
    description: 'Discount coupons. Used coupons carry redemption history.',
    protection: 'deletable',
    searchableColumns: ['code', 'title'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    sensitiveColumns: [],
    related: [{ table: 'coupon_redemptions', foreignKey: 'coupon_id', label: 'Redemptions' }],
  },
  {
    table: 'schemes',
    label: 'Schemes',
    category: 'Pricing & Schemes',
    description: 'Promotional schemes.',
    protection: 'deletable',
    searchableColumns: ['name'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'areas',
    label: 'Areas',
    category: 'Master Data',
    description: 'Delivery areas/districts.',
    protection: 'deletable',
    searchableColumns: ['name', 'district'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    sensitiveColumns: [],
    related: [{ table: 'retailers', foreignKey: 'area_id', label: 'Retailers in this area' }],
  },
  {
    table: 'warehouses',
    label: 'Warehouses',
    category: 'Master Data',
    description: 'Warehouse master records.',
    protection: 'deletable',
    searchableColumns: ['name', 'address'],
    statusColumn: 'is_active',
    dateColumn: 'created_at',
    archiveColumn: 'is_active',
    sensitiveColumns: [],
    related: [{ table: 'inventory_stock', foreignKey: 'warehouse_id', label: 'Stock in this warehouse' }],
  },
  {
    table: 'product_images',
    label: 'Product Images',
    category: 'Catalog',
    description: 'Gallery rows linking products to storage files.',
    protection: 'deletable',
    searchableColumns: ['image_url'],
    dateColumn: 'created_at',
    mediaColumns: ['image_url'],
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'notifications',
    label: 'In-app Notifications',
    category: 'Operations',
    description: 'Delivered in-app notifications. Safe to remove old entries; delivery history lives in notification_logs.',
    protection: 'deletable',
    searchableColumns: ['title', 'body'],
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'notification_logs',
    label: 'Notification Delivery Log',
    category: 'Operations',
    description: 'Outbound channel queue/delivery log (WhatsApp/SMS/push).',
    protection: 'deletable',
    searchableColumns: ['channel', 'status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: ['payload'],
    related: [],
  },
  {
    table: 'ai_audit_logs',
    label: 'AI Audit Logs',
    category: 'AI',
    description: 'AI request/tool metadata (no prompts or transcripts). Managed by the 14-day retention job; manual deletion here is bounded and audited.',
    protection: 'deletable',
    searchableColumns: ['tool_name', 'provider', 'model', 'error_code'],
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'visits',
    label: 'Salesman Visits',
    category: 'Field Operations',
    description: 'Salesman visit records.',
    protection: 'deletable',
    searchableColumns: ['status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'attendance',
    label: 'Attendance',
    category: 'Field Operations',
    description: 'Staff/salesman attendance records.',
    protection: 'deletable',
    searchableColumns: [],
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
  },
  {
    table: 'follow_ups',
    label: 'Follow-ups',
    category: 'Field Operations',
    description: 'Sales follow-up tasks.',
    protection: 'deletable',
    searchableColumns: ['status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
  },
  // --- Protected: financial / legal / security / compliance -----------------
  {
    table: 'orders',
    label: 'Orders',
    category: 'Financial',
    description: 'Customer orders and tax-invoice source records.',
    protection: 'protected',
    searchableColumns: ['order_number', 'status'],
    statusColumn: 'status',
    dateColumn: 'placed_at',
    sensitiveColumns: [],
    related: [
      { table: 'order_items', foreignKey: 'order_id', label: 'Order items' },
      { table: 'order_status_history', foreignKey: 'order_id', label: 'Status history' },
    ],
    protectionReason: 'Orders are financial and GST records. Permanent deletion is disabled; use status corrections and returns workflows instead.',
  },
  {
    table: 'order_items',
    label: 'Order Items',
    category: 'Financial',
    description: 'Line items of orders (invoice detail).',
    protection: 'protected',
    searchableColumns: [],
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Order items are invoice detail. Permanent deletion is disabled.',
  },
  {
    table: 'payment_collections',
    label: 'Payment Collections',
    category: 'Financial',
    description: 'Recorded customer payments/collections.',
    protection: 'protected',
    searchableColumns: ['status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Payments are financial records. Permanent deletion is disabled; use reversal/correction workflows.',
  },
  {
    table: 'retailer_wallet_ledger',
    label: 'Wallet Ledger',
    category: 'Financial',
    description: 'Retailer wallet transaction ledger.',
    protection: 'protected',
    searchableColumns: [],
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Wallet ledger entries are accounting records. Permanent deletion is disabled.',
  },
  {
    table: 'retailer_credit_accounts',
    label: 'Retailer Credit Accounts',
    category: 'Financial',
    description: 'Retailer credit account records.',
    protection: 'protected',
    searchableColumns: [],
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Credit accounts are financial records. Permanent deletion is disabled.',
  },
  {
    table: 'stock_movements',
    label: 'Stock Movements',
    category: 'Inventory Ledger',
    description: 'Inventory movement ledger (inward/outward/adjustments).',
    protection: 'protected',
    searchableColumns: ['movement_type', 'reason'],
    statusColumn: 'movement_type',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Stock movements are the inventory ledger. Permanent deletion is disabled; use compensating movements.',
  },
  {
    table: 'inventory_stock',
    label: 'Inventory Stock',
    category: 'Inventory Ledger',
    description: 'Current stock balances per product/warehouse.',
    protection: 'protected',
    searchableColumns: [],
    dateColumn: 'updated_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Stock balances are derived from the movement ledger. Adjust through inventory workflows, not deletion.',
  },
  {
    table: 'grns',
    label: 'Goods Receipt Notes (GRNs)',
    category: 'Purchases',
    description: 'Supplier purchase receipts.',
    protection: 'protected',
    searchableColumns: ['status', 'supplier_reference'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [{ table: 'grn_items', foreignKey: 'grn_id', label: 'GRN items' }],
    protectionReason: 'GRNs are purchase/tax records. Permanent deletion is disabled.',
  },
  {
    table: 'return_requests',
    label: 'Return Requests',
    category: 'Financial',
    description: 'Customer return records.',
    protection: 'protected',
    searchableColumns: ['status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [],
    protectionReason: 'Returns affect financial records. Permanent deletion is disabled.',
  },
  {
    table: 'audit_logs',
    label: 'Audit Logs',
    category: 'Security',
    description: 'Append-only business audit trail.',
    protection: 'protected',
    searchableColumns: ['table_name', 'action'],
    statusColumn: 'action',
    dateColumn: 'created_at',
    sensitiveColumns: ['old_data', 'new_data'],
    related: [],
    protectionReason: 'Audit logs are compliance evidence. Permanent deletion is disabled.',
  },
  {
    table: 'super_admin_audit_logs',
    label: 'Super Admin Audit Logs',
    category: 'Security',
    description: 'Append-only Super Admin action trail.',
    protection: 'protected',
    searchableColumns: ['action'],
    statusColumn: 'action',
    dateColumn: 'created_at',
    sensitiveColumns: ['before_data', 'after_data'],
    related: [],
    protectionReason: 'Super Admin audit logs are security evidence. Permanent deletion is disabled.',
  },
  {
    table: 'profiles',
    label: 'User Profiles',
    category: 'Security',
    description: 'Application user accounts and roles.',
    protection: 'protected',
    searchableColumns: ['full_name', 'phone', 'role'],
    statusColumn: 'role',
    dateColumn: 'created_at',
    sensitiveColumns: ['phone'],
    related: [{ table: 'retailers', foreignKey: 'id', label: 'Retailer record' }],
    protectionReason: 'Profiles are authentication/security records. Deactivate accounts via Team management instead of deleting.',
  },
  {
    table: 'retailers',
    label: 'Retailers',
    category: 'Financial',
    description: 'Retailer business accounts with credit and GST details.',
    protection: 'protected',
    searchableColumns: ['shop_name', 'gstin', 'status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: ['gstin', 'phone'],
    related: [{ table: 'orders', foreignKey: 'retailer_id', label: 'Orders' }],
    protectionReason: 'Retailers carry financial, credit and GST records. Suspend/deactivate instead of deleting.',
  },
  {
    table: 'retailer_documents',
    label: 'Retailer Documents',
    category: 'Compliance',
    description: 'KYC/compliance documents uploaded by retailers.',
    protection: 'protected',
    searchableColumns: ['doc_type'],
    dateColumn: 'created_at',
    mediaColumns: ['file_url'],
    sensitiveColumns: ['file_url'],
    related: [],
    protectionReason: 'Compliance documents must be preserved for the retention period. Permanent deletion is disabled.',
  },
  {
    table: 'platform_settings',
    label: 'Platform Settings',
    category: 'Configuration',
    description: 'Owner-configured platform settings (business profile, compliance, alerts).',
    protection: 'protected',
    searchableColumns: ['key'],
    dateColumn: 'updated_at',
    sensitiveColumns: ['value'],
    related: [],
    protectionReason: 'Platform settings drive legal/compliance rendering. Edit via Control Center, never delete here.',
  },
  {
    table: 'support_tickets',
    label: 'Support Tickets',
    category: 'Operations',
    description: 'Customer support tickets and history.',
    protection: 'archive_only',
    searchableColumns: ['ticket_number', 'status'],
    statusColumn: 'status',
    dateColumn: 'created_at',
    sensitiveColumns: [],
    related: [{ table: 'support_ticket_messages', foreignKey: 'ticket_id', label: 'Ticket messages' }],
    protectionReason: 'Support history is retained for dispute resolution. Close tickets instead of deleting them.',
  },
];

export const REGISTRY_BY_TABLE = new Map(TABLE_REGISTRY.map((t) => [t.table, t]));

export function getTableDefinition(table: string): TableDefinition | null {
  return REGISTRY_BY_TABLE.get(table) ?? null;
}

export function canPermanentlyDelete(def: TableDefinition): boolean {
  return def.protection === 'deletable';
}

/** Redact sensitive columns from a row before it leaves the server. */
export function redactRow(def: TableDefinition, row: Record<string, unknown>): Record<string, unknown> {
  const sensitive = new Set([...def.sensitiveColumns, ...REDACTED]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    const lower = key.toLowerCase();
    if (sensitive.has(lower) || REDACTED.some((s) => lower.includes(s))) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** Escape a CSV cell (RFC 4180). */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function rowsToCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]!);
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvCell(row[h])).join(','));
  }
  return lines.join('\n');
}

/**
 * SHA-256 checksum (first 16 hex chars) for backup verification.
 *
 * This module is server/test-only (imported by the database-management server
 * actions, the server page and the tests — never by a client component), so
 * node:crypto is safe here. A client import would fail the build loudly,
 * which is the intent.
 */
export function checksum(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);
}

export const MAX_BROWSE_PAGE_SIZE = 50;
export const MAX_EXPORT_ROWS = 1000;
export const MAX_BULK_DELETE_IDS = 100;
export const MAX_CRITERIA_DELETE_ROWS = 500;
