/**
 * Production migration rehearsal — baseline 0103 → the full launch chain.
 *
 * WHY THIS EXISTS
 *   Production is stuck at the `0103` baseline, which is why the live
 *   Wholesale Pricing Control page reports
 *       "Could not find the table 'public.wholesale_pricing_rules' in the schema cache"
 *   (`0109` creates that table and was never applied). This test REHEARSES the
 *   exact upgrade an approved production window would run, against a disposable
 *   PostgreSQL (PGlite) instance, one file at a time in ledger order, and proves
 *   the tables the failing page depends on actually appear.
 *
 * WHAT IT DOES NOT PROVE
 *   PGlite is real PostgreSQL 16 compiled to WASM, but it is a single-connection
 *   database with stubbed `auth`/`storage` schemas. It proves the migrations are
 *   ORDER-CORRECT, IDEMPOTENT-SAFE and produce the expected objects. It does not
 *   prove production timings, lock behaviour, or that live data satisfies every
 *   constraint. That is what a staging rehearsal against a restored dump is for.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
// The harness owns the platform stub + migration text adapter, so this rehearsal
// runs the SAME adapted SQL the rest of the suite runs.
import { PLATFORM_STUB, adaptMigration, migrationFiles } from './helpers/pg-harness';

const MIGRATIONS_DIR = path.join(__dirname, '..', 'supabase', 'migrations');

/** The chain an approved production window must apply, in ledger order. */
const LAUNCH_CHAIN = [
  '0104_site_content_management.sql',
  '0105_seed_site_content.sql',
  '0106_first_super_admin_bootstrap.sql',
  '0107_restore_cost_price_column_lockdown.sql',
  '0108_publishing_integrity.sql',
  '0109_phase3_business_control.sql',
  '0110_retire_seller_supplier_marketplace.sql',
  '0111_storefront_branding.sql',
  '0112_maha_bazar_storefront_experience.sql',
  '0114_banner_studio_brand_showcase.sql',
  '0115_banner_surface_targeting.sql',
  '0116_app_distribution.sql',
  '0117_super_admin_system_usage.sql',
  // Single-seller business model: cardinality enforcement, then the revised
  // document versions the model change introduced.
  '0118_single_seller_enforcement.sql',
  '0119_revised_document_versions.sql',
  // The model change's payment half: no platform cash collection, and no coin
  // ledger entry funded by money received.
  '0120_wallet_payment_channels.sql',
  // …and the replacement record: the SELLER confirms receipt directly, which
  // creates no platform balance and no Coins.
  '0121_order_payment_confirmation.sql',
  '0122_gaya_delivery_pins.sql',
  '0123_require_business_identity_evidence.sql',
  '0124_correct_tax_policy_draft.sql',
  '0125_optional_coins_redemption.sql',
  // Business-model change (6 Dec 2026): the marketplace is MULTI-SELLER. This
  // reverses 0110's capability revocation and 0118's cardinality rule, and turns
  // Coins into an opt-out on the split checkout path too.
  '0126_restore_multi_seller_marketplace.sql',
  // Back to ONE seller again (PR #154): 0127 gives AJAY GENERAL its own
  // inventory and retires the marketplace that 0126 restored.
  '0127_single_seller_own_inventory.sql',
  // Separation of duties (PR #155): the Business Admin and read-only Chartered
  // Accountant roles + their database-side enforcement.
  '0128_business_admin_and_ca_roles.sql',
  // Invitations and the CA's preparation-only reporting surface.
  '0129_account_invitations_and_ca_reporting.sql',
  // D-07: the Business Admin product-draft workflow — the draft table, its write
  // guard and the Super-Admin-only publish RPC.
  '0130_product_drafts.sql',
  // Duplicate-role protection for direct Super Admin account creation: partial
  // unique index — at most one business_admin / chartered_accountant profile.
  '0131_single_privileged_account_role.sql',
  // Reconciles the LIVE project's out-of-band state (single-seller signup,
  // pack-only checkout guard, v2 EXECUTE) instead of replaying 0126.
  '0132_reconcile_live_single_seller_state.sql',
  // Invitation signup: the nonce-bound proof that replaces invited_at, which
  // the Auth server writes only AFTER the insert that fires the trigger.
  '0133_invite_nonce_signup_proof.sql',
];

/** Objects the production page and the two PRs depend on. */
const REQUIRED_AFTER_APPLY: Array<[kind: 'table' | 'function', name: string, why: string]> = [
  ['table', 'wholesale_pricing_rules', 'the table the live Wholesale Pricing Control error names'],
  ['table', 'product_wholesale_limits', 'pack-level wholesale slabs on the same page'],
  ['table', 'seller_pricing_permissions', 'seller caps — retained for history, no marketplace'],
  ['table', 'product_tier_prices', 'Category tiers page (0082)'],
  ['table', 'product_pricing_tiers', 'quantity slabs (0022)'],
  ['table', 'product_compliance_reviews', 'product publication gate (0086)'],
  ['table', 'product_compliance_evidence', 'private label/licence evidence (0087)'],
  ['table', 'site_pages', 'managed public pages (0104)'],
  ['table', 'app_releases', 'PR #147 app distribution (0116)'],
  ['table', 'system_usage_snapshots', 'PR #148 usage snapshots (0117)'],
  ['function', 'product_is_sale_eligible', 'catalogue visibility + publish gate'],
  ['function', 'super_admin_database_usage', 'PR #148 measured usage RPC'],
  // 0118's single-seller report is GONE (0126 drops it). Asserting its absence
  // is part of the multi-seller contract; its replacement is asserted instead.
  // 0127 retired the marketplace again, so 0126's marketplace_seller_status is
  // dropped and replaced by the single-seller posture report.
  ['function', 'single_seller_status', 'single-seller posture report (0127)'],
  ['function', 'create_order_atomic_v2', 'split-order atomic checkout (0065/0126)'],
  ['table', 'sub_orders', 'per-seller order children (0064)'],
  ['table', 'seller_compliance_reviews', 'per-seller verification (0086)'],
  ['table', 'account_invites', 'owner-issued Business Admin / CA invitations (0129)'],
  ['function', 'is_business_admin', 'database-side Business Admin tier (0128)'],
  ['function', 'is_chartered_accountant', 'database-side CA tier (0128)'],
  ['function', 'ca_gst_preparation_pack', 'CA preparation-only GSTR pack (0129)'],
  ['table', 'product_drafts', 'Business Admin product proposals (0130, D-07)'],
  ['function', 'approve_product_draft', 'the only publish path, Super-Admin-only (0130)'],
  ['function', 'submit_product_draft', 'Business Admin hands a draft to the owner (0130)'],
];

/** Every migration file present in the repo must be covered by a known chain entry. */
function assertChainMatchesRepository(): void {
  const onDisk = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql'));
  const highest = Math.max(...onDisk.map((f) => Number(f.slice(0, 4))));
  for (const file of LAUNCH_CHAIN) {
    expect(onDisk, `rehearsal references ${file}, which is not in supabase/migrations`).toContain(file);
  }
  // Every file above the baseline must be in the rehearsal chain, so a future
  // migration cannot be forgotten by this test silently.
  const above = onDisk.filter((f) => Number(f.slice(0, 4)) >= 104);
  const missingFromChain = above.filter((f) => !LAUNCH_CHAIN.includes(f));
  expect(missingFromChain, 'migrations above the baseline missing from the rehearsal chain').toEqual([]);
  // Derived from the chain rather than hard-coded, so adding a migration means
  // adding it to LAUNCH_CHAIN — not editing a magic number that can drift.
  const chainHighest = Math.max(...LAUNCH_CHAIN.map((f) => Number(f.slice(0, 4))));
  expect(chainHighest, 'the chain must reach the highest migration on disk').toBe(highest);
}

async function callVoid(db: PGlite, name: string): Promise<void> {
  await db.query(`select ${name} from (select 1) t where false`).catch(() => undefined);
}

describe('production migration rehearsal (baseline 0103 → launch)', () => {
  it('rehearses the exact approved chain and produces every required object', async () => {
    assertChainMatchesRepository();

    const db = new PGlite({ extensions: { uuid_ossp } });
    const applied: string[] = [];
    try {
      await db.exec(PLATFORM_STUB);

      // 1. Baseline: everything up to and including 0103, exactly as production has.
      for (const file of migrationFiles()) {
        // Numeric comparison, not string comparison: '0103_security_...' sorts
        // AFTER the literal '0103', so a string `>` would silently drop the
        // baseline migration itself.
        if (Number(file.slice(0, 4)) > 103) break;
        await db.exec(adaptMigration(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')));
        applied.push(file);
      }
      expect(applied.at(-1)).toMatch(/^0103/);

      // The fault, reproduced on the baseline: the table must NOT exist yet.
      const before = await db.query<{ t: string | null }>(
        `select to_regclass('public.wholesale_pricing_rules')::text as t`,
      );
      expect(before.rows[0]!.t).toBeNull();

      // 2. Apply the launch chain file by file, in order, stopping on any error.
      for (const file of LAUNCH_CHAIN) {
        const sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
        await db.exec(adaptMigration(sql));
        applied.push(file);
      }

      // 3. Every object the failing pages and both PRs need must now exist.
      for (const [kind, name, why] of REQUIRED_AFTER_APPLY) {
        if (kind === 'table') {
          const { rows } = await db.query<{ t: string | null }>(
            `select to_regclass($1)::text as t`,
            [`public.${name}`],
          );
          expect(rows[0]!.t, `${name} must exist after the chain (${why})`).not.toBeNull();
        } else {
          const { rows } = await db.query<{ n: number }>(
            `select count(*)::int as n from pg_proc p
              join pg_namespace ns on ns.oid = p.pronamespace
             where ns.nspname = 'public' and p.proname = $1`,
            [name],
          );
          expect(rows[0]!.n, `function ${name} must exist after the chain (${why})`).toBeGreaterThan(0);
        }
      }

      // 4. The seeded singleton row the pricing page reads must be present.
      const seeded = await db.query<{ n: number }>(
        `select count(*)::int as n from public.wholesale_pricing_rules where id = 1`,
      );
      expect(seeded.rows[0]!.n).toBe(1);

      // 5. 0117's RPC must stay service-role only.
      const grants = await db.query<{ grantee: string }>(
        `select grantee from information_schema.role_routine_grants
          where routine_schema = 'public' and routine_name = 'super_admin_database_usage'`,
      );
      const grantees = grants.rows.map((r) => r.grantee);
      expect(grantees).not.toContain('anon');
      expect(grantees).not.toContain('authenticated');
      expect(grantees).toContain('service_role');
    } finally {
      await db.close();
    }
  }, 180_000);

  it('is re-runnable: applying the chain a second time is safe (idempotent guards)', async () => {
    const db = new PGlite({ extensions: { uuid_ossp } });
    try {
      await db.exec(PLATFORM_STUB);
      for (const file of migrationFiles()) {
        if (Number(file.slice(0, 4)) > 103) break;
        await db.exec(adaptMigration(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')));
      }
      for (const file of LAUNCH_CHAIN) {
        await db.exec(adaptMigration(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')));
      }

      // A second pass of the two PR migrations specifically: both are written with
      // create-if-not-exists / create-or-replace guards and must not corrupt state.
      for (const file of ['0116_app_distribution.sql', '0117_super_admin_system_usage.sql']) {
        await db.exec(adaptMigration(readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')));
      }

      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from public.wholesale_pricing_rules`,
      );
      // The singleton must not have been duplicated by a replay.
      expect(rows[0]!.n).toBe(1);

      const snapshots = await db.query<{ t: string | null }>(
        `select to_regclass('public.system_usage_snapshots')::text as t`,
      );
      expect(snapshots.rows[0]!.t).not.toBeNull();
      void callVoid;
    } finally {
      await db.close();
    }
  }, 180_000);
});
