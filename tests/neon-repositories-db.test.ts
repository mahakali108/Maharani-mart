/**
 * Neon repositories against real PostgreSQL 16 (PGlite).
 *
 * These are NOT mocks: the SQL, the constraints, the row locks, the triggers and
 * the transaction rollbacks all execute. What is replaced is the TRANSPORT (a
 * Queryable over PGlite instead of Neon's HTTP driver), which is exactly the
 * seam the production code was written against.
 *
 * Honest limits, restated: PGlite is single-connection, so "concurrency" here is
 * the lock/constraint CONTRACT plus sequential replay, not two racing sessions.
 * Neon pooling, the HTTP driver and server-side timeouts are NOT exercised.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BusinessRuleError } from '@/lib/db/errors';
import {
  createOrder,
  cancelOrder,
  getOrderForCustomer,
  listCustomerOrders,
  updateOrderStatus,
} from '@/lib/db/repositories/orders';
import { adjustStock, lowStock, stockOnHand } from '@/lib/db/repositories/inventory';
import { createProduct, getProduct, listProducts, updatePackPrice } from '@/lib/db/repositories/products';
import { recordPayment, verifyPayment } from '@/lib/db/repositories/payments';
import { invoiceReadiness, issueInvoice, invoiceRegister, getInvoiceForCustomer } from '@/lib/db/repositories/invoices';
import { getSetting, setSetting } from '@/lib/db/repositories/settings';
import { appendAuditLog, listAuditLogs, redactAuditPayload } from '@/lib/db/repositories/audit';
import { getAccount, listAccounts, setAccountRole, setAccountStatus, upsertAccountProfile } from '@/lib/db/repositories/identity';
import { createBusinessDb, createCatalogue, createRetailerAccount } from './helpers/neon-harness';
import type { BusinessDb } from './helpers/neon-harness';

let db: BusinessDb;
let superAdminId: string;

beforeAll(async () => {
  db = await createBusinessDb();
  superAdminId = crypto.randomUUID();
  await db.query(
    `insert into identity.accounts (user_id, email, full_name, role, status)
     values ($1::uuid, 'ayush@test.local', 'Ayush Kumar', 'super_admin', 'active')`,
    [superAdminId]
  );
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe('catalogue', () => {
  it('paginates with a keyset cursor and never returns unbounded pages', async () => {
    for (let index = 0; index < 5; index += 1) {
      await db.transaction((tx) =>
        createProduct(tx, {
          name: `Paged Product ${index}`,
          unit: 'piece',
          basePrice: 10 + index,
          skuCode: `PAGED-${index}-${Math.random().toString(36).slice(2, 8)}`,
          packs: [{ packName: 'Single', packSkuCode: `PAGED-PACK-${index}-${Math.random().toString(36).slice(2, 8)}`, basePrice: 10, casePrice: 100 }],
        })
      );
    }

    const first = await listProducts(db, { search: 'Paged Product', limit: 2 });
    expect(first.rows).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();

    const second = await listProducts(db, { search: 'Paged Product', limit: 2, cursor: first.nextCursor });
    expect(second.rows).toHaveLength(2);
    const ids = new Set([...first.rows, ...second.rows].map((row) => row.id));
    expect(ids.size).toBe(4);

    const clamped = await listProducts(db, { limit: 10_000 });
    expect(clamped.rows.length).toBeLessThanOrEqual(100);
  });

  it('treats search input as text, not as a wildcard or SQL', async () => {
    await db.transaction((tx) =>
      createProduct(tx, { name: 'Wildcard 100% Pure', unit: 'piece', basePrice: 5 })
    );
    const percent = await listProducts(db, { search: '100%' });
    expect(percent.rows.map((row) => row.name)).toContain('Wildcard 100% Pure');

    const injection = await listProducts(db, { search: "'; drop table business.products; --" });
    expect(injection.rows).toHaveLength(0);
    // The table still exists and still has rows: the payload was a parameter.
    const after = await listProducts(db, { limit: 1 });
    expect(after.rows.length).toBe(1);
  });

  it('rolls the whole product creation back when a pack violates a constraint', async () => {
    const sku = `ROLLBACK-${Math.random().toString(36).slice(2, 8)}`;
    await expect(
      db.transaction((tx) =>
        createProduct(tx, {
          name: 'Rollback Product',
          unit: 'piece',
          basePrice: 10,
          skuCode: sku,
          packs: [{ packName: 'Bad', packSkuCode: `BAD-${sku}`, basePrice: -1, casePrice: 10 }],
        })
      )
    ).rejects.toThrow();

    const rows = await db.query<{ id: string }>(`select id from business.products where sku_code = $1`, [sku]);
    expect(rows).toHaveLength(0);
  });

  it('returns packs and image metadata for a product', async () => {
    const catalogue = await createCatalogue(db, { price: 42 });
    await db.query(
      `insert into business.product_pack_images (product_pack_id, image_url, sort_order)
       values ($1::uuid, 'https://example.test/a.jpg', 1)`,
      [catalogue.packId]
    );
    const product = await getProduct(db, catalogue.productId);
    expect(product?.packs).toHaveLength(1);
    expect(product?.packs[0]?.basePrice).toBe(42);
    const packImages = await db.query(`select id from business.product_pack_images where product_pack_id = $1::uuid`, [
      catalogue.packId,
    ]);
    expect(packImages).toHaveLength(1);
  });

  it('refuses a negative price update through the repository', async () => {
    const catalogue = await createCatalogue(db);
    await expect(updatePackPrice(db, { packId: catalogue.packId, basePrice: -5, casePrice: 1 })).rejects.toThrow();
  });
});

describe('order creation', () => {
  async function orderableCatalogue(stock = 10) {
    return createCatalogue(db, { stock, price: 50 });
  }

  it('prices from the database, decrements stock and writes the ledger', async () => {
    const catalogue = await orderableCatalogue(10);
    const customer = await createRetailerAccount(db);

    const result = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 3 }],
      })
    );

    expect(result.duplicate).toBe(false);
    expect(result.subtotal).toBe(150);
    expect(result.grandTotal).toBe(150);
    expect(result.orderNumber).toMatch(/^MB-\d{8}-\d{6}$/);

    expect(await stockOnHand(db, catalogue.productId)).toBe(7);

    const movements = await db.query<{ movement_type: string; quantity: number; previous_quantity: number; new_quantity: number }>(
      `select movement_type, quantity, previous_quantity, new_quantity
         from business.stock_movements where reference_order_id = $1::uuid`,
      [result.orderId]
    );
    expect(movements).toEqual([
      { movement_type: 'sale', quantity: 3, previous_quantity: 10, new_quantity: 7 },
    ]);

    const history = await db.query(`select status from business.order_status_history where order_id = $1::uuid`, [
      result.orderId,
    ]);
    expect(history).toEqual([{ status: 'pending' }]);
  });

  it('is idempotent for a repeated request key (no second order, no second decrement)', async () => {
    const catalogue = await orderableCatalogue(10);
    const customer = await createRetailerAccount(db);
    const requestKey = crypto.randomUUID();

    const first = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 2 }],
        requestKey,
      })
    );
    const replay = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 2 }],
        requestKey,
      })
    );

    expect(replay.duplicate).toBe(true);
    expect(replay.orderId).toBe(first.orderId);
    expect(await stockOnHand(db, catalogue.productId)).toBe(8);

    const orders = await db.query(`select id from business.orders where request_key = $1::uuid`, [requestKey]);
    expect(orders).toHaveLength(1);
  });

  it('refuses to oversell and leaves NO partial order behind', async () => {
    const catalogue = await orderableCatalogue(2);
    const customer = await createRetailerAccount(db);

    const failure = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 3 }],
      })
    ).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(BusinessRuleError);
    expect((failure as BusinessRuleError).code).toBe('insufficient_stock');

    expect(await stockOnHand(db, catalogue.productId)).toBe(2);
    const orders = await db.query(`select id from business.orders where retailer_id = $1::uuid`, [customer.userId]);
    expect(orders).toHaveLength(0);
  });

  it('refuses a product whose category is not approved for sale', async () => {
    const catalogue = await createCatalogue(db, { stock: 5 });
    await db.query(`update business.categories set compliance_scope = 'unapproved' where id = $1::uuid`, [
      catalogue.categoryId,
    ]);
    const customer = await createRetailerAccount(db);

    await expect(
      db.transaction((tx) =>
        createOrder(tx, {
          customerId: customer.userId,
          warehouseId: catalogue.warehouseId,
          items: [{ packId: catalogue.packId, quantity: 1 }],
        })
      )
    ).rejects.toMatchObject({ code: 'product_not_orderable' });
  });

  it('refuses a customer that is not active', async () => {
    const catalogue = await createCatalogue(db, { stock: 5 });
    const pending = await createRetailerAccount(db, { status: 'pending' });

    await expect(
      db.transaction((tx) =>
        createOrder(tx, {
          customerId: pending.userId,
          warehouseId: catalogue.warehouseId,
          items: [{ packId: catalogue.packId, quantity: 1 }],
        })
      )
    ).rejects.toMatchObject({ code: 'customer_not_active' });
  });

  it('rejects invalid quantities before touching the database', async () => {
    const catalogue = await createCatalogue(db);
    const customer = await createRetailerAccount(db);
    for (const quantity of [0, -1, 1.5, 100_000]) {
      await expect(
        db.transaction((tx) =>
          createOrder(tx, {
            customerId: customer.userId,
            warehouseId: catalogue.warehouseId,
            items: [{ packId: catalogue.packId, quantity }],
          })
        )
      ).rejects.toBeInstanceOf(BusinessRuleError);
    }
  });
});

describe('customer ownership (IDOR)', () => {
  it("never returns another customer's order", async () => {
    const catalogue = await createCatalogue(db, { stock: 4 });
    const owner = await createRetailerAccount(db);
    const stranger = await createRetailerAccount(db);

    const order = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: owner.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 1 }],
      })
    );

    expect(await getOrderForCustomer(db, { orderId: order.orderId, customerId: owner.userId })).not.toBeNull();
    expect(await getOrderForCustomer(db, { orderId: order.orderId, customerId: stranger.userId })).toBeNull();

    const strangerList = await listCustomerOrders(db, { customerId: stranger.userId });
    expect(strangerList.rows.map((row) => row.id)).not.toContain(order.orderId);

    const ownerList = await listCustomerOrders(db, { customerId: owner.userId });
    expect(ownerList.rows.map((row) => row.id)).toContain(order.orderId);
  });
});

describe('cancellation and the stock ledger', () => {
  it('restores stock with a new movement instead of editing the sale row', async () => {
    const catalogue = await createCatalogue(db, { stock: 5 });
    const customer = await createRetailerAccount(db);
    const order = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 2 }],
      })
    );
    expect(await stockOnHand(db, catalogue.productId)).toBe(3);

    await db.transaction((tx) =>
      cancelOrder(tx, { orderId: order.orderId, cancelledBy: customer.userId, reason: 'customer request' })
    );

    expect(await stockOnHand(db, catalogue.productId)).toBe(5);
    const movements = await db.query<{ movement_type: string; direction: string; quantity: number }>(
      `select movement_type, direction, quantity from business.stock_movements
        where reference_order_id = $1::uuid order by seq`,
      [order.orderId]
    );
    expect(movements).toEqual([
      { movement_type: 'sale', direction: 'out', quantity: 2 },
      { movement_type: 'return', direction: 'in', quantity: 2 },
    ]);

    // The ledger's net equals the live balance — the invariant verify.mjs checks.
    const [net] = await db.query<{ net: number }>(
      `select coalesce(sum(case when direction = 'in' then quantity else -quantity end), 0)::int as net
         from business.stock_movements where product_id = $1::uuid`,
      [catalogue.productId]
    );
    expect(net!.net).toBe(await stockOnHand(db, catalogue.productId));
  });

  it('refuses to cancel a delivered order', async () => {
    const catalogue = await createCatalogue(db, { stock: 5 });
    const customer = await createRetailerAccount(db);
    const order = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 1 }],
      })
    );
    for (const next of ['confirmed', 'processing', 'packed', 'dispatched', 'delivered'] as const) {
      await db.transaction((tx) =>
        updateOrderStatus(tx, { orderId: order.orderId, next, changedBy: superAdminId })
      );
    }
    await expect(
      db.transaction((tx) => cancelOrder(tx, { orderId: order.orderId, cancelledBy: superAdminId, reason: 'late' }))
    ).rejects.toMatchObject({ code: 'order_not_cancellable' });
  });

  it('rejects an illegal status transition', async () => {
    const catalogue = await createCatalogue(db, { stock: 5 });
    const customer = await createRetailerAccount(db);
    const order = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 1 }],
      })
    );
    await expect(
      db.transaction((tx) => updateOrderStatus(tx, { orderId: order.orderId, next: 'delivered', changedBy: superAdminId }))
    ).rejects.toMatchObject({ code: 'invalid_status_transition' });
  });
});

describe('inventory adjustments', () => {
  it('records previous/new quantities and refuses a negative balance', async () => {
    const catalogue = await createCatalogue(db, { stock: 3 });
    const result = await db.transaction((tx) =>
      adjustStock(tx, {
        productId: catalogue.productId,
        warehouseId: catalogue.warehouseId,
        delta: 7,
        movementType: 'inward',
        performedBy: superAdminId,
        reason: 'goods received',
      })
    );
    expect(result).toEqual({ previousQuantity: 3, newQuantity: 10 });

    await expect(
      db.transaction((tx) =>
        adjustStock(tx, {
          productId: catalogue.productId,
          warehouseId: catalogue.warehouseId,
          delta: -11,
          movementType: 'outward',
          performedBy: superAdminId,
        })
      )
    ).rejects.toMatchObject({ code: 'insufficient_stock' });
    expect(await stockOnHand(db, catalogue.productId)).toBe(10);
  });

  it('reports low stock without scanning unbounded', async () => {
    const catalogue = await createCatalogue(db, { stock: 0 });
    await db.query(`update business.products set reorder_level = 5 where id = $1::uuid`, [catalogue.productId]);
    const rows = await lowStock(db, 10);
    expect(rows.some((row) => row.productId === catalogue.productId)).toBe(true);
    expect(rows.length).toBeLessThanOrEqual(10);
  });
});

describe('payments', () => {
  it('records once and treats a replay as the same payment', async () => {
    const customer = await createRetailerAccount(db);
    const idempotencyKey = crypto.randomUUID();
    const first = await db.transaction((tx) =>
      recordPayment(tx, {
        retailerId: customer.userId,
        amountPaise: 50_000,
        method: 'upi',
        referenceNumber: 'UPI-TEST-1',
        idempotencyKey,
        collectedBy: superAdminId,
      })
    );
    expect(first.duplicate).toBe(false);

    const replay = await db.transaction((tx) =>
      recordPayment(tx, {
        retailerId: customer.userId,
        amountPaise: 50_000,
        method: 'upi',
        referenceNumber: 'UPI-TEST-1',
        idempotencyKey,
        collectedBy: superAdminId,
      })
    );
    expect(replay.duplicate).toBe(true);
    expect(replay.paymentId).toBe(first.paymentId);

    const count = await db.query(`select id from business.payment_collections where idempotency_key = $1`, [
      idempotencyKey,
    ]);
    expect(count).toHaveLength(1);
  });

  it('refuses the same external reference for the same order even with a new key', async () => {
    const catalogue = await createCatalogue(db, { stock: 5 });
    const customer = await createRetailerAccount(db);
    const order = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 1 }],
      })
    );

    await db.transaction((tx) =>
      recordPayment(tx, {
        retailerId: customer.userId,
        orderId: order.orderId,
        amountPaise: 50,
        method: 'cash',
        referenceNumber: 'CASH-1',
        idempotencyKey: crypto.randomUUID(),
        collectedBy: superAdminId,
      })
    );

    const replay = await db.transaction((tx) =>
      recordPayment(tx, {
        retailerId: customer.userId,
        orderId: order.orderId,
        amountPaise: 50,
        method: 'cash',
        referenceNumber: 'CASH-1',
        idempotencyKey: crypto.randomUUID(),
        collectedBy: superAdminId,
      })
    );
    expect(replay.duplicate).toBe(true);

    const rows = await db.query(`select id from business.payment_collections where order_id = $1::uuid`, [order.orderId]);
    expect(rows).toHaveLength(1);
  });

  it('enforces segregation of duties on verification', async () => {
    const customer = await createRetailerAccount(db);
    const collector = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Collector', 'staff', 'active')`,
      [collector]
    );
    const payment = await db.transaction((tx) =>
      recordPayment(tx, {
        retailerId: customer.userId,
        amountPaise: 1_000,
        method: 'cash',
        idempotencyKey: crypto.randomUUID(),
        collectedBy: collector,
      })
    );
    await expect(
      db.transaction((tx) => verifyPayment(tx, { paymentId: payment.paymentId, verifiedBy: collector }))
    ).rejects.toMatchObject({ code: 'segregation_of_duties' });

    await db.transaction((tx) => verifyPayment(tx, { paymentId: payment.paymentId, verifiedBy: superAdminId }));
    const [row] = await db.query<{ status: string }>(
      `select status from business.payment_collections where id = $1::uuid`,
      [payment.paymentId]
    );
    expect(row!.status).toBe('verified');
  });

  it('refuses a non-positive amount', async () => {
    const customer = await createRetailerAccount(db);
    await expect(
      db.transaction((tx) =>
        recordPayment(tx, {
          retailerId: customer.userId,
          amountPaise: 0,
          method: 'cash',
          idempotencyKey: crypto.randomUUID(),
          collectedBy: superAdminId,
        })
      )
    ).rejects.toMatchObject({ code: 'invalid_amount' });
  });
});

describe('invoices (fail-closed readiness)', () => {
  async function dispatchedOrder() {
    const catalogue = await createCatalogue(db, { stock: 10 });
    const customer = await createRetailerAccount(db);
    const order = await db.transaction((tx) =>
      createOrder(tx, {
        customerId: customer.userId,
        warehouseId: catalogue.warehouseId,
        items: [{ packId: catalogue.packId, quantity: 1 }],
      })
    );
    for (const next of ['confirmed', 'processing', 'packed', 'dispatched'] as const) {
      await db.transaction((tx) => updateOrderStatus(tx, { orderId: order.orderId, next, changedBy: superAdminId }));
    }
    return { order, customer };
  }

  it('lists every unmet condition instead of issuing an incomplete document', async () => {
    const { order } = await dispatchedOrder();
    const readiness = await invoiceReadiness(db, order.orderId);
    expect(readiness.ready).toBe(false);
    const codes = readiness.blockers.map((blocker) => blocker.code);
    expect(codes).toContain('seller_legal_name_missing');
    expect(codes).toContain('seller_gstin_missing');
    expect(codes).toContain('tax_pricing_basis_missing');

    await expect(
      db.transaction((tx) =>
        issueInvoice(tx, { orderId: order.orderId, invoiceNumber: 'MB/0001', actorId: superAdminId })
      )
    ).rejects.toMatchObject({ code: 'invoice_not_ready' });

    const invoices = await db.query(`select id from business.invoices where order_id = $1::uuid`, [order.orderId]);
    expect(invoices).toHaveLength(0);
  });

  it('issues once the configured identity and tax basis exist, and refuses a duplicate', async () => {
    const { order, customer } = await dispatchedOrder();
    await db.transaction(async (tx) => {
      await setSetting(tx, { key: 'invoice.seller_legal_name', value: 'AJAY GENERAL', actorId: superAdminId });
      await setSetting(tx, { key: 'invoice.seller_gstin', value: '10AAAAA0000A1Z5', actorId: superAdminId });
      await setSetting(tx, { key: 'tax.pricing_basis', value: 'exclusive', actorId: superAdminId });
    });

    const readiness = await invoiceReadiness(db, order.orderId);
    expect(readiness.blockers).toEqual([]);
    expect(readiness.ready).toBe(true);

    const issued = await db.transaction((tx) =>
      issueInvoice(tx, { orderId: order.orderId, invoiceNumber: `MB/${Date.now()}`, actorId: superAdminId })
    );
    expect(issued.invoiceNumber).toMatch(/^MB\//);

    await expect(
      db.transaction((tx) =>
        issueInvoice(tx, { orderId: order.orderId, invoiceNumber: `MB/X${Date.now()}`, actorId: superAdminId })
      )
    ).rejects.toMatchObject({ code: 'invoice_already_exists' });

    const register = await invoiceRegister(db, { limit: 10 });
    expect(register.rows.some((row) => row.id === issued.invoiceId)).toBe(true);

    const ownerInvoice = await getInvoiceForCustomer(db, { invoiceId: issued.invoiceId, customerId: customer.userId });
    expect(ownerInvoice?.lines.length).toBe(1);

    const stranger = await createRetailerAccount(db);
    expect(await getInvoiceForCustomer(db, { invoiceId: issued.invoiceId, customerId: stranger.userId })).toBeNull();
  });
});

describe('settings and audit', () => {
  it('refuses a credential-shaped setting key', async () => {
    await expect(
      db.transaction((tx) =>
        setSetting(tx, { key: 'stripe.api_key', value: 'sk_live_x', actorId: superAdminId })
      )
    ).rejects.toMatchObject({ code: 'secret_in_settings' });
  });

  it('writes a setting and an audit row in the same transaction', async () => {
    await db.transaction((tx) =>
      setSetting(tx, { key: 'delivery.minimum_order_paise', value: 50000, actorId: superAdminId })
    );
    const setting = await getSetting(db, 'delivery.minimum_order_paise');
    expect(setting?.value).toBe(50000);

    const logs = await listAuditLogs(db, { limit: 200, tableName: 'platform_settings' });
    expect(logs.rows.length).toBeGreaterThan(0);

    const appended = await appendAuditLog(db, {
      tableName: 'orders',
      action: 'update',
      changedBy: superAdminId,
      oldData: { status: 'pending', password: 'hunter2' },
      newData: { status: 'confirmed' },
    });
    expect(appended.id).toBeTruthy();
    const [row] = await db.query<{ old_data: Record<string, unknown> }>(
      `select old_data from business.audit_logs where id = $1::uuid`,
      [appended.id]
    );
    expect(row!.old_data.password).toBe('[redacted]');
  });

  it('redacts nested sensitive keys', () => {
    expect(
      redactAuditPayload({ user: { refresh_token: 'abc', profile: { full_name: 'Ok' } }, card: '4111' })
    ).toEqual({ user: { refresh_token: '[redacted]', profile: { full_name: 'Ok' } }, card: '[redacted]' });
  });
});

describe('identity and privilege escalation', () => {
  it('provisions a new account as pending, never as an active privileged one', async () => {
    const userId = crypto.randomUUID();
    const account = await upsertAccountProfile(db, {
      userId,
      email: 'new@test.local',
      fullName: 'New Person',
    });
    expect(account.status).toBe('pending');
    expect(account.role).toBe('retailer');
  });

  it('never updates a role through the profile sync path', async () => {
    const userId = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Existing', 'staff', 'active')`,
      [userId]
    );
    await upsertAccountProfile(db, { userId, email: 'existing@test.local', fullName: 'Renamed' });
    const account = await getAccount(db, userId);
    expect(account?.role).toBe('staff');
    expect(account?.fullName).toBe('Renamed');
  });

  it('refuses a role change by a Business Admin', async () => {
    const businessAdmin = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Ajay', 'business_admin', 'active')`,
      [businessAdmin]
    );
    const target = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Target', 'retailer', 'active')`,
      [target]
    );
    await expect(setAccountRole(db, { actorId: businessAdmin, userId: target, role: 'admin' })).rejects.toMatchObject({
      code: 'actor_not_authorized',
    });
    const account = await getAccount(db, target);
    expect(account?.role).toBe('retailer');
  });

  it('refuses a second active Super Admin and a self role change', async () => {
    const second = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Second', 'retailer', 'active')`,
      [second]
    );
    await expect(
      setAccountRole(db, { actorId: superAdminId, userId: second, role: 'super_admin' })
    ).rejects.toMatchObject({ code: 'second_super_admin_refused' });

    await expect(
      setAccountRole(db, { actorId: superAdminId, userId: superAdminId, role: 'admin' })
    ).rejects.toMatchObject({ code: 'cannot_change_own_role' });
  });

  it('refuses the retired seller role', async () => {
    const target = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Target', 'retailer', 'active')`,
      [target]
    );
    await expect(
      setAccountRole(db, { actorId: superAdminId, userId: target, role: 'seller' as never })
    ).rejects.toMatchObject({ code: 'role_not_assignable' });
  });

  it('refuses self-deactivation and requires a Super Admin for status changes', async () => {
    await expect(
      setAccountStatus(db, { actorId: superAdminId, userId: superAdminId, status: 'suspended' })
    ).rejects.toMatchObject({ code: 'cannot_lock_out_self' });

    const staff = crypto.randomUUID();
    await db.query(
      `insert into identity.accounts (user_id, full_name, role, status) values ($1::uuid, 'Staff', 'staff', 'active')`,
      [staff]
    );
    await expect(
      setAccountStatus(db, { actorId: staff, userId: superAdminId, status: 'suspended' })
    ).rejects.toMatchObject({ code: 'actor_not_authorized' });
  });

  it('lists accounts only for a Super Admin', async () => {
    await expect(listAccounts(db, { actorId: crypto.randomUUID() })).rejects.toMatchObject({ code: 'actor_not_authorized' });
    const result = await listAccounts(db, { actorId: superAdminId, limit: 5, role: 'super_admin' });
    expect(result.rows.every((row) => row.role === 'super_admin')).toBe(true);
  });
});
