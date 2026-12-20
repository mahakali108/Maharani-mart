import 'server-only';

import { redirect } from 'next/navigation';

import { businessDataBackend } from '@/lib/business/backend';
import { BusinessAccessError, requireBusinessPermission } from '@/lib/auth/business-identity';
import { db } from '@/lib/db/client';
import {
  countStockWarehouses,
  expiryReport,
  getInventorySettings,
  listBatchInventory,
  listMovements,
  lowStockTotals,
  movementsForReference,
  productSummaries,
  productTotals,
  topProducts30d,
  type ExpiryReportRow,
} from '@/lib/db/repositories/inventory-reports';
import { getGrn, listGrnItems, listGrns } from '@/lib/db/repositories/grns';
import { listActiveProductOptions } from '@/lib/db/repositories/products';
import { listBatchOptions, listTransferDetails } from '@/lib/db/repositories/transfers';
import { listActiveWarehouses, resolveActiveWarehouse } from '@/lib/db/repositories/warehouses';
import {
  applyCursor,
  applyKeysetOrder,
  cursorOffset,
  keysetCursorFor,
  offsetCursorFor,
  toListBatch,
  toOffsetBatch,
} from '@/lib/infinite-scroll/keyset';
import type { ListCursor } from '@/lib/infinite-scroll/cursor';
import { indiaAddDaysToKey, indiaDayEndIso, indiaDayStartIso, indiaTodayDateKey } from '@/lib/datetime/india';
import { pgArrayLiteral } from '@/lib/db/sql';
import { createClient } from '@/lib/supabase/server';
import type { ExpiryReportViewRow, InventorySettingsRow } from '@/types/inventory.types';

/**
 * Inventory page loaders — ONE read shape per page, TWO possible sources.
 *
 * WHY LOADERS INSTEAD OF QUERYING IN THE PAGE
 *   The page renders a fixed shape (`types/inventory.types.ts`). Keeping the query
 *   behind a loader means the port is a change of SOURCE, not of markup: the JSX,
 *   filters and numbers stay identical, so a regression would show up as different
 *   DATA, not as a different page.
 *
 * AUTHORIZATION IS PART OF THE LOADER
 *   The Neon path starts with `requireBusinessPermission('inventory.read')`, which
 *   verifies the Supabase session and then reads the role from `identity.accounts`
 *   in Neon. A denial redirects to /unauthorized — the same outcome as
 *   `requirePagePermission`. The Supabase path keeps whatever guard the page
 *   already applies; the loader never widens access.
 *
 * NO HIDDEN FALLBACK
 *   `businessDataBackend()` is read once, and the branch is explicit. There is no
 *   `try Neon, catch Supabase`: a failure on the chosen backend surfaces as a page
 *   error instead of silently reading a different database that may be stale.
 */

/** Converts a Neon expiry row to the view shape the page already renders. */
function toExpiryViewRow(row: ExpiryReportRow): ExpiryReportViewRow {
  return {
    batch_id: row.batchId,
    product_id: row.productId,
    product_name: row.productName,
    sku_code: row.skuCode ?? '',
    warehouse_id: row.warehouseId,
    warehouse_name: row.warehouseName,
    batch_number: row.batchNumber,
    manufacturing_date: row.manufacturingDate,
    expiry_date: row.expiryDate,
    current_quantity: row.currentQuantity,
    reserved_quantity: row.reservedQuantity,
    available_quantity: row.availableQuantity,
    estimated_value: row.estimatedValue,
    days_remaining: row.daysRemaining,
    expiry_status: row.expiryStatus,
  };
}

export interface ExpiryPageData {
  rows: ExpiryReportViewRow[];
  settings: InventorySettingsRow;
  warehouses: { id: string; name: string }[];
}

/** Row used when the settings row cannot be read — same fallback the page had. */
const DEFAULT_SETTINGS: InventorySettingsRow = {
  id: true,
  expiry_critical_days: 7,
  expiry_warning_days: 30,
  low_stock_alert_cooldown_hours: 24,
  updated_by: null,
  updated_at: new Date(0).toISOString(),
};

/** The Neon warehouse resolution, in the shape the page already consumes. */
async function resolveNeonWarehouse(queryable: typeof db) {
  return resolveActiveWarehouse(queryable);
}

/** The Supabase resolution, imported lazily so the Neon path never loads it. */
async function resolveLegacyWarehouse(
  supabase: Awaited<ReturnType<typeof createClient>>
): Promise<{ ok: true; warehouse: { name: string } } | { ok: false; message: string }> {
  const { resolveActiveWarehouse: resolveLegacy } = await import('@/lib/warehouse/resolver');
  const resolved = await resolveLegacy(supabase);
  if (resolved.ok) return { ok: true, warehouse: { name: resolved.warehouse.name } };
  return { ok: false, message: resolved.message ?? 'Warehouse configuration error.' };
}

async function requireInventoryReader(): Promise<void> {
  try {
    await requireBusinessPermission('inventory.read');
  } catch (error) {
    if (error instanceof BusinessAccessError) redirect('/unauthorized');
    throw error;
  }
}

/** Everything `app/admin/inventory/expiry` renders. */
export async function loadExpiryPageData(): Promise<ExpiryPageData> {
  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const [rows, settings, warehouses] = await Promise.all([
      expiryReport(db, { limit: 100 }),
      getInventorySettings(db),
      listActiveWarehouses(db),
    ]);
    return {
      rows: rows.map(toExpiryViewRow),
      settings: {
        id: true,
        expiry_critical_days: settings.expiryCriticalDays,
        expiry_warning_days: settings.expiryWarningDays,
        low_stock_alert_cooldown_hours: settings.lowStockAlertCooldownHours,
        updated_by: settings.updatedBy,
        updated_at: settings.updatedAt,
      },
      warehouses: warehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name })),
    };
  }

  const supabase = await createClient();
  const [{ data: expiryData }, { data: settingsData }, { data: warehouseData }] = await Promise.all([
    supabase.from('inventory_expiry_report').select('*').order('expiry_date', { ascending: true, nullsFirst: false }),
    supabase.from('inventory_settings').select('*').maybeSingle(),
    supabase.from('warehouses').select('id, name').eq('is_active', true).order('name'),
  ]);

  return {
    rows: (expiryData ?? []) as unknown as ExpiryReportViewRow[],
    settings: (settingsData ?? DEFAULT_SETTINGS) as unknown as InventorySettingsRow,
    warehouses: (warehouseData ?? []) as { id: string; name: string }[],
  };
}

export interface TransferPageBatchOption {
  id: string;
  batch_number: string;
  product_name: string;
  warehouse_id: string;
  available: number;
  expiry_date: string | null;
}

export interface TransferPageRow {
  id: string;
  transfer_number: string;
  status: string;
  notes: string | null;
  created_at: string;
  completed_at: string | null;
  cancelled_at: string | null;
  source: { name: string } | null;
  destination: { name: string } | null;
  stock_transfer_items: {
    id: string;
    quantity: number;
    inventory_batches: { batch_number: string; products: { name: string } | null } | null;
  }[];
}

export interface TransfersPageData {
  transfers: TransferPageRow[];
  warehouses: { id: string; name: string }[];
  batches: TransferPageBatchOption[];
}

/** Everything `app/admin/inventory/transfers` renders. */
export async function loadTransfersPageData(): Promise<TransfersPageData> {
  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const [transfers, warehouses, batches] = await Promise.all([
      listTransferDetails(db, { limit: 50 }),
      listActiveWarehouses(db),
      listBatchOptions(db),
    ]);
    return {
      transfers: transfers.map((transfer) => ({
        id: transfer.id,
        transfer_number: transfer.transferNumber,
        status: transfer.status,
        notes: transfer.notes,
        created_at: transfer.createdAt,
        completed_at: transfer.completedAt,
        cancelled_at: transfer.cancelledAt,
        source: transfer.sourceName ? { name: transfer.sourceName } : null,
        destination: transfer.destinationName ? { name: transfer.destinationName } : null,
        stock_transfer_items: transfer.items.map((item) => ({
          id: item.id,
          quantity: item.quantity,
          inventory_batches: item.batchNumber
            ? {
                batch_number: item.batchNumber,
                products: item.productName ? { name: item.productName } : null,
              }
            : null,
        })),
      })),
      warehouses: warehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name })),
      batches: batches.map((batch) => ({
        id: batch.id,
        batch_number: batch.batchNumber,
        product_name: batch.productName ?? 'Unknown product',
        warehouse_id: batch.warehouseId,
        available: batch.available,
        expiry_date: batch.expiryDate,
      })),
    };
  }

  const supabase = await createClient();
  const [{ data: transferData }, { data: warehouseData }, { data: batchData }] = await Promise.all([
    supabase
      .from('stock_transfers')
      .select(
        '*, source:warehouses!stock_transfers_source_warehouse_id_fkey ( name ), destination:warehouses!stock_transfers_destination_warehouse_id_fkey ( name ), stock_transfer_items ( id, quantity, inventory_batches ( batch_number, products ( name ) ) )'
      )
      .order('created_at', { ascending: false })
      .limit(50),
    supabase.from('warehouses').select('id, name').eq('is_active', true).order('name'),
    supabase
      .from('inventory_batches')
      .select('id, batch_number, warehouse_id, expiry_date, current_quantity, reserved_quantity, products ( name )')
      .gt('current_quantity', 0)
      .order('batch_number'),
  ]);

  const batches = ((batchData ?? []) as unknown as {
    id: string;
    batch_number: string;
    warehouse_id: string;
    expiry_date: string | null;
    current_quantity: number;
    reserved_quantity: number;
    products: { name: string } | null;
  }[]).map<TransferPageBatchOption>((batch) => ({
    id: batch.id,
    batch_number: batch.batch_number,
    product_name: batch.products?.name ?? 'Unknown product',
    warehouse_id: batch.warehouse_id,
    available: batch.current_quantity - batch.reserved_quantity,
    expiry_date: batch.expiry_date,
  }));

  return {
    transfers: (transferData ?? []) as unknown as TransferPageRow[],
    warehouses: (warehouseData ?? []) as { id: string; name: string }[],
    batches,
  };
}

// ---------------------------------------------------------------------------
// Inventory dashboard
// ---------------------------------------------------------------------------

export interface DashboardTotalsRow {
  product_id: string;
  product_name: string;
  quantity_on_hand: number;
  estimated_value: number;
  stock_status: string;
  warehouse_count: number | null;
}

export interface DashboardMovementRow {
  id: string;
  movement_type: string;
  quantity: number;
  direction: string | null;
  created_at: string;
  products: { name: string } | null;
  warehouses: { name: string } | null;
}

export interface DashboardGrnRow {
  id: string;
  grn_number: string;
  status: string;
  created_at: string;
  warehouses: { name: string } | null;
}

export interface InventoryDashboardData {
  totals: DashboardTotalsRow[];
  expiry: ExpiryReportViewRow[];
  movements: DashboardMovementRow[];
  grns: DashboardGrnRow[];
  products: { id: string; name: string }[];
  warehouse: { name: string } | null;
  warehouseError: string | null;
  warehousesWithStock: number;
}

/** Everything `app/admin/inventory/page.tsx` renders. */
export async function loadInventoryDashboardData(): Promise<InventoryDashboardData> {
  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const [totals, expiry, movements, grns, products, resolvedWarehouse, warehousesWithStock] =
      await Promise.all([
        productTotals(db, { limit: 100 }),
        expiryReport(db, { limit: 100 }),
        listMovements(db, { limit: 10 }),
        listGrns(db, { limit: 5 }),
        listActiveProductOptions(db),
        resolveNeonWarehouse(db),
        countStockWarehouses(db),
      ]);

    return {
      totals: totals.rows.map((row) => ({
        product_id: row.productId,
        product_name: row.productName,
        quantity_on_hand: row.quantityOnHand,
        estimated_value: row.estimatedValue,
        stock_status: row.stockStatus,
        warehouse_count: row.warehouseCount,
      })),
      expiry: expiry.map(toExpiryViewRow),
      movements: movements.rows.map((row) => ({
        id: row.id,
        movement_type: row.movementType,
        quantity: row.quantity,
        direction: row.direction,
        created_at: row.createdAt,
        products: { name: row.productName },
        warehouses: { name: row.warehouseName },
      })),
      grns: grns.map((grn) => ({
        id: grn.id,
        grn_number: grn.grnNumber,
        status: grn.status,
        created_at: grn.createdAt,
        warehouses: grn.warehouseName ? { name: grn.warehouseName } : null,
      })),
      products: products.map((product) => ({ id: product.id, name: product.name })),
      warehouse: resolvedWarehouse.ok ? { name: resolvedWarehouse.warehouse.name } : null,
      warehouseError: resolvedWarehouse.ok ? null : resolvedWarehouse.error,
      warehousesWithStock,
    };
  }

  const supabase = await createClient();
  const [totalsData, expiryData, movementData, grnData, productData, warehouseCount] =
    await Promise.all([
      supabase.from('inventory_product_totals').select('*'),
      supabase.from('inventory_expiry_report').select('*'),
      supabase
        .from('stock_movements')
        .select('id, movement_type, quantity, direction, created_at, products ( name ), warehouses ( name )')
        .order('seq', { ascending: false })
        .limit(10),
      supabase
        .from('grns')
        .select('id, grn_number, status, created_at, warehouses ( name )')
        .order('created_at', { ascending: false })
        .limit(5),
      supabase.from('products').select('id, name').eq('is_active', true).order('name'),
      supabase.from('inventory_stock').select('warehouse_id'),
    ]);
  // Resolution keeps its own await: it fails closed with a message the page shows
  // next to the adjustment form, so it must not be swallowed by Promise.all.
  const warehouseResolution = await resolveLegacyWarehouse(supabase);

  const warehouseRows = (warehouseCount.data ?? []) as { warehouse_id: string }[];
  return {
    totals: (totalsData.data ?? []) as unknown as DashboardTotalsRow[],
    expiry: (expiryData.data ?? []) as unknown as ExpiryReportViewRow[],
    movements: (movementData.data ?? []) as unknown as DashboardMovementRow[],
    grns: (grnData.data ?? []) as unknown as DashboardGrnRow[],
    products: (productData.data ?? []) as { id: string; name: string }[],
    warehouse: warehouseResolution.ok ? { name: warehouseResolution.warehouse.name } : null,
    warehouseError: warehouseResolution.ok ? null : warehouseResolution.message,
    warehousesWithStock: new Set(warehouseRows.map((row) => row.warehouse_id)).size,
  };
}

// ---------------------------------------------------------------------------
// Stock movement ledger (keyset on `seq`)
// ---------------------------------------------------------------------------

export interface MovementFilters {
  warehouse: string;
  type: string;
  q: string;
  from: string;
  to: string;
}

export interface MovementListRow {
  id: string;
  movement_type: string;
  quantity: number;
  direction: string | null;
  reason: string | null;
  reference_type: string | null;
  previous_quantity: number | null;
  new_quantity: number | null;
  created_at: string;
  seq: number;
  products: { name: string; sku_code: string } | null;
  warehouses: { name: string } | null;
  inventory_batches: { batch_number: string } | null;
  profiles: { full_name: string } | null;
}

export interface MovementBatchResult {
  items: MovementListRow[];
  nextCursor: string | null;
}

/** Rows per batch — mirrors the page's PAGE_SIZE. */
const MOVEMENT_PAGE_SIZE = 30;

/**
 * One page of the stock ledger.
 *
 * `seq` is a `bigint generated always as identity`, so "rows with a smaller seq"
 * is exact, unique and index-only — a movement written while the user scrolls
 * cannot shift or repeat rows already on screen. The cursor is decoded by the
 * shared helper and bound as a NUMBER parameter, never concatenated.
 */
export async function loadMovementBatch(
  filters: MovementFilters,
  cursor: ListCursor | null
): Promise<MovementBatchResult> {
  if (businessDataBackend() === 'neon') {
    // Reading the ledger is an inventory read; authorize before the query.
    await requireInventoryReader();
    const seqCursor =
      cursor && cursor.k === 'keyset' && typeof cursor.v[0] === 'number' ? cursor.v[0] : null;
    const fromIso = filters.from ? indiaDayStartIso(filters.from) : null;
    const toIso = filters.to ? indiaDayEndIso(filters.to) : null;
    const search = filters.q ? `%${filters.q}%` : null;

    const rows = await db.query<{
      id: string;
      movement_type: string;
      quantity: number;
      direction: string | null;
      reason: string | null;
      reference_type: string | null;
      previous_quantity: number | null;
      new_quantity: number | null;
      created_at: string;
      seq: string | number;
      product_name: string | null;
      sku_code: string | null;
      warehouse_name: string | null;
      batch_number: string | null;
      full_name: string | null;
    }>(
      `select m.id, m.movement_type, m.quantity::int as quantity, m.direction, m.reason,
              m.reference_type, m.previous_quantity::int as "previous_quantity",
              m.new_quantity::int as "new_quantity", m.created_at, m.seq::text as seq,
              p.name as product_name, p.sku_code,
              w.name as warehouse_name, b.batch_number, a.full_name
         from business.stock_movements m
         left join business.products p on p.id = m.product_id
         left join business.warehouses w on w.id = m.warehouse_id
         left join business.inventory_batches b on b.id = m.batch_id
         left join identity.accounts a on a.user_id = m.performed_by
        where ($1::uuid is null or m.warehouse_id = $1::uuid)
          and ($2::business.stock_movement_type is null or m.movement_type = $2::business.stock_movement_type)
          and ($3::timestamptz is null or m.created_at >= $3::timestamptz)
          and ($4::timestamptz is null or m.created_at <= $4::timestamptz)
          and ($5::text is null or p.name ilike $5 or p.sku_code ilike $5)
          and ($6::bigint is null or m.seq < $6::bigint)
        order by m.seq desc
        limit $7`,
      [
        filters.warehouse || null,
        filters.type || null,
        fromIso,
        toIso,
        search,
        seqCursor,
        MOVEMENT_PAGE_SIZE + 1,
      ]
    );

    const items: MovementListRow[] = rows.slice(0, MOVEMENT_PAGE_SIZE).map((row) => ({
      id: row.id,
      movement_type: row.movement_type,
      quantity: row.quantity,
      direction: row.direction,
      reason: row.reason,
      reference_type: row.reference_type,
      previous_quantity: row.previous_quantity,
      new_quantity: row.new_quantity,
      created_at: new Date(row.created_at).toISOString(),
      seq: Number(row.seq),
      products: row.product_name ? { name: row.product_name, sku_code: row.sku_code ?? '' } : null,
      warehouses: row.warehouse_name ? { name: row.warehouse_name } : null,
      inventory_batches: row.batch_number ? { batch_number: row.batch_number } : null,
      profiles: row.full_name ? { full_name: row.full_name } : null,
    }));

    return {
      items,
      nextCursor:
        rows.length > MOVEMENT_PAGE_SIZE && items.length > 0
          ? keysetCursorFor(items[items.length - 1]!, [{ column: 'seq', ascending: false }])
          : null,
    };
  }

  const supabase = await createClient();
  let query = supabase
    .from('stock_movements')
    .select(
      'id, movement_type, quantity, direction, reason, reference_type, previous_quantity, new_quantity, created_at, seq, products ( name, sku_code ), warehouses ( name ), inventory_batches ( batch_number ), profiles ( full_name )'
    );
  if (filters.warehouse) query = query.eq('warehouse_id', filters.warehouse);
  if (filters.type) query = query.eq('movement_type', filters.type);
  if (filters.from) query = query.gte('created_at', indiaDayStartIso(filters.from)!);
  if (filters.to) query = query.lte('created_at', indiaDayEndIso(filters.to)!);

  let productIds: string[] | null = null;
  if (filters.q) {
    const { data: matches } = await supabase
      .from('products')
      .select('id')
      .or(`name.ilike.%${filters.q}%,sku_code.ilike.%${filters.q}%`)
      .limit(500);
    productIds = ((matches ?? []) as { id: string }[]).map((row) => row.id);
    if (productIds.length === 0) productIds = ['00000000-0000-0000-0000-000000000000'];
  }
  if (productIds) query = query.in('product_id', productIds);

  const order = [{ column: 'seq', ascending: false }];
  const { data } = await applyCursor(applyKeysetOrder(query, order), cursor, order, MOVEMENT_PAGE_SIZE);
  const rows = (data ?? []) as unknown as MovementListRow[];
  return toListBatch(rows, MOVEMENT_PAGE_SIZE, (row) => keysetCursorFor(row, order));
}

/** Warehouse filter options for the ledger page. */
export async function loadWarehouseOptions(): Promise<{ id: string; name: string }[]> {
  if (businessDataBackend() === 'neon') {
    const warehouses = await listActiveWarehouses(db);
    return warehouses.map((warehouse) => ({ id: warehouse.id, name: warehouse.name }));
  }
  const supabase = await createClient();
  const { data } = await supabase.from('warehouses').select('id, name').order('name');
  return (data ?? []) as { id: string; name: string }[];
}

// ---------------------------------------------------------------------------
// GRN list (keyset on created_at, id)
// ---------------------------------------------------------------------------

export interface GrnListRow {
  id: string;
  grn_number: string;
  warehouse_id: string;
  status: string;
  supplier_reference: string | null;
  invoice_reference: string | null;
  notes: string | null;
  created_by: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  warehouses: { name: string } | null;
}

export interface GrnBatchResult {
  items: GrnListRow[];
  nextCursor: string | null;
  itemCounts: Map<string, number>;
}

const GRN_PAGE_SIZE = 25;
const GRN_ORDER = [
  { column: 'created_at', ascending: false },
  { column: 'id', ascending: false },
];

/**
 * One page of GRNs, with line counts for the rows in THAT page only.
 *
 * The pre-port page fetched every `grn_items` row in the database on each request;
 * the count is now a grouped query restricted to the page's ids, so the cost is
 * proportional to the page rather than to history.
 */
export async function loadGrnBatch(
  status: string,
  cursor: ListCursor | null
): Promise<GrnBatchResult> {
  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const keyset = cursor && cursor.k === 'keyset' ? cursor.v : null;
    const at = keyset && typeof keyset[0] === 'string' ? keyset[0] : null;
    const id = keyset && typeof keyset[1] === 'string' ? keyset[1] : null;

    const rows = await db.query<{
      id: string;
      grn_number: string;
      warehouse_id: string;
      status: string;
      supplier_reference: string | null;
      invoice_reference: string | null;
      notes: string | null;
      created_by: string | null;
      confirmed_by: string | null;
      confirmed_at: string | null;
      cancelled_by: string | null;
      cancelled_at: string | null;
      cancellation_reason: string | null;
      created_at: string;
      updated_at: string;
      warehouse_name: string | null;
    }>(
      `select g.id, g.grn_number, g.warehouse_id, g.status, g.supplier_reference,
              g.invoice_reference, g.notes, g.created_by, g.confirmed_by, g.confirmed_at,
              g.cancelled_by, g.cancelled_at, g.cancellation_reason, g.created_at, g.updated_at,
              w.name as warehouse_name
         from business.grns g
         left join business.warehouses w on w.id = g.warehouse_id
        where ($1::business.grn_status is null or g.status = $1::business.grn_status)
          and ($2::timestamptz is null
               or (g.created_at, g.id) < ($2::timestamptz, $3::uuid))
        order by g.created_at desc, g.id desc
        limit $4`,
      [status || null, at, id, GRN_PAGE_SIZE + 1]
    );

    const items = rows.slice(0, GRN_PAGE_SIZE).map<GrnListRow>((row) => ({
      id: row.id,
      grn_number: row.grn_number,
      warehouse_id: row.warehouse_id,
      status: row.status,
      supplier_reference: row.supplier_reference,
      invoice_reference: row.invoice_reference,
      notes: row.notes,
      created_by: row.created_by,
      confirmed_by: row.confirmed_by,
      confirmed_at: row.confirmed_at,
      cancelled_by: row.cancelled_by,
      cancelled_at: row.cancelled_at,
      cancellation_reason: row.cancellation_reason,
      created_at: new Date(row.created_at).toISOString(),
      updated_at: new Date(row.updated_at).toISOString(),
      warehouses: row.warehouse_name ? { name: row.warehouse_name } : null,
    }));

    const itemCounts = new Map<string, number>();
    if (items.length > 0) {
      const counts = await db.query<{ grnId: string; count: number }>(
        `select grn_id as "grnId", count(*)::int as count
           from business.grn_items
          where grn_id = any ($1::uuid[])
          group by grn_id`,
        [pgArrayLiteral(items.map((item) => item.id))]
      );
      for (const row of counts) itemCounts.set(row.grnId, row.count);
    }

    return {
      items,
      nextCursor:
        rows.length > GRN_PAGE_SIZE && items.length > 0
          ? keysetCursorFor(items[items.length - 1]!, GRN_ORDER)
          : null,
      itemCounts,
    };
  }

  const supabase = await createClient();
  let query = supabase.from('grns').select('*, warehouses ( name )');
  if (status) query = query.eq('status', status);

  const { data } = await applyCursor(applyKeysetOrder(query, GRN_ORDER), cursor, GRN_ORDER, GRN_PAGE_SIZE);
  const batch = toListBatch((data ?? []) as unknown as GrnListRow[], GRN_PAGE_SIZE, (row) =>
    keysetCursorFor(row, GRN_ORDER)
  );

  const itemCounts = new Map<string, number>();
  if (batch.items.length > 0) {
    const { data: itemData } = await supabase
      .from('grn_items')
      .select('grn_id')
      .in('grn_id', batch.items.map((grn) => grn.id));
    for (const item of (itemData ?? []) as { grn_id: string }[]) {
      itemCounts.set(item.grn_id, (itemCounts.get(item.grn_id) ?? 0) + 1);
    }
  }

  return { items: batch.items, nextCursor: batch.nextCursor, itemCounts };
}

// ---------------------------------------------------------------------------
// GRN detail
// ---------------------------------------------------------------------------

export interface GrnDetailData {
  grn: (GrnListRow & { ids: { id: string } }) | null;
  items: {
    id: string;
    product_id: string;
    batch_number: string | null;
    manufacturing_date: string | null;
    expiry_date: string | null;
    received_quantity: number;
    unit_cost: number | null;
    batch_id: string | null;
    products: { name: string; sku_code: string } | null;
  }[];
  movements: { id: string; quantity: number; created_at: string; products: { name: string } | null; inventory_batches: { batch_number: string } | null }[];
}

/**
 * One GRN with its lines and the ledger rows it produced.
 *
 * Returns `null` when the GRN does not exist so the page can `notFound()`; a
 * failed READ must not be turned into a 404, which is why the Neon path lets the
 * database error propagate instead of swallowing it.
 */
export async function loadGrnDetail(grnId: string): Promise<GrnDetailData | null> {
  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const grn = await getGrn(db, grnId);
    if (!grn) return null;
    const [items, movements, warehouses] = await Promise.all([
      listGrnItems(db, grnId),
      movementsForReference(db, { type: 'grn', id: grnId }),
      listActiveWarehouses(db),
    ]);
    const warehouseName = warehouses.find((row) => row.id === grn.warehouseId)?.name ?? null;

    return {
      grn: {
        id: grn.id,
        grn_number: grn.grnNumber,
        warehouse_id: grn.warehouseId,
        status: grn.status,
        supplier_reference: grn.supplierReference,
        invoice_reference: grn.invoiceReference,
        notes: grn.notes,
        created_by: grn.createdBy,
        confirmed_by: grn.confirmedBy,
        confirmed_at: grn.confirmedAt,
        cancelled_by: null,
        cancelled_at: grn.cancelledAt,
        cancellation_reason: grn.cancellationReason,
        created_at: grn.createdAt,
        updated_at: grn.createdAt,
        warehouses: warehouseName ? { name: warehouseName } : null,
        ids: { id: grn.id },
      },
      items: items.map((item) => ({
        id: item.id,
        product_id: item.productId,
        batch_number: item.batchNumber,
        manufacturing_date: item.manufacturingDate,
        expiry_date: item.expiryDate,
        received_quantity: item.receivedQuantity,
        unit_cost: item.unitCost,
        batch_id: item.batchId,
        products: item.productName ? { name: item.productName, sku_code: '' } : null,
      })),
      movements: movements.map((movement) => ({
        id: movement.id,
        quantity: movement.quantity,
        created_at: movement.createdAt,
        products: movement.productName ? { name: movement.productName } : null,
        inventory_batches: movement.batchNumber ? { batch_number: movement.batchNumber } : null,
      })),
    };
  }

  const supabase = await createClient();
  const [{ data: grnData, error: grnError }, { data: itemData }, { data: movementData }] =
    await Promise.all([
      supabase.from('grns').select('*, warehouses ( name )').eq('id', grnId).maybeSingle(),
      supabase.from('grn_items').select('*, products ( name, sku_code )').eq('grn_id', grnId).order('created_at'),
      supabase
        .from('stock_movements')
        .select('id, quantity, created_at, products ( name ), inventory_batches ( batch_number )')
        .eq('reference_type', 'grn')
        .eq('reference_id', grnId)
        .order('seq'),
    ]);

  // A failed read is not a missing GRN: re-throw so the page shows its error state.
  if (grnError && grnError.code !== 'PGRST116') throw new Error(grnError.message);

  const grn = grnData as unknown as GrnListRow | null;
  if (!grn) return null;
  return {
    grn: { ...grn, ids: { id: grn.id } },
    items: (itemData ?? []) as unknown as GrnDetailData['items'],
    movements: (movementData ?? []) as unknown as GrnDetailData['movements'],
  };
}

// ---------------------------------------------------------------------------
// Low-stock page
// ---------------------------------------------------------------------------

export interface LowStockItem {
  product_id: string;
  product_name: string;
  sku_code: string | null;
  reorder_level: number;
  available_quantity: number;
}

export interface FastMoverItem {
  product_id: string;
  qty_sold: number;
  revenue: number;
  name: string;
  sku_code: string | null;
}

export interface LowStockPageData {
  outOfStock: LowStockItem[];
  lowStock: LowStockItem[];
  movers: FastMoverItem[];
}

/**
 * Low-stock page data: the two alert buckets plus the fast-mover panel.
 *
 * `stock_status` comes from the same definition the alerting job uses, so the page
 * and the notification can never disagree. On Supabase the fast movers come from
 * the admin-gated `admin_top_products()` RPC (the underlying materialized view has
 * no RLS); on Neon the same aggregate is computed live inside the loader, behind
 * `requireInventoryReader()`, because nothing browser-side can reach Neon.
 */
export async function loadLowStockPageData(): Promise<LowStockPageData> {
  const toItem = (row: {
    productId: string;
    productName: string;
    skuCode: string | null;
    reorderLevel: number;
    availableQuantity: number;
  }): LowStockItem => ({
    product_id: row.productId,
    product_name: row.productName,
    sku_code: row.skuCode,
    reorder_level: row.reorderLevel,
    available_quantity: row.availableQuantity,
  });

  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const [totals, top] = await Promise.all([lowStockTotals(db), topProducts30d(db, { limit: 10 })]);
    const names = await productSummaries(db, top.map((row) => row.productId));
    const nameById = new Map(names.map((row) => [row.id, row]));

    return {
      outOfStock: totals.filter((row) => row.stockStatus === 'out_of_stock').map(toItem),
      lowStock: totals.filter((row) => row.stockStatus === 'low_stock').map(toItem),
      movers: top.map((row) => ({
        product_id: row.productId,
        qty_sold: row.qtySold,
        revenue: row.revenue,
        name: nameById.get(row.productId)?.name ?? 'Unknown product',
        sku_code: nameById.get(row.productId)?.skuCode ?? null,
      })),
    };
  }

  const supabase = await createClient();
  const [{ data: totalsData }, { data: moversData }] = await Promise.all([
    supabase
      .from('inventory_product_totals')
      .select('*')
      .in('stock_status', ['low_stock', 'out_of_stock'])
      .order('available_quantity', { ascending: true })
      .limit(200),
    // A materialized view cannot carry RLS, so a direct SELECT is revoked
    // (migration 0052) and it is read through the Admin-gated
    // admin_top_products() function (ordered by qty_sold desc).
    supabase.rpc('admin_top_products' as never, { p_limit: 10 } as never),
  ]);

  const totals = ((totalsData ?? []) as unknown as {
    product_id: string;
    product_name: string;
    sku_code: string | null;
    reorder_level: number;
    available_quantity: number;
    warehouse_count: number | null;
    stock_status: string;
  }[]).filter(
    // Never-stocked catalogue items are not "out of stock" — they were never in
    // inventory. Same rule as the Neon query, applied here for the legacy path.
    (row) => row.warehouse_count !== null || row.reorder_level > 0
  );

  const rawMovers = (moversData ?? []) as unknown as { product_id: string; qty_sold: number; revenue: number }[];
  const { data: moverNames } = rawMovers.length
    ? await supabase
        .from('products')
        .select('id, name, sku_code')
        .in('id', rawMovers.map((row) => row.product_id))
    : { data: [] };
  const nameById = new Map(
    ((moverNames ?? []) as { id: string; name: string; sku_code: string | null }[]).map((row) => [row.id, row])
  );

  return {
    outOfStock: totals
      .filter((row) => row.stock_status === 'out_of_stock')
      .map((row) => ({
        product_id: row.product_id,
        product_name: row.product_name,
        sku_code: row.sku_code,
        reorder_level: row.reorder_level,
        available_quantity: row.available_quantity,
      })),
    lowStock: totals
      .filter((row) => row.stock_status === 'low_stock')
      .map((row) => ({
        product_id: row.product_id,
        product_name: row.product_name,
        sku_code: row.sku_code,
        reorder_level: row.reorder_level,
        available_quantity: row.available_quantity,
      })),
    movers: rawMovers.map((row) => ({
      product_id: row.product_id,
      qty_sold: Number(row.qty_sold),
      revenue: Number(row.revenue),
      name: nameById.get(row.product_id)?.name ?? 'Unknown product',
      sku_code: nameById.get(row.product_id)?.sku_code ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Batches page
// ---------------------------------------------------------------------------

export interface BatchListRow {
  id: string;
  batch_number: string;
  manufacturing_date: string | null;
  expiry_date: string | null;
  received_quantity: number;
  current_quantity: number;
  reserved_quantity: number;
  damaged_quantity: number;
  expired_quantity: number;
  unit_cost: number | null;
  products: { id: string; name: string; sku_code: string | null } | null;
  warehouses: { id: string; name: string } | null;
}

export interface BatchListFilters {
  q: string;
  warehouse: string;
  expiry: string;
}

const BATCH_PAGE_SIZE = 25;

/**
 * One page of live batches (worst expiry first).
 *
 * OFFSET cursor: `expiry_date` is nullable and a NULL cannot be compared against
 * "after this row". The Neon query pushes the product search into SQL, which also
 * fixes a bug in the Supabase version — there, the search filtered each page AFTER
 * the database had chosen its window, so pages could shrink to a handful of rows.
 */
export async function loadBatchList(
  filters: BatchListFilters,
  cursor: ListCursor | null
): Promise<{ items: BatchListRow[]; nextCursor: string | null }> {
  const today = indiaTodayDateKey();
  const in7 = indiaAddDaysToKey(today, 7) ?? today;
  const in30 = indiaAddDaysToKey(today, 30) ?? today;
  const offset = cursorOffset(cursor);
  const expiry = filters.expiry === 'expired' || filters.expiry === 'critical' || filters.expiry === 'warning'
    ? filters.expiry
    : null;

  if (businessDataBackend() === 'neon') {
    await requireInventoryReader();
    const page = await listBatchInventory(db, {
      warehouse: filters.warehouse || null,
      expiry,
      search: filters.q || null,
      today,
      in7,
      in30,
      limit: BATCH_PAGE_SIZE,
      offset,
    });

    return {
      items: page.rows.map((row) => ({
        id: row.id,
        batch_number: row.batchNumber,
        manufacturing_date: row.manufacturingDate,
        expiry_date: row.expiryDate,
        received_quantity: row.receivedQuantity,
        current_quantity: row.currentQuantity,
        reserved_quantity: row.reservedQuantity,
        damaged_quantity: row.damagedQuantity,
        expired_quantity: row.expiredQuantity,
        unit_cost: row.unitCost,
        products:
          row.productId && row.productName !== null
            ? { id: row.productId, name: row.productName, sku_code: row.skuCode }
            : null,
        warehouses:
          row.warehouseId && row.warehouseName !== null
            ? { id: row.warehouseId, name: row.warehouseName }
            : null,
      })),
      nextCursor: page.nextOffset === null ? null : offsetCursorFor(offset, BATCH_PAGE_SIZE),
    };
  }

  const supabase = await createClient();
  let query = supabase
    .from('inventory_batches')
    .select(
      'id, batch_number, manufacturing_date, expiry_date, received_quantity, current_quantity, reserved_quantity, damaged_quantity, expired_quantity, unit_cost, products ( id, name, sku_code ), warehouses ( id, name )'
    )
    .gt('current_quantity', 0);

  if (filters.warehouse) query = query.eq('warehouse_id', filters.warehouse);
  if (filters.expiry === 'expired') query = query.lt('expiry_date', today);
  else if (filters.expiry === 'critical') query = query.gte('expiry_date', today).lte('expiry_date', in7);
  else if (filters.expiry === 'warning') query = query.gt('expiry_date', in7).lte('expiry_date', in30);

  if (filters.q) {
    const { data: matches } = await supabase
      .from('products')
      .select('id')
      .or(`name.ilike.%${filters.q}%,sku_code.ilike.%${filters.q}%`)
      .limit(500);
    const productIds = ((matches ?? []) as { id: string }[]).map((product) => product.id);
    const clauses = [`batch_number.ilike.%${filters.q}%`];
    if (productIds.length > 0) clauses.push(`product_id.in.(${productIds.join(',')})`);
    query = query.or(clauses.join(','));
  }

  const { data } = await applyCursor(
    query.order('expiry_date', { ascending: true, nullsFirst: false }).order('id', { ascending: true }),
    cursor,
    [],
    BATCH_PAGE_SIZE
  );

  return toOffsetBatch((data ?? []) as unknown as BatchListRow[], BATCH_PAGE_SIZE, offset);
}
