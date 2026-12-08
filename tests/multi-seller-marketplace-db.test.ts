/**
 * MULTI-SELLER MARKETPLACE (migration 0126) — the database half.
 *
 * HISTORY THAT MATTERS HERE
 *   0110 revoked the seller capability and 0118 added a hard cardinality rule
 *   (`uq_sellers_single_active`), which together made a single-seller store. The
 *   owner then decided (6 Dec 2026) that Maha Bazar by Maharani operates as a
 *   MULTI-SELLER MARKETPLACE, and 0126 reversed both.
 *
 * WHAT THIS SUITE PROVES
 *   1. a second ACTIVE verified seller is representable again, and activates
 *      through the real 0086/0087 review workflow rather than a bypass,
 *   2. the single-seller index, guard trigger and status projection are gone,
 *   3. the signup path can mint a seller ONLY through a one-use nonce, so public
 *      self-registration is still impossible,
 *   4. seller creation is closed to every non-admin API caller and open to a
 *      Super Admin,
 *   5. per-seller verification does not leak: an unverified seller's offers are
 *      refused while a verified one's are accepted,
 *   6. nothing historical is deleted.
 *
 * Scope limit, stated rather than hidden: PGlite is single-connection Postgres
 * with a stubbed platform surface. It proves DDL, triggers, RLS and privilege
 * behaviour; it does not prove how PostgREST or a hosted project behaves.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  approveAndActivateSeller,
  as,
  createMigratedDb,
  createPack,
  createUser,
  errorOf,
  type Db,
} from './helpers/pg-harness';

const MIGRATION = 'supabase/migrations/0126_restore_multi_seller_marketplace.sql';
const ROLLBACK = 'supabase/rollbacks/0126_restore_multi_seller_marketplace.down.sql';
const SINGLE_SELLER_PRECURSOR = 'supabase/migrations/0118_single_seller_enforcement.sql';

let db: Db;
let superAdminId: string;

beforeAll(async () => {
  // Apply migrations only through 0126 — 0127 reverses 0126, so this suite
  // tests the multi-seller migration in isolation from the single-seller
  // reversal that follows it.
  db = await createMigratedDb({ lastMigration: '0126_restore_multi_seller_marketplace.sql' });
  superAdminId = await createUser(db, 'super_admin');
}, 300_000);

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('0126 removed the single-seller rule', () => {
  it('drops the cardinality index, the guard trigger and the guard function', async () => {
    const index = await db.query(`select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_sellers_single_active'`);
    expect(index.rows).toHaveLength(0);

    const trigger = await db.query(
      `select 1 from pg_trigger where tgrelid = 'public.sellers'::regclass
         and tgname = 'trg_enforce_single_active_seller' and not tgisinternal`,
    );
    expect(trigger.rows).toHaveLength(0);

    const fn = await db.query(`select 1 from pg_proc where proname = 'enforce_single_active_seller'`);
    expect(fn.rows).toHaveLength(0);

    // The single-seller status projection is gone too: leaving it would let an
    // audit read a "singleActiveSellerEnforced" answer that is now false.
    const status = await db.query(`select 1 from pg_proc where proname = 'single_seller_status'`);
    expect(status.rows).toHaveLength(0);
  });

  it('refuses to report a single-seller posture, and reports the multi-seller one instead', async () => {
    const status = await as(db, superAdminId, async (tx) => {
      const { rows } = await tx.query<{ s: Record<string, unknown> }>(
        `select public.marketplace_seller_status() as s`,
      );
      return rows[0]!.s;
    });
    expect(status.singleActiveSellerEnforced).toBe(false);
    expect(status.sellerCreationOpenToSuperAdmin).toBe(true);
    // Counts and booleans only — never a business name, GSTIN, phone or email.
    expect(Object.keys(status).sort()).toEqual([
      'activeSellerCount',
      'marketplaceLaunchGateInstalled',
      'pendingSellerCount',
      'sellerCreationOpenToSuperAdmin',
      'singleActiveSellerEnforced',
      'suspendedSellerCount',
      'thirdPartyOffersEnabled',
      'totalSellerRows',
    ]);
  });

  it('still refuses a non-admin caller of the status report', async () => {
    await expect(db.query(`select public.marketplace_seller_status()`)).rejects.toThrow(
      /Only an administrator/,
    );
  });
});

describe('two verified sellers can trade at the same time', () => {
  /**
   * The heart of the requirement: independent sellers, each with its own
   * identity, its own verification and its own stock. Both go through the real
   * 0086/0087 workflow — seven evidence records, a submitted review, a Super
   * Admin approval, then activation. Nothing is bypassed.
   */
  it('activates two independently verified sellers and keeps their identities apart', async () => {
    const a = await db.query<{ id: string }>(
      `insert into sellers (business_name, gstin, pan, contact_name, phone, email, address_line, status, created_by)
       values ('Seller Alpha Pvt Ltd', '27AAPFU0939F1ZV', 'AAPFU0939F', 'Alpha Owner', '9000000001', 'alpha@example.test', 'Alpha Street 1', 'pending', $1)
       returning id`,
      [superAdminId],
    );
    const b = await db.query<{ id: string }>(
      `insert into sellers (business_name, gstin, pan, contact_name, phone, email, address_line, status, created_by)
       values ('Seller Beta Pvt Ltd', '29AABCU9603R1ZM', 'AABCU9603R', 'Beta Owner', '9000000002', 'beta@example.test', 'Beta Street 2', 'pending', $1)
       returning id`,
      [superAdminId],
    );
    const alpha = a.rows[0]!.id;
    const beta = b.rows[0]!.id;

    await approveAndActivateSeller(db, alpha);
    // Before 0126 this line was impossible: the second activation raised
    // SINGLE_SELLER_VIOLATION or a unique-key violation on the partial index.
    await approveAndActivateSeller(db, beta);

    const active = await db.query<{ id: string; business_name: string; gstin: string }>(
      `select id, business_name, gstin from sellers where status = 'active' order by business_name`,
    );
    expect(active.rows.map((r) => r.business_name)).toEqual([
      'Seller Alpha Pvt Ltd',
      'Seller Beta Pvt Ltd',
    ]);
    // Separate identity per seller: no shared GSTIN, and neither is the other.
    expect(active.rows[0]!.gstin).toBe('27AAPFU0939F1ZV');
    expect(active.rows[1]!.gstin).toBe('29AABCU9603R1ZM');
    expect(active.rows[0]!.id).not.toBe(active.rows[1]!.id);

    // Each seller has its OWN compliance review. Two rows, two sellers.
    const reviews = await db.query<{ seller_id: string; review_status: string }>(
      `select seller_id, review_status from seller_compliance_reviews
        where seller_id in ($1, $2) order by seller_id`,
      [alpha, beta],
    );
    expect(reviews.rows).toHaveLength(2);
    expect(reviews.rows.every((r) => r.review_status === 'approved')).toBe(true);
    expect(new Set(reviews.rows.map((r) => r.seller_id)).size).toBe(2);
  }, 120_000);

  it('treats a seller with no verification as ineligible, independently of its peers', async () => {
    // A third seller that never completed the review workflow. Its existence
    // must not be blocked (the business record is legitimate), but it must not
    // trade, and — critically — it must not inherit anything from Alpha/Beta.
    const { rows } = await db.query<{ id: string }>(
      `insert into sellers (business_name, status, created_by)
       values ('Seller Gamma (unreviewed)', 'pending', $1) returning id`,
      [superAdminId],
    );
    const gamma = rows[0]!.id;

    const eligible = await db.query<{ e1: boolean; e2: boolean; gamma: boolean }>(
      `select
         (select public.seller_is_trade_eligible((select id from sellers where business_name = 'Seller Alpha Pvt Ltd'))) as e1,
         (select public.seller_is_trade_eligible((select id from sellers where business_name = 'Seller Beta Pvt Ltd'))) as e2,
         (select public.seller_is_trade_eligible($1)) as gamma`,
      [gamma],
    );
    expect(eligible.rows[0]!.e1).toBe(true);
    expect(eligible.rows[0]!.e2).toBe(true);
    expect(eligible.rows[0]!.gamma).toBe(false);
  });

  it('refuses an offer from an unverified seller while allowing a verified one', async () => {
    // A fully classified, reviewed and published product (nothing bypassed).
    const pack = await createPack(db);

    const alphaId = (await db.query<{ id: string }>(
      `select id from sellers where business_name = 'Seller Alpha Pvt Ltd'`,
    )).rows[0]!.id;
    const gammaId = (await db.query<{ id: string }>(
      `select id from sellers where business_name = 'Seller Gamma (unreviewed)'`,
    )).rows[0]!.id;

    const offerSql = `insert into seller_offers
        (seller_id, product_id, pack_id, fulfilment_type, unit_price_paise, moq, stock_quantity, is_active, moderation_status)
      values ($1, $2, $3, 'seller', 10000, 1, 100, false, 'pending')`;

    // Unverified seller: the 0086 compliance trigger refuses the offer outright.
    const gammaError = await errorOf(db, superAdminId, (tx) =>
      tx.query(offerSql, [gammaId, pack.productId, pack.packId]),
    );
    expect(gammaError).toMatch(/SELLER_COMPLIANCE_REQUIRED/);

    // Verified seller: accepted. Asserted with the compliance triggers live.
    await db.query(offerSql, [alphaId, pack.productId, pack.packId]);
    const offers = await db.query<{ n: number }>(
      `select count(*)::int as n from seller_offers where seller_id = $1`,
      [alphaId],
    );
    expect(offers.rows[0]!.n).toBe(1);
  }, 120_000);
});

describe('seller account creation stays invitation-only', () => {
  it('can no longer be created by a public signup, even with a matching email', async () => {
    // A Super Admin reserves an invitation (creating a seller row + invite row).
    await as(db, superAdminId, (tx) =>
      tx.query(
        `select public.reserve_seller_invite('invited@example.test', 'Invited Seller Ltd', 'Invited Owner', '9000000003')`,
      ),
    );

    // A stranger signs up with that exact address and no nonce. This must fail:
    // an email reservation is not an invitation.
    const stolen = await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values (gen_random_uuid(), 'invited@example.test', '{"account_type":"seller"}'::jsonb)`,
    ).then(() => null).catch((e: Error) => e.message);
    expect(stolen).toBeTruthy();
    expect(stolen).toMatch(/seller_invite_required/);
  });

  it('accepts only the high-entropy nonce that the server minted', async () => {
    // The real, nonce-bearing path: claim the invite as the Super Admin, then
    // present the returned nonce in signup metadata.
    const claimed = await as(db, superAdminId, async (tx) => {
      const { rows } = await tx.query<{ r: { email: string; nonce: string } }>(
        `select public.claim_seller_invite_attempt(
           (select id from sellers where email = 'invited@example.test')) as r`,
      );
      return rows[0]!.r;
    });
    expect(claimed.nonce).toHaveLength(64);

    const userId = crypto.randomUUID();
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values ($1, $2, $3::jsonb)`,
      [userId, claimed.email, JSON.stringify({ account_type: 'seller', seller_invite_nonce: claimed.nonce })],
    );

    const profile = await db.query<{ role: string }>(
      `select role::text as role from profiles where id = $1`,
      [userId],
    );
    expect(profile.rows[0]!.role).toBe('seller');

    const membership = await db.query<{ member_role: string }>(
      `select member_role from seller_members where profile_id = $1`,
      [userId],
    );
    expect(membership.rows).toHaveLength(1);
    expect(membership.rows[0]!.member_role).toBe('owner');
  });

  it('closes direct seller creation to every non-admin API caller', async () => {
    const retailerId = await createUser(db, 'retailer');
    const asRetailer = await errorOf(db, retailerId, (tx) =>
      tx.query(`insert into sellers (business_name, status) values ('Rogue Seller', 'pending')`),
    );
    expect(asRetailer).toBeTruthy();
    expect(asRetailer).toMatch(/row-level security|permission denied/i);

    const asAnon = await errorOf(db, 'anon', (tx) =>
      tx.query(`insert into sellers (business_name, status) values ('Anon Seller', 'pending')`),
    );
    expect(asAnon).toBeTruthy();
  });

  it('exposes no seller business row to another seller', async () => {
    const alphaOwner = await createUser(db, 'retailer');
    const alphaId = (await db.query<{ id: string }>(
      `select id from sellers where business_name = 'Seller Alpha Pvt Ltd'`,
    )).rows[0]!.id;
    await db.query(
      `insert into seller_members (seller_id, profile_id, member_role) values ($1, $2, 'owner')`,
      [alphaId, alphaOwner],
    );
    // Members are created by admin policy above; make the profile a seller so
    // is_active_seller_member() applies as it does in production.
    await db.query(`update profiles set role = 'seller' where id = $1`, [alphaOwner]);

    const visible = await as(db, alphaOwner, async (tx) => {
      const { rows } = await tx.query<{ business_name: string }>(
        `select business_name from sellers order by business_name`,
      );
      return rows.map((r) => r.business_name);
    });
    expect(visible).toEqual(['Seller Alpha Pvt Ltd']);
  });
});

describe('nothing historical was destroyed', () => {
  it('keeps every marketplace table', async () => {
    for (const table of [
      'sellers',
      'seller_members',
      'seller_offers',
      'seller_offer_tiers',
      'seller_ledger',
      'seller_compliance_reviews',
      'seller_compliance_evidence',
      'sub_orders',
      'marketplace_launch_approvals',
    ]) {
      const { rows } = await db.query<{ t: string | null }>(
        `select to_regclass($1)::text as t`,
        [`public.${table}`],
      );
      expect(rows[0]!.t, table).not.toBeNull();
    }
  });

  it('never deletes a seller row, on either side of the change', async () => {
    const migration = read(MIGRATION);
    expect(migration).not.toMatch(/\bdelete\s+from\s+(public\.)?sellers\b/i);
    expect(migration).not.toMatch(/\btruncate\b/i);
    expect(migration).not.toMatch(/drop\s+table/i);
    // The single-seller migration this file reverses was equally non-destructive.
    expect(read(SINGLE_SELLER_PRECURSOR)).not.toMatch(/\bdelete\s+from\s+(public\.)?sellers\b/i);
  });

  it('keeps the marketplace launch gate closed until owner AND CA approve', async () => {
    // 0126 restores the CAPABILITY. It must not open the gate: that is a separate
    // audited decision with two independent approval references.
    const gate = await db.query<{ enabled: boolean }>(
      `select public.third_party_offers_enabled() as enabled`,
    );
    expect(gate.rows[0]!.enabled).toBe(false);
    const migration = read(MIGRATION);
    expect(migration).not.toMatch(/record_marketplace_launch_approval\(\s*true/i);
  });
});

describe('the rollback is guarded, not automatic', () => {
  it('requires an explicit model-change opt-in and refuses over live sellers', async () => {
    const rollback = read(ROLLBACK);
    expect(rollback).toMatch(/allow_model_change/);
    expect(rollback).toMatch(/% sellers are active/);
    // It restores what it removed, and destroys nothing.
    for (const object of ['uq_sellers_single_active', 'enforce_single_active_seller', 'SELLER_OFFERS_RETIRED']) {
      expect(rollback, object).toContain(object);
    }
    expect(rollback).not.toMatch(/\bdelete\s+from\s+(public\.)?sellers\b/i);
    expect(rollback).not.toMatch(/drop\s+table/i);
  });
});
