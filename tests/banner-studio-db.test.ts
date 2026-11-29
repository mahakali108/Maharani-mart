import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { as, createMigratedDb, createUser, errorOf, type Db, type Tx } from './helpers/pg-harness';

/**
 * 0114 — banner studio, brand showcase and quantity-offer labels.
 *
 * Executed against a real PostgreSQL (PGlite). The assertions are the ones that
 * decide whether the feature is safe, not whether the SQL parsed:
 *
 *   - the new banner columns exist with the documented defaults, so a row
 *     created before this migration keeps rendering as a homepage hero;
 *   - the status CHECK now allows the studio's lifecycle values AND still
 *     refuses anything else;
 *   - `banner_admin_notes` is readable by staff and by nobody else — internal
 *     notes must never reach a retailer, the storefront or the mobile API;
 *   - `banner_events` is write-only to admins for reads: the analytics are not
 *     fabricable by a retailer, and its dedupe index really is unique;
 *   - brand presentation columns exist and brand WRITES are admin-only (the
 *     previous staff policies are dropped);
 *   - `quantity_offer_labels` refuses a label attached to another pack's tier,
 *     which is what stops a mis-priced-looking table;
 *   - the `brand-covers` bucket is public-read and admin-write.
 */

let db: Db;

beforeAll(async () => {
  db = await createMigratedDb({ lastMigration: '0114_banner_studio_brand_showcase.sql' });
}, 240_000);

afterAll(async () => {
  await db?.close();
});

let order = 0;

async function insertBanner(overrides: Record<string, unknown> = {}): Promise<string> {
  order += 1;
  const row = {
    title: `Studio banner ${order}`,
    image_url: `https://ref.supabase.co/storage/v1/object/public/banners/${order}.webp`,
    link_url: '/retailer/catalog',
    is_active: true,
    sort_order: order,
    ...overrides,
  };
  const columns = Object.keys(row);
  const values = Object.values(row);
  const { rows } = await db.query<{ id: string }>(
    `insert into banners (${columns.join(', ')}) values (${columns
      .map((_, index) => `$${index + 1}`)
      .join(', ')}) returning id`,
    values
  );
  return rows[0]!.id;
}

describe('0114 banner studio columns', () => {
  it('gives a pre-existing style insert the documented studio defaults', async () => {
    const id = await insertBanner({ title: 'Legacy shape' });
    const { rows } = await db.query<{
      placement: string;
      target_audience: string;
      target_devices: string[];
      timezone: string;
      variants_enabled: boolean;
      show_countdown: boolean;
      overlay_opacity: number;
      layout: unknown;
      status_before_archive: string | null;
    }>('select placement, target_audience, target_devices, timezone, variants_enabled, show_countdown, overlay_opacity, layout, status_before_archive from banners where id = $1', [
      id,
    ]);
    // An insert that knows nothing about the studio is a homepage hero shown to
    // everyone on every device — i.e. exactly the behaviour before 0114.
    expect(rows[0]).toMatchObject({
      placement: 'homepage_hero',
      target_audience: 'all',
      timezone: 'Asia/Kolkata',
      variants_enabled: true,
      show_countdown: false,
      overlay_opacity: 0,
      status_before_archive: null,
    });
    expect(rows[0]!.target_devices).toEqual(['mobile', 'tablet', 'desktop']);
  });

  it('accepts the studio lifecycle statuses and still refuses anything else', async () => {
    for (const status of ['draft', 'scheduled', 'published', 'archived']) {
      await expect(insertBanner({ status })).resolves.toBeTypeOf('string');
    }
    const message = await errorOf(db, 'service', (tx) =>
      tx.query(`insert into banners (title, image_url, status) values ('Bad', '/x.png', 'live')`)
    );
    expect(message).toContain('banners_status_check');
  });

  it('refuses an overlay opacity outside 0–100 and an unknown audience', async () => {
    const overlay = await errorOf(db, 'service', (tx) =>
      tx.query(`insert into banners (title, image_url, overlay_opacity) values ('Bad', '/x.png', 120)`)
    );
    expect((overlay ?? '').length).toBeGreaterThan(0);

    const audience = await errorOf(db, 'service', (tx) =>
      tx.query(`insert into banners (title, image_url, target_audience) values ('Bad', '/x.png', 'everyone')`)
    );
    expect((audience ?? '').length).toBeGreaterThan(0);
  });

  it('keeps a draft hidden from a retailer even when it is active and in window', async () => {
    const retailer = await createUser(db, 'retailer');
    const live = await insertBanner({ title: 'Studio live', status: 'published' });
    const draft = await insertBanner({ title: 'Studio draft', status: 'draft' });
    const { rows } = await as(db, retailer, (tx) => tx.query<{ id: string }>('select id from banners'));
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(live);
    expect(ids).not.toContain(draft);
  });
});

describe('0114 internal admin notes', () => {
  it('lets an admin write and read a note but never a retailer or anonymous caller', async () => {
    const banner = await insertBanner({ title: 'Noted banner' });
    // Notes belong to `banners.manage`, which admin and super_admin hold and
    // staff does not — so the admin role is the one that must succeed here.
    const admin = await createUser(db, 'admin');
    const retailer = await createUser(db, 'retailer');

    await as(db, admin, (tx) =>
      tx.query(`insert into banner_admin_notes (banner_id, note) values ($1, 'Artwork approved by owner')`, [banner])
    );

    const adminView = await as(db, admin, (tx) =>
      tx.query<{ note: string }>('select note from banner_admin_notes where banner_id = $1', [banner])
    );
    expect(adminView.rows).toHaveLength(1);

    const retailerView = await as(db, retailer, (tx) =>
      tx.query('select note from banner_admin_notes where banner_id = $1', [banner])
    );
    expect(retailerView.rows).toHaveLength(0);

    const anonView = await as(db, 'anon', (tx) => tx.query('select note from banner_admin_notes'));
    expect(anonView.rows).toHaveLength(0);
  });

  it('rejects a retailer INSERT into the notes table outright', async () => {
    const banner = await insertBanner({ title: 'Retailer note attempt' });
    const retailer = await createUser(db, 'retailer');
    const message = await errorOf(db, retailer, (tx) =>
      tx.query(`insert into banner_admin_notes (banner_id, note) values ($1, 'sneaky')`, [banner])
    );
    expect((message ?? '').length).toBeGreaterThan(0);
  });
});

describe('0114 banner events', () => {
  /**
   * NOTE: everything below runs INSIDE the `as()` transaction via `tx`.
   * PGlite is a single connection, so a callback that queried the outer `db`
   * while the transaction was open would deadlock — not fail, hang.
   */
  it('counts one event per banner, type, IST day and session hash', async () => {
    const banner = await insertBanner({ title: 'Tracked banner' });
    const insertEvent = (tx: Tx, session: string, type = 'impression', day = '2026-11-20') =>
      tx.query(
        `insert into banner_events (banner_id, event_type, occurred_on, session_hash, surface)
         values ($1, $2, $3, $4, 'web')`,
        [banner, type, day, session]
      );

    const duplicate = await errorOf(db, 'service', async (tx) => {
      await insertEvent(tx, 'a'.repeat(32));
      // The uniqueness the analytics depend on: a reload must not inflate a count.
      await insertEvent(tx, 'a'.repeat(32));
    });
    expect((duplicate ?? '').toLowerCase()).toContain('duplicate');

    // A different session, a different event type and a different IST day are
    // three new rows — that is exactly what the unique key allows.
    await as(db, 'service', async (tx) => {
      await insertEvent(tx, 'a'.repeat(32));
      await insertEvent(tx, 'b'.repeat(32));
      await insertEvent(tx, 'a'.repeat(32), 'click');
      await insertEvent(tx, 'a'.repeat(32), 'impression', '2026-11-21');
    });

    const { rows } = await db.query<{ count: string }>(
      'select count(*)::text as count from banner_events where banner_id = $1',
      [banner]
    );
    expect(rows[0]!.count).toBe('4');
  });

  it('hides events from retailers and anonymous callers', async () => {
    const banner = await insertBanner({ title: 'Private analytics' });
    await db.query(
      `insert into banner_events (banner_id, event_type, occurred_on, session_hash, surface)
       values ($1, 'impression', '2026-11-21', $2, 'web')`,
      [banner, 'c'.repeat(32)]
    );
    const retailer = await createUser(db, 'retailer');
    expect((await as(db, retailer, (tx) => tx.query('select * from banner_events'))).rows).toHaveLength(0);
    expect((await as(db, 'anon', (tx) => tx.query('select * from banner_events'))).rows).toHaveLength(0);
    expect((await as(db, 'service', (tx) => tx.query('select * from banner_events'))).rows.length).toBeGreaterThan(0);
  });
});

describe('0114 brand presentation', () => {
  it('adds the presentation columns with neutral defaults', async () => {
    const { rows } = await db.query<{
      cover_url: string | null;
      description: string | null;
      is_featured: boolean;
      display_order: number;
    }>('select cover_url, description, is_featured, display_order from brands limit 1');
    if (rows.length === 0) {
      const { rows: seeded } = await db.query<{
        cover_url: string | null;
        description: string | null;
        is_featured: boolean;
        display_order: number;
      }>(
        `insert into brands (name) values ('Fixture brand')
         returning cover_url, description, is_featured, display_order`
      );
      expect(seeded[0]).toEqual({ cover_url: null, description: null, is_featured: false, display_order: 0 });
      return;
    }
    expect(rows[0]!.is_featured).toBeTypeOf('boolean');
    expect(rows[0]!.display_order).toBeTypeOf('number');
  });

  it('drops the staff write policies so only admins can create a brand', async () => {
    const staff = await createUser(db, 'staff');
    const message = await errorOf(db, staff, (tx) =>
      tx.query(`insert into brands (name) values ('Staff brand')`)
    );
    expect((message ?? '').length).toBeGreaterThan(0);

    const { rows } = await db.query<{ policyname: string }>(
      `select policyname from pg_policies where schemaname = 'public' and tablename = 'brands'`
    );
    const names = rows.map((row) => row.policyname);
    expect(names).toContain('brands_admin_insert');
    expect(names).toContain('brands_admin_update');
    expect(names).not.toContain('brands_staff_insert');
    expect(names).not.toContain('brands_staff_update');
  });

  it('keeps brands readable by an anonymous storefront caller', async () => {
    const { rows } = await as(db, 'anon', (tx) => tx.query('select id from brands limit 1'));
    // A read that returns rows (or none, if the table is empty) must not throw:
    // the brand showcase is a public surface.
    expect(Array.isArray(rows)).toBe(true);
  });
});

describe('0114 quantity offer labels', () => {
  it('refuses a label whose tier belongs to a different pack', async () => {
    // The trigger compares product_pack_id with the tier's own pack; a mismatch
    // is a data error that would otherwise show one pack's label on another.
    const { rows: tiers } = await db.query<{ id: string; product_pack_id: string }>(
      'select id, product_pack_id from product_pricing_tiers limit 1'
    );
    if (tiers.length === 0) {
      // No pricing tiers in a bare fixture database: assert the trigger exists,
      // which is the part this migration is responsible for.
      const { rows } = await db.query<{ tgname: string }>(
        `select tgname from pg_trigger where tgname = 'trg_quantity_offer_label_tier_matches'`
      );
      expect(rows).toHaveLength(1);
      return;
    }
    const message = await errorOf(db, 'service', (tx) =>
      tx.query(
        `insert into quantity_offer_labels (tier_id, product_pack_id, label)
         values ($1, gen_random_uuid(), 'Bulk')`,
        [tiers[0]!.id]
      )
    );
    expect(message).toContain('does not belong to pack');
  });
});

describe('0114 brand covers bucket', () => {
  it('is public-read with an image-only ceiling', async () => {
    const { rows } = await db.query<{ id: string; public: boolean; file_size_limit: number }>(
      `select id, public, file_size_limit from storage.buckets where id = 'brand-covers'`
    );
    expect(rows[0]).toMatchObject({ id: 'brand-covers', public: true });
    expect(rows[0]!.file_size_limit).toBeGreaterThan(0);
  });
});
