/**
 * Warehouse resolution against Neon.
 *
 * MIRRORS `lib/warehouse/resolver.ts` — deliberately, including its refusal
 * messages — because the business has exactly ONE operational warehouse. The
 * rules must not diverge between the two backends while both are reachable:
 *
 *   exactly 1 active warehouse → use it, and require any submitted id to match
 *   0 active                   → refuse (`none`)
 *   2+ active                  → refuse (`multiple`) instead of picking one
 *
 * A client-supplied warehouse id is therefore never trusted: it is compared with
 * the row(s) Neon actually holds.
 */
import type { Queryable } from '@/lib/db/types';

export interface WarehouseRow {
  id: string;
  name: string;
  areaId: string | null;
  address: string | null;
  isActive: boolean;
}

export async function listActiveWarehouses(db: Queryable): Promise<WarehouseRow[]> {
  return db.query<WarehouseRow>(
    `select id, name, area_id as "areaId", address, is_active as "isActive"
       from business.warehouses
      where is_active
      order by name`,
    []
  );
}

export type WarehouseResolution =
  | { ok: true; warehouse: WarehouseRow }
  | { ok: false; reason: 'none' | 'multiple'; error: string };

/**
 * Resolves the single active warehouse, or explains why it cannot.
 *
 * The `error` strings match the Supabase resolver so an operator sees the same
 * instruction whichever backend served the request.
 */
export async function resolveActiveWarehouse(db: Queryable): Promise<WarehouseResolution> {
  const warehouses = await listActiveWarehouses(db);
  if (warehouses.length === 1) return { ok: true, warehouse: warehouses[0]! };
  if (warehouses.length === 0) {
    return {
      ok: false,
      reason: 'none',
      error: 'No active warehouse is configured, so stock cannot be recorded. Ask the business owner to activate one.',
    };
  }
  return {
    ok: false,
    reason: 'multiple',
    error:
      'More than one warehouse is active. This business records stock against a single warehouse, so please deactivate the extra ones.',
  };
}

export async function requireWarehouseId(
  db: Queryable,
  submittedId: string | null | undefined
): Promise<{ ok: true; warehouseId: string } | { ok: false; error: string }> {
  const resolved = await resolveActiveWarehouse(db);
  if (!resolved.ok) return { ok: false, error: resolved.error };
  if (submittedId && submittedId !== resolved.warehouse.id) {
    return {
      ok: false,
      error: 'This action must run against the active warehouse. Reload the page and try again.',
    };
  }
  return { ok: true, warehouseId: resolved.warehouse.id };
}
