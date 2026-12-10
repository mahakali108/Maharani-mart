#!/usr/bin/env node
/**
 * PR #155 — POSTGRESQL 17 MIGRATION REHEARSAL
 *
 * The repository's Vitest harness runs PGlite 0.2.x, which is built from the
 * PostgreSQL 16 lineage. Production (Supabase `fhrmsrumsraprvutrpeo`) is
 * PostgreSQL 17.11. This script closes that gap: it replays the real migration
 * files on `pglite17` (PGlite 0.3.x = PostgreSQL 17), and asserts the
 * single-seller checkout invariants, the 0123–0130 surface, idempotency,
 * partial-application recovery, prerequisite failures and rollback behaviour.
 * Phase K is the 0130 product-draft workflow (owner decision D-07): the table,
 * its RLS, its write guard (which must stay INVOKER-rights or it silently
 * disables itself) and the Super-Admin-only publish path.
 *
 * It writes nothing outside the database it creates in memory and never talks to
 * a network service. It is a rehearsal, not a deployment.
 *
 * USAGE
 *   npm i --no-save pglite17@npm:@electric-sql/pglite@0.3.14
 *   node scripts/pr155-pg17-rehearsal.mjs [--json <path>]
 *
 * The dependency is intentionally NOT in package.json: the repository already
 * depends on `@electric-sql/pglite` (0.2.x) for its Vitest harness, and adding a
 * second copy under the same name would change that harness underneath the test
 * suite. `--no-save` keeps package.json and package-lock.json untouched.
 *
 * LIMITS, STATED RATHER THAN HIDDEN
 *   * PGlite is single-connection: this proves DDL, PL/pgSQL rewriting,
 *     privileges and raised errors, not concurrency under load.
 *   * `pg_dump`/`pg_restore` do not exist in WASM, so this is not a data-backup
 *     rehearsal (see docs/PR155_SUPER_ADMIN_RECOVERY.md for the restore plan).
 *   * Extensions `pg_net` and `pg_cron` are stripped (they are Supabase-hosted and
 *     irrelevant to these migrations), exactly as the Vitest harness does.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const ROLLBACKS_DIR = path.join(ROOT, 'supabase', 'rollbacks');

const V1 = 'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)';
const V2 = 'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)';
const RETIRED = 'SELLER_OFFERS_RETIRED';
const SPLIT = 'SELLER_LINE_REQUIRES_SPLIT_WRITER';

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  const mark = ok ? 'PASS' : 'FAIL';
  console.log(`[${mark}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function main() {
  let PGlite;
  let uuid_ossp;
  try {
    ({ PGlite } = await import('pglite17'));
  } catch {
    console.error(
      'pglite17 is not installed. Run:\n' +
        '  npm i --no-save pglite17@npm:@electric-sql/pglite@0.3.14\n' +
        'then re-run this script.'
    );
    process.exit(2);
  }
  try {
    uuid_ossp = (await import('pglite17/contrib/uuid_ossp')).uuid_ossp;
  } catch {
    uuid_ossp = undefined;
  }

  /* ---------------------------------------------------------------- helpers */
  const stub = (() => {
    const source = readFileSync(path.join(ROOT, 'tests', 'helpers', 'pg-harness.ts'), 'utf8');
    const start = source.indexOf('export const PLATFORM_STUB = `');
    if (start < 0) throw new Error('PLATFORM_STUB not found in tests/helpers/pg-harness.ts');
    const from = start + 'export const PLATFORM_STUB = `'.length;
    const end = source.indexOf('\n`;', from);
    if (end < 0) throw new Error('PLATFORM_STUB terminator not found');
    return source.slice(from, end);
  })();

  const adapt = (sql) => sql.replace(/create extension if not exists "(pg_net|pg_cron)";/g, '');
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();

  const newDb = async () => {
    const db = new PGlite(uuid_ossp ? { extensions: { uuid_ossp } } : {});
    await db.exec(stub);
    return db;
  };

  const applyUpTo = async (db, lastInclusive) => {
    for (const file of files) {
      if (lastInclusive && file.slice(0, 4) > lastInclusive) break;
      await db.exec(adapt(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')));
    }
    return files.filter((f) => !lastInclusive || f.slice(0, 4) <= lastInclusive).length;
  };

  const apply = async (db, file) =>
    db.exec(adapt(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')));

  const one = async (db, sql, params = []) => (await db.query(sql, params)).rows[0];

  const defOf = async (db, signature) =>
    (await one(db, 'select case when to_regprocedure($1) is null then null else pg_get_functiondef(to_regprocedure($1)) end as d', [signature])).d;

  const rejects = async (fn) => {
    try {
      await fn();
      return null;
    } catch (error) {
      return String(error?.message ?? error);
    }
  };

  // The checkout RPCs are service-role-only (`auth.role()` asserts it), so the
  // call must mimic PostgREST: `set local role service_role` plus the JWT claim,
  // inside a transaction, exactly like tests/helpers/pg-harness.ts does.
  const asService = (db, sql) =>
    db.transaction(async (tx) => {
      await tx.exec(`set local role service_role`);
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'service_role' })]);
      await tx.exec(sql);
    });

  const callWithSellerLine = (db, fn) =>
    rejects(() =>
      asService(db, `
        select public.${fn}(
          p_retailer_id => null, p_collected_by => null, p_request_key => null,
          p_request_fingerprint => null, p_notes => null, p_shipping_address => null,
          p_subtotal => 100, p_gst_total => 18, p_discount_total => 0, p_grand_total => 118,
          p_coupon_id => null, p_coupon_code => null, p_coupon_discount => 0,
          p_expected_coins_used_paise => 0,
          p_order_items => '[{"pack_id":"00000000-0000-0000-0000-000000000001","seller_offer_id":"00000000-0000-0000-0000-000000000002","quantity":1,"unit_price":100,"gst_percent":18,"line_total":100}]'::jsonb,
          p_clear_cart_after_order => false)`)
    );

  /* --------------------------------------------------------------- phase A */
  {
    const db = await newDb();
    const { v } = await one(db, 'select version() as v');
    const major = Number(String(v).match(/PostgreSQL (\d+)/)?.[1] ?? 0);
    record('A. engine is PostgreSQL 17', major === 17, String(v).split(' on ')[0]);
    await db.close();
  }

  /* --------------------------------------------------------------- phase B */
  let fullChainFingerprint = '';
  {
    const db = await newDb();
    const applied = await applyUpTo(db, null);
    record('B. clean install replays every migration', applied === files.length, `${applied}/${files.length} files`);

    const surface = await one(
      db,
      `select jsonb_build_object(
         'tables', (select count(*) from pg_tables where schemaname='public'),
         'rls', (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relrowsecurity),
         'policies', (select count(*) from pg_policies where schemaname='public'),
         'roles', (select string_agg(enumlabel, ',' order by enumsortorder) from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='user_role'),
         'account_invites', to_regclass('public.account_invites') is not null,
         'ca_reports', (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('ca_sales_register','ca_hsn_summary','ca_purchase_register','ca_credit_debit_notes','ca_gst_preparation_pack','ca_report_meta')),
         'ca_readonly_policies', (select count(*) from pg_policies where policyname like '%ca_readonly%'),
         'staff_tier_has_ba', (select position('business_admin' in prosrc) > 0 from pg_proc where proname='is_staff_or_above')
       ) as s`
    );
    const s = surface.s;
    record(
      'B. 0128/0129 surface present',
      s.account_invites === true && s.ca_reports === 6 && s.ca_readonly_policies > 0 && s.staff_tier_has_ba === true,
      `roles=${s.roles} invites=${s.account_invites} ca_reports=${s.ca_reports} ca_deny=${s.ca_readonly_policies} ba_in_staff_tier=${s.staff_tier_has_ba}`
    );

    /* ------------------------------------------------------------- phase C */
    const v1 = await defOf(db, V1);
    const v2 = await defOf(db, V2);
    record('C. v1 refuses seller lines', v1.includes(RETIRED) && !v1.includes(SPLIT));
    record(
      'C. v1 body intact (no truncation from the guard swap)',
      v1.length > 20000 && v1.includes('pack_category_price_per_piece'),
      `${v1.length} chars, category pricing present`
    );
    const v2Priv = await one(db, `select has_function_privilege('authenticated', $1, 'execute') as auth, has_function_privilege('anon', $1, 'execute') as anon`, [V2]);
    record(
      'C. v2 is guarded or not API-reachable',
      v2.includes(RETIRED) || (v2Priv.auth === false && v2Priv.anon === false),
      `guarded=${v2.includes(RETIRED)} auth=${v2Priv.auth} anon=${v2Priv.anon}`
    );

    /* ------------------------------------------------------------- phase D */
    const e1 = await callWithSellerLine(db, 'create_order_atomic');
    const e2 = await callWithSellerLine(db, 'create_order_atomic_v2');
    record('D. v1 refuses a real multi-seller call', Boolean(e1 && e1.includes(RETIRED)), e1 ? e1.split('\n')[0].slice(0, 90) : 'no error');
    record('D. v2 refuses a real multi-seller call', Boolean(e2 && (e2.includes(RETIRED) || /permission denied/i.test(e2))), e2 ? e2.split('\n')[0].slice(0, 90) : 'no error');

    /* ------------------------------------------------------------- phase E */
    await apply(db, '0126_restore_multi_seller_marketplace.sql');
    const after126 = await defOf(db, V1);
    await apply(db, '0127_single_seller_own_inventory.sql');
    const after127a = await defOf(db, V1);
    await apply(db, '0127_single_seller_own_inventory.sql');
    const after127b = await defOf(db, V1);
    record('E. 0126 re-opens routing, 0127 closes it', after126.includes(SPLIT) && after127a.includes(RETIRED) && !after127a.includes(SPLIT));
    record('E. second 0127 run is a byte-identical no-op', after127a === after127b);
    record('E. body still intact after the re-run', after127b.length > 20000 && after127b.includes('pack_category_price_per_piece'), `${after127b.length} chars`);

    /* ------------------------------------------------------------- phase J */
    const reachable = await one(
      db,
      `select coalesce(string_agg(p.proname, ', '), '') as names
         from pg_proc p join pg_namespace n on n.oid=p.pronamespace
        where n.nspname='public'
          and (p.proname like 'seller_%' or p.proname like '%seller_offer%')
          and has_function_privilege('authenticated', p.oid, 'execute')`
    );
    record('J. no seller-offer writer is reachable by authenticated', reachable.names === 'guard_seller_offers_admin_columns, seller_is_trade_eligible', reachable.names);

    const fingerprint = await one(
      db,
      `select md5(string_agg(x, '|' order by x)) as h from (
         select 't:' || tablename as x from pg_tables where schemaname='public'
         union all select 'p:' || schemaname || '.' || tablename || '.' || policyname from pg_policies where schemaname='public'
         union all select 'f:' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
       ) s`
    );
    fullChainFingerprint = fingerprint.h;

    await db.close();
  }

  /* --------------------------------------------------------------- phase F */
  {
    const db = await newDb();
    await applyUpTo(db, '0125');
    await db.exec(`drop function if exists ${V1}`);
    const e126 = await rejects(() => apply(db, '0126_restore_multi_seller_marketplace.sql'));
    record(
      'F. 0126 fails loudly when the checkout RPC is absent',
      Boolean(e126 && (e126.includes('0126 FAILED') || e126.includes('MIGRATION ORDER VIOLATION'))),
      e126?.split('\n')[0].slice(0, 110)
    );
    await db.close();
  }
  {
    const db = await newDb();
    await applyUpTo(db, '0125');
    await db.exec(`drop function if exists ${V1}`);
    const e127 = await rejects(() => apply(db, '0127_single_seller_own_inventory.sql'));
    record(
      'F. 0127 fails loudly when the checkout RPC is absent',
      Boolean(e127 && (e127.includes('0127 CHECKOUT GUARD FAILED') || e127.includes('MIGRATION ORDER VIOLATION'))),
      e127?.split('\n')[0].slice(0, 110)
    );
    await db.close();
  }
  {
    // A body with no guard at all must be refused, not silently skipped.
    const db = await newDb();
    await applyUpTo(db, '0125');
    const original = await defOf(db, V1);
    const guardless = original.replace(/ {2}if exists \([\s\S]*?raise exception 'SELLER_OFFERS_RETIRED[\s\S]*?end if;\n/, '');
    await db.exec(guardless);
    const e = await rejects(() => apply(db, '0126_restore_multi_seller_marketplace.sql'));
    record('F. 0126 refuses a guard-less body (no silent skip)', Boolean(e && e.includes('no recognisable seller-line guard')), e?.split('\n')[0].slice(0, 110));
    await db.close();
  }

  /* --------------------------------------------------------------- phase G */
  {
    // Partial application, production-shaped: the live body carries 0110's guard
    // with its comment block stripped, and 0127's seller half is already present
    // out-of-band. Applying 0126 then 0127 must converge to the guarded state.
    const db = await newDb();
    await applyUpTo(db, '0125');
    const original = await defOf(db, V1);
    const stripped = original.replace(/ {2}-- ---- PACK-ONLY GUARD \(0110\)[\s\S]*?(?= {2}if exists \()/, '');
    await db.exec(stripped);
    const e126 = await rejects(() => apply(db, '0126_restore_multi_seller_marketplace.sql'));
    const mid = await defOf(db, V1);
    const e127 = await rejects(() => apply(db, '0127_single_seller_own_inventory.sql'));
    const final = await defOf(db, V1);
    record(
      'G. production-shaped partial state converges to pack-only',
      e126 === null && e127 === null && mid.includes(SPLIT) && final.includes(RETIRED) && final.length > 20000,
      `mid(routing)=${mid.includes(SPLIT)} final(retired)=${final.includes(RETIRED)} len=${final.length}`
    );
    await db.close();
  }

  /* --------------------------------------------------------------- phase H */
  {
    const db = await newDb();
    await applyUpTo(db, null);
    const rollbacks = readdirSync(ROLLBACKS_DIR).filter((f) => f.startsWith('0129') && f.endsWith('.sql')).sort();
    if (rollbacks.length === 0) {
      record('H. 0129 rollback removes the invitation surface', false, 'no 0129 rollback file');
    } else {
      await db.exec(readFileSync(path.join(ROLLBACKS_DIR, rollbacks[rollbacks.length - 1]), 'utf8'));
      const after = await one(
        db,
        `select jsonb_build_object(
           'invites', to_regclass('public.account_invites') is not null,
           'orders', to_regclass('public.orders') is not null,
           'profiles', to_regclass('public.profiles') is not null,
           'v1_guarded', (select position('${RETIRED}' in prosrc) > 0 from pg_proc where proname='create_order_atomic')) as s`
      );
      record(
        'H. 0129 rollback removes the invitation surface only',
        after.s.invites === false && after.s.orders === true && after.s.profiles === true && after.s.v1_guarded === true,
        JSON.stringify(after.s)
      );
    }
    await db.close();
  }

  /* --------------------------------------------------------------- phase K */
  /* 0130 — Business Admin product drafts (owner decision D-07). DDL facts that
     must hold on PostgreSQL 17 itself, not only in PGlite 16. */
  {
    const db = await newDb();
    await applyUpTo(db, null);
    const surface = await one(
      db,
      `select jsonb_build_object(
         'table', to_regclass('public.product_drafts') is not null,
         'rls', (select relrowsecurity from pg_class where oid = to_regclass('public.product_drafts')),
         'policies', (select count(*) from pg_policies where schemaname='public' and tablename='product_drafts'),
         'guard_trigger', (select count(*) from pg_trigger where tgrelid = to_regclass('public.product_drafts') and not tgisinternal),
         'guard_invoker_rights', (select not prosecdef from pg_proc where proname='guard_product_draft_writes'),
         'reviewer_helper', to_regprocedure('public.is_product_draft_reviewer()') is not null,
         'author_helper', to_regprocedure('public.is_product_draft_author()') is not null,
         'policies_avoid_droppable_fns', (select count(*) = 0 from pg_policies
            where schemaname='public' and tablename='product_drafts'
              and (coalesce(qual,'') || coalesce(with_check,'')) ~ 'is_(super_admin|business_admin|admin_or_above)\(\)'),
         'submit_checks_ba', (select position('is_business_admin()' in prosrc) > 0 from pg_proc where proname='submit_product_draft'),
         'approve_checks_sa', (select position('is_super_admin()' in prosrc) > 0 from pg_proc where proname='approve_product_draft'),
         'reject_checks_sa', (select position('is_super_admin()' in prosrc) > 0 from pg_proc where proname='reject_product_draft'),
         'publish_inactive', (select position('false, auth.uid()' in prosrc) > 0 from pg_proc where proname='approve_product_draft'),
         'anon_select', has_table_privilege('anon', 'public.product_drafts', 'select'),
         'anon_approve', has_function_privilege('anon', 'public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)', 'execute'),
         'auth_submit', has_function_privilege('authenticated', 'public.submit_product_draft(uuid)', 'execute')
       ) as s`
    );
    const s = surface.s;
    record(
      'K. 0130 product-draft surface is installed and closed to anon',
      s.table === true &&
        s.rls === true &&
        s.policies === 4 &&
        s.guard_trigger === 1 &&
        s.guard_invoker_rights === true &&
        s.reviewer_helper === true &&
        s.author_helper === true &&
        s.policies_avoid_droppable_fns === true &&
        s.submit_checks_ba === true &&
        s.approve_checks_sa === true &&
        s.reject_checks_sa === true &&
        s.publish_inactive === true &&
        s.anon_select === false &&
        s.anon_approve === false &&
        s.auth_submit === true,
      JSON.stringify(s)
    );

    const rollbacks = readdirSync(ROLLBACKS_DIR).filter((f) => f.startsWith('0130') && f.endsWith('.sql')).sort();
    if (rollbacks.length === 0) {
      record('K. 0130 rollback removes the draft workflow only', false, 'no 0130 rollback file');
    } else {
      await db.exec(readFileSync(path.join(ROLLBACKS_DIR, rollbacks[rollbacks.length - 1]), 'utf8'));
      const after = await one(
        db,
        `select jsonb_build_object(
           'drafts', to_regclass('public.product_drafts') is not null,
           'approve', to_regprocedure('public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)') is not null,
           'products', to_regclass('public.products') is not null,
           'packs', to_regclass('public.product_packs') is not null,
           'helpers', to_regprocedure('public.is_business_admin()') is not null
         ) as s`
      );
      record(
        'K. 0130 rollback removes the draft workflow only',
        after.s.drafts === false &&
          after.s.approve === false &&
          after.s.products === true &&
          after.s.packs === true &&
          after.s.helpers === true,
        JSON.stringify(after.s)
      );

      await apply(db, '0130_product_drafts.sql');
      const reapplied = await one(
        db,
        `select jsonb_build_object(
           'table', to_regclass('public.product_drafts') is not null,
           'policies', (select count(*) from pg_policies where schemaname='public' and tablename='product_drafts')
         ) as s`
      );
      record(
        'K. 0130 re-applies cleanly after its own rollback',
        reapplied.s.table === true && reapplied.s.policies === 4,
        JSON.stringify(reapplied.s)
      );
    }
    await db.close();
  }

  /* --------------------------------------------------------------- phase I */
  {
    const db = await newDb();
    await applyUpTo(db, null);
    const fingerprint = await one(
      db,
      `select md5(string_agg(x, '|' order by x)) as h from (
         select 't:' || tablename as x from pg_tables where schemaname='public'
         union all select 'p:' || schemaname || '.' || tablename || '.' || policyname from pg_policies where schemaname='public'
         union all select 'f:' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
       ) s`
    );
    record(
      'I. two independent builds produce an identical schema fingerprint',
      fingerprint.h === fullChainFingerprint,
      `${fingerprint.h} (rebuild) vs ${fullChainFingerprint} (first build)`
    );
    await db.close();
  }

  /* ---------------------------------------------------------------- report */
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  const jsonFlag = process.argv.indexOf('--json');
  if (jsonFlag > 0 && process.argv[jsonFlag + 1]) {
    writeFileSync(
      process.argv[jsonFlag + 1],
      JSON.stringify({ generatedAt: new Date().toISOString(), engine: 'pglite17 (PostgreSQL 17)', results }, null, 2)
    );
  }
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(3);
});
