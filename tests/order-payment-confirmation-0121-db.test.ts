/**
 * Migration 0121 — the seller's payment confirmation, proven against real
 * PostgreSQL.
 *
 * The requirement is narrow and easy to get wrong in a way that passes a
 * source-text test: record that Ajay General received the money, without creating
 * any platform receivable, balance, credit or gateway path. So these tests assert
 * the parts a reader cannot see by reading the action:
 *   1. one confirmation per order (a replay is refused, not double-recorded);
 *   2. the amount cannot exceed the order total (the seller cannot "receive" more
 *      than the customer was billed);
 *   3. only an admin can insert, and only as themselves;
 *   4. the owning customer can read it; another customer cannot; staff cannot
 *      write it;
 *   5. it is append-only (no update, no delete);
 *   6. it creates NO coin balance — the ledger is untouched.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { as, createMigratedDb, createRetailer, createUser, errorOf, type Db } from './helpers/pg-harness';

let db: Db;
let retailerId: string;
let otherRetailerId: string;
let adminId: string;
let staffId: string;
let orderId: string;
let staffOrderId: string;

const GRAND_TOTAL = 1180; // ₹1180.00

beforeAll(async () => {
  db = await createMigratedDb();
  adminId = await createUser(db, 'admin', 'Ops Admin');
  staffId = await createUser(db, 'staff', 'Dispatch');
  const retailer = await createRetailer(db, { creditLimitRupees: 5000 });
  retailerId = retailer.id;
  otherRetailerId = (await createRetailer(db, { creditLimitRupees: 5000 })).id;

  await db.query(`insert into warehouses (name, area_id, is_active) values ('0121 Test WH', $1, true)`, [
    retailer.areaId,
  ]);

  const { rows } = await db.query<{ id: string }>(
    `insert into orders (order_number, retailer_id, status, subtotal, grand_total)
     values ('TEST-0121-1', $1, 'delivered', 1000.00, $2) returning id`,
    [retailerId, GRAND_TOTAL]
  );
  orderId = rows[0]!.id;

  const { rows: second } = await db.query<{ id: string }>(
    `insert into orders (order_number, retailer_id, status, subtotal, grand_total)
     values ('TEST-0121-2', $1, 'delivered', 500.00, 590.00) returning id`,
    [retailerId]
  );
  staffOrderId = second[0]!.id;
}, 120_000);

afterAll(async () => {
  await db?.close();
});

const insertConfirmation = (
  tx: Parameters<Parameters<typeof as>[2]>[0],
  { order = orderId, by = adminId, paise = 118_000 } = {}
) =>
  tx.query(
    `insert into order_payment_confirmations (order_id, confirmed_by, method, amount_confirmed_paise, note)
     values ($1, $2, 'cash_on_delivery', $3, 'Seller confirmed by phone')`,
    [order, by, paise]
  );

describe('recording a seller payment confirmation', () => {
  it('an admin can record it, attributed to themselves', async () => {
    await as(db, adminId, (tx) => insertConfirmation(tx));

    const { rows } = await db.query<{ confirmed_by: string; status: string; amount_confirmed_paise: string }>(
      `select confirmed_by, status, amount_confirmed_paise from order_payment_confirmations where order_id = $1`,
      [orderId]
    );
    expect(rows[0]?.confirmed_by).toBe(adminId);
    expect(rows[0]?.status).toBe('seller_confirmed');
    expect(Number(rows[0]?.amount_confirmed_paise)).toBe(118_000);
  });

  it('a second confirmation for the same order is refused (no double record)', async () => {
    const error = await errorOf(db, adminId, (tx) => insertConfirmation(tx));
    expect(error).not.toBeNull();
  });

  it('an amount above the order total is refused', async () => {
    const error = await errorOf(db, adminId, (tx) =>
      insertConfirmation(tx, { order: staffOrderId, paise: 59_001 })
    );
    expect(error).toContain('exceeds the order total');
  });

  it('a short payment below the total is accepted (a real door-step case)', async () => {
    await expect(
      as(db, adminId, (tx) => insertConfirmation(tx, { order: staffOrderId, paise: 30_000 }))
    ).resolves.toBeDefined();
  });
});

describe('authorization', () => {
  let freshOrder: string;

  beforeAll(async () => {
    const { rows } = await db.query<{ id: string }>(
      `insert into orders (order_number, retailer_id, status, subtotal, grand_total)
       values ('TEST-0121-3', $1, 'processing', 100.00, 118.00) returning id`,
      [retailerId]
    );
    freshOrder = rows[0]!.id;
  });

  it('staff cannot record a confirmation', async () => {
    const error = await errorOf(db, staffId, (tx) => insertConfirmation(tx, { order: freshOrder, by: staffId }));
    expect(error).not.toBeNull();
  });

  it('a retailer cannot record a confirmation for their own order', async () => {
    const error = await errorOf(db, retailerId, (tx) =>
      insertConfirmation(tx, { order: freshOrder, by: retailerId })
    );
    expect(error).not.toBeNull();
  });

  it('an admin cannot attribute a confirmation to somebody else', async () => {
    // `confirmed_by = auth.uid()` in the WITH CHECK: the recorder is the caller.
    const error = await errorOf(db, adminId, (tx) => insertConfirmation(tx, { order: freshOrder, by: staffId }));
    expect(error).not.toBeNull();
  });

  it('the owning customer can see it; another customer cannot', async () => {
    await as(db, adminId, (tx) => insertConfirmation(tx, { order: freshOrder, by: adminId, paise: 11_800 }));

    const mine = await as(db, retailerId, (tx) =>
      tx.query<{ n: number }>(`select count(*)::int as n from order_payment_confirmations where order_id = $1`, [
        freshOrder,
      ])
    );
    expect(mine.rows[0]?.n).toBe(1);

    const theirs = await as(db, otherRetailerId, (tx) =>
      tx.query<{ n: number }>(`select count(*)::int as n from order_payment_confirmations where order_id = $1`, [
        freshOrder,
      ])
    );
    expect(theirs.rows[0]?.n).toBe(0);
  });

  it('staff cannot read the confirmation at all', async () => {
    const rows = await as(db, staffId, (tx) =>
      tx.query<{ n: number }>(`select count(*)::int as n from order_payment_confirmations where order_id = $1`, [
        freshOrder,
      ])
    );
    expect(rows.rows[0]?.n).toBe(0);
  });
});

describe('append-only', () => {
  it('an update is refused LOUDLY, not silently ignored', async () => {
    // With no UPDATE policy, RLS would filter the row and report success having
    // changed nothing — which reads like a saved edit. For a record of money
    // received, that is the wrong failure mode, so a trigger raises.
    const error = await errorOf(db, adminId, (tx) =>
      tx.query(`update order_payment_confirmations set note = 'rewritten' where order_id = $1`, [orderId])
    );
    expect(error).toContain('PAYMENT_ATTESTATION_IMMUTABLE');
  });

  it('a delete is refused LOUDLY too', async () => {
    const error = await errorOf(db, adminId, (tx) =>
      tx.query(`delete from order_payment_confirmations where order_id = $1`, [orderId])
    );
    expect(error).toContain('PAYMENT_ATTESTATION_IMMUTABLE');
  });

  it('the original row survives those attempts unchanged', async () => {
    const { rows } = await db.query<{ note: string; amount_confirmed_paise: string }>(
      `select note, amount_confirmed_paise from order_payment_confirmations where order_id = $1`,
      [orderId]
    );
    expect(rows[0]?.note).toBe('Seller confirmed by phone');
    expect(Number(rows[0]?.amount_confirmed_paise)).toBe(118_000);
  });

  it('there is no UPDATE or DELETE policy on the table', async () => {
    const { rows } = await db.query<{ cmd: string }>(
      `select cmd from pg_policies where schemaname = 'public' and tablename = 'order_payment_confirmations'`
    );
    const cmds = rows.map((r) => r.cmd.toUpperCase());
    expect(cmds).not.toContain('UPDATE');
    expect(cmds).not.toContain('DELETE');
    expect(cmds).toContain('SELECT');
    expect(cmds).toContain('INSERT');
  });
});

describe('it is an attestation, not a money ledger', () => {
  it('recording a confirmation does not create a coin balance entry', async () => {
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from retailer_wallet_ledger where retailer_id = $1`,
      [retailerId]
    );
    expect(rows[0]?.n).toBe(0);
  });

  it('it does not touch payment_collections either', async () => {
    const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from payment_collections`);
    expect(rows[0]?.n).toBe(0);
  });

  it('the schema carries no balance, credit, wallet or settlement column', async () => {
    const { rows } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'order_payment_confirmations'`
    );
    const columns = rows.map((r) => r.column_name);
    for (const forbidden of ['balance_paise', 'credit_paise', 'wallet_id', 'settlement_id', 'ledger_entry_id']) {
      expect(columns).not.toContain(forbidden);
    }
  });

  it('is written to the audit trail', async () => {
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from audit_logs where table_name = 'order_payment_confirmations'`
    );
    expect(rows[0]!.n).toBeGreaterThan(0);
  });

  it('requires 0120 to have run first (order guard)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const sql = readFileSync(
      join(__dirname, '..', 'supabase', 'migrations', '0121_order_payment_confirmation.sql'),
      'utf8'
    );
    expect(sql).toContain('MIGRATION ORDER VIOLATION');
    expect(sql).toMatch(/requires 0120/);
  });
});
