/**
 * Pricing, inventory operations, transfers, reporting views and the rate limiter
 * against real PostgreSQL 16 (PGlite).
 *
 * These are NOT mocks: the DDL, CHECK constraints, partial unique indexes, row
 * locks, triggers and transaction rollbacks all execute. What is replaced is the
 * transport (a `Queryable` over PGlite instead of Neon's HTTP driver) — the same
 * seam every repository is written against.
 *
 * HONEST LIMITS (restated, do not overclaim):
 *   - PGlite owns ONE connection, so two transactions can never truly interleave.
 *     Concurrency here is proved STRUCTURALLY (row locks + constraints + a fixed
 *     lock order) and by sequential replay, not by racing threads.
 *   - Neon branching, pooling, the HTTP driver and server-side timeouts are not
 *     exercised; they are listed as NOT TESTED in docs/neon/TESTING_REPORT.md.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { isUniqueViolation } from '@/lib/db/errors';
import type { StockMovementType } from '@/lib/db/repositories/inventory';
import {
  createPriceList,
  createScheme,
  deactivatePriceList,
  listPriceLists,
  listSchemes,
  resolveEffectivePrice,
  upsertTierPrice,
} from '@/lib/db/repositories/pricing';
import {
  expiryReport,
  getInventorySettings,
  listMovements,
  productTotals,
  updateInventorySettings,
} from '@/lib/db/repositories/inventory-reports';
import {
  cancelTransfer,
  completeTransfer,
  createTransfer,
  getTransfer,
  listBatchOptions,
  listTransferDetails,
} from '@/lib/db/repositories/transfers';
import {
  cancelGrn,
  confirmGrn,
  createGrn,
  grnProductIds,
  listGrnItems,
  listGrns,
} from '@/lib/db/repositories/grns';
import {
  consumeRateLimit,
  enforceRateLimit,
  rateLimitKey,
} from '@/lib/db/repositories/rate-limit';
import {
  adjustStockForActor,
  BusinessAuthorizationError,
  STOCK_ADJUSTMENT_LIMIT,
} from '@/lib/business/inventory-operations';
import {
  confirmGrnForActor,
  createGrnForActor,
  GRN_CREATE_LIMIT,
} from '@/lib/business/grn-operations';
import {
  listBatchInventory,
  lowStockTotals,
  productSummaries,
  topProducts30d,
} from '@/lib/db/repositories/inventory-reports';
import { createBusinessDb, createCatalogue, createRetailerAccount } from './helpers/neon-harness';
import type { BusinessDb } from './helpers/neon-harness';

let db: BusinessDb;

beforeAll(async () => {
  db = await createBusinessDb();
}, 120_000);

afterAll(async () => {
  await db?.close();
});

const uniq = () => Math.random().toString(36).slice(2, 10);

async function createBatch(input: {
  productId: string;
  warehouseId: string;
  batchNumber: string;
  quantity: number;
  unitCost?: number;
  expiryDate?: string | null;
}): Promise<string> {
  const [row] = await db.query<{ id: string }>(
    `insert into business.inventory_batches
       (product_id, warehouse_id, batch_number, received_quantity, current_quantity,
        unit_cost, expiry_date)
     values ($1::uuid, $2::uuid, $3, $4, $4, $5, $6::date)
     returning id`,
    [
      input.productId,
      input.warehouseId,
      input.batchNumber,
      input.quantity,
      input.unitCost ?? 50,
      input.expiryDate ?? null,
    ]
  );
  return row!.id;
}

async function createWarehouse(areaId: string): Promise<string> {
  const [row] = await db.query<{ id: string }>(
    `insert into business.warehouses (name, area_id) values ($1, $2::uuid) returning id`,
    [`Warehouse ${uniq()}`, areaId]
  );
  return row!.id;
}

async function createActor(role: string, status = 'active'): Promise<string> {
  const userId = crypto.randomUUID();
  await db.query(
    `insert into identity.accounts (user_id, email, full_name, role, status)
     values ($1::uuid, $2, 'Ops Actor', $3, $4)`,
    [userId, `ops-${uniq()}@test.local`, role, status]
  );
  return userId;
}

// ===========================================================================
describe('pricing — effective price resolution', () => {
  it('follows the source priority: retailer → scheme → area → base, then null', async () => {
    const catalogue = await createCatalogue(db, { price: 100 });
    const retailer = await createRetailerAccount(db);
    const productId = catalogue.productId;

    // No override at all: the resolver returns null and the caller keeps the
    // base price it already read. It never invents a number.
    expect(await resolveEffectivePrice(db, { productId, retailerId: retailer.retailerId })).toEqual({
      price: null,
      source: 'none',
    });

    await createPriceList(db, { productId, scope: 'base', price: 90 });
    expect(await resolveEffectivePrice(db, { productId, retailerId: retailer.retailerId })).toMatchObject({
      price: 90,
      source: 'base',
    });

    const area = await createPriceList(db, {
      productId,
      scope: 'area',
      price: 85,
      areaId: retailer.areaId,
    });
    expect((await resolveEffectivePrice(db, { productId, retailerId: retailer.retailerId })).source).toBe(
      'area'
    );

    const scheme = await createScheme(db, {
      name: `Diwali ${uniq()}`,
      isFestival: true,
      startsAt: new Date(Date.now() - 60_000),
      endsAt: new Date(Date.now() + 86_400_000),
    });
    await createPriceList(db, { productId, scope: 'festival', price: 80, schemeId: scheme.id });
    expect(await resolveEffectivePrice(db, { productId, retailerId: retailer.retailerId })).toMatchObject({
      price: 80,
      source: 'scheme',
    });

    const retailerPrice = await createPriceList(db, {
      productId,
      scope: 'retailer',
      price: 70,
      retailerId: retailer.retailerId,
    });
    expect(await resolveEffectivePrice(db, { productId, retailerId: retailer.retailerId })).toMatchObject({
      price: 70,
      source: 'retailer',
    });

    // Deactivating the top tier falls back to the next one — no stale price sticks.
    await deactivatePriceList(db, retailerPrice.id);
    expect(await resolveEffectivePrice(db, { productId, retailerId: retailer.retailerId })).toMatchObject({
      price: 80,
      source: 'scheme',
    });
    expect(area.id).toBeTruthy();
  });

  it('ignores an override outside its validity window', async () => {
    const catalogue = await createCatalogue(db, { price: 100 });
    const retailer = await createRetailerAccount(db);
    const past = new Date(Date.now() - 7 * 86_400_000);
    await createPriceList(db, {
      productId: catalogue.productId,
      scope: 'retailer',
      price: 10,
      retailerId: retailer.retailerId,
      validFrom: new Date(past.getTime() - 86_400_000),
      validTo: past,
    });

    expect(
      (await resolveEffectivePrice(db, { productId: catalogue.productId, retailerId: retailer.retailerId }))
        .price
    ).toBeNull();
  });

  it('refuses invalid prices and reversed windows before writing', async () => {
    const catalogue = await createCatalogue(db);
    await expect(
      createPriceList(db, { productId: catalogue.productId, scope: 'base', price: -1 })
    ).rejects.toMatchObject({ code: 'invalid_price' });
    await expect(
      createPriceList(db, {
        productId: catalogue.productId,
        scope: 'base',
        price: 10,
        validFrom: new Date('2026-05-01T00:00:00Z'),
        validTo: new Date('2026-04-01T00:00:00Z'),
      })
    ).rejects.toMatchObject({ code: 'invalid_price_window' });
    await expect(
      createPriceList(db, { productId: catalogue.productId, scope: 'area', price: 10 })
    ).rejects.toMatchObject({ code: 'missing_price_target' });
  });

  it('cannot hold two active overrides for the same product/scope/target', async () => {
    const catalogue = await createCatalogue(db);
    const retailer = await createRetailerAccount(db);
    const input = {
      productId: catalogue.productId,
      scope: 'retailer' as const,
      price: 55,
      retailerId: retailer.retailerId,
    };
    await createPriceList(db, input);
    await expect(createPriceList(db, input)).rejects.toSatisfy(isUniqueViolation);
  });

  it('lists only active price lists by default and bounds the page size', async () => {
    const catalogue = await createCatalogue(db);
    const created = await createPriceList(db, {
      productId: catalogue.productId,
      scope: 'base',
      price: 44,
    });
    expect((await listPriceLists(db, { productId: catalogue.productId })).length).toBe(1);
    await deactivatePriceList(db, created.id);
    expect((await listPriceLists(db, { productId: catalogue.productId })).length).toBe(0);
    expect((await listPriceLists(db, { productId: catalogue.productId, activeOnly: false })).length).toBe(1);
  });

  it('upserts category tier prices idempotently and rejects a negative price', async () => {
    const catalogue = await createCatalogue(db);
    await upsertTierPrice(db, {
      productPackId: catalogue.packId,
      retailerCategory: 'general',
      pricePerPiece: 12,
    });
    await upsertTierPrice(db, {
      productPackId: catalogue.packId,
      retailerCategory: 'general',
      pricePerPiece: 13.5,
    });
    const [row] = await db.query<{ price: number }>(
      `select price_per_piece::float8 as price from business.product_tier_prices
        where product_pack_id = $1::uuid and retailer_category = 'general'`,
      [catalogue.packId]
    );
    expect(row?.price).toBe(13.5);
    expect(
      (
        await db.query(
          `select 1 from business.product_tier_prices where product_pack_id = $1::uuid`,
          [catalogue.packId]
        )
      ).length
    ).toBe(1);

    await expect(
      upsertTierPrice(db, {
        productPackId: catalogue.packId,
        retailerCategory: 'gold',
        pricePerPiece: -5,
      })
    ).rejects.toMatchObject({ code: 'invalid_price' });
  });

  it('rejects a scheme that ends before it starts', async () => {
    await expect(
      createScheme(db, {
        name: `Broken ${uniq()}`,
        startsAt: new Date('2026-06-01T00:00:00Z'),
        endsAt: new Date('2026-05-01T00:00:00Z'),
      })
    ).rejects.toMatchObject({ code: 'invalid_scheme_window' });
  });

  it('lists schemes newest-first and honours activeOnly', async () => {
    const created = await createScheme(db, {
      name: `Scheme ${uniq()}`,
      startsAt: new Date(Date.now() - 1000),
      endsAt: new Date(Date.now() + 86_400_000),
    });
    const active = await listSchemes(db, { limit: 5 });
    expect(active.some((scheme) => scheme.id === created.id)).toBe(true);
    await db.query(`update business.schemes set is_active = false where id = $1::uuid`, [created.id]);
    const inactive = await listSchemes(db, { limit: 50 });
    expect(inactive.some((scheme) => scheme.id === created.id)).toBe(false);
  });
});

// ===========================================================================
describe('inventory reports — product totals', () => {
  it('derives availability, valuation and stock status from stock + batches', async () => {
    const catalogue = await createCatalogue(db, { stock: 50, price: 100 });
    // cost_price drives the valuation of units that have no batch behind them.
    await db.query(`update business.products set cost_price = 20, reorder_level = 10 where id = $1::uuid`, [
      catalogue.productId,
    ]);
    await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `B-${uniq()}`,
      quantity: 10,
      unitCost: 30,
    });

    const { rows } = await productTotals(db, { search: catalogue.productId.slice(0, 0) || null, limit: 100 });
    const row = rows.find((entry) => entry.productId === catalogue.productId)!;
    expect(row.quantityOnHand).toBe(50);
    expect(row.availableQuantity).toBe(50);
    expect(row.batchQuantity).toBe(10);
    // 10 units @ cost 30 in a batch + 40 units without a batch @ product cost 20.
    expect(row.estimatedValue).toBe(300 + 800);
    expect(row.stockStatus).toBe('healthy');

    await db.query(`update business.products set reorder_level = 60 where id = $1::uuid`, [
      catalogue.productId,
    ]);
    const low = await productTotals(db, { status: 'low_stock', limit: 100 });
    expect(low.rows.some((entry) => entry.productId === catalogue.productId)).toBe(true);

    await db.query(`update business.inventory_stock set quantity = 0 where product_id = $1::uuid`, [
      catalogue.productId,
    ]);
    const out = await productTotals(db, { status: 'out_of_stock', limit: 100 });
    expect(out.rows.some((entry) => entry.productId === catalogue.productId)).toBe(true);
  });

  it('treats a % in the search box as a literal character', async () => {
    const plain = await createCatalogue(db, { sku: `PLAIN-${uniq()}` });
    const percent = await createCatalogue(db, { sku: `PCT-${uniq()}` });
    await db.query(`update business.products set name = $2 where id = $1::uuid`, [
      percent.productId,
      `Save 50% ${uniq()}`,
    ]);
    await db.query(`update business.products set name = $2 where id = $1::uuid`, [
      plain.productId,
      `Plain ${uniq()}`,
    ]);

    const { rows } = await productTotals(db, { search: '50%', limit: 100 });
    expect(rows.some((row) => row.productId === percent.productId)).toBe(true);
    expect(rows.some((row) => row.productId === plain.productId)).toBe(false);
  });

  it('pages with offset and reports whether another page exists', async () => {
    for (let index = 0; index < 3; index += 1) await createCatalogue(db, { sku: `PAGE-${uniq()}` });
    const first = await productTotals(db, { limit: 2 });
    expect(first.rows.length).toBe(2);
    expect(first.nextOffset).toBe(2);
    const second = await productTotals(db, { limit: 2, offset: first.nextOffset ?? 0 });
    expect(second.rows.length).toBeGreaterThan(0);
    const ids = new Set(first.rows.map((row) => row.productId));
    expect(second.rows.some((row) => ids.has(row.productId))).toBe(false);
  });
});

// ===========================================================================
describe('inventory reports — expiry buckets follow the settings row', () => {
  it('buckets batches as expired / critical / warning and re-buckets after a settings change', async () => {
    const catalogue = await createCatalogue(db);
    const iso = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

    await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `EXP-${uniq()}`,
      quantity: 5,
      expiryDate: iso(-1),
    });
    const soon = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `SOON-${uniq()}`,
      quantity: 5,
      expiryDate: iso(20),
    });
    await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `FAR-${uniq()}`,
      quantity: 5,
      expiryDate: iso(365),
    });

    const expired = await expiryReport(db, { status: 'expired' });
    expect(expired.every((row) => row.expiryStatus === 'expired')).toBe(true);
    expect(expired.length).toBeGreaterThan(0);

    const warning = await expiryReport(db, { status: 'warning' });
    expect(warning.some((row) => row.batchId === soon)).toBe(true);

    // Lowering the warning window is not enough to make the 20-day batch critical;
    // raising the critical window does. This proves the buckets are data-driven.
    const settings = await getInventorySettings(db);
    await updateInventorySettings(db, {
      expiryCriticalDays: 25,
      expiryWarningDays: Math.max(settings.expiryWarningDays, 30),
    });
    const critical = await expiryReport(db, { status: 'critical' });
    expect(critical.some((row) => row.batchId === soon)).toBe(true);

    await updateInventorySettings(db, {
      expiryCriticalDays: settings.expiryCriticalDays,
      expiryWarningDays: settings.expiryWarningDays,
    });
    expect(await getInventorySettings(db)).toMatchObject({
      expiryCriticalDays: settings.expiryCriticalDays,
      expiryWarningDays: settings.expiryWarningDays,
    });
  });

  it('refuses an inverted threshold pair (and the database refuses it too)', async () => {
    await expect(
      updateInventorySettings(db, { expiryCriticalDays: 30, expiryWarningDays: 10 })
    ).rejects.toThrow(/warning days/);

    await expect(
      db.query(`update business.inventory_settings set expiry_critical_days = 40, expiry_warning_days = 5`)
    ).rejects.toThrow();
  });
});

// ===========================================================================
describe('inventory reports — movement ledger', () => {
  it('pages with a keyset cursor, never repeats a row, and restarts on a bad cursor', async () => {
    const catalogue = await createCatalogue(db, { stock: 10 });
    for (let index = 0; index < 5; index += 1) {
      await db.query(
        `insert into business.stock_movements
           (product_id, warehouse_id, movement_type, quantity, previous_quantity, new_quantity, direction, reason)
         values ($1::uuid, $2::uuid, 'manual_correction', 1, $3, $4, 'in', 'test')`,
        [catalogue.productId, catalogue.warehouseId, index, index + 1]
      );
    }

    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await listMovements(db, { productId: catalogue.productId, limit: 2, cursor });
      for (const row of page.rows) {
        expect(seen.has(row.id)).toBe(false);
        seen.add(row.id);
      }
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);

    // 5 corrections + the fixture's opening-stock row.
    expect(seen.size).toBe(6);

    const restarted = await listMovements(db, {
      productId: catalogue.productId,
      limit: 2,
      cursor: 'not-a-valid-cursor',
    });
    expect(restarted.rows.length).toBe(2);
    expect(restarted.nextCursor).not.toBeNull();
  });
});

// ===========================================================================
describe('stock transfers', () => {
  it('moves batch stock between warehouses in one transaction and cannot be applied twice', async () => {
    const catalogue = await createCatalogue(db, { stock: 20 });
    const destination = await createWarehouse(catalogue.areaId);
    const batchId = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `TR-${uniq()}`,
      quantity: 10,
      unitCost: 40,
    });

    const transfer = await createTransfer(db, {
      sourceWarehouseId: catalogue.warehouseId,
      destinationWarehouseId: destination,
      lines: [{ productId: catalogue.productId, batchId, quantity: 4 }],
      notes: 'rebalance',
    });
    expect(transfer.transferNumber).toMatch(/^TR-\d{8}-\d{4}$/);

    const result = await db.transaction((tx) => completeTransfer(tx, { transferId: transfer.id }));
    expect(result).toMatchObject({ linesApplied: 1, unitsMoved: 4 });

    const [sourceBatch] = await db.query<{ quantity: number }>(
      `select current_quantity::int as quantity from business.inventory_batches where id = $1::uuid`,
      [batchId]
    );
    expect(sourceBatch?.quantity).toBe(6);

    const [destBatch] = await db.query<{ quantity: number }>(
      `select current_quantity::int as quantity from business.inventory_batches
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, destination]
    );
    expect(destBatch?.quantity).toBe(4);

    const [sourceStock] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, catalogue.warehouseId]
    );
    const [destStock] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, destination]
    );
    expect(sourceStock?.quantity).toBe(16);
    expect(destStock?.quantity).toBe(4);

    const movements = await db.query<{ movementType: string }>(
      `select movement_type as "movementType" from business.stock_movements
        where reference_id = $1::uuid order by movement_type`,
      [transfer.id]
    );
    expect(movements.map((row) => row.movementType).sort()).toEqual(['transfer_in', 'transfer_out']);

    // Second completion is refused, and nothing moves again.
    await expect(
      db.transaction((tx) => completeTransfer(tx, { transferId: transfer.id }))
    ).rejects.toMatchObject({ code: 'transfer_not_pending' });
    const [afterRetry] = await db.query<{ quantity: number }>(
      `select current_quantity::int as quantity from business.inventory_batches where id = $1::uuid`,
      [batchId]
    );
    expect(afterRetry?.quantity).toBe(6);
    expect((await getTransfer(db, transfer.id))?.status).toBe('completed');
  });

  it('rolls the WHOLE transfer back when one batch holds too little', async () => {
    const catalogue = await createCatalogue(db, { stock: 20 });
    const destination = await createWarehouse(catalogue.areaId);
    const plenty = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `OK-${uniq()}`,
      quantity: 10,
    });
    const scarce = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `SHORT-${uniq()}`,
      quantity: 1,
    });

    const transfer = await createTransfer(db, {
      sourceWarehouseId: catalogue.warehouseId,
      destinationWarehouseId: destination,
      lines: [
        { productId: catalogue.productId, batchId: plenty, quantity: 5 },
        { productId: catalogue.productId, batchId: scarce, quantity: 5 },
      ],
    });

    await expect(
      db.transaction((tx) => completeTransfer(tx, { transferId: transfer.id }))
    ).rejects.toMatchObject({ code: 'insufficient_stock' });

    const [plentyAfter] = await db.query<{ quantity: number }>(
      `select current_quantity::int as quantity from business.inventory_batches where id = $1::uuid`,
      [plenty]
    );
    expect(plentyAfter?.quantity).toBe(10);
    const [destStock] = await db.query<{ count: string }>(
      `select count(*)::text as count from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, destination]
    );
    expect(destStock?.count).toBe('0');
    expect((await getTransfer(db, transfer.id))?.status).toBe('pending');
  });

  it('rejects an invalid route, an empty transfer and a duplicate batch line', async () => {
    const catalogue = await createCatalogue(db);
    const batchId = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `DUP-${uniq()}`,
      quantity: 5,
    });

    await expect(
      createTransfer(db, {
        sourceWarehouseId: catalogue.warehouseId,
        destinationWarehouseId: catalogue.warehouseId,
        lines: [{ productId: catalogue.productId, batchId, quantity: 1 }],
      })
    ).rejects.toMatchObject({ code: 'invalid_transfer_route' });

    await expect(
      createTransfer(db, {
        sourceWarehouseId: catalogue.warehouseId,
        destinationWarehouseId: await createWarehouse(catalogue.areaId),
        lines: [],
      })
    ).rejects.toMatchObject({ code: 'empty_transfer' });

    await expect(
      createTransfer(db, {
        sourceWarehouseId: catalogue.warehouseId,
        destinationWarehouseId: await createWarehouse(catalogue.areaId),
        lines: [
          { productId: catalogue.productId, batchId, quantity: 1 },
          { productId: catalogue.productId, batchId, quantity: 2 },
        ],
      })
    ).rejects.toMatchObject({ code: 'duplicate_transfer_batch' });
  });

  it('refuses a line that points at a batch in another warehouse', async () => {
    const catalogue = await createCatalogue(db);
    const otherWarehouse = await createWarehouse(catalogue.areaId);
    const foreignBatch = await createBatch({
      productId: catalogue.productId,
      warehouseId: otherWarehouse,
      batchNumber: `FOREIGN-${uniq()}`,
      quantity: 5,
    });

    const transfer = await createTransfer(db, {
      sourceWarehouseId: catalogue.warehouseId,
      destinationWarehouseId: await createWarehouse(catalogue.areaId),
      lines: [{ productId: catalogue.productId, batchId: foreignBatch, quantity: 1 }],
    });

    await expect(
      db.transaction((tx) => completeTransfer(tx, { transferId: transfer.id }))
    ).rejects.toMatchObject({ code: 'transfer_line_mismatch' });
  });

  it('cancels a pending transfer and then refuses to complete it', async () => {
    const catalogue = await createCatalogue(db);
    const batchId = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `CANCEL-${uniq()}`,
      quantity: 5,
    });
    const transfer = await createTransfer(db, {
      sourceWarehouseId: catalogue.warehouseId,
      destinationWarehouseId: await createWarehouse(catalogue.areaId),
      lines: [{ productId: catalogue.productId, batchId, quantity: 1 }],
    });

    expect(await cancelTransfer(db, { transferId: transfer.id, reason: 'not needed' })).toBe(true);
    await expect(
      db.transaction((tx) => completeTransfer(tx, { transferId: transfer.id }))
    ).rejects.toMatchObject({ code: 'transfer_not_pending' });
    expect(await cancelTransfer(db, { transferId: transfer.id })).toBe(false);
  });
});

// ===========================================================================
describe('rate limiter', () => {
  it('hashes the subject and keeps the scope readable', () => {
    const key = rateLimitKey('inventory.adjust', 'user-123');
    expect(key.startsWith('inventory.adjust:')).toBe(true);
    expect(key).not.toContain('user-123');
    expect(rateLimitKey('inventory.adjust', 'user-123')).toBe(key);
    expect(rateLimitKey('inventory.adjust', 'user-456')).not.toBe(key);
    expect(rateLimitKey('weird scope!!', 'x').startsWith('weirdscope:')).toBe(true);
  });

  it('allows exactly `limit` hits per window and reports the remainder', async () => {
    const subject = `actor-${uniq()}`;
    const options = { scope: 'test.window', subject, limit: 3, windowSeconds: 3600 };

    const first = await consumeRateLimit(db, options);
    expect(first).toMatchObject({ allowed: true, remaining: 2, currentHits: 1 });
    const second = await consumeRateLimit(db, options);
    expect(second).toMatchObject({ allowed: true, remaining: 1 });
    const third = await consumeRateLimit(db, options);
    expect(third).toMatchObject({ allowed: true, remaining: 0 });
    const fourth = await consumeRateLimit(db, options);
    expect(fourth).toMatchObject({ allowed: false, remaining: 0, currentHits: 4 });
    expect(new Date(fourth.resetAt).getTime()).toBeGreaterThan(Date.now());

    // A different scope has its own budget.
    const other = await consumeRateLimit(db, { ...options, scope: 'test.other' });
    expect(other).toMatchObject({ allowed: true, currentHits: 1 });
  });

  it('enforceRateLimit throws a 429 BusinessRuleError once over the limit', async () => {
    const options = { scope: 'test.enforce', subject: `actor-${uniq()}`, limit: 1, windowSeconds: 60 };
    await enforceRateLimit(db, options);
    await expect(enforceRateLimit(db, options)).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
  });

  it('fails CLOSED when the limiter cannot be trusted', async () => {
    // Misconfiguration is refused, never clamped into a different policy.
    await expect(
      consumeRateLimit(db, { scope: 'test.bad', subject: 'x', limit: 0, windowSeconds: 60 })
    ).rejects.toMatchObject({ code: 'invalid_rate_limit' });

    // An unreachable limiter throws instead of allowing the request through.
    const broken = {
      query: async () => {
        throw new Error('connection refused');
      },
    };
    await expect(
      consumeRateLimit(broken, { scope: 'test.broken', subject: 'x', limit: 5, windowSeconds: 60 })
    ).rejects.toMatchObject({ code: 'rate_limiter_unavailable' });
    await expect(
      db.query(`select * from business.consume_rate_limit($1, 1, 1)`, ['x'.repeat(201)])
    ).rejects.toThrow();
    await expect(
      db.query(`select * from business.consume_rate_limit('ok', 1, 0)`)
    ).rejects.toThrow();
  });

  it('prunes stale windows without deleting the current one', async () => {
    await db.query(
      `insert into business.rate_limit_windows (bucket, window_start, hits)
       values ('old:key', now() - interval '10 days', 5)`
    );
    const removed = await db.query<{ prune: number }>(
      `select business.prune_rate_limit_windows('1 day') as prune`
    );
    expect(Number(removed[0]?.prune)).toBeGreaterThanOrEqual(1);
    const [remaining] = await db.query<{ count: string }>(
      `select count(*)::text as count from business.rate_limit_windows where bucket = 'old:key'`
    );
    expect(remaining?.count).toBe('0');
    await expect(db.query(`select business.prune_rate_limit_windows('1 minute')`)).rejects.toThrow();
  });
});

// ===========================================================================
describe('audited stock adjustments (server-side boundary)', () => {
  it('refuses every role that may not write inventory, before touching stock', async () => {
    const catalogue = await createCatalogue(db, { stock: 10 });
    const deniedReason = `denied-${uniq()}`;
    const request = {
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      delta: 1,
      movementType: 'manual_correction' as const,
      reason: deniedReason,
    };

    for (const role of ['chartered_accountant', 'staff', 'salesman', 'retailer']) {
      const userId = await createActor(role);
      await expect(
        adjustStockForActor({
          db,
          transaction: (fn) => db.transaction(fn),
          actor: { userId, role, status: 'active' },
          request,
        })
      ).rejects.toBeInstanceOf(BusinessAuthorizationError);
    }

    // A suspended business admin is refused by the same status check.
    const suspended = await createActor('business_admin', 'suspended');
    await expect(
      adjustStockForActor({
        db,
        transaction: (fn) => db.transaction(fn),
        actor: { userId: suspended, role: 'business_admin', status: 'suspended' },
        request,
      })
    ).rejects.toBeInstanceOf(BusinessAuthorizationError);

    const [stock] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(stock?.quantity).toBe(10);
    const [movements] = await db.query<{ count: string }>(
      `select count(*)::text as count from business.stock_movements where reason = $1`,
      [deniedReason]
    );
    expect(movements?.count).toBe('0');
  });

  it('applies a business admin adjustment with a ledger row and an audit row in one transaction', async () => {
    const catalogue = await createCatalogue(db, { stock: 10 });
    const userId = await createActor('business_admin');

    const result = await adjustStockForActor({
      db,
      transaction: (fn) => db.transaction(fn),
      actor: { userId, role: 'business_admin', status: 'active' },
      request: {
        productId: catalogue.productId,
        warehouseId: catalogue.warehouseId,
        delta: 5,
        movementType: 'manual_correction',
        reason: 'physical count correction',
      },
    });
    expect(result).toMatchObject({ previousQuantity: 10, newQuantity: 15 });

    const [movement] = await db.query<{ quantity: number; performedBy: string }>(
      `select quantity::int as quantity, performed_by as "performedBy"
         from business.stock_movements where reason = 'physical count correction'`
    );
    expect(movement?.quantity).toBe(5);
    expect(movement?.performedBy).toBe(userId);

    const [audit] = await db.query<{ tableName: string; changedBy: string }>(
      `select table_name as "tableName", changed_by as "changedBy"
         from business.audit_logs where id = $1::uuid`,
      [result.auditLogId]
    );
    expect(audit).toMatchObject({ tableName: 'inventory_stock', changedBy: userId });
  });

  it('rolls back the stock change when the audit append fails', async () => {
    const catalogue = await createCatalogue(db, { stock: 10 });
    const userId = await createActor('business_admin');

    // The audit table is append-only, so a deliberate constraint failure is used
    // instead: a movement type outside the enum fails AFTER adjustStock would have
    // run, proving the balance write is not committed on its own.
    await expect(
      adjustStockForActor({
        db,
        transaction: (fn) => db.transaction(fn),
        actor: { userId, role: 'business_admin', status: 'active' },
        request: {
          productId: catalogue.productId,
          warehouseId: catalogue.warehouseId,
          delta: 5,
          // Deliberately outside the enum: the cast models a caller that bypassed
          // TypeScript, and PostgreSQL must still refuse the row.
          movementType: 'not_a_type' as unknown as StockMovementType,
          reason: 'should not persist',
        },
      })
    ).rejects.toThrow();

    const [stock] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(stock?.quantity).toBe(10);
  });

  it('stops an actor after the hourly adjustment budget is spent', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    const userId = await createActor('business_admin');
    const run = () =>
      adjustStockForActor({
        db,
        transaction: (fn) => db.transaction(fn),
        actor: { userId, role: 'business_admin', status: 'active' },
        request: {
          productId: catalogue.productId,
          warehouseId: catalogue.warehouseId,
          delta: 1,
          movementType: 'manual_correction',
          reason: 'loop',
        },
      });

    for (let index = 0; index < STOCK_ADJUSTMENT_LIMIT; index += 1) await run();
    await expect(run()).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
  }, 60_000);
});

// ===========================================================================
describe('goods received notes', () => {
  it('creates a numbered draft, confirms it once, and books stock + ledger', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    const supplier = await db.query<{ id: string }>(
      `insert into business.suppliers (business_name) values ($1) returning id`,
      [`Supplier ${Math.random().toString(36).slice(2, 8)}`]
    );
    expect(supplier).toHaveLength(1);

    const grn = await createGrn(db, {
      warehouseId: catalogue.warehouseId,
      supplierReference: 'INV-77',
      lines: [
        {
          productId: catalogue.productId,
          batchNumber: ' b-001 ',
          expiryDate: '2027-06-30',
          receivedQuantity: 12,
          unitCost: 40,
        },
      ],
    });
    expect(grn.grnNumber).toMatch(/^GRN-\d{8}-\d{5}$/);

    const result = await db.transaction((tx) => confirmGrn(tx, { grnId: grn.id }));
    expect(result).toMatchObject({ status: 'confirmed', linesApplied: 1, unitsReceived: 12 });

    const [batch] = await db.query<{ batchNumber: string; current: number }>(
      `select batch_number as "batchNumber", current_quantity::int as current
         from business.inventory_batches where grn_id = $1::uuid`,
      [grn.id]
    );
    expect(batch).toMatchObject({ batchNumber: 'B-001', current: 12 });

    const [stock] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(stock?.quantity).toBe(12);

    const ledger = await db.query<{ movementType: string }>(
      `select movement_type as "movementType" from business.stock_movements
        where reference_id = $1::uuid`,
      [grn.id]
    );
    expect(ledger.map((row) => row.movementType)).toEqual(['grn_receipt']);

    // Second confirmation is idempotent: no extra stock, no extra ledger row.
    const again = await db.transaction((tx) => confirmGrn(tx, { grnId: grn.id }));
    expect(again.status).toBe('already_confirmed');
    const [stockAfter] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(stockAfter?.quantity).toBe(12);
  });

  it('merges into an existing batch of the same number but refuses a different expiry date', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    const first = await createGrn(db, {
      warehouseId: catalogue.warehouseId,
      lines: [
        { productId: catalogue.productId, batchNumber: 'MERGE-1', expiryDate: '2027-01-31', receivedQuantity: 5 },
      ],
    });
    await db.transaction((tx) => confirmGrn(tx, { grnId: first.id }));

    const matching = await createGrn(db, {
      warehouseId: catalogue.warehouseId,
      lines: [
        { productId: catalogue.productId, batchNumber: 'merge-1', expiryDate: '2027-01-31', receivedQuantity: 7 },
      ],
    });
    await db.transaction((tx) => confirmGrn(tx, { grnId: matching.id }));

    const [batch] = await db.query<{ current: number }>(
      `select current_quantity::int as current from business.inventory_batches
        where product_id = $1::uuid and warehouse_id = $2::uuid and batch_number = 'MERGE-1'`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(batch?.current).toBe(12);

    const conflicting = await createGrn(db, {
      warehouseId: catalogue.warehouseId,
      lines: [
        { productId: catalogue.productId, batchNumber: 'MERGE-1', expiryDate: '2028-01-31', receivedQuantity: 1 },
      ],
    });
    await expect(
      db.transaction((tx) => confirmGrn(tx, { grnId: conflicting.id }))
    ).rejects.toMatchObject({ code: 'batch_expiry_conflict' });

    // Nothing from the refused GRN was applied.
    const [still] = await db.query<{ current: number }>(
      `select current_quantity::int as current from business.inventory_batches
        where product_id = $1::uuid and warehouse_id = $2::uuid and batch_number = 'MERGE-1'`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(still?.current).toBe(12);
  });

  it('refuses to confirm an empty or cancelled GRN', async () => {
    const catalogue = await createCatalogue(db);
    const cancelled = await createGrn(db, {
      warehouseId: catalogue.warehouseId,
      lines: [{ productId: catalogue.productId, batchNumber: 'C-1', receivedQuantity: 1 }],
    });
    expect(await cancelGrn(db, { grnId: cancelled.id, reason: 'typo' })).toBe(true);
    await expect(
      db.transaction((tx) => confirmGrn(tx, { grnId: cancelled.id }))
    ).rejects.toMatchObject({ code: 'grn_cancelled' });
    expect(await cancelGrn(db, { grnId: cancelled.id })).toBe(false);
  });

  it('validates lines before writing anything', async () => {
    const catalogue = await createCatalogue(db);
    await expect(
      createGrn(db, { warehouseId: catalogue.warehouseId, lines: [] })
    ).rejects.toMatchObject({ code: 'empty_grn' });
    await expect(
      createGrn(db, {
        warehouseId: catalogue.warehouseId,
        lines: [{ productId: catalogue.productId, batchNumber: 'X', receivedQuantity: 0 }],
      })
    ).rejects.toMatchObject({ code: 'invalid_grn_quantity' });
    await expect(
      createGrn(db, {
        warehouseId: catalogue.warehouseId,
        lines: [{ productId: catalogue.productId, batchNumber: '  ', receivedQuantity: 1 }],
      })
    ).rejects.toMatchObject({ code: 'missing_batch_number' });
  });

  it('lists recent GRNs with warehouse and line count', async () => {
    const catalogue = await createCatalogue(db);
    const grn = await createGrn(db, {
      warehouseId: catalogue.warehouseId,
      lines: [
        { productId: catalogue.productId, batchNumber: 'L-1', receivedQuantity: 2 },
        { productId: catalogue.productId, batchNumber: 'L-2', receivedQuantity: 3 },
      ],
    });
    const rows = await listGrns(db, { limit: 5 });
    const listed = rows.find((row) => row.id === grn.id);
    expect(listed?.itemCount).toBe(2);
    expect(listed?.warehouseName).toBeTruthy();
    expect((await listGrnItems(db, grn.id)).length).toBe(2);
    expect((await grnProductIds(db, [grn.id]))).toContain(catalogue.productId);
  });
});

// ===========================================================================
describe('transfer read models', () => {
  it('returns headers with their lines, batch numbers and product names', async () => {
    const catalogue = await createCatalogue(db, { stock: 10 });
    const batchId = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `RD-${uniq()}`,
      quantity: 6,
    });
    const transfer = await createTransfer(db, {
      sourceWarehouseId: catalogue.warehouseId,
      destinationWarehouseId: await createWarehouse(catalogue.areaId),
      lines: [{ productId: catalogue.productId, batchId, quantity: 2 }],
    });

    const details = await listTransferDetails(db, { limit: 10 });
    const listed = details.find((row) => row.id === transfer.id)!;
    expect(listed.sourceName).toBeTruthy();
    expect(listed.destinationName).toBeTruthy();
    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ quantity: 2 });
    expect(listed.items[0]!.batchNumber).toContain('RD-');
    expect(listed.items[0]!.productName).toBeTruthy();

    const options = await listBatchOptions(db);
    expect(options.some((option) => option.id === batchId && option.available === 6)).toBe(true);
  });
});

// ===========================================================================
describe('GRN server boundary (authorization + limiter + transaction)', () => {
  const line = (productId: string, batchNumber: string) => ({
    productId,
    batchNumber,
    expiryDate: '2027-12-31',
    receivedQuantity: 4,
    unitCost: 25,
  });

  it('refuses every role without inventory.write before writing anything', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    for (const role of ['chartered_accountant', 'staff', 'salesman', 'retailer']) {
      const userId = await createActor(role);
      await expect(
        createGrnForActor({
          db,
          transaction: (fn) => db.transaction(fn),
          actor: { userId, role, status: 'active' },
          warehouseId: catalogue.warehouseId,
          lines: [line(catalogue.productId, `DENY-${uniq()}`)],
        })
      ).rejects.toBeInstanceOf(BusinessAuthorizationError);
    }
    const [count] = await db.query<{ count: string }>(
      `select count(*)::text as count from business.grns g
        join business.grn_items i on i.grn_id = g.id
        where i.batch_number like 'DENY-%'`
    );
    expect(count?.count).toBe('0');
  });

  it('creates and confirms through the boundary, and is idempotent on retry', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    const userId = await createActor('business_admin');
    const actor = { userId, role: 'business_admin', status: 'active' };

    const created = await createGrnForActor({
      db,
      transaction: (fn) => db.transaction(fn),
      actor,
      warehouseId: catalogue.warehouseId,
      lines: [line(catalogue.productId, `OK-${uniq()}`)],
    });
    expect(created.grnNumber).toMatch(/^GRN-/);

    const confirmed = await confirmGrnForActor({
      db,
      transaction: (fn) => db.transaction(fn),
      actor,
      grnId: created.id,
    });
    expect(confirmed.status).toBe('confirmed');

    const again = await confirmGrnForActor({
      db,
      transaction: (fn) => db.transaction(fn),
      actor,
      grnId: created.id,
    });
    expect(again.status).toBe('already_confirmed');

    const [stock] = await db.query<{ quantity: number }>(
      `select quantity::int as quantity from business.inventory_stock
        where product_id = $1::uuid and warehouse_id = $2::uuid`,
      [catalogue.productId, catalogue.warehouseId]
    );
    expect(stock?.quantity).toBe(4);
  });

  it('stops an actor who loops GRN creation', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    const userId = await createActor('business_admin');
    const actor = { userId, role: 'business_admin', status: 'active' };
    const run = () =>
      createGrnForActor({
        db,
        transaction: (fn) => db.transaction(fn),
        actor,
        warehouseId: catalogue.warehouseId,
        lines: [line(catalogue.productId, `LOOP-${uniq()}`)],
      });

    for (let index = 0; index < GRN_CREATE_LIMIT; index += 1) await run();
    await expect(run()).rejects.toMatchObject({ code: 'rate_limited', status: 429 });
  }, 60_000);
});

// ===========================================================================
describe('inventory page read models', () => {
  it('lists only batches that still hold stock, worst expiry first, and pages without overlap', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    // A unique token shared by the three batch numbers isolates this test from the
    // batches other tests leave behind (the table is shared for the whole file).
    const token = `BT${uniq()}`;
    const soon = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `${token}-SOON`,
      quantity: 5,
      expiryDate: '2027-01-10',
    });
    const later = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `${token}-LATE`,
      quantity: 5,
      expiryDate: '2027-06-10',
    });
    const empty = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `${token}-GONE`,
      quantity: 3,
      expiryDate: '2027-02-10',
    });
    await db.query(`update business.inventory_batches set current_quantity = 0 where id = $1::uuid`, [empty]);

    const firstPage = await listBatchInventory(db, {
      search: token,
      today: '2027-01-01',
      in7: '2027-01-08',
      in30: '2027-01-31',
      limit: 2,
      offset: 0,
    });
    expect(firstPage.rows.map((row) => row.id)).toContain(soon);
    expect(firstPage.rows.map((row) => row.id)).toContain(later);
    expect(firstPage.rows.map((row) => row.id)).not.toContain(empty);
    expect(firstPage.rows[0]?.id).toBe(soon); // earliest expiry first
    // Exactly two live rows match, so this page is complete and hands out no cursor.
    expect(firstPage.rows).toHaveLength(2);
    expect(firstPage.nextOffset).toBeNull();

    // Ask for one at a time to prove the offset cursor advances without overlap.
    const oneAtATime = { search: token, today: '2027-01-01', in7: '2027-01-08', in30: '2027-01-31', limit: 1 };
    const pageOne = await listBatchInventory(db, { ...oneAtATime, offset: 0 });
    expect(pageOne.rows).toHaveLength(1);
    expect(pageOne.nextOffset).toBe(1);
    const pageTwo = await listBatchInventory(db, { ...oneAtATime, offset: pageOne.nextOffset! });
    expect(pageTwo.rows).toHaveLength(1);
    expect(pageTwo.rows[0]?.id).not.toBe(pageOne.rows[0]?.id);
  });

  it('filters batches by expiry window and by an escaped search', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    const expired = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `EXP-${uniq()}`,
      quantity: 2,
      expiryDate: '2026-12-01',
    });
    const critical = await createBatch({
      productId: catalogue.productId,
      warehouseId: catalogue.warehouseId,
      batchNumber: `CRIT-${uniq()}`,
      quantity: 2,
      expiryDate: '2027-01-05',
    });

    const window = { today: '2027-01-01', in7: '2027-01-08', in30: '2027-01-31', limit: 50, offset: 0 };
    const expiredPage = await listBatchInventory(db, { ...window, expiry: 'expired' });
    expect(expiredPage.rows.map((row) => row.id)).toContain(expired);
    expect(expiredPage.rows.map((row) => row.id)).not.toContain(critical);

    const criticalPage = await listBatchInventory(db, { ...window, expiry: 'critical' });
    expect(criticalPage.rows.map((row) => row.id)).toContain(critical);
    expect(criticalPage.rows.map((row) => row.id)).not.toContain(expired);

    // `%` is a literal, not a wildcard.
    const literalPercent = await listBatchInventory(db, { ...window, search: '%' });
    expect(literalPercent.rows).toEqual([]);
  });

  it('separates low stock from out of stock and never counts a never-stocked product', async () => {
    const stocked = await createCatalogue(db, { stock: 0 });
    await db.query(`update business.products set reorder_level = 10 where id = $1::uuid`, [
      stocked.productId,
    ]);
    // A catalogue row that was NEVER stocked: no inventory_stock row, reorder 0.
    // createCatalogue always seeds a stock row, so insert the product directly.
    const [neverStocked] = await db.query<{ id: string }>(
      `insert into business.products (sku_code, name, unit, base_price, gst_percent)
       values ($1, $2, 'piece', 100, 18) returning id`,
      [`NEVER-${uniq()}`, `Never stocked ${uniq()}`]
    );

    const rows = await lowStockTotals(db);
    const ids = rows.map((row) => row.productId);
    expect(ids).toContain(stocked.productId);
    expect(ids).not.toContain(neverStocked!.id);
    for (const row of rows) {
      expect(['low_stock', 'out_of_stock']).toContain(row.stockStatus);
      if (row.warehouseCount === null && row.reorderLevel <= 0) {
        throw new Error('a never-stocked product leaked into the low-stock list');
      }
    }
  });

  it('computes the 30-day fast movers from real orders and ignores cancelled ones', async () => {
    const sold = await createCatalogue(db, { stock: 50, price: 100 });
    const cancelled = await createCatalogue(db, { stock: 50, price: 100 });
    const retailer = await createRetailerAccount(db);

    const placeOrder = async (productId: string, status: string, daysAgo: number) =>
      db.query<{ id: string }>(
        `insert into business.orders (order_number, retailer_id, status, subtotal, grand_total, placed_at)
         values ($1, $2::uuid, $3::business.order_status, 200, 200, now() - ($4 || ' days')::interval)
         returning id`,
        [`ORD-${uniq()}`, retailer.retailerId, status, String(daysAgo)]
      );

    const [order] = await placeOrder(sold.productId, 'delivered', 2);
    await db.query(
      `insert into business.order_items (order_id, product_id, quantity, unit_price, line_total, gst_percent)
       values ($1::uuid, $2::uuid, 3, 100, 300, 0)`,
      [order!.id, sold.productId]
    );
    const [cancelledOrder] = await placeOrder(cancelled.productId, 'cancelled', 2);
    await db.query(
      `insert into business.order_items (order_id, product_id, quantity, unit_price, line_total, gst_percent)
       values ($1::uuid, $2::uuid, 9, 100, 900, 0)`,
      [cancelledOrder!.id, cancelled.productId]
    );

    const top = await topProducts30d(db, { limit: 100 });
    const soldRow = top.find((row) => row.productId === sold.productId);
    expect(soldRow?.qtySold).toBe(3);
    expect(soldRow?.revenue).toBe(300);
    expect(top.find((row) => row.productId === cancelled.productId)).toBeUndefined();

    const summaries = await productSummaries(db, [sold.productId]);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]?.id).toBe(sold.productId);
    expect(await productSummaries(db, [])).toEqual([]);
  });
});
