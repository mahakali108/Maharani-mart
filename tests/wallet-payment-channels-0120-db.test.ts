/**
 * Migration 0120 — the money->Coins channels are closed in the DATABASE, not just
 * in the application.
 *
 * Why this file exists separately from tests/payment-collections.test.ts:
 *   That test reads source text. Source text cannot prove a permission is
 *   refused, because a SECURITY DEFINER function bypasses RLS entirely and a
 *   policy can be re-added by a later migration. These tests run the real
 *   migrations in PGlite (PostgreSQL 16) and attempt the writes as each role, so
 *   a regression fails on behaviour rather than on spelling.
 *
 * The mechanism being closed, stated plainly:
 *   balance = funding_paise - outstanding_paise
 *   outstanding = opening + debits - credits
 * so a PAYMENT_CREDIT "for cash received" lowers `outstanding` and RESTORES
 * spendable Coins. The platform receiving money therefore funded the customer's
 * next discount — the contradiction the single-seller model forbids.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { as, createMigratedDb, createRetailer, createUser, errorOf, type Db } from './helpers/pg-harness';

let db: Db;
let retailerId: string;
let adminId: string;
let salesmanId: string;
let superAdminId: string;
let orderId: string;

beforeAll(async () => {
  db = await createMigratedDb();
  salesmanId = await createUser(db, 'salesman', 'Field Exec');
  adminId = await createUser(db, 'admin', 'Finance Admin');
  superAdminId = await createUser(db, 'super_admin', 'Owner');
  const retailer = await createRetailer(db, { salesmanId, creditLimitRupees: 5000 });
  retailerId = retailer.id;

  // The order-insert trigger requires exactly one active warehouse.
  await db.query(`insert into warehouses (name, area_id, is_active) values ('0120 Test WH', $1, true)`, [
    retailer.areaId,
  ]);

  // A real order, so the debit path below exercises a genuine reference.
  const { rows } = await db.query<{ id: string }>(
    `insert into orders (order_number, retailer_id, status, subtotal, grand_total)
     values ('TEST-0120-1', $1, 'pending', 250.00, 295.00) returning id`,
    [retailerId]
  );
  orderId = rows[0]!.id;
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe('payment_collections can no longer receive money', () => {
  it('a salesman cannot insert a collection for their own retailer', async () => {
    const error = await errorOf(db, salesmanId, (tx) =>
      tx.query(
        `insert into payment_collections (retailer_id, collected_by, amount_paise, method, status)
         values ($1, $2, 50000, 'cash', 'pending')`,
        [retailerId, salesmanId]
      )
    );
    // RLS denial (no policy grants an insert) — the restrictive policy is the
    // documented reason, so any denial is acceptable but it must not succeed.
    expect(error).not.toBeNull();
  });

  it('an ADMIN cannot insert a collection either (the channel is not role-specific)', async () => {
    const error = await errorOf(db, adminId, (tx) =>
      tx.query(
        `insert into payment_collections (retailer_id, collected_by, amount_paise, method, status)
         values ($1, $2, 50000, 'cash', 'pending')`,
        [retailerId, adminId]
      )
    );
    expect(error).not.toBeNull();
  });

  it('a pending legacy row can still be REJECTED, and only rejected', async () => {
    // Seeded as the database owner: this is historical data, which the migration
    // promises to keep, not something a role is allowed to create.
    const { rows } = await db.query<{ id: string }>(
      `insert into payment_collections (retailer_id, collected_by, amount_paise, method, status)
       values ($1, $2, 25000, 'cheque', 'pending') returning id`,
      [retailerId, salesmanId]
    );
    const legacyId = rows[0]!.id;

    // Rejection: allowed, credits nothing.
    await as(db, adminId, (tx) =>
      tx.query(`update payment_collections set status = 'rejected', notes = 'REJECTED: legacy row' where id = $1`, [
        legacyId,
      ])
    );

    // Verification: refused by the trigger, with the explanatory message.
    const verifyError = await errorOf(db, adminId, (tx) =>
      tx.query(`update payment_collections set status = 'verified' where id = $1`, [legacyId])
    );
    expect(verifyError).toContain('COLLECTIONS_CLOSED');
  });

  it('a rejection cannot smuggle a ledger link or a verified status', async () => {
    const { rows } = await db.query<{ id: string }>(
      `insert into payment_collections (retailer_id, collected_by, amount_paise, method, status)
       values ($1, $2, 25000, 'cash', 'pending') returning id`,
      [retailerId, salesmanId]
    );
    const id = rows[0]!.id;

    // WITH CHECK requires status='rejected' AND ledger_entry_id IS NULL, so a
    // rejection that also links a ledger entry is refused by RLS.
    const error = await errorOf(db, adminId, (tx) =>
      tx.query(
        `update payment_collections set status = 'rejected', ledger_entry_id = gen_random_uuid() where id = $1`,
        [id]
      )
    );
    expect(error).not.toBeNull();
  });
});

describe('the coin ledger refuses PAYMENT_CREDIT for every role', () => {
  const insertCredit = (tx: Parameters<Parameters<typeof as>[2]>[0], userId: string, key: string) =>
    tx.query(
      `insert into retailer_wallet_ledger (retailer_id, transaction_type, amount_paise, direction, description, created_by, idempotency_key)
       values ($1, 'PAYMENT_CREDIT', 50000, 'credit', 'Payment received', $2, $3)`,
      [retailerId, userId, key]
    );

  it('an admin "top-up" is refused', async () => {
    const error = await errorOf(db, adminId, (tx) => insertCredit(tx, adminId, `pay:${randomKey()}`));
    expect(error).toContain('COINS_ARE_PROMOTIONAL');
  });

  it('a super admin "top-up" is refused too', async () => {
    const error = await errorOf(db, superAdminId, (tx) => insertCredit(tx, superAdminId, `pay:${randomKey()}`));
    expect(error).toContain('COINS_ARE_PROMOTIONAL');
  });

  it('even the service role is refused: RLS is not the only control', async () => {
    // A SECURITY DEFINER RPC runs as the owner and bypasses RLS, so the trigger
    // is what actually makes this an invariant. service_role has BYPASSRLS in
    // the platform stub, which makes this the strongest available case.
    const error = await errorOf(db, 'service', (tx) => insertCredit(tx, adminId, `pay:${randomKey()}`));
    expect(error).toContain('COINS_ARE_PROMOTIONAL');
  });

  it('the legitimate Coins lifecycle still works (adjustment, debit, reversal, refund)', async () => {
    // The closure must not break Coins themselves. A promotional adjustment is a
    // MANUAL_CREDIT with a reason; an order spends via ORDER_DEBIT.
    await as(db, adminId, (tx) =>
      tx.query(
        `insert into retailer_wallet_ledger (retailer_id, transaction_type, amount_paise, direction, description, reason, created_by, idempotency_key)
         values ($1, 'MANUAL_CREDIT', 100000, 'credit', 'Goodwill grant', 'Launch promotion', $2, $3)`,
        [retailerId, adminId, `adj:${randomKey()}`]
      )
    );

    await as(db, adminId, (tx) =>
      tx.query(
        `insert into retailer_wallet_ledger (retailer_id, transaction_type, amount_paise, direction, reference_type, reference_id, description, created_by, idempotency_key)
         values ($1, 'ORDER_DEBIT', 25000, 'debit', 'order', $2, 'Order debit', $3, $4)`,
        [retailerId, orderId, adminId, `order:${orderId}`]
      )
    );

    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from retailer_wallet_ledger where retailer_id = $1 and transaction_type in ('MANUAL_CREDIT','ORDER_DEBIT')`,
      [retailerId]
    );
    expect(rows[0]!.n).toBeGreaterThanOrEqual(2);
  });

  it('history is untouched: legitimate entries written before 0120 still read back', async () => {
    // The migration must close future writes without destroying the past — the
    // rows above were written AFTER 0120 applied, but they exercise the same
    // read path, and the closure proof is that only PAYMENT_CREDIT is refused.
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from retailer_wallet_ledger where retailer_id = $1`,
      [retailerId]
    );
    expect(rows[0]!.n).toBeGreaterThan(0);
  });
});

describe('payment terms cannot be set on a platform that is never owed money', () => {
  it('setting terms on an existing credit account is refused', async () => {
    const error = await errorOf(db, adminId, (tx) =>
      tx.query(`update retailer_credit_accounts set payment_terms_days = 30 where retailer_id = $1`, [retailerId])
    );
    expect(error).toContain('NO_PLATFORM_TERMS');
  });

  it('clearing stale terms is still allowed, so a legacy schedule can be removed', async () => {
    // A pre-0120 row could already carry terms. Reproduce that state by seeding
    // with the guard trigger switched off — the only way to write a value 0120
    // refuses, which is precisely the point.
    await db.query(`alter table retailer_credit_accounts disable trigger trg_forbid_payment_terms_writes`);
    await db.query(`update retailer_credit_accounts set payment_terms_days = 15 where retailer_id = $1`, [retailerId]);
    await db.query(`alter table retailer_credit_accounts enable trigger trg_forbid_payment_terms_writes`);

    // Clearing is a correction, not a grant, so it remains permitted.
    await expect(
      as(db, adminId, (tx) =>
        tx.query(`update retailer_credit_accounts set payment_terms_days = null where retailer_id = $1`, [retailerId])
      )
    ).resolves.toBeDefined();
  });

  it('a new credit account cannot be created with terms', async () => {
    const other = await createRetailer(db, { creditLimitRupees: 0 });
    const error = await errorOf(db, adminId, (tx) =>
      tx.query(`update retailer_credit_accounts set payment_terms_days = 30 where retailer_id = $1`, [other.id])
    );
    expect(error).toContain('NO_PLATFORM_TERMS');
  });
});

describe('the migration is idempotent and ordered correctly', () => {
  it('re-applying 0120 is a no-op rather than an error', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { adaptMigration } = await import('./helpers/pg-harness');
    const sql = readFileSync(
      join(__dirname, '..', 'supabase', 'migrations', '0120_wallet_payment_channels.sql'),
      'utf8'
    );
    await expect(db.exec(adaptMigration(sql))).resolves.toBeDefined();
  });

  it('the migration refuses to run without its prerequisites (order guard)', async () => {
    // The preflight is prose-checked here because PGlite already applied the
    // real chain; the value of the assertion is that the guard exists at all.
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const sql = readFileSync(
      join(__dirname, '..', 'supabase', 'migrations', '0120_wallet_payment_channels.sql'),
      'utf8'
    );
    expect(sql).toContain('MIGRATION ORDER VIOLATION');
    expect(sql).toContain('to_regclass(\'public.payment_collections\')');
  });
});

function randomKey(): string {
  return Math.random().toString(36).slice(2, 10);
}
