/**
 * Warehouse-to-warehouse stock transfers (Neon).
 *
 * WHAT A TRANSFER IS ALLOWED TO DO
 * --------------------------------
 * A transfer moves BATCH stock between two warehouses. Completion does four
 * things in ONE transaction:
 *
 *   1. lock the transfer row (`FOR UPDATE`) and refuse anything not `pending`;
 *   2. lock both warehouse rows in a FIXED order (smallest id first), which
 *      serialises two transfers that touch the same pair and makes a deadlock
 *      between opposing transfers impossible;
 *   3. for each line, lock the source batch, refuse if it holds less than the
 *      requested quantity, decrement it, and add the same quantity to the
 *      destination batch (creating it by natural key if needed);
 *   4. append the balance changes + ledger rows through `adjustStock()`, so
 *      `inventory_stock` and `stock_movements` stay reconcilable and the
 *      append-only/negative-quantity database guards still apply.
 *
 * A transfer can never be completed twice: the second attempt sees
 * `status = 'completed'` under the lock and is refused with a 409. That is the
 * idempotency property the admin UI needs when a request is retried.
 *
 * CANCELLATION does not touch stock, because a `pending` transfer has not moved
 * anything yet. A completed transfer is deliberately NOT reversible here —
 * reversing stock silently is how ledgers stop matching reality; a new transfer
 * or a stock adjustment (both audited) is the correct correction.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';
import { pgArrayLiteral } from '@/lib/db/sql';

import { adjustStock } from './inventory';

export type TransferStatus = 'pending' | 'completed' | 'cancelled';

export interface TransferLineInput {
  productId: string;
  batchId: string;
  quantity: number;
}

export interface CreateTransferInput {
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  lines: readonly TransferLineInput[];
  notes?: string | null;
  createdBy?: string | null;
}

export interface TransferLineRow {
  id: string;
  productId: string;
  batchId: string;
  quantity: number;
}

export interface TransferRow {
  id: string;
  transferNumber: string;
  sourceWarehouseId: string;
  destinationWarehouseId: string;
  status: TransferStatus;
  notes: string | null;
  createdBy: string | null;
  completedBy: string | null;
  completedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  createdAt: string;
}

function assertWholeQuantity(quantity: number, label: string): void {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new BusinessRuleError(
      'invalid_transfer_quantity',
      `${label} must be a whole number greater than zero.`
    );
  }
}

/**
 * Creates a pending transfer with its lines.
 *
 * Duplicate batch ids are rejected: two lines for one batch would be applied
 * twice and make the document ambiguous. The caller should merge them.
 */
export async function createTransfer(
  db: Queryable,
  input: CreateTransferInput
): Promise<{ id: string; transferNumber: string }> {
  if (input.sourceWarehouseId === input.destinationWarehouseId) {
    throw new BusinessRuleError(
      'invalid_transfer_route',
      'A transfer must start and end in different warehouses.'
    );
  }
  if (input.lines.length === 0) {
    throw new BusinessRuleError('empty_transfer', 'A transfer needs at least one line.');
  }
  const seen = new Set<string>();
  for (const line of input.lines) {
    assertWholeQuantity(line.quantity, 'A transfer quantity');
    if (seen.has(line.batchId)) {
      throw new BusinessRuleError(
        'duplicate_transfer_batch',
        'The same batch appears twice; combine the quantities into one line.'
      );
    }
    seen.add(line.batchId);
  }

  const [transfer] = await db.query<{ id: string; transferNumber: string }>(
    `insert into business.stock_transfers
       (transfer_number, source_warehouse_id, destination_warehouse_id, notes, created_by)
     values (business.next_transfer_number(), $1::uuid, $2::uuid, $3, $4::uuid)
     returning id, transfer_number as "transferNumber"`,
    [
      input.sourceWarehouseId,
      input.destinationWarehouseId,
      input.notes ?? null,
      input.createdBy ?? null,
    ]
  );
  if (!transfer) throw new Error('transfer insert returned no row');

  for (const line of input.lines) {
    await db.query(
      `insert into business.stock_transfer_items (transfer_id, product_id, batch_id, quantity)
       values ($1::uuid, $2::uuid, $3::uuid, $4)`,
      [transfer.id, line.productId, line.batchId, line.quantity]
    );
  }

  return transfer;
}

export async function getTransfer(db: Queryable, transferId: string): Promise<TransferRow | null> {
  const [row] = await db.query<TransferRow>(
    `select id, transfer_number as "transferNumber",
            source_warehouse_id as "sourceWarehouseId",
            destination_warehouse_id as "destinationWarehouseId",
            status, notes, created_by as "createdBy", completed_by as "completedBy",
            completed_at as "completedAt", cancelled_by as "cancelledBy",
            cancelled_at as "cancelledAt", cancellation_reason as "cancellationReason",
            created_at as "createdAt"
       from business.stock_transfers where id = $1::uuid`,
    [transferId]
  );
  return row ?? null;
}

export interface TransferCompletion {
  transferId: string;
  transferNumber: string;
  linesApplied: number;
  unitsMoved: number;
}

/**
 * Applies a pending transfer. MUST run inside `withTransaction`.
 *
 * Throws `transfer_not_pending` (409) for an already completed/cancelled
 * transfer, and `insufficient_stock` (409) when a batch holds too little —
 * which rolls the whole transfer back, including lines already applied.
 */
export async function completeTransfer(
  db: Queryable,
  input: { transferId: string; completedBy?: string | null }
): Promise<TransferCompletion> {
  const [locked] = await db.query<{
    id: string;
    transferNumber: string;
    sourceWarehouseId: string;
    destinationWarehouseId: string;
    status: TransferStatus;
  }>(
    `select id, transfer_number as "transferNumber",
            source_warehouse_id as "sourceWarehouseId",
            destination_warehouse_id as "destinationWarehouseId", status
       from business.stock_transfers
      where id = $1::uuid
      for update`,
    [input.transferId]
  );
  if (!locked) {
    throw new BusinessRuleError('transfer_not_found', 'That transfer does not exist.', 404);
  }
  if (locked.status !== 'pending') {
    throw new BusinessRuleError(
      'transfer_not_pending',
      `This transfer is already ${locked.status}; it cannot be completed again.`,
      409
    );
  }

  // Fixed lock order: both warehouses are locked smallest-id-first so two
  // transfers in opposite directions cannot hold one lock each and wait.
  await db.query(
    `select id from business.warehouses
      where id in ($1::uuid, $2::uuid)
      order by id
      for update`,
    [locked.sourceWarehouseId, locked.destinationWarehouseId]
  );

  const items = await db.query<TransferLineRow>(
    `select id, product_id as "productId", batch_id as "batchId", quantity::int as quantity
       from business.stock_transfer_items
      where transfer_id = $1::uuid
      order by batch_id`,
    [input.transferId]
  );
  if (items.length === 0) {
    throw new BusinessRuleError('empty_transfer', 'This transfer has no lines to apply.', 409);
  }

  let unitsMoved = 0;
  for (const item of items) {
    const [batch] = await db.query<{
      id: string;
      productId: string;
      warehouseId: string;
      batchNumber: string;
      manufacturingDate: string | null;
      expiryDate: string | null;
      currentQuantity: number;
      unitCost: string | number | null;
      supplierReference: string | null;
      grnId: string | null;
    }>(
      `select id, product_id as "productId", warehouse_id as "warehouseId",
              batch_number as "batchNumber", manufacturing_date as "manufacturingDate",
              expiry_date as "expiryDate", current_quantity::int as "currentQuantity",
              unit_cost, supplier_reference as "supplierReference", grn_id as "grnId"
         from business.inventory_batches
        where id = $1::uuid
        for update`,
      [item.batchId]
    );

    // A line that points at the wrong warehouse/product is a data bug, not a
    // customer error: fail loudly instead of moving stock out of the wrong place.
    if (!batch) {
      throw new BusinessRuleError('transfer_batch_missing', 'A transfer line references a missing batch.', 409);
    }
    if (batch.warehouseId !== locked.sourceWarehouseId || batch.productId !== item.productId) {
      throw new BusinessRuleError(
        'transfer_line_mismatch',
        'A transfer line does not match the batch it references.',
        409
      );
    }
    if (batch.currentQuantity < item.quantity) {
      throw new BusinessRuleError(
        'insufficient_stock',
        `Batch ${batch.batchNumber} holds only ${batch.currentQuantity} unit(s) but the transfer needs ${item.quantity}.`,
        409
      );
    }

    await db.query(
      `update business.inventory_batches
          set current_quantity = current_quantity - $2
        where id = $1::uuid`,
      [item.batchId, item.quantity]
    );

    // Destination: same batch identity (number + dates + cost), new warehouse.
    const [destination] = await db.query<{ id: string }>(
      `insert into business.inventory_batches
         (product_id, warehouse_id, batch_number, manufacturing_date, expiry_date,
          received_quantity, current_quantity, unit_cost, supplier_reference, grn_id, created_by)
       values ($1::uuid, $2::uuid, $3, $4::date, $5::date, $6, $6, $7, $8, $9::uuid, $10::uuid)
       on conflict (product_id, warehouse_id, batch_number) do update
         set current_quantity = business.inventory_batches.current_quantity + excluded.current_quantity,
             received_quantity = business.inventory_batches.received_quantity + excluded.received_quantity,
             updated_at = now()
       returning id`,
      [
        batch.productId,
        locked.destinationWarehouseId,
        batch.batchNumber,
        batch.manufacturingDate,
        batch.expiryDate,
        item.quantity,
        batch.unitCost,
        batch.supplierReference,
        batch.grnId,
        input.completedBy ?? null,
      ]
    );
    if (!destination) throw new Error('destination batch upsert returned no row');

    // Ledger + balances, both sides, through the single audited path.
    await adjustStock(db, {
      productId: batch.productId,
      warehouseId: locked.sourceWarehouseId,
      delta: -item.quantity,
      movementType: 'transfer_out',
      performedBy: input.completedBy ?? null,
      reason: `Transfer ${locked.transferNumber} to warehouse`,
      referenceType: 'stock_transfer',
      referenceId: locked.id,
      batchId: batch.id,
    });
    await adjustStock(db, {
      productId: batch.productId,
      warehouseId: locked.destinationWarehouseId,
      delta: item.quantity,
      movementType: 'transfer_in',
      performedBy: input.completedBy ?? null,
      reason: `Transfer ${locked.transferNumber} from warehouse`,
      referenceType: 'stock_transfer',
      referenceId: locked.id,
      batchId: destination.id,
    });

    unitsMoved += item.quantity;
  }

  await db.query(
    `update business.stock_transfers
        set status = 'completed', completed_by = $2::uuid, completed_at = now()
      where id = $1::uuid and status = 'pending'`,
    [locked.id, input.completedBy ?? null]
  );

  return {
    transferId: locked.id,
    transferNumber: locked.transferNumber,
    linesApplied: items.length,
    unitsMoved,
  };
}

/** Cancels a pending transfer. Refuses once stock has moved. */
export async function cancelTransfer(
  db: Queryable,
  input: { transferId: string; cancelledBy?: string | null; reason?: string | null }
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `update business.stock_transfers
        set status = 'cancelled', cancelled_by = $2::uuid, cancelled_at = now(),
            cancellation_reason = $3
      where id = $1::uuid and status = 'pending'
    returning id`,
    [input.transferId, input.cancelledBy ?? null, input.reason ?? null]
  );
  return rows.length > 0;
}

/** Recent transfers for the inventory screen (bounded). */
export async function listTransfers(
  db: Queryable,
  options: { status?: TransferStatus | 'all' | null; limit?: number } = {}
): Promise<TransferRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 25), 100));
  const status = options.status && options.status !== 'all' ? options.status : null;
  return db.query<TransferRow>(
    `select id, transfer_number as "transferNumber",
            source_warehouse_id as "sourceWarehouseId",
            destination_warehouse_id as "destinationWarehouseId",
            status, notes, created_by as "createdBy", completed_by as "completedBy",
            completed_at as "completedAt", cancelled_by as "cancelledBy",
            cancelled_at as "cancelledAt", cancellation_reason as "cancellationReason",
            created_at as "createdAt"
       from business.stock_transfers
      where ($1::business.transfer_status is null or status = $1::business.transfer_status)
      order by created_at desc
      limit $2`,
    [status, limit]
  );
}

export interface TransferItemDetail {
  id: string;
  quantity: number;
  batchNumber: string | null;
  productName: string | null;
}

export interface TransferDetailRow extends TransferRow {
  sourceName: string | null;
  destinationName: string | null;
  items: TransferItemDetail[];
}

/**
 * Recent transfers with their lines, batch numbers and product names.
 *
 * Why one query per half instead of a join that multiplies rows: a transfer with
 * 10 lines joined to its header returns 10 identical header rows, and the UI would
 * then have to de-duplicate them. Two bounded queries (headers, then their items)
 * keep the shape exact and the row count predictable.
 */
export async function listTransferDetails(
  db: Queryable,
  options: { limit?: number } = {}
): Promise<TransferDetailRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 50), 100));
  const headers = await db.query<TransferRow & { sourceName: string | null; destinationName: string | null }>(
    `select t.id, t.transfer_number as "transferNumber",
            t.source_warehouse_id as "sourceWarehouseId",
            t.destination_warehouse_id as "destinationWarehouseId",
            t.status, t.notes, t.created_by as "createdBy", t.completed_by as "completedBy",
            t.completed_at as "completedAt", t.cancelled_by as "cancelledBy",
            t.cancelled_at as "cancelledAt", t.cancellation_reason as "cancellationReason",
            t.created_at as "createdAt",
            s.name as "sourceName", d.name as "destinationName"
       from business.stock_transfers t
       left join business.warehouses s on s.id = t.source_warehouse_id
       left join business.warehouses d on d.id = t.destination_warehouse_id
      order by t.created_at desc
      limit $1`,
    [limit]
  );
  if (headers.length === 0) return [];

  const items = await db.query<TransferItemDetail & { transferId: string }>(
    `select i.transfer_id as "transferId", i.id, i.quantity::int as quantity,
            b.batch_number as "batchNumber", p.name as "productName"
       from business.stock_transfer_items i
       left join business.inventory_batches b on b.id = i.batch_id
       left join business.products p on p.id = i.product_id
      where i.transfer_id = any ($1::uuid[])
      order by i.id`,
    [pgArrayLiteral(headers.map((header) => header.id))]
  );

  const byTransfer = new Map<string, TransferItemDetail[]>();
  for (const item of items) {
    const list = byTransfer.get(item.transferId) ?? [];
    list.push({
      id: item.id,
      quantity: item.quantity,
      batchNumber: item.batchNumber,
      productName: item.productName,
    });
    byTransfer.set(item.transferId, list);
  }

  return headers.map((header) => ({ ...header, items: byTransfer.get(header.id) ?? [] }));
}

export interface BatchOptionRow {
  id: string;
  batchNumber: string;
  productName: string | null;
  warehouseId: string;
  available: number;
  expiryDate: string | null;
}

/** Batches that still hold stock — the choices offered when creating a transfer. */
export async function listBatchOptions(
  db: Queryable,
  options: { limit?: number } = {}
): Promise<BatchOptionRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 500), 1000));
  return db.query<BatchOptionRow>(
    `select b.id, b.batch_number as "batchNumber", p.name as "productName",
            b.warehouse_id as "warehouseId",
            (b.current_quantity - b.reserved_quantity)::int as available,
            b.expiry_date as "expiryDate"
       from business.inventory_batches b
       join business.products p on p.id = b.product_id
      where b.current_quantity > 0
      order by b.batch_number
      limit $1`,
    [limit]
  );
}
