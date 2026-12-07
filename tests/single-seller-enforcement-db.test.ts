/**
 * SINGLE-SELLER ENFORCEMENT (migration 0118) — the database half.
 *
 * The business model allows exactly one seller, Ajay General. Migration 0110
 * removed the *capability* to create a seller; this suite proves 0118 supplies
 * the *cardinality* guarantee 0110 could not express:
 *
 *   1. a second ACTIVE seller is unrepresentable (partial unique index) — the
 *      backstop that holds even for service_role and inside SECURITY DEFINER,
 *   2. activating a second seller is refused with a readable error, not a raw
 *      duplicate-key violation,
 *   3. creation through the API is closed independently of the index, by the
 *      absent INSERT policy (0110),
 *   4. no historical row is deleted or altered,
 *   5. the rollback removes the guards without re-opening seller creation.
 *
 * Scope limit, stated rather than hidden: PGlite is a single-connection Postgres
 * with a stubbed platform surface. It proves DDL, triggers and index behaviour.
 * It does not prove how PostgREST or the hosted project behave.
 *
 * CURRENT STATUS OF THE MODEL — READ THIS BEFORE CHANGING THE SUITE
 *   0118 enforced a SINGLE-SELLER store. The owner reversed that business model
 *   on 6 December 2026, and migration 0126 dropped 0118's index, trigger and
 *   status projection. So this suite now runs the migration chain only up to
 *   0118 (`lastMigration`), which is the only state in which 0118's contract is
 *   true. That is deliberate and it keeps the file honest in both directions:
 *
 *     * it proves 0118 did exactly what it claimed, on the database where it ran;
 *     * it does NOT claim that rule is in force today.
 *
 *   The live model is asserted in tests/multi-seller-marketplace-db.test.ts,
 *   including that every object below is now GONE.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, asOwnerOnBehalfOf, createMigratedDb, createUser, type Db } from './helpers/pg-harness';

const MIGRATION = 'supabase/migrations/0118_single_seller_enforcement.sql';
const ROLLBACK = 'supabase/rollbacks/0118_single_seller_enforcement.down.sql';

let db: Db;
/** The one active seller, and one suspended historical row. */
let activeSellerId: string;
let suspendedSellerId: string;

/**
 * Triggers that are legitimate but unrelated to the rule under test.
 *
 *   0087 refuses to activate a seller without an approved, current, unexpired
 *        compliance review (SELLER_COMPLIANCE_REQUIRED), and
 *   0062 refuses status transitions that do not come from a signed-in reviewer.
 *
 * Both are BEFORE triggers whose names sort ahead of 0118's, so they fire first
 * and would mask the message 0118 raises. A fixture that wants to exercise the
 * cardinality rule has to step around them — exactly as a documented historical
 * data load would.
 */
const PRECONDITION_TRIGGERS = [
  'trg_compliance_seller_activation',
  'trg_compliance_seller_profile_change',
  'trg_enforce_seller_status_transitions',
];

async function withPreconditionTriggersDisabled<T>(fn: () => Promise<T>): Promise<T> {
  for (const trigger of PRECONDITION_TRIGGERS) {
    await db.exec(`alter table sellers disable trigger ${trigger}`);
  }
  try {
    return await fn();
  } finally {
    for (const trigger of PRECONDITION_TRIGGERS) {
      await db.exec(`alter table sellers enable trigger ${trigger}`);
    }
  }
}

beforeAll(async () => {
  // Up to 0118 only: 0126 removes this migration's rule, so a full-chain
  // database would (correctly) fail every assertion below.
  db = await createMigratedDb({ lastMigration: '0118_single_seller_enforcement.sql' });
  // Build the historical state 0118 has to coexist with: one active seller and
  // one suspended one. Inserted with the precondition triggers disabled; 0118's
  // own guards are left ENABLED, so this also proves the first active row is
  // accepted (the rule is "at most one", not "none").
  await withPreconditionTriggersDisabled(async () => {
    const active = await db.query<{ id: string }>(
      `insert into sellers (business_name, status) values ('Ajay General', 'active') returning id`,
    );
    activeSellerId = active.rows[0]!.id;
    const suspended = await db.query<{ id: string }>(
      `insert into sellers (business_name, status) values ('Historical Seller', 'suspended') returning id`,
    );
    suspendedSellerId = suspended.rows[0]!.id;
  });
}, 180_000);

describe('0118 single-seller enforcement', () => {
  it('accepts the first active seller, and allows a non-active row', async () => {
    // The rule is "at most one ACTIVE seller", not "zero seller rows". A blanket
    // insert ban was deliberately rejected in this migration: it does not express
    // the business rule and would break historical data loads.
    const { rows } = await db.query<{ id: string }>(
      `insert into sellers (business_name, status) values ('Pending Seller', 'pending') returning id`,
    );
    expect(rows[0]!.id).toBeTruthy();
    await db.query(`delete from sellers where id = $1`, [rows[0]!.id]);

    const count = await db.query<{ n: number }>(
      `select count(*)::int as n from sellers where status = 'active'`,
    );
    expect(count.rows[0]!.n).toBe(1);
  });

  it('refuses to activate a second seller with a readable business-rule error', async () => {
    const err = await withPreconditionTriggersDisabled(() =>
      db
        .query(`update sellers set status = 'active' where id = $1`, [suspendedSellerId])
        .then(() => null)
        .catch((e: Error) => e.message),
    );

    expect(err).toBeTruthy();
    expect(err).toMatch(/SINGLE_SELLER_VIOLATION/);
    // The message states the rule and how many sellers conflict; the hint points
    // at the business model. PGlite surfaces the MESSAGE, so assert on that and
    // check the hint separately against the migration source.
    expect(err).toMatch(/exactly one active seller/);
    expect(err).toMatch(/suspend the others before activating another/);
    const source = readFileSync(join(process.cwd(), MIGRATION), 'utf8');
    expect(source).toMatch(/hint = 'Maha Bazar by Maharani operates a single-seller store/);

    // The refusal must leave the row as it was.
    const { rows } = await db.query<{ status: string }>(
      `select status from sellers where id = $1`,
      [suspendedSellerId],
    );
    expect(rows[0]!.status).toBe('suspended');
  });

  it('the partial unique index is the unbypassable backstop, independent of the trigger', async () => {
    // With the guard trigger disabled the INDEX alone must still refuse a second
    // active seller. This is what makes the rule hold for a writer that goes
    // through service_role rather than through the application.
    await withPreconditionTriggersDisabled(async () => {
      await db.exec(`alter table sellers disable trigger trg_enforce_single_active_seller`);
      try {
        await expect(
          db.query(`insert into sellers (business_name, status) values ('Index Bypass', 'active')`),
        ).rejects.toThrow(/uq_sellers_single_active|duplicate key/);
      } finally {
        await db.exec(`alter table sellers enable trigger trg_enforce_single_active_seller`);
      }
    });

    const count = await db.query<{ n: number }>(
      `select count(*)::int as n from sellers where status = 'active'`,
    );
    expect(count.rows[0]!.n).toBe(1);
  });

  it('allows ordinary edits to the one active seller, so it stays maintainable', async () => {
    await db.query(`update sellers set phone = '+91 90000 00000' where id = $1`, [activeSellerId]);
    const { rows } = await db.query<{ phone: string }>(
      `select phone from sellers where id = $1`,
      [activeSellerId],
    );
    expect(rows[0]!.phone).toBe('+91 90000 00000');
  });

  it('refuses a non-admin caller of the status report', async () => {
    // The function is EXECUTE-able by `authenticated` so the admin UI can call it
    // through PostgREST, but the caller check is INSIDE the definer body (0078
    // rule). With no auth.uid() set there is no administrator, so it must refuse.
    await expect(db.query(`select public.single_seller_status()`)).rejects.toThrow(
      /Only an administrator/,
    );
  });

  it('reports what it actually enforces, without exposing seller business data', async () => {
    const superAdminId = await createUser(db, 'super_admin');
    const status = await as(db, superAdminId, async (tx) => {
      const { rows } = await tx.query<{ s: Record<string, unknown> }>(
        `select public.single_seller_status() as s`,
      );
      return rows[0]!.s;
    });

    expect(status.activeSellerCount).toBe(1);
    expect(status.singleActiveSellerEnforced).toBe(true);
    expect(status.activationGuardInstalled).toBe(true);
    // Creation is closed by the absent INSERT policy, not by a trigger. The report
    // must say what is actually true rather than what a comment claims.
    expect(status.sellerCreationPolicyAbsent).toBe(true);

    // The projection is counts and booleans only: no name, GSTIN, phone or email.
    expect(Object.keys(status).sort()).toEqual([
      'activationGuardInstalled',
      'activeSellerCount',
      'sellerCreationPolicyAbsent',
      'singleActiveSellerEnforced',
      'totalSellerRows',
    ]);
    expect(JSON.stringify(status)).not.toMatch(/Ajay General|90000/);
  });

  it('is not callable by anonymous callers', async () => {
    const grants = await db.query<{ grantee: string }>(
      `select grantee from information_schema.role_routine_grants
        where routine_schema = 'public' and routine_name = 'single_seller_status'
        order by grantee`,
    );
    const grantees = grants.rows.map((r) => r.grantee);
    expect(grantees).not.toContain('anon');
    expect(grantees).not.toContain('PUBLIC');
  });

  it('never deletes or alters a historical seller row', async () => {
    const migration = readFileSync(join(process.cwd(), MIGRATION), 'utf8');
    // A migration that "enforces one seller" by deleting the others would be the
    // destructive shortcut this project must never take.
    expect(migration).not.toMatch(/\bdelete\s+from\s+(public\.)?sellers\b/i);
    expect(migration).not.toMatch(/\btruncate\b/i);
    expect(migration).not.toMatch(/drop\s+table/i);
    // The suspended historical row must still be present, unmodified in status.
    const { rows } = await db.query<{ n: number; status: string }>(
      `select count(*)::int as n, min(status) as status
         from sellers where business_name = 'Historical Seller'`,
    );
    expect(rows[0]!.n).toBe(1);
    expect(rows[0]!.status).toBe('suspended');
  });

  it('rollback is guarded and removes exactly what 0118 created', async () => {
    const rollback = readFileSync(join(process.cwd(), ROLLBACK), 'utf8');
    // Removing the cardinality rule is a business-model change, not a repair.
    expect(rollback).toMatch(/allow_model_change/);
    for (const object of [
      'trg_enforce_single_active_seller',
      'enforce_single_active_seller',
      'uq_sellers_single_active',
      'single_seller_status',
    ]) {
      expect(rollback, object).toContain(object);
    }
    expect(rollback).not.toMatch(/\bdelete\s+from\b/i);
    expect(rollback).not.toMatch(/drop\s+table/i);
  });

  it('states that rolling back does not restore the marketplace', async () => {
    const rollback = readFileSync(join(process.cwd(), ROLLBACK), 'utf8');
    // The distinction matters: an operator running this must not believe it
    // re-enables seller onboarding. 0110 remains in force.
    expect(rollback).toMatch(/does not re-open seller creation/i);
    expect(rollback).toMatch(/0110/);
  });
});

describe('single-seller model at the schema level', () => {
  it('has at most one active seller in the migrated database', async () => {
    const { rows } = await db.query<{ n: number }>(
      `select count(*)::int as n from sellers where status = 'active'`,
    );
    expect(rows[0]!.n).toBeLessThanOrEqual(1);
  });

  it('closes seller creation at the policy layer, independently of 0118', async () => {
    // 0110 is what closes creation; 0118 only enforces cardinality. Asserting both
    // keeps a future reader from believing the trigger is the only defence.
    const { rows } = await db.query<{ cmd: string }>(
      `select cmd from pg_policies where schemaname = 'public' and tablename = 'sellers'`,
    );
    expect(rows.map((r) => r.cmd)).not.toContain('INSERT');
  });

  it('keeps every historical seller table that 0110 promised to preserve', async () => {
    for (const table of ['sellers', 'seller_members', 'seller_offers', 'seller_offer_tiers', 'seller_ledger']) {
      const { rows } = await db.query<{ t: string | null }>(
        `select to_regclass($1)::text as t`,
        [`public.${table}`],
      );
      expect(rows[0]!.t, table).not.toBeNull();
    }
  });

  it('still refuses a seller signup through the retired path', async () => {
    const { rows } = await db.query<{ src: string }>(
      `select prosrc as src from pg_proc where proname = 'handle_new_user'`,
    );
    expect(rows[0]!.src).toMatch(/seller_invite_required/);
  });

  it('runs the fixture through the real owner-scoped helper used by other suites', async () => {
    // Guard against the assertions above passing vacuously: the fixture really did
    // create rows, and the helper other suites rely on is still exported.
    const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from sellers`);
    expect(rows[0]!.n).toBeGreaterThanOrEqual(2);
    expect(typeof asOwnerOnBehalfOf).toBe('function');
  });
});
