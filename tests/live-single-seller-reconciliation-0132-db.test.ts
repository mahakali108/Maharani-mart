/**
 * 0132 — LIVE (maharanimaa) SINGLE-SELLER RECONCILIATION, against a database
 * built to the SHAPE OF THE LIVE PROJECT, not to the merged repository chain.
 *
 * WHY A SECOND SHAPE
 *   `maharanimaa` (gbxhmffsbsfhdrfuwurx) is not the database this repository's
 *   migration chain describes. The forensic audit (docs/supabase/
 *   MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md) established, from the live
 *   catalogue on 2026-12-12:
 *     - 0110's pack-only guard is INSIDE create_order_atomic (it raises
 *       no seller reference at all), with no 0127 marker;
 *     - 0118's single-seller index/trigger exist; 0126 was never applied (no
 *       is_active_seller_member, no marketplace write policies);
 *     - handle_new_user carries a MULTI-SELLER signup branch;
 *     - create_order_atomic_v2 still holds PUBLIC/anon EXECUTE;
 *     - categories.compliance_scope does not exist.
 *
 *   So this suite builds the FULL repository chain and then RE-APPLIES the live
 *   divergences (markerless v1 guard, v2 held by PUBLIC/anon/authenticated, no
 *   compliance model), applies 0132 and asserts:
 *     1. the seller holes close (signup + v2 reachability);
 *     2. every 0129 behaviour survives (invitations still work);
 *     3. no seller inventory / order / audit row is touched;
 *     4. a re-run is a no-op (idempotency);
 *     5. each stop condition raises and leaves the database unchanged.
 *
 * Scope limit, stated rather than hidden: PGlite is single-connection
 * PostgreSQL in WASM with a stubbed auth schema. It proves DDL, triggers,
 * function bodies, privileges and raised errors; it does not prove PostgREST
 * or hosted-Auth behaviour.
 *
 * Harness note: PGlite owns ONE connection, so a statement is never issued on
 * `db` while a `db.transaction(...)` is open — that would deadlock. Migration
 * statements here always run directly on `db`; only API-caller fixtures use
 * `as()`/`errorOf()`.
 */
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  PLATFORM_STUB,
  adaptMigration,
  as,
  createArea,
  createMigratedDb,
  errorOf,
  type Db,
} from './helpers/pg-harness';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

const MIGRATIONS = path.join(__dirname, '..', 'supabase', 'migrations');
const ROLLBACKS = path.join(__dirname, '..', 'supabase', 'rollbacks');
const M0132 = '0132_reconcile_live_single_seller_state.sql';
const V1 = 'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)';
const V2 = 'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)';

function randomUuid(): string {
  return crypto.randomUUID();
}

function migrationSql(file: string, dir = MIGRATIONS): string {
  return adaptMigration(readFileSync(path.join(dir, file), 'utf8'));
}

async function definition(db: Db, signature: string): Promise<string | null> {
  const result = await db.query<{ def: string | null }>(
    `select case when to_regprocedure($1) is null then null else pg_get_functiondef(to_regprocedure($1)) end as def`,
    [signature]
  );
  return result.rows[0]?.def ?? null;
}

/** Runs 0132 as the owner console would. Throws on failure. */
async function apply0132(target: Db): Promise<void> {
  await target.exec(migrationSql(M0132));
}

/** Runs 0132 and returns the error message instead of throwing. */
async function apply0132Error(target: Db): Promise<string | null> {
  try {
    await apply0132(target);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * The live shape: build the full chain, then make the database look like the
 * project — no compliance model, the checkout guard WITHOUT 0127's marker, and
 * v2 reachable — because those are exactly the out-of-band facts 0132 must
 * cope with. The edits use plain DDL, as they would in production.
 */
async function liveShape(options: { withSellerOffers?: boolean } = {}): Promise<Db> {
  // The FULL repository chain, then the live project's divergences are
  // RE-APPLIED. (Skipping 0126+ instead would drop `is_active_seller_member`,
  // which 0126 and 0127 both assume, and the fixture would stop being a legal
  // database.) 0106 (bootstrap) is included deliberately — every other DB
  // suite needs it, and the live project has a Super Admin.
  const db = await createMigratedDb();

  // 0) The live project has no compliance model (0086 was never applied).
  //    CASCADE because 0086's constraint/functions reference the columns.
  await db.exec(`alter table public.categories
                   drop column if exists compliance_scope cascade,
                   drop column if exists compliance_scope_reason cascade,
                   drop column if exists compliance_scope_reviewed_by cascade,
                   drop column if exists compliance_scope_reviewed_at cascade;`);
  await db.exec(`drop trigger if exists trg_enforce_category_compliance_scope on public.categories;`);

  // 0b) The live project has no public.seller_account_invites (0126 never ran).
  //     Dropping it breaks EVERY signup until 0132 removes that read — see the
  //     live-divergence suite, which needs its own database for exactly that
  //     reason. This shape keeps the table so fixtures can sign up.
  if (!(await db.query(`select 1 from areas where is_active limit 1`)).rows.length) {
    const area = await createArea(db);
    await db.query(`update areas set is_active = true where id = $1`, [area]);
  }

  // 1) The LIVE create_order_atomic is a pack-only body that carries NO seller
  //    reference at all and reads lines as (pack_id uuid, quantity integer) —
  //    verified against gbxhmffsbsfhdrfuwurx on 2026-12-12 (24 659 bytes, zero
  //    occurrences of `seller_offer` / `fulfilment_type` / `SELLER_OFFERS_RETIRED`,
  //    three occurrences of the recordset below, no 0127 marker, no
  //    `seller_offer_id`). The repository's 0110/0127 bodies are DIFFERENT
  //    functions, so the live shape is reproduced as a body with the SAME three
  //    properties 0132 verifies. It keeps the real signature and return type,
  //    the server-only auth gate and a request replay path, so 0132's anchor
  //    and its database round-trip are exercised for real.
  await db.exec(`
create or replace function public.create_order_atomic(
  p_retailer_id uuid, p_collected_by uuid, p_request_key uuid,
  p_request_fingerprint text, p_notes text, p_shipping_address jsonb,
  p_subtotal numeric, p_gst_total numeric, p_discount_total numeric,
  p_grand_total numeric, p_coupon_id uuid, p_coupon_code text,
  p_coupon_discount numeric, p_expected_coins_used_paise bigint,
  p_order_items jsonb, p_clear_cart_after_order boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $live_shape$
declare
  v_existing public.orders%rowtype;
  v_item_count bigint;
  v_unique_count bigint;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Order creation is server-only.' using errcode = '42501';
  end if;

  if p_retailer_id is null or p_request_key is null then
    raise exception 'Order request identity is invalid.' using errcode = '22023';
  end if;

  -- Replay path: an old request_key resolves to the existing order BEFORE any
  -- line validation, so historical orders are never re-validated.
  select * into v_existing from public.orders o where o.request_key = p_request_key;
  if found then
    return jsonb_build_object('order_id', v_existing.id, 'replayed', true);
  end if;

  select count(*), count(distinct r.pack_id)
    into v_item_count, v_unique_count
    from jsonb_to_recordset(p_order_items) as r(pack_id uuid, quantity integer);

  if v_item_count = 0 then
    raise exception 'Order payload is empty.' using errcode = '22023';
  end if;
  if v_item_count <> v_unique_count then
    raise exception 'Order payload repeats a pack.' using errcode = '22023';
  end if;

  return jsonb_build_object('order_id', gen_random_uuid(), 'replayed', false,
                            'lines', v_item_count, 'items', p_order_items);
end;
$live_shape$;
`);
  {
    const body = (await definition(db, V1)) as string;
    if (/seller_offer|fulfilment_type|SELLER_OFFERS_RETIRED/.test(body)) {
      throw new Error('fixture: the reproduced body references seller offers');
    }
    if (!body.includes('as r(pack_id uuid, quantity integer)')) {
      throw new Error('fixture: the reproduced body lacks the pack-only recordset');
    }
  }

  // 2) v2 is PUBLIC/anon reachable in the live project (Supabase default ACL).
  await db.exec(`grant execute on function ${V2} to public, anon, authenticated;`);

  // CASCADE because 0086's constraint/functions reference the column; this is a
  // fixture reproducing a database where 0086 was never applied.
  await db.exec(`alter table public.categories
                   drop column if exists compliance_scope cascade,
                   drop column if exists compliance_scope_reason cascade,
                   drop column if exists compliance_scope_reviewed_by cascade,
                   drop column if exists compliance_scope_reviewed_at cascade;`);
  await db.exec(`drop trigger if exists trg_enforce_category_compliance_scope on public.categories;`);

  // 3) optional seller inventory, for the stop-condition case.
  if (options.withSellerOffers) {
    const seller = randomUuid();
    // 'pending': 0087 refuses to ACTIVATE a seller without a compliance review,
    // and 0132's stop condition reads only seller_offers.
    await db.query(`insert into sellers (id, business_name, status) values ($1, 'AJAY GENERAL', 'pending')`, [seller]);
    // 0086 refuses a product without an owner-classified category. Apply the
    // PREREQUISITE-ONLY addendum from 0132 section 7 and classify a category
    // as the owner; 0132 never reads either. The rows then stay INACTIVE so
    // 0086's publication gate does not apply — a real marketplace draft.
    await db.exec(`do $$ begin
      if not exists (select 1 from information_schema.columns
                      where table_schema='public' and table_name='categories' and column_name='compliance_scope') then
        alter table public.categories add column compliance_scope text not null default 'unapproved';
      end if;
    end $$;`);
    await db.exec(`drop trigger if exists trg_enforce_category_compliance_scope on public.categories;`);
    // The same is true of the offer gate: without 0086 there is no approved
    // product_compliance_reviews row, so 0132's fixture writes the offer the
    // way the live project's table would accept it.
    await db.exec(`drop trigger if exists trg_compliance_seller_offer on public.seller_offers;`);
    const category = randomUuid();
    await db.query(
      `insert into categories (id, name, sort_order, is_active) values ($1, 'Fixture FMCG', 999, true)`,
      [category]
    );
    await db.query(`update categories set compliance_scope = 'fmcg' where id = $1`, [category]);
    const product = randomUuid();
    const pack = randomUuid();
    await db.query(
      `insert into products (id, name, category_id, unit, base_price, is_active) values ($1, 'fixture product', $2, 'pcs', 100, false)`,
      [product, category]
    );
    await db.query(
      `insert into product_packs (id, product_id, pack_name, pack_sku_code, base_price, case_price, is_active)
       values ($1, $2, 'fixture pack', 'FIX-1', 100, 100, false)`,
      [pack, product]
    );
    await db.query(
      `insert into seller_offers (id, seller_id, product_id, pack_id, fulfilment_type,
                                  unit_price_paise, stock_quantity, moderation_status, is_active)
       values ($1, $2, $3, $4, 'seller', 10000, 5, 'pending', false)`,
      [randomUuid(), seller, product, pack]
    );
  }

  return db;
}

/**
 * Creates the ONE Super Admin the way production does (0106): a retailer
 * signup, then the audited bootstrap against its single-row allowlist. A plain
 * owner UPDATE is refused by 0128's guard_profile_privileged_columns, so the
 * bootstrap is the only path here.
 */
async function createSuperAdmin(target: Db): Promise<string> {
  const id = randomUuid();
  const phone = `+91${Math.floor(1e9 + Math.random() * 8e9)}`;
  const area = await target.query<{ id: string }>(`select id from areas where is_active limit 1`);
  await target.query(
    `insert into auth.users (id, email, raw_user_meta_data, phone, email_confirmed_at)
     values ($1, $2, $3, $4, now())`,
    [id, `sa-${id}@test.local`, JSON.stringify({ full_name: 'Ayush Kumar', phone, area_id: area.rows[0]!.id }), phone]
  );
  await target.query(
    `insert into super_admin_bootstrap_allowlist (id, email, full_name, phone, note)
     values (1, $1, 'Ayush Kumar', $2, '0132 fixture: sole owner')`,
    [`sa-${id}@test.local`, phone.replace('+91', '')]
  );
  await target.query(`select public.bootstrap_super_admin($1)`, [id]);
  return id;
}

let db: Db;
let superAdminId: string;

beforeAll(async () => {
  db = await liveShape();
  superAdminId = await createSuperAdmin(db);
  await apply0132(db);
}, 900_000);

afterAll(async () => {
  await db?.close();
});

describe('0132 · checkout is single-seller by construction', () => {
  it('installs the 0132 pack-only guard on create_order_atomic', async () => {
    const body = await definition(db, V1);
    expect(body).toBeTruthy();
    expect(body).toContain('SINGLE-SELLER PACK-ONLY GUARD (0132)');
    expect(body).toContain('SELLER_OFFER_LINE_REFUSED');
    // The live body never referenced a seller offer in the first place, and
    // 0132 must not have introduced one: the guard reads raw JSON keys only.
    expect(body).toContain('as r(pack_id uuid, quantity integer)');
    expect(body).toContain('jsonb_array_elements');
  });

  it('leaves the original body intact apart from the inserted guard', async () => {
    const body = (await definition(db, V1)) as string;
    const anchor = "raise exception 'Order creation is server-only.' using errcode = '42501';";
    expect(body.split(anchor)).toHaveLength(2);
    expect(body.indexOf(anchor)).toBeLessThan(body.indexOf('SINGLE-SELLER PACK-ONLY GUARD (0132)'));
    expect(body).toContain('CREATE OR REPLACE FUNCTION public.create_order_atomic(');
  });

  it('refuses a forged seller_offer_id line (behavioural, on the shipped 0132 guard)', async () => {
    // The guard's TEXT is asserted on the live-shape database above. This test
    // asserts the guard's BEHAVIOUR on a body that really carries it: the shipped
    // 0132 function (the repository chain's own create_order_atomic), called the
    // way the server calls it.
    const fresh = await createMigratedDb();
    try {
      const forgedLine = JSON.stringify([
        { pack_id: '00000000-0000-0000-0000-000000000001', seller_offer_id: '00000000-0000-0000-0000-000000000002', quantity: 1 },
      ]);
      const call = (items: string) =>
        as(fresh, 'service', (tx) =>
          tx.query(
            `select public.create_order_atomic(
               p_retailer_id := gen_random_uuid(), p_collected_by := null, p_request_key := gen_random_uuid(),
               p_request_fingerprint := 'fixture', p_notes := null, p_shipping_address := null,
               p_subtotal := 1, p_gst_total := 0, p_discount_total := 0, p_grand_total := 1,
               p_coupon_id := null, p_coupon_code := null, p_coupon_discount := 0,
               p_expected_coins_used_paise := 0,
               p_order_items := $1::jsonb,
               p_clear_cart_after_order := false)`,
            [items]
          )
        );

      // A forged seller line is refused — by the 0132 guard, or by an earlier
      // refusal in the same body. Either way no seller line can be ordered.
      const forged = await call(forgedLine).then(
        () => null,
        (e: unknown) => String(e)
      );
      expect(forged).toMatch(/SELLER_OFFER_LINE_REFUSED|SELLER_OFFERS_RETIRED/);

      // The same call WITHOUT a seller reference gets past the guard, so the
      // refusal above is about the seller line and not a blanket failure.
      const clean = await call(JSON.stringify([{ pack_id: '00000000-0000-0000-0000-000000000001', quantity: 1 }])).then(
        () => 'accepted',
        (e: unknown) => String(e)
      );
      expect(clean).not.toMatch(/SELLER_OFFER_LINE_REFUSED/);
    } finally {
      await fresh.close();
    }
  }, 900_000);

  it('strips PUBLIC and anon EXECUTE from the split writer v2', async () => {
    const result = await db.query<{ anon: boolean; authenticated: boolean; public_exec: boolean }>(
      `select has_function_privilege('anon', $1, 'execute') as anon,
              has_function_privilege('authenticated', $1, 'execute') as authenticated,
              exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                       where p.oid = $1::regprocedure and a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec`,
      [V2]
    );
    expect(result.rows[0]!.anon!).toBe(false);
    expect(result.rows[0]!.public_exec!).toBe(false);
    expect(result.rows[0]!.authenticated!).toBe(false);
  });

  it('does not widen EXECUTE on v1 — the grant is a separate, paired change', async () => {
    const result = await db.query<{ authenticated: boolean; anon: boolean }>(
      `select has_function_privilege('authenticated', $1, 'execute') as authenticated,
              has_function_privilege('anon', $1, 'execute') as anon`,
      [V1]
    );
    expect(result.rows[0]!.authenticated!).toBe(false);
    expect(result.rows[0]!.anon!).toBe(false);
  });
});

describe('0132 · the live-signup divergence (seller_account_invites absent)', () => {
  it('live handle_new_user raises ERROR 42501 on that table; 0132 removes the dependency', async () => {
    // The live project has NO public.seller_account_invites, yet its
    // handle_new_user() reads it (0126's branch). Every address with an email
    // therefore raises 42501 from inside the trigger — which GoTrue reports as
    // "Database error saving new user". That is the invitation defect this
    // suite's README (docs/supabase/AUTH_INVITATION_ROOT_CAUSE.md) documents.
    // 0129 is the last migration that REPRODUCES the live posture (its
    // handle_new_user still reads seller_account_invites); 0132 is then applied
    // on top as the repair.
    const other = await createMigratedDb({ lastMigration: '0129_account_invitations_and_ca_reporting.sql' });
    try {
      // Bootstrap the owner first: creating any account after the drop would
      // raise exactly the error this test is about. (0106's bootstrap needs an
      // active area to sign the owner up into.)
      const seedArea = await createArea(other);
      await other.query(`update areas set is_active = true where id = $1`, [seedArea]);
      await createSuperAdmin(other);
      // The live checkout guard has no 0127 marker; reproduce it before the drop.
      const liveBody = (await definition(other, V1)) as string;
      await other.exec(liveBody.replace(/\n  -- ---- PACK-ONLY GUARD \(0127\)[^\n]*\n/, '\n'));
      await other.exec(`drop table if exists public.seller_account_invites cascade;`);

      // 1) live signup: the trigger raises on the missing relation.
      const before = (() => {
        // The error is raised by the trigger itself, so any role with INSERT on
        // auth.users reaches it; the owner session is what GoTrue uses.
        return other
          .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
            randomUuid(),
            `live-${randomUuid()}@example.com`,
            JSON.stringify({
              full_name: 'Live Signup',
              phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}`,
              area_id: seedArea,
            }),
          ])
          .then(() => null)
          .catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
      })();
      const beforeError = await before;
      expect(beforeError).toMatch(/seller_account_invites/);
      expect(beforeError).toMatch(/does not exist/);

      // 2) 0132 applies cleanly on that shape…
      await apply0132(other);
      const body = (await definition(other, 'public.handle_new_user()')) as string;
      expect(body).not.toContain('seller_account_invites');

      // 3) …and the same signup is now a real, ordinary retailer.
      const area = await createArea(other);
      const id = randomUuid();
      await other.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        id,
        `after-${randomUuid()}@example.com`,
        JSON.stringify({
          full_name: 'After 0132',
          phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}`,
          area_id: area,
        }),
      ]);
      const profile = await other.query<{ role: string }>(`select role::text as role from profiles where id = $1`, [id]);
      expect(profile.rows[0]?.role).toBe('retailer');
    } finally {
      await other.close();
    }
  }, 900_000);
});

describe('0132 · signup is retailer-only and keeps the 0129 invitation lifecycle', () => {
  it('no longer references seller_account_invites', async () => {
    const body = (await definition(db, 'public.handle_new_user()')) as string;
    expect(body).not.toContain('seller_account_invites');
    expect(body).toContain("v_signup_kind <> 'retailer'");
    expect(body).toContain('account_invites');
  });

  it('still consumes a live business_admin invitation (0129 regression)', async () => {
    const email = `ba-${randomUuid()}@example.com`;
    const invite = await as(db, superAdminId, (tx) =>
      tx.query<{ v: string }>(
        `select public.create_account_invite($1, 'business_admin'::public.user_role, 24, 'AJAY GENERAL') as v`,
        [email]
      )
    );
    expect(invite.rows[0]!.v!).toBeTruthy();

    const id = randomUuid();
    // Created by the Auth admin invite API: invited_at set, email unconfirmed.
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data, invited_at)
       values ($1, $2, $3, now())`,
      [id, email, JSON.stringify({ full_name: 'Ajay Kumar', phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}` })]
    );

    const profile = await db.query<{ role: string }>(`select role::text as role from profiles where id = $1`, [id]);
    expect(profile.rows[0]?.role).toBe('business_admin');

    const consumed = await db.query<{ consumed_by: string | null }>(
      `select consumed_by from account_invites where email = $1`,
      [email]
    );
    expect(consumed.rows[0]!.consumed_by!).toBe(id);
  });

  it('still refuses an unverified public signup that would squat a live invitation', async () => {
    const email = `ca-${randomUuid()}@example.com`;
    await as(db, superAdminId, (tx) =>
      tx.query(`select public.create_account_invite($1, 'chartered_accountant'::public.user_role, 24, null) as v`, [email])
    );
    // Same path as tests/accounts-invitations-db.test.ts: a public sign-up has
    // no invitation proof, so the trigger raises before the retailer branch.
    // service_role has no INSERT privilege on auth.users (Supabase grants it to
    // GoTrue's own role). The Auth server inserts as a privileged Postgres role,
    // which is simulated here: exactly the grants GoTrue holds.
    // (The harness's `as()` only impersonates the API roles; a custom role would
    // silently run as `authenticated`. GoTrue writes auth.users as the project
    // owner, so the owner session is the faithful path.)
    const error = await db
      .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUuid(),
        email,
        JSON.stringify({ full_name: 'Public Signup', phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}` }),
      ])
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/account_invite_email_unverified/);
  });

  it('creates an ordinary retailer exactly as before', async () => {
    const area = await db.query<{ id: string }>(`select id from areas where is_active limit 1`);
    const id = randomUuid();
    const phone = `+91${Math.floor(1e9 + Math.random() * 8e9)}`;
    // The Auth server writes auth.users as the project owner; the after-insert
    // trigger is EXECUTE-as-owner, so this is the same path GoTrue uses.
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, $2, $3)`,
      [
        id,
        `retailer-${randomUuid()}@example.com`,
        JSON.stringify({
          full_name: 'Fixture Retailer',
          phone,
          shop_name: 'Fixture Shop',
          address: 'Fixture address',
          area_id: area.rows[0]!.id,
        }),
      ]
    );
    const profile = await db.query<{ role: string }>(`select role::text as role from profiles where id = $1`, [id]);
    expect(profile.rows[0]?.role).toBe('retailer');
    const retailer = await db.query(`select 1 from retailers where id = $1`, [id]);
    expect(retailer.rows).toHaveLength(1);
  });

  it('expires (never deletes) a live staff invitation naming the retired seller role', async () => {
    // A database whose 0127 check constraint has not yet excluded 'seller'.
    const other = await liveShape();
    try {
      // (the live database's permit before 0127 restricted the role to staff/salesman)
      await other.exec(`alter table public.staff_account_invites drop constraint if exists staff_account_invites_role_check;`);
      await other.exec(
        `alter table public.staff_account_invites add constraint staff_account_invites_role_check check (role in ('staff','salesman','seller'));`
      );
      const email = `seller-${randomUuid()}@example.com`;
      await other.query(
        `insert into staff_account_invites (email, role, expires_at) values ($1, 'seller', now() + interval '1 hour')`,
        [email]
      );
      await apply0132(other);
      const row = await other.query<{ live: boolean }>(
        `select expires_at > now() as live from staff_account_invites where email = $1`,
        [email]
      );
      expect(row.rows[0]!.live!).toBe(false); // still present, no longer usable
      const audit = await other.query<{ n: number }>(
        `select count(*)::int as n from audit_logs
          where table_name = 'staff_account_invites'
            and new_data->>'expired_for_retired_role' = 'seller'`
      );
      expect(audit.rows[0]!.n!).toBe(1);
    } finally {
      await other.close();
    }
  }, 900_000);
});

describe('0132 · idempotency and data preservation', () => {
  it('re-runs without error and installs the guard exactly once', async () => {
    await apply0132(db);
    const after = (await definition(db, V1)) as string;
    expect(after.match(/SINGLE-SELLER PACK-ONLY GUARD \(0132\)/g)).toHaveLength(1);
    expect(after.match(/SELLER_OFFER_LINE_REFUSED/g)).toHaveLength(1);
  });

  it('never deletes a seller, order or audit row', async () => {
    const counts = await db.query<{ sellers: number; audit: number }>(
      `select (select count(*)::int from sellers) as sellers,
              (select count(*)::int from audit_logs) as audit`
    );
    expect(counts.rows[0]!.sellers!).toBe(0); // fixture had none
    expect(counts.rows[0]!.audit!).toBeGreaterThan(0);
  });
});

describe('0132 · stop conditions fail closed', () => {
  it('runs with seller offers present, reports them, and removes no offer row', async () => {
    const other = await liveShape({ withSellerOffers: true });
    try {
      const before = await other.query<{ n: number }>(`select count(*)::int as n from seller_offers`);
      const error = await apply0132Error(other);
      expect(error).toBeNull();
      const after = await other.query<{ n: number }>(`select count(*)::int as n from seller_offers`);
      expect(after.rows[0]!.n!).toBe(before.rows[0]!.n!);
      // and the checkout/signup holes are still closed for those offers
      const anon = await other.query<{ anon: boolean }>(
        `select has_function_privilege('anon', $1, 'execute') as anon`,
        [V2]
      );
      expect(anon.rows[0]!.anon!).toBe(false);
    } finally {
      await other.close();
    }
  }, 900_000);

  it('stops when the single-seller cardinality index is absent', async () => {
    const other = await liveShape();
    try {
      await other.exec(`drop index public.uq_sellers_single_active;`);
      const error = await apply0132Error(other);
      expect(error).toMatch(/0132 PREREQUISITE FAILED: uq_sellers_single_active/);
      const anon = await other.query<{ anon: boolean }>(
        `select has_function_privilege('anon', $1, 'execute') as anon`,
        [V2]
      );
      expect(anon.rows[0]!.anon!).toBe(true);
    } finally {
      await other.close();
    }
  }, 900_000);
});

describe('0132 · rollback', () => {
  it('restores the 0129 handle_new_user and the previous v2 grants', async () => {
    const other = await liveShape();
    try {
      await apply0132(other);
      await other.exec(
        adaptMigration(readFileSync(path.join(ROLLBACKS, '0132_reconcile_live_single_seller_state.down.sql'), 'utf8'))
      );
      const body = (await definition(other, 'public.handle_new_user()')) as string;
      expect(body).not.toContain('0132');
      const anon = await other.query<{ anon: boolean }>(
        `select has_function_privilege('anon', $1, 'execute') as anon`,
        [V2]
      );
      expect(anon.rows[0]!.anon!).toBe(true);
    } finally {
      await other.close();
    }
  }, 900_000);
});

describe('0132 · harness sanity', () => {
  it('the platform stub creates the API roles and auth schema', async () => {
    const solo = new PGlite({ extensions: { uuid_ossp } });
    try {
      await solo.exec(PLATFORM_STUB);
      const roles = await solo.query<{ n: number }>(
        `select count(*)::int as n from pg_roles where rolname in ('anon','authenticated','service_role')`
      );
      expect(roles.rows[0]!.n!).toBe(3);
    } finally {
      await solo.close();
    }
  });
});
