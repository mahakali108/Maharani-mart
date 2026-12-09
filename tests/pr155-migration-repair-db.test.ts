/**
 * PR #155 — 0126/0127 CHECKOUT-GUARD REPAIR (regression suite).
 *
 * THE BUG THIS SUITE EXISTS FOR
 *   Both migrations used to locate the checkout guard by searching the live
 *   function body for a COMMENT MARKER:
 *
 *     0126: position('-- ---- PACK-ONLY GUARD (0110) ...' in body) = 0 -> return
 *     0127: position('-- ---- MULTI-SELLER ROUTING GUARD (0126) ...' in body)
 *
 *   Production's `create_order_atomic` carries the 0110 guard WITHOUT that
 *   comment (the deployed body differs from the file), so 0126 matched nothing,
 *   printed a notice, and `return`ed. 0127 then looked for 0126's text, found
 *   nothing either, and returned. Both migrations reported success and left
 *   checkout exactly as it was — 0127 VERIFY passed because it only checked
 *   sellers/index/trigger, never the checkout RPCs.
 *
 * THE FIX THIS SUITE PINS DOWN
 *   Both migrations now match the guard CONSTRUCT (the `if exists (select 1
 *   from jsonb_to_recordset(p_order_items) ... seller_offer_id is not null)
 *   then raise ... end if;` block), which is identical across 0110's guard, the
 *   unmarked production variant, 0126's routing guard and 0127's own guard.
 *   They refuse to continue when no such block exists, verify their own
 *   post-condition, and 0127 additionally proves at the end that checkout is
 *   single-seller by construction (or that v2 is not API-reachable).
 *
 * Scope limit, stated rather than hidden: PGlite is PostgreSQL compiled to WASM
 * on one connection. It proves DDL, PL/pgSQL rewriting, privilege state and the
 * raised error of a real call, but not PostgREST behaviour or concurrency.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { adaptMigration, createMigratedDb, errorOf, type Db } from './helpers/pg-harness';

const MIGRATIONS_DIR = join(__dirname, '..', 'supabase', 'migrations');
const V1 = 'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)';
const V2 = 'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)';

const RETIRED = 'SELLER_OFFERS_RETIRED';
const SPLIT = 'SELLER_LINE_REQUIRES_SPLIT_WRITER';

async function definitionOf(db: Db, name: 'create_order_atomic' | 'create_order_atomic_v2'): Promise<string | null> {
  const result = await db.query<{ def: string | null }>(
    `select case when to_regprocedure($1) is null then null else pg_get_functiondef(to_regprocedure($1)) end as def`,
    [name === 'create_order_atomic' ? V1 : V2]
  );
  return result.rows[0]?.def ?? null;
}

function migrationSql(file: string): string {
  return adaptMigration(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
}

async function applyMigration(db: Db, file: string): Promise<void> {
  await db.exec(migrationSql(file));
}

/**
 * The guard swap must leave the rest of the checkout body intact.
 *
 * This exists because the first version of the repair used a `.*?end if;` regex
 * which, on this body, ran PAST the guard and deleted ~20 KB of pricing logic —
 * leaving a 4 KB stub that still satisfied "the guard is present" and still
 * raised the right error on a seller line. Only a body-level assertion of this
 * kind catches that class of damage.
 */
function expectBodyIntact(body: string | null): void {
  expect(body).toBeTruthy();
  // v1 is ~24 KB in this codebase; a guard swap cannot legitimately halve it.
  expect(body!.length).toBeGreaterThan(20_000);
  // Category/tier pricing (0082) must survive the rewrite. v1 prices by
  // category piece price, which is the identifier that actually appears in it.
  expect(body).toContain('pack_category_price_per_piece');
}

/** Runs `sql` as the migration user and returns the error message, or null. */
async function rejectsWith(db: Db, sql: string): Promise<string | null> {
  try {
    await db.exec(sql);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/** A checkout payload with one seller line and nothing else meaningful. */
const SELLER_LINE = JSON.stringify([
  {
    pack_id: '00000000-0000-0000-0000-000000000001',
    seller_offer_id: '00000000-0000-0000-0000-000000000002',
    quantity: 1,
    unit_price: 100,
    gst_percent: 18,
    line_total: 100,
  },
]);

/** Calls the RPC with the seller line; returns the raised message (or null). */
async function callWithSellerLine(db: Db, fn: 'create_order_atomic' | 'create_order_atomic_v2'): Promise<string | null> {
  return errorOf(db, 'service', (tx) =>
    tx.query(
      `select public.${fn}(
         p_retailer_id => null, p_collected_by => null, p_request_key => null,
         p_request_fingerprint => null, p_notes => null, p_shipping_address => null,
         p_subtotal => 100, p_gst_total => 18, p_discount_total => 0, p_grand_total => 118,
         p_coupon_id => null, p_coupon_code => null, p_coupon_discount => 0,
         p_expected_coins_used_paise => 0, p_order_items => $1::jsonb,
         p_clear_cart_after_order => false)`,
      [SELLER_LINE]
    )
  );
}

describe('0126/0127 — the checkout guard is found structurally, not by comment marker', () => {
  describe('production-shaped body (0110 guard with its marker removed)', () => {
    let db: Db;

    beforeAll(async () => {
      // `lastMigration` is exclusive (the harness breaks on the first file name
      // greater than it), so '0126' means "apply up to and including 0125": the
      // last state before the marketplace reversal, where v1 carries 0110's
      // guard exactly as authored.
      db = await createMigratedDb({ lastMigration: '0126' });

      // Reprogram v1 into the shape production actually runs: same guard, no
      // comment block. This is the body that made the old 0126 `return`.
      const original = await definitionOf(db, 'create_order_atomic');
      expect(original).toBeTruthy();
      const stripped = original!.replace(/ {2}-- ---- PACK-ONLY GUARD \(0110\)[\s\S]*?(?= {2}if exists \()/, '');
      expect(stripped).not.toContain('PACK-ONLY GUARD (0110)');
      expect(stripped).toContain(RETIRED);
      await db.exec(stripped);

      const rebuilt = await definitionOf(db, 'create_order_atomic');
      expect(rebuilt).not.toContain('PACK-ONLY GUARD (0110)');
      expect(rebuilt).toContain(RETIRED);
    }, 180_000);

    it('0126 still replaces the guard (no marker, no silent skip)', async () => {
      await applyMigration(db, '0126_restore_multi_seller_marketplace.sql');

      const body = await definitionOf(db, 'create_order_atomic');
      expect(body).toContain(SPLIT);
      expect(body).not.toContain(RETIRED);
      expectBodyIntact(body);
    }, 120_000);

    it('0127 re-installs the pack-only guard on that body', async () => {
      await applyMigration(db, '0127_single_seller_own_inventory.sql');

      const body = await definitionOf(db, 'create_order_atomic');
      expect(body).toContain(RETIRED);
      expect(body).not.toContain(SPLIT);
      expectBodyIntact(body);

      // The post-condition section of 0127 must agree.
      const v2 = await definitionOf(db, 'create_order_atomic_v2');
      if (v2 !== null) {
        const guarded = v2.includes(RETIRED);
        const reachable = await db.query<{ ok: boolean }>(
          `select has_function_privilege('authenticated', $1, 'execute') as ok`,
          [V2]
        );
        expect(guarded || reachable.rows[0]?.ok === false).toBe(true);
      }
    }, 120_000);

    it('a real call carrying a seller line is refused by v1 and v2', async () => {
      const v1Error = await callWithSellerLine(db, 'create_order_atomic');
      expect(v1Error).toContain(RETIRED);

      const v2Error = await callWithSellerLine(db, 'create_order_atomic_v2');
      expect(v2Error).toContain(RETIRED);
    }, 120_000);

    it('re-running the pair is stable: 0126 re-opens routing, 0127 closes it again', async () => {
      // The pair is not a byte-for-byte no-op — 0126 rewrites the guard back to
      // the routing rule and 0127 rewrites it to the pack-only rule — so the
      // property to assert is that the END state is stable and that a second
      // 0127 run is a true no-op.
      await applyMigration(db, '0126_restore_multi_seller_marketplace.sql');
      const afterFirst0126 = await definitionOf(db, 'create_order_atomic');
      expect(afterFirst0126).toContain(SPLIT);

      await applyMigration(db, '0127_single_seller_own_inventory.sql');
      const afterSecond0127 = await definitionOf(db, 'create_order_atomic');
      expect(afterSecond0127).toContain(RETIRED);
      expect(afterSecond0127).not.toContain(SPLIT);

      await applyMigration(db, '0127_single_seller_own_inventory.sql');
      expect(await definitionOf(db, 'create_order_atomic')).toBe(afterSecond0127);
      expect(await callWithSellerLine(db, 'create_order_atomic')).toContain(RETIRED);
    }, 120_000);
  });

  describe('a body with no guard at all', () => {
    it('0126 refuses to continue instead of reporting success', async () => {
      const db = await createMigratedDb({ lastMigration: '0126' });
      const original = await definitionOf(db, 'create_order_atomic');
      expect(original).toBeTruthy();
      const guardless = original!.replace(
        / {2}if exists \([\s\S]*?raise exception 'SELLER_OFFERS_RETIRED[\s\S]*?end if;\n/,
        ''
      );
      expect(guardless).not.toContain(RETIRED);
      await db.exec(guardless);

      const message = await rejectsWith(db, migrationSql('0126_restore_multi_seller_marketplace.sql'));
      expect(message).toContain('0126 FAILED');
      expect(message).not.toBeNull();
      expect(message).toContain('no recognisable seller-line guard');
    }, 180_000);

    it('0127 refuses to continue instead of reporting success', async () => {
      const db = await createMigratedDb({ lastMigration: '0126' });
      const original = await definitionOf(db, 'create_order_atomic');
      const guardless = original!.replace(
        / {2}if exists \([\s\S]*?raise exception 'SELLER_OFFERS_RETIRED[\s\S]*?end if;\n/,
        ''
      );
      expect(guardless).not.toContain(RETIRED);
      await db.exec(guardless);

      const message = await rejectsWith(db, migrationSql('0127_single_seller_own_inventory.sql'));
      expect(message).toContain('0127 CHECKOUT GUARD FAILED');
      expect(message).not.toBeNull();
    }, 180_000);
  });

  describe('the full chain (0123-0129) as it will run in one window', () => {
    let db: Db;
    beforeAll(async () => {
      db = await createMigratedDb();
    }, 300_000);

    it('ends with both checkout writers refusing seller lines, or v2 unreachable', async () => {
      const v1 = await definitionOf(db, 'create_order_atomic');
      expect(v1).toContain(RETIRED);
      expect(v1).not.toContain(SPLIT);
      expectBodyIntact(v1);
      expect(await callWithSellerLine(db, 'create_order_atomic')).toContain(RETIRED);

      const v2 = await definitionOf(db, 'create_order_atomic_v2');
      if (v2 !== null) {
        if (v2.includes(RETIRED)) {
          expect(await callWithSellerLine(db, 'create_order_atomic_v2')).toContain(RETIRED);
        } else {
          const reachable = await db.query<{ ok: boolean }>(
            `select has_function_privilege('authenticated', $1, 'execute') as ok`,
            [V2]
          );
          expect(reachable.rows[0]?.ok).toBe(false);
        }
      }
    }, 120_000);

    it('the application still has exactly one checkout writer (v1)', async () => {
      const source = readFileSync(join(__dirname, '..', 'lib', 'orders', 'create-order.ts'), 'utf8');
      expect(source).toContain("rpc('create_order_atomic'");
      expect(source.match(/rpc\(\s*'create_order_atomic_v2'/g) ?? []).toEqual([]);
    });
  });
});
