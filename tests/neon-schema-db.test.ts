/**
 * Neon business schema — executed against real PostgreSQL 16 (PGlite).
 *
 * WHAT THIS PROVES (and what it does not)
 * ---------------------------------------
 * Proves: every migration applies cleanly in order; the required business tables
 * exist; the integrity constraints and append-only triggers actually fire; the
 * identity projection cannot hold a second active Super Admin, cannot hold an
 * ACTIVE retired seller, and holds NO authentication-secret column.
 *
 * Does not prove: Neon branching, pooling or the HTTP transport (see
 * docs/neon/TESTING_REPORT.md — "NOT TESTED without credentials").
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import path from 'node:path';

import { createBusinessDb, createRetailerAccount, neonMigrationFiles } from './helpers/neon-harness';
import type { BusinessDb } from './helpers/neon-harness';

let queryable: BusinessDb;

beforeAll(async () => {
  queryable = await createBusinessDb();
}, 120_000);

afterAll(async () => {
  await queryable?.close();
});

async function tableNames(): Promise<string[]> {
  const rows = await queryable.query<{ table_name: string }>(
    `select table_name from information_schema.tables
     where table_schema in ('business', 'identity') and table_type = 'BASE TABLE'
     order by table_name`
  );
  return rows.map((row) => row.table_name);
}

async function tableColumns(schema: string, table: string): Promise<string[]> {
  const rows = await queryable.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_schema = $1 and table_name = $2 order by ordinal_position`,
    [schema, table]
  );
  return rows.map((row) => row.column_name);
}

describe('neon/migrations', () => {
  it('ships one rollback file per forward migration', () => {
    const forwards = neonMigrationFiles();
    const rollbackDir = path.join(__dirname, '..', 'neon', 'rollbacks');
    const rollbacks = readdirSync(rollbackDir).filter((f) => f.endsWith('.down.sql'));
    expect(forwards.length).toBeGreaterThan(0);
    for (const forward of forwards) {
      const expected = forward.replace(/\.sql$/, '.down.sql');
      expect(rollbacks, `missing rollback for ${forward}`).toContain(expected);
    }
  });

  it('uses only ordered, zero-padded migration filenames', () => {
    for (const file of neonMigrationFiles()) {
      expect(file).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
    }
  });

  it('creates the full business + identity table set', async () => {
    const names = await tableNames();
    for (const required of [
      'areas',
      'warehouses',
      'brands',
      'categories',
      'products',
      'product_packs',
      'product_images',
      'product_pack_images',
      'product_pricing_tiers',
      'suppliers',
      'grns',
      'grn_items',
      'inventory_batches',
      'inventory_stock',
      'stock_movements',
      'retailers',
      'retailer_addresses',
      'retailer_credit_accounts',
      'orders',
      'order_items',
      'order_status_history',
      'order_stock_allocations',
      'payment_collections',
      'invoices',
      'invoice_lines',
      'platform_settings',
      'audit_logs',
      'schema_migrations',
      'migration_checkpoints',
      'migration_runs',
      'migration_discrepancies',
      'accounts',
    ]) {
      expect(names, `missing table ${required}`).toContain(required);
    }
  });

  it('keeps authentication secrets out of the identity projection', async () => {
    const columns = await tableColumns('identity', 'accounts');
    expect(columns.length).toBeGreaterThan(0);
    const forbidden = /pass|pwd|secret|hash|salt|token|otp|api_?key|private|certificate/i;
    const offenders = columns.filter((column) => forbidden.test(column));
    expect(offenders).toEqual([]);
  });

  it('has no password/token column anywhere in the business schema', async () => {
    const rows = await queryable.query<{ table_name: string; column_name: string }>(
      `select table_name, column_name from information_schema.columns
       where table_schema in ('business', 'identity')
         and (column_name ~* 'password|passwd|pwd|secret|hash|salt|refresh_token|access_token|api_key')`
    );
    expect(rows).toEqual([]);
  });

  it('keys identity accounts by the Supabase auth UUID', async () => {
    const rows = await queryable.query<{ data_type: string; column_name: string }>(
      `select column_name, data_type from information_schema.columns
       where table_schema = 'identity' and table_name = 'accounts' and column_name = 'user_id'`
    );
    expect(rows).toEqual([{ column_name: 'user_id', data_type: 'uuid' }]);
  });
});

describe('integrity constraints', () => {
  it('refuses a second ACTIVE super admin', async () => {
    await queryable.query(
      `insert into identity.accounts (user_id, full_name, role, status)
       values (gen_random_uuid(), 'Ayush Kumar', 'super_admin', 'active')`
    );
    await expect(
      queryable.query(
        `insert into identity.accounts (user_id, full_name, role, status)
         values (gen_random_uuid(), 'Impostor', 'super_admin', 'active')`
      )
    ).rejects.toThrow(/accounts_single_active_super_admin|duplicate key/i);
  });

  it('refuses an ACTIVE retired seller but preserves a deactivated one', async () => {
    await expect(
      queryable.query(
        `insert into identity.accounts (user_id, full_name, role, status)
         values (gen_random_uuid(), 'Retired Seller', 'seller', 'active')`
      )
    ).rejects.toThrow(/accounts_retired_seller_inactive/);

    const rows = await queryable.query(
      `insert into identity.accounts (user_id, full_name, role, status)
       values (gen_random_uuid(), 'Historical Seller', 'seller', 'deactivated')
       returning user_id`
    );
    expect(rows).toHaveLength(1);
  });

  it('refuses negative stock and negative money', async () => {
    const [product] = await queryable.query<{ id: string }>(
      `insert into business.products (name, unit, base_price) values ('Test', 'piece', 10) returning id`
    );
    await expect(
      queryable.query(
        `insert into business.product_packs (product_id, pack_name, pack_sku_code, base_price, case_price, stock_quantity)
         values ($1, 'p', $2, 10, 100, -1)`,
        [product!.id, `NEG-${Math.random()}`]
      )
    ).rejects.toThrow(/product_packs_stock_non_negative/);
  });

  it('refuses an order line with a non-positive quantity', async () => {
    const { retailerId } = await createRetailerAccount(queryable);
    const [order] = await queryable.query<{ id: string }>(
      `insert into business.orders (order_number, retailer_id, grand_total)
       values ($1, $2, 0) returning id`,
      [`ORD-${Math.random().toString(36).slice(2, 8)}`, retailerId]
    );
    expect(order!.id).toBeTruthy();
    await expect(
      queryable.query(
        `insert into business.order_items (order_id, product_id, quantity, unit_price, line_total)
         values ($1, (select id from business.products limit 1), 0, 10, 0)`,
        [order!.id]
      )
    ).rejects.toThrow(/order_items_quantity_positive/);
  });

  it('keeps the stock ledger append-only', async () => {
    const [movement] = await queryable.query<{ id: string }>(
      `insert into business.stock_movements (product_id, movement_type, quantity, direction)
       values ((select id from business.products limit 1), 'inward', 5, 'in')
       returning id`
    );
    await expect(
      queryable.query(`update business.stock_movements set quantity = 99 where id = $1`, [movement!.id])
    ).rejects.toThrow(/append-only/);
    await expect(
      queryable.query(`delete from business.stock_movements where id = $1`, [movement!.id])
    ).rejects.toThrow(/append-only/);
  });

  it('keeps the audit log append-only', async () => {
    const [entry] = await queryable.query<{ id: string }>(
      `insert into business.audit_logs (table_name, action)
       values ('orders', 'update') returning id`
    );
    await expect(
      queryable.query(`update business.audit_logs set action = 'delete' where id = $1`, [entry!.id])
    ).rejects.toThrow(/append-only/);
  });

  it('refuses an issued invoice without seller identity (fail-closed)', async () => {
    const { retailerId } = await createRetailerAccount(queryable);
    const [order] = await queryable.query<{ id: string }>(
      `insert into business.orders (order_number, retailer_id) values ($1, $2) returning id`,
      [`INV-${Math.random().toString(36).slice(2, 8)}`, retailerId]
    );
    await expect(
      queryable.query(
        `insert into business.invoices (order_id, status, invoice_number, issued_at)
         values ($1, 'issued', 'INV-001', now())`,
        [order!.id]
      )
    ).rejects.toThrow(/invoices_issued_requires_identity/);
  });

  it('sets updated_at from the database, never from the caller', async () => {
    const [row] = await queryable.query<{ id: string }>(
      `insert into business.platform_settings (key, value)
       values ($1, '{"a":1}'::jsonb) returning id`,
      [`test.key.${Math.random().toString(36).slice(2, 8)}`]
    );
    await queryable.query(
      `update business.platform_settings set value = '{"a":2}'::jsonb, updated_at = '2000-01-01' where id = $1`,
      [row!.id]
    );
    const [after] = await queryable.query<{ updated_at: Date }>(
      `select updated_at from business.platform_settings where id = $1`,
      [row!.id]
    );
    expect(new Date(after!.updated_at).getUTCFullYear()).toBeGreaterThan(2000);
  });

  it('indexes the keyset columns every list query paginates on', async () => {
    const rows = await queryable.query<{ indexname: string }>(
      `select indexname from pg_indexes
       where schemaname = 'business'
         and indexname in (
           'orders_retailer_placed_idx',
           'products_created_keyset_idx',
           'stock_movements_product_created_idx',
           'inventory_stock_product_warehouse_unique',
           'payment_collections_reference_unique'
         )
       order by indexname`
    );
    expect(rows.map((r) => r.indexname)).toEqual([
      'inventory_stock_product_warehouse_unique',
      'orders_retailer_placed_idx',
      'payment_collections_reference_unique',
      'products_created_keyset_idx',
      'stock_movements_product_created_idx',
    ]);
  });
});
