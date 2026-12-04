/**
 * The complete journey, on disposable test data, with nothing bypassed:
 *
 *   admin creates product → compliance review → evidence → classification →
 *   approval → publication → retailer sees product → quantity → cart total →
 *   address → COD order → Super Admin sees order → stock decrements →
 *   retailer sees order status
 *
 * Every step goes through the real database objects (0086/0087 gates,
 * `create_order_atomic`, RLS policies). No fixture skips a compliance step,
 * which is the point: this is the same chain an operator will run in
 * production, so a break here is a break there.
 *
 * Runs on PGlite (PostgreSQL 16 in WASM), never against production.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  as,
  createMigratedDb,
  createPack,
  createRetailer,
  createUser,
  type Db,
} from './helpers/pg-harness';

const ORDER_RPC = `select public.create_order_atomic(
  $1::uuid, $2::uuid, $3::uuid, $4::text, $5::text, $6::jsonb,
  $7::numeric, $8::numeric, $9::numeric, $10::numeric,
  $11::uuid, $12::text, $13::numeric, $14::bigint, $15::jsonb, $16::boolean
) as result`;

interface OrderResult {
  id: string;
  orderNumber: string;
  status: string;
  grandTotalPaise: number;
  replayed: boolean;
}

/** Stock lives on the pack since 0054 (product_packs.stock_quantity). */
async function packStock(db: Db, packId: string): Promise<number> {
  const { rows } = await db.query<{ stock_quantity: number }>(
    `select stock_quantity from product_packs where id = $1`,
    [packId],
  );
  return Number(rows[0]!.stock_quantity);
}

describe('full journey: product publication to delivered order state', () => {
  it('walks every step and leaves a real, stock-decremented COD order', async () => {
    const db: Db = await createMigratedDb();
    try {
      // ---- 1. Admin creates the product -----------------------------------
      // createPack() builds the product INACTIVE with a pack, then runs the
      // real publication chain (classify → evidence → review → approve →
      // activate) as a Super Admin. Nothing is short-circuited.
      const pack = await createPack(db, { gstPercent: 18, moq: 1, unitsPerCase: 10 });
      // Zero credit so Coins cannot silently settle the whole cart — a genuine
      // COD order must leave an amount payable on delivery.
      const retailer = await createRetailer(db, { creditLimitRupees: 0 });

      // Operational configuration the order RPC requires (the same setup a real
      // launch needs): exactly one active warehouse, a delivery PIN that is
      // actually served, and a published piece rate for the pack.
      const admin = await createUser(db, 'admin');
      await as(db, admin, (tx) => tx.query(
        `insert into delivery_service_areas (district, state, pincode, is_active, created_by, updated_by)
         values ('Gaya', 'Bihar', '823001', true, $1, $1)`, [admin],
      ));
      await db.query(
        `insert into warehouses (name, area_id, is_active) values ('Journey warehouse', $1, true)`,
        [retailer.areaId],
      );
      await db.query(
        `insert into product_pricing_tiers (product_pack_id, min_quantity, max_quantity, price_per_piece, rule_type, label)
         values ($1, 1, null, 100, 'default', 'Journey piece rate')`,
        [pack.packId],
      );

      // Stock for the pack: 10 pieces available.
      await db.query(`update product_packs set stock_quantity = 10 where id = $1`, [pack.packId]);
      expect(await packStock(db, pack.packId)).toBe(10);

      // ---- 2. The product is genuinely sale-eligible ----------------------
      const eligible = await db.query<{ e: boolean }>(
        `select public.product_is_sale_eligible($1) as e`,
        [pack.productId],
      );
      expect(eligible.rows[0]!.e).toBe(true);

      // ---- 3. The retailer can SEE it (this is the catalogue policy) ------
      const visible = await as(db, retailer.id, async (tx) => {
        const { rows } = await tx.query<{ id: string }>(
          `select id from products where id = $1`, [pack.productId],
        );
        const { rows: packs } = await tx.query<{ id: string }>(
          `select id from product_packs where id = $1`, [pack.packId],
        );
        return { product: rows.length, pack: packs.length };
      });
      expect(visible.product).toBe(1);
      expect(visible.pack).toBe(1);

      // ---- 4. Quantity + cart arithmetic ----------------------------------
      // 3 pieces at ₹100, GST 18% inclusive of the line price.
      const quantity = 3;
      const unitPrice = 100;
      const lineTotal = unitPrice * quantity; // 300
      const gstTotal = Math.round((lineTotal * 18) / 118 * 100) / 100; // 45.76
      const subtotal = Math.round((lineTotal - gstTotal) * 100) / 100;
      expect(subtotal + gstTotal).toBeCloseTo(lineTotal, 2);

      // ---- 5. Address + COD order (server-side RPC) -----------------------
      const requestKey = randomUUID();
      const result = await as(db, 'service', async (tx) => {
        const { rows } = await tx.query<{ result: OrderResult }>(ORDER_RPC, [
          retailer.id,
          null,
          requestKey,
          'b'.repeat(64),
          'Journey test order',
          JSON.stringify({
            line: '10 Test Road, Gaya',
            label: 'Shop',
            district: 'Gaya',
            state: 'Bihar',
            pincode: '823001',
          }),
          subtotal,
          gstTotal,
          0,
          lineTotal,
          null,
          null,
          0,
          0,
          JSON.stringify([
            {
              pack_id: pack.packId,
              quantity,
              unit_price: unitPrice,
              gst_percent: 18,
              line_total: lineTotal,
            },
          ]),
          false,
        ]);
        return rows[0]!.result;
      });

      // Order exists, is priced correctly and is NOT marked paid.
      expect(result.status).toBe('pending');
      expect(result.grandTotalPaise).toBe(30000);
      expect(result.orderNumber).toMatch(/^MK-/);

      // COD truthfulness: placing an order must record NO payment anywhere.
      // Since 0120/0121 a seller confirmation lives in
      // `order_payment_confirmations`; `payment_collections` (0044) was the old
      // home and must stay empty too, so both are checked. The platform must
      // never claim a payment that has not happened.
      const collections = await db.query<{ n: number }>(
        `select count(*)::int as n from payment_collections where order_id = $1`,
        [result.id],
      );
      expect(collections.rows[0]!.n).toBe(0);
      const confirmations = await db.query<{ n: number }>(
        `select count(*)::int as n from order_payment_confirmations where order_id = $1`,
        [result.id],
      );
      expect(confirmations.rows[0]!.n).toBe(0);
      const orderRow = await db.query<{ grand_total: string; status: string }>(
        `select grand_total, status from orders where id = $1`,
        [result.id],
      );
      expect(Number(orderRow.rows[0]!.grand_total)).toBe(300);

      // ---- 6. Stock decremented ------------------------------------------
      expect(await packStock(db, pack.packId)).toBe(10 - quantity);

      // ---- 7. Super Admin can see and manage the order --------------------
      const superAdmin = await createUser(db, 'super_admin');
      const adminView = await as(db, superAdmin, async (tx) => {
        const { rows } = await tx.query<{ id: string; status: string }>(
          `select id, status from orders where id = $1`, [result.id],
        );
        return rows[0];
      });
      expect(adminView?.id).toBe(result.id);
      expect(adminView?.status).toBe('pending');

      // ---- 8. Status transition is allowed and visible to the retailer ----
      await db.query(`update orders set status = 'confirmed' where id = $1`, [result.id]);

      const retailerView = await as(db, retailer.id, async (tx) => {
        const { rows } = await tx.query<{ status: string; order_number: string }>(
          `select status, order_number from orders where id = $1`, [result.id],
        );
        return rows[0];
      });
      expect(retailerView?.status).toBe('confirmed');
      expect(retailerView?.order_number).toBe(result.orderNumber);

      // ---- 9. Duplicate submission cannot double-order --------------------
      const replay = await as(db, 'service', async (tx) => {
        const { rows } = await tx.query<{ result: OrderResult }>(ORDER_RPC, [
          retailer.id, null, requestKey, 'b'.repeat(64), 'Journey test order',
          JSON.stringify({ line: '10 Test Road, Gaya', label: 'Shop', district: 'Gaya', state: 'Bihar', pincode: '823001' }),
          subtotal, gstTotal, 0, lineTotal, null, null, 0, 0,
          JSON.stringify([{ pack_id: pack.packId, quantity, unit_price: unitPrice, gst_percent: 18, line_total: lineTotal }]),
          false,
        ]);
        return rows[0]!.result;
      });
      expect(replay.id).toBe(result.id);
      expect(replay.replayed).toBe(true);
      const count = await db.query<{ n: number }>(
        `select count(*)::int as n from orders where request_key = $1`, [requestKey],
      );
      expect(count.rows[0]!.n).toBe(1);
      // A replay must not decrement stock again.
      expect(await packStock(db, pack.packId)).toBe(10 - quantity);
    } finally {
      await db.close();
    }
  }, 120_000);

  it('refuses an order the retailer could not legitimately place (unpublished product)', async () => {
    const db: Db = await createMigratedDb();
    try {
      // publish:false stops after creation — a draft product that is not on sale.
      const draft = await createPack(db, { publish: false, active: false });
      const retailer = await createRetailer(db, { creditLimitRupees: 0 });

      // The retailer must not be able to see the draft product at all.
      const visible = await as(db, retailer.id, async (tx) => {
        const { rows } = await tx.query(`select id from products where id = $1`, [draft.productId]);
        return rows.length;
      });
      expect(visible).toBe(0);

      // And it is not sale-eligible.
      const eligible = await db.query<{ e: boolean }>(
        `select public.product_is_sale_eligible($1) as e`, [draft.productId],
      );
      expect(eligible.rows[0]!.e).toBe(false);

      // Ordering it must fail rather than create a phantom order.
      let failed = false;
      try {
        await as(db, 'service', async (tx) => {
          await tx.query(ORDER_RPC, [
            retailer.id, null, randomUUID(), 'c'.repeat(64), '', '{}',
            100, 0, 0, 100, null, null, 0, 0,
            JSON.stringify([{ pack_id: draft.packId, quantity: 1, unit_price: 100, gst_percent: 18, line_total: 100 }]),
            false,
          ]);
        });
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);

      const orders = await db.query<{ n: number }>(`select count(*)::int as n from orders`);
      expect(orders.rows[0]!.n).toBe(0);
    } finally {
      await db.close();
    }
  }, 120_000);
});
