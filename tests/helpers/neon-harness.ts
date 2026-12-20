/**
 * Real-PostgreSQL harness for the NEON business schema.
 *
 * PGlite is PostgreSQL 16 compiled to WASM: the same DDL, constraints, triggers
 * and transactional semantics as Neon, with no network and no credentials. The
 * files in `neon/migrations` are applied in filename order exactly as
 * `scripts/neon/schema.mjs` applies them to a real branch, so a test that passes
 * here has executed the real SQL — this is NOT a mock.
 *
 * HONEST LIMITS (do not overclaim):
 *   - PGlite owns ONE connection, so two transactions can never truly interleave.
 *     Concurrency is proved structurally (row locks + constraints) and by
 *     sequential replay, not by racing threads.
 *   - It is NOT a Neon branch: branching, connection pooling, the HTTP driver and
 *     Neon's server-side timeouts are not exercised here. Those are listed as
 *     NOT TESTED in docs/neon/TESTING_REPORT.md.
 *   - `auth.*`, `storage.*` and Supabase RLS do not exist here by design: Neon
 *     never sees them. Authorization happens in the application layer and is
 *     tested in tests/neon-authorization.test.ts.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { PGlite, type Transaction } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

import type { Queryable } from '@/lib/db/types';

const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'neon', 'migrations');
const ROLLBACKS_DIR = path.join(__dirname, '..', '..', 'neon', 'rollbacks');

export function neonMigrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();
}

export function readNeonMigration(file: string): string {
  return readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
}

export function readNeonRollback(file: string): string {
  return readFileSync(path.join(ROLLBACKS_DIR, file), 'utf8');
}

/**
 * A test database that is BOTH a `Queryable` and a transaction factory.
 *
 * `db.transaction(fn)` mirrors `withTransaction()` from lib/db/client.ts: the
 * callback receives a `Queryable` bound to one transaction and everything rolls
 * back when it throws. That is what lets the production repositories be tested
 * without knowing which driver is underneath.
 */
export interface BusinessDb extends Queryable {
  pg: PGlite;
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** A `Queryable` view of a PGlite database or transaction. */
export function asQueryable(target: PGlite | Transaction): Queryable {
  return {
    async query<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
      const result = await target.query(text, params as unknown[]);
      return result.rows as T[];
    },
  };
}

/**
 * Builds a database with every Neon migration applied.
 *
 * Throws with the failing FILE name, so a broken migration is obvious instead of
 * surfacing as a confusing failure inside the first test that queries a table.
 */
export async function createBusinessDb(options: { upTo?: string; skip?: string[] } = {}): Promise<BusinessDb> {
  const pg = new PGlite({ extensions: { uuid_ossp } });
  for (const file of neonMigrationFiles()) {
    if (options.upTo && file > options.upTo) break;
    if (options.skip?.includes(file)) continue;
    try {
      await pg.exec(readNeonMigration(file));
      // Record the migration exactly as scripts/neon/schema.mjs does, so
      // lib/db/health.ts sees a realistic ledger instead of an empty one.
      await pg.query(
        `insert into business.schema_migrations (version, name, checksum)
         values ($1, $2, 'test-harness') on conflict (version) do nothing`,
        [file.slice(0, 4), file]
      );
    } catch (error) {
      throw new Error(`Neon migration ${file} failed: ${(error as Error).message}`);
    }
  }

  const queryable = asQueryable(pg);
  return {
    pg,
    query: queryable.query.bind(queryable),
    transaction: <T>(fn: (tx: Queryable) => Promise<T>) => inTransaction(pg, fn),
    close: () => pg.close(),
  };
}

/**
 * Runs `fn` inside a real transaction on the harness database, rolling back when
 * it throws — the same contract as `withTransaction()` in
 * lib/db/client.ts, without the pool.
 */
export async function inTransaction<T>(db: PGlite, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx: Transaction) => fn(asQueryable(tx)));
}

// ---------------------------------------------------------------------------
// Fixtures. Deliberately minimal and explicit: every value a test depends on is
// passed in, so a schema change breaks the fixture loudly.
// ---------------------------------------------------------------------------

export interface CatalogueFixture {
  areaId: string;
  warehouseId: string;
  brandId: string;
  categoryId: string;
  productId: string;
  packId: string;
}

export async function createCatalogue(
  db: Queryable | PGlite,
  overrides: { sku?: string; price?: number; stock?: number; gstPercent?: number; hsn?: string | null } = {}
): Promise<CatalogueFixture> {
  const query = db instanceof PGlite ? asQueryable(db) : db;
  const suffix = Math.random().toString(36).slice(2, 8);

  const [area] = await query.query<{ id: string }>(
    `insert into business.areas (name, district) values ($1, 'Gaya') returning id`,
    [`Area ${suffix}`]
  );
  const [warehouse] = await query.query<{ id: string }>(
    `insert into business.warehouses (name, area_id) values ($1, $2) returning id`,
    [`Warehouse ${suffix}`, area!.id]
  );
  const [brand] = await query.query<{ id: string }>(
    `insert into business.brands (name) values ($1) returning id`,
    [`Brand ${suffix}`]
  );
  const [category] = await query.query<{ id: string }>(
    `insert into business.categories (name, compliance_scope) values ($1, 'approved') returning id`,
    [`Category ${suffix}`]
  );
  const [product] = await query.query<{ id: string }>(
    `insert into business.products
       (sku_code, name, brand_id, category_id, unit, base_price, gst_percent, hsn_code)
     values ($1, $2, $3, $4, 'piece', $5, $6, $7)
     returning id`,
    [
      overrides.sku ?? `SKU-${suffix}`,
      `Product ${suffix}`,
      brand!.id,
      category!.id,
      overrides.price ?? 100,
      overrides.gstPercent ?? 18,
      overrides.hsn === undefined ? '34013000' : overrides.hsn,
    ]
  );
  const [pack] = await query.query<{ id: string }>(
    `insert into business.product_packs
       (product_id, pack_name, pack_sku_code, base_price, case_price, stock_quantity)
     values ($1, 'Single', $2, $3, $4, $5)
     returning id`,
    [product!.id, `PACK-${suffix}`, overrides.price ?? 100, (overrides.price ?? 100) * 10, overrides.stock ?? 50]
  );
  const openingStock = overrides.stock ?? 50;
  await query.query(
    `insert into business.inventory_stock (product_id, warehouse_id, quantity)
     values ($1, $2, $3)`,
    [product!.id, warehouse!.id, openingStock]
  );
  // Every unit that exists has a ledger row. Opening stock is a movement like any
  // other, which is what makes "ledger net == live balance" a true invariant
  // (and not an accident of how a fixture seeded the table).
  if (openingStock > 0) {
    await query.query(
      `insert into business.stock_movements
         (product_id, warehouse_id, movement_type, quantity, previous_quantity, new_quantity, direction, reason)
       values ($1, $2, 'opening_stock', $3, 0, $3, 'in', 'test fixture opening stock')`,
      [product!.id, warehouse!.id, openingStock]
    );
  }

  return {
    areaId: area!.id,
    warehouseId: warehouse!.id,
    brandId: brand!.id,
    categoryId: category!.id,
    productId: product!.id,
    packId: pack!.id,
  };
}

/** Creates a retailer + identity account with a deterministic role/status. */
export async function createRetailerAccount(
  db: Queryable | PGlite,
  options: { status?: 'active' | 'pending' } = {}
): Promise<{ userId: string; retailerId: string; areaId: string }> {
  const query = db instanceof PGlite ? asQueryable(db) : db;
  const [area] = await query.query<{ id: string }>(
    `insert into business.areas (name) values ($1) returning id`,
    [`Retailer Area ${Math.random().toString(36).slice(2, 8)}`]
  );
  const userId = crypto.randomUUID();
  await query.query(
    `insert into identity.accounts (user_id, email, full_name, role, status)
     values ($1, $2, 'Test Retailer', 'retailer', 'active')`,
    [userId, `retailer-${userId.slice(0, 8)}@test.local`]
  );
  await query.query(
    `insert into business.retailers (id, shop_name, area_id, status, approved_by, approved_at)
     values ($1, 'Test Kirana', $2, $3, $1, now())`,
    [userId, area!.id, options.status === 'pending' ? 'pending_approval' : 'active']
  );
  return { userId, retailerId: userId, areaId: area!.id };
}
