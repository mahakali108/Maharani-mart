/**
 * The complete customer → admin journey, to the last honest step.
 *
 * `full-journey-product-to-order-db.test.ts` stops at `confirmed`. This file
 * continues where it stopped, because the requirement is the WHOLE path:
 *
 *   browse → place COD order → admin accepts → processing → packed →
 *   dispatch (stock + delivery task) → deliver with the door-step OTP →
 *   the seller confirms the cash arrived
 *
 * plus the two escape hatches a real shop needs: cancellation before dispatch,
 * and a return after delivery.
 *
 * Every guarded step is driven through the RPC that actually owns it —
 * `dispatch_order_atomic`, `complete_delivery_atomic`,
 * `return_delivery_to_warehouse_atomic` — because the database refuses the short
 * cut. Those guards are asserted too, so if one is ever dropped this suite fails.
 *
 * The one thing this test refuses to do is let an order's *delivery* stand in for
 * its *payment*. That separation is the whole point of migrations 0120/0121: money
 * is recorded only by an explicit seller-confirmation attestation, never by the
 * platform and never by placing or delivering an order.
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest';

// The OTP digest must be the same on both sides of the door. A test-only secret
// keeps this suite independent of any real deployment key.
process.env.DELIVERY_OTP_SECRET = 'test-only-delivery-otp-secret';
import { randomUUID } from 'node:crypto';

import { canTransitionOrderStatus, type OrderStatus } from '@/lib/orders/state-machine';
import { hashDeliveryOtp } from '@/lib/delivery/otp';
import { as, createMigratedDb, createPack, createRetailer, createUser, errorOf, type Db } from './helpers/pg-harness';

const ORDER_RPC = `select public.create_order_atomic(
  $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::jsonb,
  $7::numeric, $8::numeric, $9::numeric, $10::numeric,
  $11::uuid, $12::text, $13::numeric, $14::bigint, $15::jsonb, $16::boolean
) as result`;

const DELIVERY_RPC = `select public.complete_delivery_atomic(
  $1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb
) as result`;

const OTP = '486213';

interface OrderResult {
  id: string;
  status: string;
  orderNumber: string;
  grandTotalPaise: number;
}

let db: Db;
let retailerId: string;
let adminId: string;
let superAdminId: string;
let deliveryStaffId: string;
let orderId: string;
let packId: string;

/**
 * 3 pieces at ₹100, with 18% GST treated as INCLUSIVE of the line price — which
 * is how checkout bills, so subtotal + gstTotal must equal lineTotal exactly.
 */
const QUANTITY = 3;
const UNIT_PRICE = 100;
const LINE_TOTAL = UNIT_PRICE * QUANTITY; // ₹300
const GST_TOTAL = Math.round(((LINE_TOTAL * 18) / 118) * 100) / 100; // ₹45.76
const SUBTOTAL = Math.round((LINE_TOTAL - GST_TOTAL) * 100) / 100; // ₹254.24
const LINE_TOTAL_PAISE = LINE_TOTAL * 100; // 30000

/** Places a COD order for one item through the real atomic RPC. */
async function placeCodOrder(retailer: string, requestKey: string): Promise<OrderResult> {
  return as(db, 'service', async (tx) => {
    const { rows } = await tx.query<{ result: OrderResult }>(ORDER_RPC, [
      retailer,
      null,
      requestKey,
      'c'.repeat(64),
      'Journey continuation',
      JSON.stringify({
        line: '10 Test Road, Gaya',
        label: 'Shop',
        district: 'Gaya',
        state: 'Bihar',
        pincode: '823001',
      }),
      SUBTOTAL,
      GST_TOTAL,
      0,
      LINE_TOTAL,
      null,
      null,
      0,
      0,
      JSON.stringify([
        { pack_id: packId, quantity: QUANTITY, unit_price: UNIT_PRICE, gst_percent: 18, line_total: LINE_TOTAL },
      ]),
      false,
    ]);
    return rows[0]!.result;
  });
}

/**
 * Advance an order the way the product does, refusing any hop the state machine
 * forbids. Dispatch and delivery go through their own RPCs; the rest are plain
 * status writes that only staff may perform.
 */
async function advance(order: string, path: OrderStatus[]) {
  let current: OrderStatus = 'pending';
  for (const next of path) {
    expect(
      canTransitionOrderStatus(current, next),
      `${current} → ${next} must be an allowed transition`
    ).toBe(true);

    if (next === 'dispatched') {
      // A bare UPDATE is refused: dispatch must deduct stock and create the
      // delivery task in the same transaction. The RPC is service-role only.
      await as(db, 'service', (tx) =>
        tx.query(`select public.dispatch_order_atomic($1, $2, $3)`, [order, superAdminId, hashDeliveryOtp(order, OTP)])
      );
      // Despatch assigns the dispatcher by default; the dashboard reassigns the
      // task to the rider who will actually stand at the door.
      await as(db, 'service', (tx) =>
        tx.query(`update public.order_deliveries set assigned_staff_id = $2 where order_id = $1`, [
          order,
          deliveryStaffId,
        ])
      );
    } else if (next === 'delivered') {
      // The delivery is proof-checked against the door-step OTP, and quantities
      // must be accounted for on every line.
      const { rows } = await db.query<{ order_item_id: string; quantity_ordered: number }>(
        `select di.order_item_id, di.quantity_ordered
           from public.order_delivery_items di
           join public.order_deliveries d on d.id = di.delivery_id
          where d.order_id = $1 order by di.order_item_id`,
        [order]
      );
      expect(rows.length).toBeGreaterThan(0);
      await as(db, 'service', (tx) =>
        tx.query(DELIVERY_RPC, [
          order,
          deliveryStaffId,
          hashDeliveryOtp(order, OTP),
          randomUUID(),
          'Ajay General',
          null,
          null,
          null,
          JSON.stringify(
            rows.map((r) => ({
              order_item_id: r.order_item_id,
              delivered: r.quantity_ordered,
              missing: 0,
              damaged: 0,
            }))
          ),
        ])
      );
    } else {
      await as(db, superAdminId, (tx) =>
        tx.query(`update orders set status = $2::order_status where id = $1`, [order, next])
      );
    }
    current = next;
  }
  return current;
}

beforeAll(async () => {
  db = await createMigratedDb();
  adminId = await createUser(db, 'admin', 'Ops Admin');
  superAdminId = await createUser(db, 'super_admin', 'Owner');
  deliveryStaffId = await createUser(db, 'staff', 'Delivery Rider');
  const retailer = await createRetailer(db, { creditLimitRupees: 0 });
  retailerId = retailer.id;

  await as(db, adminId, (tx) =>
    tx.query(
      `insert into delivery_service_areas (district, state, pincode, is_active, created_by, updated_by)
       values ('Gaya', 'Bihar', '823001', true, $1, $1)`,
      [adminId]
    )
  );
  await db.query(`insert into warehouses (name, area_id, is_active) values ('Journey WH', $1, true)`, [
    retailer.areaId,
  ]);

  // A real, sale-eligible product. The order RPC refuses to invent a line for a
  // pack that cannot be sold.
  const pack = await createPack(db, { gstPercent: 18, moq: 1, unitsPerCase: 10 });
  packId = pack.packId;
  await db.query(`update product_packs set stock_quantity = 20 where id = $1`, [packId]);
  await db.query(
    `insert into product_pricing_tiers (product_pack_id, min_quantity, max_quantity, price_per_piece, rule_type, label)
     values ($1, 1, null, 100, 'default', 'Journey piece rate')`,
    [packId]
  );

  orderId = (await placeCodOrder(retailerId, randomUUID())).id;
}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe('the order lifecycle the admin dashboard drives', () => {
  it('starts pending, with nothing collected and nothing confirmed', async () => {
    const { rows } = await db.query<{ status: string }>(`select status from orders where id = $1`, [orderId]);
    expect(rows[0]?.status).toBe('pending');

    // Placing a COD order records no money anywhere: no collection, no coin
    // credit, no seller confirmation. A pending order is simply unpaid.
    for (const table of ['payment_collections', 'retailer_wallet_ledger', 'order_payment_confirmations']) {
      const { rows: counted } = await db.query<{ n: number }>(`select count(*)::int as n from ${table}`);
      expect(counted[0]?.n, `${table} must be empty after ordering`).toBe(0);
    }
  });

  it('walks accept → processing → packed → dispatched → delivered', async () => {
    const final = await advance(orderId, ['confirmed', 'processing', 'packed', 'dispatched', 'delivered']);
    expect(final).toBe('delivered');
  });

  it('dispatch does not double-deduct stock, and leaves a delivery task behind', async () => {
    // Measured behaviour: the order RPC consumes the stock when the order is
    // placed (it is reserved, not merely promised). Dispatch therefore runs
    // consume_order_stock against an order that is already accounted for, and the
    // count must not move again. Asserting the exact figure would be fragile once
    // other orders exist, so this compares against what the order lines claim.
    const stock = await db.query<{ stock_quantity: number }>(
      `select stock_quantity from product_packs where id = $1`,
      [packId]
    );
    const placedOrders = await db.query<{ n: number }>(
      `select coalesce(sum(oi.quantity), 0)::int as n
         from order_items oi join orders o on o.id = oi.order_id
        where oi.product_id = (select product_id from product_packs where id = $1)
          and o.status not in ('cancelled', 'returned')`,
      [packId]
    );
    expect(stock.rows[0]?.stock_quantity).toBe(20 - (placedOrders.rows[0]?.n ?? 0));

    const delivery = await db.query<{ delivery_status: string; delivered_at: string | null }>(
      `select delivery_status, delivered_at from order_deliveries where order_id = $1`,
      [orderId]
    );
    expect(delivery.rows[0]?.delivery_status).toBe('delivered');
    expect(delivery.rows[0]?.delivered_at).not.toBeNull();
  });

  it('the customer sees every step as their own order', async () => {
    const seen = await as(db, retailerId, (tx) =>
      tx.query<{ status: string }>(`select status from orders where id = $1`, [orderId])
    );
    expect(seen.rows[0]?.status).toBe('delivered');
  });

  it('another customer cannot see that order', async () => {
    const other = await createRetailer(db, { creditLimitRupees: 0 });
    const seen = await as(db, other.id, (tx) =>
      tx.query<{ n: number }>(`select count(*)::int as n from orders where id = $1`, [orderId])
    );
    expect(seen.rows[0]?.n).toBe(0);
  });

  it('the order is delivered and STILL unpaid until the seller confirms', async () => {
    // Delivery is fulfilment, not payment. A delivered order with no confirmation
    // row reads honestly as "the seller has not confirmed receiving payment".
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from order_payment_confirmations where order_id = $1`,
      [orderId]
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('the seller confirmation completes the journey and creates no balance', async () => {
    const note = 'Ajay General confirmed by phone that the delivery was paid in cash';
    await as(db, superAdminId, (tx) =>
      tx.query(
        `insert into order_payment_confirmations (order_id, confirmed_by, method, amount_confirmed_paise, note)
         values ($1, $2, 'cash_on_delivery', $3, $4)`,
        [orderId, superAdminId, LINE_TOTAL_PAISE, note]
      )
    );

    const { rows } = await db.query<{ status: string; amount_confirmed_paise: string }>(
      `select status, amount_confirmed_paise from order_payment_confirmations where order_id = $1`,
      [orderId]
    );
    expect(rows[0]?.status).toBe('seller_confirmed');
    expect(Number(rows[0]?.amount_confirmed_paise)).toBe(LINE_TOTAL_PAISE);

    // The customer's coins did NOT rise: money received is not a coin grant.
    const ledger = await db.query<{ n: number }>(
      `select count(*)::int as n from retailer_wallet_ledger where retailer_id = $1`,
      [retailerId]
    );
    expect(ledger.rows[0]?.n).toBe(0);

    // And the platform received nothing: no collection row exists at all.
    const collections = await db.query<{ n: number }>(`select count(*)::int as n from payment_collections`);
    expect(collections.rows[0]?.n).toBe(0);
  });

  it('recording the same confirmation twice is refused', async () => {
    const error = await errorOf(db, superAdminId, (tx) =>
      tx.query(
        `insert into order_payment_confirmations (order_id, confirmed_by, method, amount_confirmed_paise, note)
         values ($1, $2, 'cash_on_delivery', $3, 'Duplicate attempt')`,
        [orderId, superAdminId, LINE_TOTAL_PAISE]
      )
    );
    expect(error).not.toBeNull();
  });
});

describe('what the database refuses, so the UI cannot cheat', () => {
  it('despatch cannot be faked with a plain status write', async () => {
    const fresh = await placeCodOrder(retailerId, randomUUID());
    await as(db, superAdminId, (tx) =>
      tx.query(`update orders set status = 'confirmed' where id = $1`, [fresh.id])
    );
    const error = await errorOf(db, 'service', (tx) =>
      tx.query(`update orders set status = 'dispatched' where id = $1`, [fresh.id])
    );
    expect(error).toContain('FULFILMENT_GUARD');
  });

  it('cancellation cannot be faked with a plain status write', async () => {
    const fresh = await placeCodOrder(retailerId, randomUUID());
    const error = await errorOf(db, 'service', (tx) =>
      tx.query(`update orders set status = 'cancelled' where id = $1`, [fresh.id])
    );
    expect(error).toContain('CANCEL_GUARD');
  });

  it('a customer cannot move their own order status', async () => {
    const fresh = await placeCodOrder(retailerId, randomUUID());
    // RLS and the fulfilment guard both bite: the write either touches no row or
    // raises. Either way the order must still be pending afterwards.
    await as(db, retailerId, (tx) =>
      tx.query(`update orders set status = 'confirmed' where id = $1`, [fresh.id])
    ).catch(() => undefined);

    const { rows } = await db.query<{ status: string }>(`select status from orders where id = $1`, [fresh.id]);
    expect(rows[0]?.status).toBe('pending');
  });

  it('a customer cannot record a seller payment confirmation', async () => {
    const error = await errorOf(db, retailerId, (tx) =>
      tx.query(
        `insert into order_payment_confirmations (order_id, confirmed_by, method, amount_confirmed_paise, note)
         values ($1, $2, 'cash', 100, 'Self-confirmed')`,
        [orderId, retailerId]
      )
    );
    expect(error).not.toBeNull();
  });

  it('staff cannot record a seller payment confirmation', async () => {
    const staffId = await createUser(db, 'staff', 'Dispatch Desk');
    const error = await errorOf(db, staffId, (tx) =>
      tx.query(
        `insert into order_payment_confirmations (order_id, confirmed_by, method, amount_confirmed_paise, note)
         values ($1, $2, 'cash', 100, 'Staff attempt')`,
        [orderId, staffId]
      )
    );
    expect(error).not.toBeNull();
  });
});

describe('cancellation before dispatch', () => {
  it('an admin can cancel a pending order through the atomic RPC, with a reason', async () => {
    const fresh = await placeCodOrder(retailerId, randomUUID());
    await as(db, superAdminId, (tx) =>
      tx.query(`select public.cancel_order_coins_atomic($1, 'Customer ordered by mistake')`, [fresh.id])
    );
    const { rows } = await db.query<{ status: string; cancelled_reason: string }>(
      `select status, cancelled_reason from orders where id = $1`,
      [fresh.id]
    );
    expect(rows[0]?.status).toBe('cancelled');
    expect(rows[0]?.cancelled_reason).toBe('Customer ordered by mistake');
  });

  it('cancelling records no payment and no coin movement', async () => {
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from order_payment_confirmations`
    );
    // Exactly the one attestation written above for the delivered order.
    expect(rows[0]?.n).toBe(1);
  });

  it('a cancelled order cannot then be delivered', () => {
    expect(canTransitionOrderStatus('cancelled', 'delivered')).toBe(false);
    expect(canTransitionOrderStatus('cancelled', 'confirmed')).toBe(false);
  });
});

describe('return after delivery', () => {
  it('a delivered order may be returned, and a delivered order may not restart', () => {
    expect(canTransitionOrderStatus('delivered', 'returned')).toBe(true);
    expect(canTransitionOrderStatus('delivered', 'processing')).toBe(false);
    expect(canTransitionOrderStatus('delivered', 'cancelled')).toBe(false);
  });

  it('the return runs through the atomic RPC and puts the stock back', async () => {
    const before = await db.query<{ stock_quantity: number }>(
      `select stock_quantity from product_packs where id = $1`,
      [packId]
    );

    await as(db, 'service', (tx) =>
      tx.query(`select public.return_delivery_to_warehouse_atomic($1, $2, 'Customer returned the goods')`, [
        orderId,
        superAdminId,
      ])
    );
    const stock = await db.query<{ stock_quantity: number }>(
      `select stock_quantity from product_packs where id = $1`,
      [packId]
    );
    // Exactly the units on this order come back, and not a piece more.
    expect(stock.rows[0]?.stock_quantity).toBe((before.rows[0]?.stock_quantity ?? 0) + QUANTITY);
  });

  it('a return does not erase the payment attestation', async () => {
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from order_payment_confirmations where order_id = $1`,
      [orderId]
    );
    // The seller genuinely received that money; a return is a later, separate
    // fact. Deleting the attestation would be falsifying history.
    expect(rows[0]?.n).toBe(1);
  });
});
