/**
 * Stock movements.
 *
 * EVERY function here MUST be called inside a transaction (`withTransaction`).
 * The pattern is: lock the balance row (`SELECT … FOR UPDATE`), decide, write the
 * balance, append an immutable `stock_movements` row — all on one connection.
 * That is what makes two simultaneous checkouts for the last unit resolve to one
 * success and one `insufficient_stock`, instead of a negative balance.
 *
 * The database independently refuses a negative balance
 * (`inventory_stock_quantities_non_negative`) and an edited ledger
 * (`stock_movements_append_only`), so a missed lock is a failed transaction
 * rather than silent corruption.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';

export type StockMovementType =
  | 'inward'
  | 'outward'
  | 'damage'
  | 'return'
  | 'transfer'
  | 'adjustment'
  | 'opening_stock'
  | 'grn_receipt'
  | 'sale'
  | 'sale_reservation'
  | 'sale_release'
  | 'expiry'
  | 'stock_adjustment'
  | 'transfer_out'
  | 'transfer_in'
  | 'manual_correction';

export interface AdjustStockInput {
  productId: string;
  warehouseId: string;
  /** Positive = stock in, negative = stock out. Never zero. */
  delta: number;
  movementType: StockMovementType;
  performedBy?: string | null;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  batchId?: string | null;
}

export interface StockChange {
  previousQuantity: number;
  newQuantity: number;
}

/**
 * Applies one stock change atomically.
 *
 * The row is locked BEFORE the new value is computed, so the value written is
 * derived from the committed state and not from a value read earlier by the
 * caller. The movement row records BOTH quantities, which is what makes the
 * ledger reconcilable after the fact.
 */
export async function adjustStock(db: Queryable, input: AdjustStockInput): Promise<StockChange> {
  if (!Number.isInteger(input.delta) || input.delta === 0) {
    throw new BusinessRuleError('invalid_stock_delta', 'A stock change must be a non-zero whole number.');
  }

  // Create the balance row if this product has never been stocked here. The
  // subsequent SELECT … FOR UPDATE locks it either way.
  await db.query(
    `insert into business.inventory_stock (product_id, warehouse_id, quantity)
     values ($1::uuid, $2::uuid, 0)
     on conflict (product_id, warehouse_id) do nothing`,
    [input.productId, input.warehouseId]
  );

  const [locked] = await db.query<{ quantity: number }>(
    `select quantity from business.inventory_stock
      where product_id = $1::uuid and warehouse_id = $2::uuid
      for update`,
    [input.productId, input.warehouseId]
  );
  if (!locked) {
    throw new BusinessRuleError('stock_row_missing', 'The stock balance could not be locked.', 409);
  }

  const previousQuantity = locked.quantity;
  const newQuantity = previousQuantity + input.delta;
  if (newQuantity < 0) {
    throw new BusinessRuleError(
      'insufficient_stock',
      `Only ${previousQuantity} unit(s) are available in this warehouse.`,
      409
    );
  }

  await db.query(
    `update business.inventory_stock
        set quantity = $3
      where product_id = $1::uuid and warehouse_id = $2::uuid`,
    [input.productId, input.warehouseId, newQuantity]
  );

  await db.query(
    `insert into business.stock_movements
       (product_id, warehouse_id, movement_type, quantity, reason, performed_by,
        reference_type, reference_id, batch_id, previous_quantity, new_quantity, direction)
     values ($1::uuid, $2::uuid, $3::business.stock_movement_type, $4, $5, $6::uuid,
             $7, $8::uuid, $9::uuid, $10, $11, $12)`,
    [
      input.productId,
      input.warehouseId,
      input.movementType,
      Math.abs(input.delta),
      input.reason ?? null,
      input.performedBy ?? null,
      input.referenceType ?? null,
      input.referenceId ?? null,
      input.batchId ?? null,
      previousQuantity,
      newQuantity,
      input.delta > 0 ? 'in' : 'out',
    ]
  );

  return { previousQuantity, newQuantity };
}

/** Total sellable units of a product across every warehouse. */
export async function stockOnHand(db: Queryable, productId: string): Promise<number> {
  const [row] = await db.query<{ total: string | number | null }>(
    `select coalesce(sum(quantity), 0) as total
       from business.inventory_stock where product_id = $1::uuid`,
    [productId]
  );
  return Number(row?.total ?? 0);
}

export interface StockLevel {
  warehouseId: string;
  warehouseName: string;
  quantity: number;
  reservedQuantity: number;
}

export async function stockLevels(db: Queryable, productId: string): Promise<StockLevel[]> {
  return db.query<StockLevel>(
    `select s.warehouse_id as "warehouseId", w.name as "warehouseName",
            s.quantity, s.reserved_quantity as "reservedQuantity"
       from business.inventory_stock s
       join business.warehouses w on w.id = s.warehouse_id
      where s.product_id = $1::uuid
      order by w.name`,
    [productId]
  );
}

export interface LowStockRow {
  productId: string;
  name: string;
  reorderLevel: number;
  quantity: number;
}

/**
 * Products at or below their reorder level, across all warehouses.
 * Bounded by `limit` because the admin dashboard renders it directly.
 */
export async function lowStock(db: Queryable, limit = 50): Promise<LowStockRow[]> {
  const bounded = Math.max(1, Math.min(Math.floor(limit), 200));
  return db.query<LowStockRow>(
    `select p.id as "productId", p.name, p.reorder_level as "reorderLevel",
            coalesce(sum(s.quantity), 0)::int as quantity
       from business.products p
       left join business.inventory_stock s on s.product_id = p.id
      where p.is_active
      group by p.id, p.name, p.reorder_level
     having coalesce(sum(s.quantity), 0) <= p.reorder_level
      order by quantity asc, p.name
      limit $1`,
    [bounded]
  );
}
