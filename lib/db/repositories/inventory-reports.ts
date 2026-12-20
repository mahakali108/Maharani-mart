/**
 * Inventory reporting on Neon.
 *
 * THE TWO SUPABASE VIEWS ARE REBUILT, NOT COPIED
 * ----------------------------------------------
 * The admin inventory screens read `inventory_product_totals` and
 * `inventory_expiry_report`. In Supabase those are views (migration 0017) whose
 * predicates end in `is_staff_or_above()`. Neon has no browser connection and no
 * RLS, so:
 *
 *   - the definitions were re-created as `business.inventory_product_totals` and
 *     `business.inventory_expiry_report` (neon/migrations/0010_…, same columns,
 *     same arithmetic), and
 *   - the staff predicate moved to the CALLER, which must hold
 *     `inventory.read` / `reports.read` (see lib/auth/business-identity.ts).
 *
 * These are not copied tables: data.mjs copies tables, and views are excluded
 * because their contents are derived from `inventory_stock`/`inventory_batches`.
 * Copying them would freeze a stale snapshot; querying them cannot.
 *
 * MONEY AND DATES
 *   `estimated_value` is numeric in PostgreSQL and comes back as a string over the
 *   wire. It is converted with `::float8` here only for display-safe aggregation —
 *   no rounding decision is made in JavaScript, and no tax is computed.
 */
import { clampLimit, decodeCursor, nextCursor, type PageCursor } from '@/lib/db/pagination';
import { pgArrayLiteral } from '@/lib/db/sql';
import type { Queryable } from '@/lib/db/types';

export type StockStatus = 'out_of_stock' | 'low_stock' | 'healthy';
export type ExpiryStatus = 'expired' | 'critical' | 'warning' | 'healthy';

export interface ProductTotalsRow {
  productId: string;
  productName: string;
  skuCode: string | null;
  quantityOnHand: number;
  reservedQuantity: number;
  availableQuantity: number;
  batchQuantity: number;
  estimatedValue: number;
  minStock: number;
  reorderLevel: number;
  maxStock: number | null;
  stockStatus: StockStatus;
  warehouseCount: number | null;
}

export interface ProductTotalsFilter {
  search?: string | null;
  status?: StockStatus | 'all' | null;
  limit?: number;
  offset?: number;
}

/**
 * Paged product totals.
 *
 * `search` is matched against product name and SKU with a bound parameter and a
 * `%` wildcard appended in SQL — the user's text is never concatenated into a
 * pattern, and `_`/`%` inside their input are escaped so a search for "50%" is a
 * literal search, not a wildcard.
 */
export async function productTotals(
  db: Queryable,
  filter: ProductTotalsFilter = {}
): Promise<{ rows: ProductTotalsRow[]; nextOffset: number | null }> {
  const limit = clampLimit(filter.limit ?? 25, 25);
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const search = filter.search && filter.search.trim()
    ? `%${filter.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`)}%`
    : null;
  const status = filter.status && filter.status !== 'all' ? filter.status : null;

  // Static SQL: the search pattern and the status are bound values, never text.
  const rows = await db.query<ProductTotalsRow>(
    `select t.product_id as "productId",
            t.product_name as "productName",
            t.sku_code as "skuCode",
            t.quantity_on_hand::int as "quantityOnHand",
            t.reserved_quantity::int as "reservedQuantity",
            t.available_quantity::int as "availableQuantity",
            t.batch_quantity::int as "batchQuantity",
            t.estimated_value::float8 as "estimatedValue",
            t.min_stock::int as "minStock",
            t.reorder_level::int as "reorderLevel",
            t.max_stock::int as "maxStock",
            t.stock_status as "stockStatus",
            t.warehouse_count::int as "warehouseCount"
       from business.inventory_product_totals t
      where ($1::text is null
              or t.product_name ilike $1 escape '\\'
              or t.sku_code ilike $1 escape '\\')
        and ($2::text is null or t.stock_status = $2)
      order by t.product_name
      limit $3 offset $4`,
    [search, status, limit + 1, offset]
  );

  const page = rows.slice(0, limit);
  return { rows: page, nextOffset: rows.length > limit ? offset + limit : null };
}

export interface ExpiryReportRow {
  batchId: string;
  productId: string;
  productName: string;
  skuCode: string | null;
  warehouseId: string;
  warehouseName: string;
  batchNumber: string;
  manufacturingDate: string | null;
  expiryDate: string | null;
  currentQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  estimatedValue: number;
  daysRemaining: number | null;
  expiryStatus: ExpiryStatus;
}

/**
 * Batches still holding stock, bucketed by urgency.
 *
 * The buckets come from `business.inventory_settings` (critical/warning days), so
 * changing the threshold changes the report without a deploy. `expired` and
 * `critical` are ordered first because those are the rows that cost money.
 */
export async function expiryReport(
  db: Queryable,
  options: { status?: ExpiryStatus | 'all' | null; limit?: number } = {}
): Promise<ExpiryReportRow[]> {
  const limit = clampLimit(options.limit ?? 50, 50);
  const status = options.status && options.status !== 'all' ? options.status : null;
  return db.query<ExpiryReportRow>(
    `select batch_id as "batchId", product_id as "productId", product_name as "productName",
            sku_code as "skuCode", warehouse_id as "warehouseId",
            warehouse_name as "warehouseName", batch_number as "batchNumber",
            manufacturing_date as "manufacturingDate", expiry_date as "expiryDate",
            current_quantity::int as "currentQuantity",
            reserved_quantity::int as "reservedQuantity",
            available_quantity::int as "availableQuantity",
            estimated_value::float8 as "estimatedValue",
            days_remaining::int as "daysRemaining",
            expiry_status as "expiryStatus"
       from business.inventory_expiry_report
      where ($1::text is null or expiry_status = $1)
      order by case expiry_status
                 when 'expired' then 0 when 'critical' then 1 when 'warning' then 2 else 3 end,
               expiry_date nulls last, batch_number
      limit $2`,
    [status, limit]
  );
}

// ---------------------------------------------------------------------------
// Movement ledger (keyset paginated)
// ---------------------------------------------------------------------------

export interface MovementRow {
  id: string;
  productId: string;
  productName: string;
  skuCode: string | null;
  warehouseId: string;
  warehouseName: string;
  movementType: string;
  direction: string;
  quantity: number;
  previousQuantity: number | null;
  newQuantity: number | null;
  reason: string | null;
  performedBy: string | null;
  createdAt: string;
}

export interface MovementPage {
  rows: MovementRow[];
  nextCursor: string | null;
}

/**
 * One page of the stock ledger, newest first.
 *
 * Keyset pagination on (created_at, id) — `stock_movements` is append-only, so an
 * OFFSET page would shift under concurrent receipts. The cursor is validated by
 * `decodeCursor` before it reaches SQL.
 */
export async function listMovements(
  db: Queryable,
  options: {
    productId?: string | null;
    warehouseId?: string | null;
    movementType?: string | null;
    cursor?: string | null;
    limit?: number;
  } = {}
): Promise<MovementPage> {
  const limit = clampLimit(options.limit ?? 25, 25);
  const cursor: PageCursor | null = decodeCursor(options.cursor);

  const rows = await db.query<MovementRow>(
    `select m.id, m.product_id as "productId", p.name as "productName", p.sku_code as "skuCode",
            m.warehouse_id as "warehouseId", w.name as "warehouseName",
            m.movement_type as "movementType", m.direction,
            m.quantity::int as quantity,
            m.previous_quantity::int as "previousQuantity",
            m.new_quantity::int as "newQuantity",
            m.reason, m.performed_by as "performedBy", m.created_at as "createdAt"
       from business.stock_movements m
       join business.products p on p.id = m.product_id
       join business.warehouses w on w.id = m.warehouse_id
      where ($1::uuid is null or m.product_id = $1::uuid)
        and ($2::uuid is null or m.warehouse_id = $2::uuid)
        and ($3::business.stock_movement_type is null or m.movement_type = $3::business.stock_movement_type)
        and ($4::timestamptz is null
              or (m.created_at, m.id) < ($4::timestamptz, $5::uuid))
      order by m.created_at desc, m.id desc
      limit $6`,
    [
      options.productId ?? null,
      options.warehouseId ?? null,
      options.movementType ?? null,
      cursor?.at ?? null,
      cursor?.id ?? null,
      limit + 1,
    ]
  );

  const page = rows.slice(0, limit);
  return {
    rows: page,
    nextCursor: rows.length > limit ? nextCursor(page, (row) => row.createdAt) : null,
  };
}

// ---------------------------------------------------------------------------
// Operational settings (single row)
// ---------------------------------------------------------------------------

export interface InventorySettings {
  expiryCriticalDays: number;
  expiryWarningDays: number;
  lowStockAlertCooldownHours: number;
  updatedBy: string | null;
  updatedAt: string;
}

export async function getInventorySettings(db: Queryable): Promise<InventorySettings> {
  const [row] = await db.query<InventorySettings>(
    `select expiry_critical_days as "expiryCriticalDays",
            expiry_warning_days as "expiryWarningDays",
            low_stock_alert_cooldown_hours as "lowStockAlertCooldownHours",
            updated_by as "updatedBy", updated_at as "updatedAt"
       from business.inventory_settings limit 1`
  );
  // The row is inserted by the migration; if it is missing the caller is told so
  // instead of being handed invented thresholds.
  if (!row) throw new Error('inventory_settings row is missing; run neon/migrations/0010');
  return row;
}

export interface UpdateInventorySettingsInput {
  expiryCriticalDays?: number;
  expiryWarningDays?: number;
  lowStockAlertCooldownHours?: number;
  updatedBy?: string | null;
}

/**
 * Updates the single settings row.
 *
 * The check constraint requires `expiry_warning_days >= expiry_critical_days`
 * and strictly positive values, so an inverted threshold is rejected by
 * PostgreSQL even if the caller skips the validation below.
 */
export async function updateInventorySettings(
  db: Queryable,
  input: UpdateInventorySettingsInput
): Promise<InventorySettings> {
  const current = await getInventorySettings(db);
  const critical = Math.trunc(input.expiryCriticalDays ?? current.expiryCriticalDays);
  const warning = Math.trunc(input.expiryWarningDays ?? current.expiryWarningDays);
  const cooldown = Math.trunc(
    input.lowStockAlertCooldownHours ?? current.lowStockAlertCooldownHours
  );
  if (critical <= 0 || warning < critical || cooldown <= 0) {
    throw new Error('inventory settings must be positive, and warning days must be at least critical days');
  }

  const [row] = await db.query<InventorySettings>(
    `update business.inventory_settings
        set expiry_critical_days = $1,
            expiry_warning_days = $2,
            low_stock_alert_cooldown_hours = $3,
            updated_by = $4::uuid
      returning expiry_critical_days as "expiryCriticalDays",
                expiry_warning_days as "expiryWarningDays",
                low_stock_alert_cooldown_hours as "lowStockAlertCooldownHours",
                updated_by as "updatedBy", updated_at as "updatedAt"`,
    [critical, warning, cooldown, input.updatedBy ?? null]
  );
  if (!row) throw new Error('inventory settings update returned no row');
  return row;
}

/**
 * Sellable quantity per product (on hand minus reserved), across warehouses.
 *
 * Used by low-stock alerting, which must decide from the SAME numbers the
 * dashboard shows. Products with no stock row are absent from the map; callers
 * treat a missing key as zero, exactly like `coalesce(sum(...), 0)` in the view.
 */
export async function availableByProduct(
  db: Queryable,
  productIds: readonly string[]
): Promise<Map<string, number>> {
  if (productIds.length === 0) return new Map();
  const rows = await db.query<{ productId: string; available: number }>(
    `select product_id as "productId",
            coalesce(sum(quantity) - sum(reserved_quantity), 0)::int as available
       from business.inventory_stock
      where product_id = any ($1::uuid[])
      group by product_id`,
    [pgArrayLiteral(productIds)]
  );
  return new Map(rows.map((row) => [row.productId, row.available]));
}

export interface AlertCandidate {
  id: string;
  name: string;
  reorderLevel: number;
}

/** Product names + reorder levels for a bounded set of ids (alerting input). */
export async function alertCandidates(
  db: Queryable,
  productIds: readonly string[]
): Promise<AlertCandidate[]> {
  if (productIds.length === 0) return [];
  return db.query<AlertCandidate>(
    `select id, name, reorder_level::int as "reorderLevel"
       from business.products
      where id = any ($1::uuid[])
      order by name`,
    [pgArrayLiteral(productIds)]
  );
}

/** How many warehouses currently hold a stock row (dashboard sub-label). */
export async function countStockWarehouses(db: Queryable): Promise<number> {
  const [row] = await db.query<{ count: number }>(
    `select count(distinct warehouse_id)::int as count from business.inventory_stock`
  );
  return row?.count ?? 0;
}

export interface ReferenceMovementRow {
  id: string;
  quantity: number;
  createdAt: string;
  productName: string | null;
  batchNumber: string | null;
}

/**
 * Ledger rows that point at one document (a GRN, a transfer, an order).
 *
 * `reference_type`/`reference_id` are the ledger's own links, so this is how the
 * UI explains "what did this receipt actually move" without scanning history.
 * Ordered by `seq` (insertion order), which is stable for one transaction.
 */
export async function movementsForReference(
  db: Queryable,
  reference: { type: string; id: string; limit?: number }
): Promise<ReferenceMovementRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(reference.limit ?? 200), 500));
  return db.query<ReferenceMovementRow>(
    `select m.id, m.quantity::int as quantity, m.created_at as "createdAt",
            p.name as "productName", b.batch_number as "batchNumber"
       from business.stock_movements m
       left join business.products p on p.id = m.product_id
       left join business.inventory_batches b on b.id = m.batch_id
      where m.reference_type = $1 and m.reference_id = $2::uuid
      order by m.seq
      limit $3`,
    [reference.type, reference.id, limit]
  );
}

// ---------------------------------------------------------------------------
// Low-stock page
// ---------------------------------------------------------------------------

/**
 * Products at or below their reorder level, worst first.
 *
 * The view computes `stock_status`; this read only filters it, so the page and the
 * alerting job can never disagree about what "low stock" means. Items that were
 * never stocked (no warehouse row and no reorder level) are excluded — a catalogue
 * item that has never been received is not "out of stock".
 */
export async function lowStockTotals(
  db: Queryable,
  options: { limit?: number } = {}
): Promise<ProductTotalsRow[]> {
  const limit = clampLimit(options.limit ?? 200, 200);
  return db.query<ProductTotalsRow>(
    `select t.product_id as "productId",
            t.product_name as "productName",
            t.sku_code as "skuCode",
            t.quantity_on_hand::int as "quantityOnHand",
            t.reserved_quantity::int as "reservedQuantity",
            t.available_quantity::int as "availableQuantity",
            t.batch_quantity::int as "batchQuantity",
            t.estimated_value::float8 as "estimatedValue",
            t.min_stock::int as "minStock",
            t.reorder_level::int as "reorderLevel",
            t.max_stock::int as "maxStock",
            t.stock_status as "stockStatus",
            t.warehouse_count::int as "warehouseCount"
       from business.inventory_product_totals t
      where t.stock_status in ('low_stock', 'out_of_stock')
        and (t.warehouse_count is not null or t.reorder_level > 0)
      order by t.available_quantity asc, t.product_name asc
      limit $1`,
    [limit]
  );
}

export interface TopProductRow {
  productId: string;
  qtySold: number;
  revenue: number;
}

/**
 * Units and revenue per product over the last 30 days.
 *
 * The Supabase original reads a nightly materialized view through an
 * admin-gated RPC because that view had no RLS. Neon has no browser access at
 * all, so this is computed live behind `requireInventoryReader()` — same
 * definition (non-cancelled orders, 30-day window, `qty_sold` descending) and
 * no stale snapshot to explain when the numbers look old.
 */
export async function topProducts30d(
  db: Queryable,
  options: { limit?: number } = {}
): Promise<TopProductRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 10), 100));
  return db.query<TopProductRow>(
    `select oi.product_id as "productId",
            sum(oi.quantity)::int as "qtySold",
            sum(oi.line_total)::float8 as "revenue"
       from business.order_items oi
       join business.orders o on o.id = oi.order_id
      where o.placed_at > now() - interval '30 days'
        and o.status <> 'cancelled'
      group by oi.product_id
      order by sum(oi.quantity) desc nulls last
      limit $1`,
    [limit]
  );
}

export interface ProductSummaryRow {
  id: string;
  name: string;
  skuCode: string | null;
}

/** Names for a bounded id list (fast-mover panel), one query. */
export async function productSummaries(
  db: Queryable,
  ids: readonly string[]
): Promise<ProductSummaryRow[]> {
  if (ids.length === 0) return [];
  return db.query<ProductSummaryRow>(
    `select id, name, sku_code as "skuCode"
       from business.products
      where id = any($1::uuid[])
      limit 500`,
    [pgArrayLiteral(ids.slice(0, 500))]
  );
}

// ---------------------------------------------------------------------------
// Batches page
// ---------------------------------------------------------------------------

export interface BatchInventoryRow {
  id: string;
  batchNumber: string;
  manufacturingDate: string | null;
  expiryDate: string | null;
  receivedQuantity: number;
  currentQuantity: number;
  reservedQuantity: number;
  damagedQuantity: number;
  expiredQuantity: number;
  unitCost: number | null;
  productId: string | null;
  productName: string | null;
  skuCode: string | null;
  warehouseId: string | null;
  warehouseName: string | null;
}

export interface BatchInventoryFilter {
  warehouse?: string | null;
  expiry?: 'expired' | 'critical' | 'warning' | null;
  search?: string | null;
  /** Day keys in India time (YYYY-MM-DD), supplied by the caller. */
  today: string;
  in7: string;
  in30: string;
  limit?: number;
  offset?: number;
}

/**
 * Batches that still hold stock, worst expiry first.
 *
 * OFFSET paging, not keyset: `expiry_date` is nullable, and NULL cannot be ordered
 * against "after this row" without inventing a sentinel. `id` breaks ties so two
 * batches can never appear on both sides of a page boundary.
 *
 * The product search is part of the SQL. The Supabase original filtered each page
 * in memory AFTER the database had chosen its window, which silently shrank pages.
 */
export async function listBatchInventory(
  db: Queryable,
  filter: BatchInventoryFilter
): Promise<{ rows: BatchInventoryRow[]; nextOffset: number | null }> {
  const limit = clampLimit(filter.limit ?? 25, 25);
  const offset = Math.max(0, Math.floor(filter.offset ?? 0));
  const search = filter.search && filter.search.trim()
    ? `%${filter.search.trim().replace(/[\\%_]/g, (match) => `\\${match}`)}%`
    : null;
  const warehouse = filter.warehouse || null;
  const expiry = filter.expiry ?? null;

  const rows = await db.query<BatchInventoryRow>(
    `select b.id,
            b.batch_number as "batchNumber",
            b.manufacturing_date::text as "manufacturingDate",
            b.expiry_date::text as "expiryDate",
            b.received_quantity::int as "receivedQuantity",
            b.current_quantity::int as "currentQuantity",
            b.reserved_quantity::int as "reservedQuantity",
            b.damaged_quantity::int as "damagedQuantity",
            b.expired_quantity::int as "expiredQuantity",
            b.unit_cost::float8 as "unitCost",
            p.id as "productId",
            p.name as "productName",
            p.sku_code as "skuCode",
            w.id as "warehouseId",
            w.name as "warehouseName"
       from business.inventory_batches b
       left join business.products p on p.id = b.product_id
       left join business.warehouses w on w.id = b.warehouse_id
      where b.current_quantity > 0
        and ($1::uuid is null or b.warehouse_id = $1::uuid)
        and ($2::text is null
             or ($2 = 'expired'  and b.expiry_date < $3::date)
             or ($2 = 'critical' and b.expiry_date >= $3::date and b.expiry_date <= $4::date)
             or ($2 = 'warning'  and b.expiry_date > $4::date and b.expiry_date <= $5::date))
        and ($6::text is null
             or b.batch_number ilike $6 escape '\\'
             or p.name ilike $6 escape '\\'
             or p.sku_code ilike $6 escape '\\')
      order by b.expiry_date asc nulls last, b.id asc
      limit $7 offset $8`,
    [warehouse, expiry, filter.today, filter.in7, filter.in30, search, limit + 1, offset]
  );

  const page = rows.slice(0, limit);
  return { rows: page, nextOffset: rows.length > limit ? offset + limit : null };
}
