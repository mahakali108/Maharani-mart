/**
 * Goods Received Notes (Neon `business.grns` / `grn_items`).
 *
 * WHAT A GRN IS
 *   The record of stock ARRIVING from a supplier. Confirming one creates or merges
 *   the batches, moves the stock, and appends the ledger rows — all in one
 *   transaction, exactly like `confirm_grn()` in the Supabase schema.
 *
 * THE THREE RULES THAT MAKE IT SAFE
 *   1. IDEMPOTENT. Confirming a confirmed GRN returns `already_confirmed` and
 *      changes nothing. A retried request cannot double the stock.
 *   2. FAIL-CLOSED. A cancelled GRN cannot be confirmed; a GRN with no lines cannot
 *      be confirmed; a batch-number collision with a DIFFERENT expiry date is
 *      refused rather than silently overwritten (that would mis-date stock and
 *      corrupt the expiry report).
 *   3. ONE BOOKKEEPING PATH. Batch quantities are updated here, and the stock
 *      balance + ledger row are written by `adjustStock()` — which also refuses to
 *      let a balance go negative. Nothing updates `inventory_stock` directly.
 *
 * MOVEMENT TYPE
 *   `grn_receipt`, matching the source's `stock_movements.movement_type`, so a
 *   ledger row means the same thing before and after the migration.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';
import { pgArrayLiteral } from '@/lib/db/sql';

import { adjustStock } from './inventory';

export type GrnStatus = 'draft' | 'confirmed' | 'cancelled';

export interface GrnLineInput {
  productId: string;
  batchNumber: string;
  manufacturingDate?: string | null;
  expiryDate?: string | null;
  receivedQuantity: number;
  unitCost?: number | null;
}

export interface CreateGrnInput {
  warehouseId: string;
  supplierReference?: string | null;
  invoiceReference?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  lines: readonly GrnLineInput[];
}

export interface GrnRow {
  id: string;
  grnNumber: string;
  warehouseId: string;
  status: GrnStatus;
  supplierReference: string | null;
  invoiceReference: string | null;
  notes: string | null;
  createdBy: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
}

export interface GrnItemRow {
  id: string;
  productId: string;
  productName: string | null;
  batchNumber: string | null;
  manufacturingDate: string | null;
  expiryDate: string | null;
  receivedQuantity: number;
  unitCost: number | null;
  batchId: string | null;
}

/** True when two driver date values name the same calendar day (null-safe). */
function sameDay(a: string | null | undefined, b: string | null | undefined): boolean {
  const day = (value: string | null | undefined) =>
    value == null ? null : String(value).slice(0, 10);
  return day(a) === day(b);
}

const GRN_COLUMNS = `id, grn_number as "grnNumber", warehouse_id as "warehouseId", status,
  supplier_reference as "supplierReference", invoice_reference as "invoiceReference",
  notes, created_by as "createdBy", confirmed_by as "confirmedBy",
  confirmed_at as "confirmedAt", cancelled_at as "cancelledAt",
  cancellation_reason as "cancellationReason", created_at as "createdAt"`;

/**
 * Creates a DRAFT GRN with its lines.
 *
 * The document number comes from `business.next_grn_number()` (a sequence), never
 * from counting existing rows. Lines are validated here for a clear message and by
 * CHECK constraints for correctness.
 */
export async function createGrn(
  db: Queryable,
  input: CreateGrnInput
): Promise<{ id: string; grnNumber: string }> {
  if (input.lines.length === 0) {
    throw new BusinessRuleError('empty_grn', 'A GRN needs at least one product line.');
  }
  for (const line of input.lines) {
    if (!Number.isInteger(line.receivedQuantity) || line.receivedQuantity <= 0) {
      throw new BusinessRuleError('invalid_grn_quantity', 'A received quantity must be a whole number above zero.');
    }
    if (!line.batchNumber.trim()) {
      throw new BusinessRuleError('missing_batch_number', 'Every GRN line needs a batch number.');
    }
    if (line.unitCost != null && (!Number.isFinite(line.unitCost) || line.unitCost < 0)) {
      throw new BusinessRuleError('invalid_unit_cost', 'A unit cost must be zero or positive.');
    }
  }

  const [grn] = await db.query<{ id: string; grnNumber: string }>(
    `insert into business.grns
       (grn_number, warehouse_id, supplier_reference, invoice_reference, notes, created_by)
     values (business.next_grn_number(), $1::uuid, $2, $3, $4, $5::uuid)
     returning id, grn_number as "grnNumber"`,
    [
      input.warehouseId,
      input.supplierReference ?? null,
      input.invoiceReference ?? null,
      input.notes ?? null,
      input.createdBy ?? null,
    ]
  );
  if (!grn) throw new Error('grn insert returned no row');

  for (const line of input.lines) {
    await db.query(
      `insert into business.grn_items
         (grn_id, product_id, batch_number, manufacturing_date, expiry_date,
          received_quantity, unit_cost)
       values ($1::uuid, $2::uuid, $3, $4::date, $5::date, $6, $7)`,
      [
        grn.id,
        line.productId,
        line.batchNumber.trim(),
        line.manufacturingDate ?? null,
        line.expiryDate ?? null,
        line.receivedQuantity,
        line.unitCost ?? null,
      ]
    );
  }

  return grn;
}

export async function getGrn(db: Queryable, grnId: string): Promise<GrnRow | null> {
  const [row] = await db.query<GrnRow>(
    `select ${GRN_COLUMNS} from business.grns where id = $1::uuid`,
    [grnId]
  );
  return row ?? null;
}

export async function listGrnItems(db: Queryable, grnId: string): Promise<GrnItemRow[]> {
  return db.query<GrnItemRow>(
    `select i.id, i.product_id as "productId", p.name as "productName",
            i.batch_number as "batchNumber", i.manufacturing_date as "manufacturingDate",
            i.expiry_date as "expiryDate", i.received_quantity::int as "receivedQuantity",
            i.unit_cost::float8 as "unitCost", i.batch_id as "batchId"
       from business.grn_items i
       left join business.products p on p.id = i.product_id
      where i.grn_id = $1::uuid
      order by i.created_at, i.id`,
    [grnId]
  );
}

export interface GrnListItem extends GrnRow {
  warehouseName: string | null;
  itemCount: number;
}

/** Recent GRNs with their warehouse and line count (dashboard + list page). */
export async function listGrns(
  db: Queryable,
  options: { limit?: number; status?: GrnStatus | null } = {}
): Promise<GrnListItem[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 25), 100));
  return db.query<GrnListItem>(
    `select g.id, g.grn_number as "grnNumber", g.warehouse_id as "warehouseId", g.status,
            g.supplier_reference as "supplierReference",
            g.invoice_reference as "invoiceReference", g.notes,
            g.created_by as "createdBy", g.confirmed_by as "confirmedBy",
            g.confirmed_at as "confirmedAt", g.cancelled_at as "cancelledAt",
            g.cancellation_reason as "cancellationReason", g.created_at as "createdAt",
            w.name as "warehouseName",
            (select count(*) from business.grn_items i where i.grn_id = g.id)::int as "itemCount"
       from business.grns g
       left join business.warehouses w on w.id = g.warehouse_id
      where ($1::business.grn_status is null or g.status = $1::business.grn_status)
      order by g.created_at desc
      limit $2`,
    [options.status ?? null, limit]
  );
}

export interface GrnConfirmation {
  status: 'confirmed' | 'already_confirmed';
  grnId: string;
  grnNumber: string;
  linesApplied: number;
  unitsReceived: number;
}

/**
 * Confirms a draft GRN: creates/merges batches and moves stock. MUST run inside
 * `withTransaction`.
 *
 * Idempotent by construction: the GRN row is locked first, and a confirmed GRN
 * returns `already_confirmed` without touching a batch, a balance or the ledger.
 * An expiry-date conflict is a hard failure so stock can never be silently
 * re-dated.
 */
export async function confirmGrn(
  db: Queryable,
  input: { grnId: string; confirmedBy?: string | null }
): Promise<GrnConfirmation> {
  const [grn] = await db.query<{
    id: string;
    grnNumber: string;
    warehouseId: string;
    status: GrnStatus;
    supplierReference: string | null;
  }>(
    `select id, grn_number as "grnNumber", warehouse_id as "warehouseId",
            status, supplier_reference as "supplierReference"
       from business.grns
      where id = $1::uuid
      for update`,
    [input.grnId]
  );
  if (!grn) throw new BusinessRuleError('grn_not_found', 'That GRN does not exist.', 404);
  if (grn.status === 'confirmed') {
    return {
      status: 'already_confirmed',
      grnId: grn.id,
      grnNumber: grn.grnNumber,
      linesApplied: 0,
      unitsReceived: 0,
    };
  }
  if (grn.status === 'cancelled') {
    throw new BusinessRuleError('grn_cancelled', 'A cancelled GRN cannot be confirmed.', 409);
  }

  const items = await db.query<{
    id: string;
    productId: string;
    batchNumber: string | null;
    manufacturingDate: string | null;
    expiryDate: string | null;
    receivedQuantity: number;
    unitCost: string | number | null;
  }>(
    `select id, product_id as "productId", batch_number as "batchNumber",
            manufacturing_date as "manufacturingDate", expiry_date as "expiryDate",
            received_quantity::int as "receivedQuantity", unit_cost
       from business.grn_items
      where grn_id = $1::uuid
      order by id`,
    [grn.id]
  );
  if (items.length === 0) {
    throw new BusinessRuleError(
      'grn_without_items',
      `GRN ${grn.grnNumber} has no product lines yet. Add at least one before confirming.`,
      409
    );
  }

  let unitsReceived = 0;
  for (const item of items) {
    const batchNumber = (item.batchNumber ?? '').trim().toUpperCase();
    if (!batchNumber) {
      throw new BusinessRuleError('missing_batch_number', 'Every GRN line needs a batch number.', 409);
    }

    const [existing] = await db.query<{
      id: string;
      expiryDate: string | null;
      currentQuantity: number;
      reservedQuantity: number;
    }>(
      `select id, expiry_date as "expiryDate", current_quantity::int as "currentQuantity",
              reserved_quantity::int as "reservedQuantity"
         from business.inventory_batches
        where product_id = $1::uuid and warehouse_id = $2::uuid and batch_number = $3
        for update`,
      [item.productId, grn.warehouseId, batchNumber]
    );

    let batchId: string;
    if (existing) {
      // A `date` comes back as either `YYYY-MM-DD` or an ISO timestamp depending on
      // the driver, so the comparison is made on the calendar day only.
      if (!sameDay(existing.expiryDate, item.expiryDate)) {
        throw new BusinessRuleError(
          'batch_expiry_conflict',
          `Batch ${batchNumber} already exists here with a different expiry date. Correct the line or use a new batch number.`,
          409
        );
      }
      await db.query(
        `update business.inventory_batches
            set received_quantity = received_quantity + $2,
                current_quantity = current_quantity + $2,
                unit_cost = coalesce($3, unit_cost),
                supplier_reference = coalesce($4, supplier_reference),
                grn_id = $5::uuid,
                updated_at = now()
          where id = $1::uuid`,
        [
          existing.id,
          item.receivedQuantity,
          item.unitCost,
          grn.supplierReference,
          grn.id,
        ]
      );
      batchId = existing.id;
    } else {
      const [created] = await db.query<{ id: string }>(
        `insert into business.inventory_batches
           (product_id, warehouse_id, batch_number, manufacturing_date, expiry_date,
            received_quantity, current_quantity, unit_cost, supplier_reference, grn_id, created_by)
         values ($1::uuid, $2::uuid, $3, $4::date, $5::date, $6, $6, $7, $8, $9::uuid, $10::uuid)
         returning id`,
        [
          item.productId,
          grn.warehouseId,
          batchNumber,
          item.manufacturingDate,
          item.expiryDate,
          item.receivedQuantity,
          item.unitCost,
          grn.supplierReference,
          grn.id,
          input.confirmedBy ?? null,
        ]
      );
      if (!created) throw new Error('batch insert returned no row');
      batchId = created.id;
    }

    await db.query(`update business.grn_items set batch_id = $2::uuid where id = $1::uuid`, [
      item.id,
      batchId,
    ]);

    // Balance + ledger, through the single audited path.
    await adjustStock(db, {
      productId: item.productId,
      warehouseId: grn.warehouseId,
      delta: item.receivedQuantity,
      movementType: 'grn_receipt',
      performedBy: input.confirmedBy ?? null,
      reason: `GRN ${grn.grnNumber} received`,
      referenceType: 'grn',
      referenceId: grn.id,
      batchId,
    });

    unitsReceived += item.receivedQuantity;
  }

  await db.query(
    `update business.grns
        set status = 'confirmed', confirmed_by = $2::uuid, confirmed_at = now(), updated_at = now()
      where id = $1::uuid and status = 'draft'`,
    [grn.id, input.confirmedBy ?? null]
  );

  return {
    status: 'confirmed',
    grnId: grn.id,
    grnNumber: grn.grnNumber,
    linesApplied: items.length,
    unitsReceived,
  };
}

/** Cancels a DRAFT GRN. A confirmed GRN has moved stock and is not reversible here. */
export async function cancelGrn(
  db: Queryable,
  input: { grnId: string; cancelledBy?: string | null; reason?: string | null }
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `update business.grns
        set status = 'cancelled', cancelled_by = $2::uuid, cancelled_at = now(),
            cancellation_reason = $3, updated_at = now()
      where id = $1::uuid and status = 'draft'
    returning id`,
    [input.grnId, input.cancelledBy ?? null, input.reason ?? null]
  );
  return rows.length > 0;
}

/** Product ids referenced by a set of GRN lines (for name lookups). */
export async function grnProductIds(db: Queryable, grnIds: readonly string[]): Promise<string[]> {
  if (grnIds.length === 0) return [];
  const rows = await db.query<{ productId: string }>(
    `select distinct product_id as "productId" from business.grn_items
      where grn_id = any ($1::uuid[])`,
    [pgArrayLiteral(grnIds)]
  );
  return rows.map((row) => row.productId);
}
