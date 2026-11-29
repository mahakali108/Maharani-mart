import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { as, createMigratedDb, createRetailer as createRetailerFixture, createUser, errorOf, type Db, type Tx } from './helpers/pg-harness';

/**
 * 0115 — surface artwork, per-retailer scope and the banner write boundary.
 *
 * Run against a real PostgreSQL (PGlite) with every migration through 0115
 * applied, so "the migration is correct" is a measurement and not a reading:
 *
 *   - both columns exist, are nullable, and default to the documented values,
 *     which is what makes every pre-0115 banner behave exactly as before;
 *   - an empty retailer list really does mean "every shop" for every caller;
 *   - a non-empty list is honoured for the listed shop and nobody else;
 *   - a non-rooted artwork reference is refused, so artwork cannot be a
 *     `javascript:` or `data:` payload;
 *   - a staff member can NO LONGER write a banner (0001 allowed it), while
 *     admin and super_admin still can — the narrowing this migration claims.
 */

let db: Db;

beforeAll(async () => {
  db = await createMigratedDb({ lastMigration: '0115_banner_surface_targeting.sql' });
}, 300_000);

afterAll(async () => {
  await db?.close();
});

let order = 100;

function bannerRow(overrides: Record<string, unknown> = {}) {
  order += 1;
  return {
    title: `Surface banner ${order}`,
    image_url: `https://ref.supabase.co/storage/v1/object/public/banners/${order}.webp`,
    is_active: true,
    sort_order: order,
    ...overrides,
  };
}

/**
 * Insert on a given connection.
 *
 * The harness is ONE Postgres connection, so a `db.query` issued from inside an
 * `as()`/`errorOf()` callback would queue behind the transaction that callback
 * is already inside and deadlock. Everything that runs inside a policy check
 * therefore inserts through the callback's `tx`.
 */
async function insertBannerOn(
  runner: { query: Db['query'] } | Tx,
  overrides: Record<string, unknown> = {}
): Promise<string> {
  const row = bannerRow(overrides);
  const columns = Object.keys(row);
  const { rows } = await runner.query<{ id: string }>(
    `insert into banners (${columns.join(', ')}) values (${columns
      .map((_, index) => `$${index + 1}`)
      .join(', ')}) returning id`,
    Object.values(row)
  );
  return rows[0]!.id;
}

function insertBanner(overrides: Record<string, unknown> = {}): Promise<string> {
  return insertBannerOn(db, overrides);
}

/**
 * An active retailer. `retailers.id` IS the profile id, which is exactly what the
 * storefront passes as `retailerId` — a banner scoped to a shop is scoped to its
 * account, not to a separate row.
 */
async function createRetailer(status = 'active'): Promise<string> {
  const fixture = await createRetailerFixture(db, { status });
  return fixture.id;
}

describe('0115 columns and defaults', () => {
  it('adds both artwork columns as NULL and the scope as an empty array', async () => {
    const id = await insertBanner({ title: 'Legacy shape' });
    const { rows } = await db.query<{
      image_url_android: string | null;
      image_url_pwa: string | null;
      target_retailer_ids: string[];
    }>('select image_url_android, image_url_pwa, target_retailer_ids from banners where id = $1', [id]);
    // The whole point of "no change for existing rows": artwork is optional and
    // the scope is empty, which the eligibility rule reads as "every shop".
    expect(rows[0]!.image_url_android).toBeNull();
    expect(rows[0]!.image_url_pwa).toBeNull();
    expect(rows[0]!.target_retailer_ids).toEqual([]);
  });

  it('stores a rooted reference and an http(s) reference', async () => {
    const id = await insertBanner({
      image_url_android: 'https://ref.supabase.co/storage/v1/object/public/banners/a.webp',
      image_url_pwa: '/banners/pwa.webp',
    });
    const { rows } = await db.query<{ image_url_pwa: string }>('select image_url_pwa from banners where id = $1', [id]);
    expect(rows[0]!.image_url_pwa).toBe('/banners/pwa.webp');
  });

  it('refuses artwork that is not a path or an http(s) URL', async () => {
    // A `javascript:` or `data:` URI stored as artwork would be rendered as an
    // image source; the CHECK is what keeps it out of the table.
    for (const bad of ['javascript:alert(1)', 'data:image/svg+xml;base64,AAAA', 'banners/a.webp']) {
      const message = await errorOf(db, 'service', (tx) => insertBannerOn(tx, { image_url_android: bad }));
      expect(message).toMatch(/banners_android_artwork_check/);
    }
  });

  it('indexes the scope for containment lookups', async () => {
    const { rows } = await db.query<{ indexname: string }>(
      `select indexname from pg_indexes where tablename = 'banners' and indexname = 'banners_target_retailer_ids_idx'`
    );
    expect(rows).toHaveLength(1);
  });
});

describe('0115 per-retailer scope', () => {
  it('keeps an unscoped banner visible to every retailer', async () => {
    const shopA = await createRetailer();
    const shopB = await createRetailer();
    const id = await insertBanner({ title: 'Everyone' });

    for (const who of [shopA, shopB]) {
      const { rows } = await as(db, who, (tx) =>
        tx.query<{ id: string }>('select id from banners where id = $1', [id])
      );
      expect(rows).toHaveLength(1);
    }
  });

  it('stores the array it is given, in order, with duplicates removed by the caller', async () => {
    const shopA = await createRetailer();
    const shopB = await createRetailer();
    const id = await insertBanner({ target_retailer_ids: [shopA, shopB] });
    const { rows } = await db.query<{ target_retailer_ids: string[] }>(
      'select target_retailer_ids from banners where id = $1',
      [id]
    );
    expect(rows[0]!.target_retailer_ids).toEqual([shopA, shopB]);
  });

  it('answers "is this banner scoped to me?" with array containment', async () => {
    const shopA = await createRetailer();
    const shopB = await createRetailer();
    const mine = await insertBanner({ target_retailer_ids: [shopA] });
    const theirs = await insertBanner({ target_retailer_ids: [shopB] });
    const everyone = await insertBanner({ title: 'All shops' });

    // The SAME predicate the storefront applies in SQL:
    // `target_retailer_ids.eq.{} or target_retailer_ids.cs.{me}`.
    const { rows } = await db.query<{ id: string }>(
      `select id from banners
        where target_retailer_ids = '{}'::uuid[] or target_retailer_ids @> $1::uuid[]
        order by sort_order`,
      [[shopA]]
    );
    const ids = rows.map((row) => row.id);
    expect(ids).toContain(mine);
    expect(ids).toContain(everyone);
    expect(ids).not.toContain(theirs);
  });
});

describe('0115 write boundary', () => {
  it('lets a super admin write a banner', async () => {
    const who = await createUser(db, 'super_admin');
    const message = await errorOf(db, who, (tx) =>
      tx.query(`insert into banners (title, image_url, is_active) values ('By super admin', 'https://x.test/a.webp', true)`)
    );
    expect(message).toBeNull();
  });

  it('lets an admin write a banner', async () => {
    const who = await createUser(db, 'admin');
    const message = await errorOf(db, who, (tx) =>
      tx.query(`insert into banners (title, image_url, is_active) values ('By admin', 'https://x.test/b.webp', true)`)
    );
    expect(message).toBeNull();
  });

  it('REFUSES a staff member, which 0001 allowed', async () => {
    // This is the gap 0115 closes: `banners_write` was `is_staff_or_above()`,
    // so any staff member could publish a storefront-wide banner with a raw
    // client even though the admin UI never offered the screen.
    const who = await createUser(db, 'staff');
    const message = await errorOf(db, who, (tx) =>
      tx.query(`insert into banners (title, image_url, is_active) values ('By staff', 'https://x.test/c.webp', true)`)
    );
    expect(message).toMatch(/row-level security|permission denied/i);
  });

  it('REFUSES a retailer and an anonymous caller', async () => {
    const shop = await createRetailer();
    for (const who of [shop, 'anon']) {
      const message = await errorOf(db, who, (tx) =>
        tx.query(`insert into banners (title, image_url, is_active) values ('Nope', 'https://x.test/d.webp', true)`)
      );
      expect(message).toMatch(/row-level security|permission denied/i);
    }
  });

  it('leaves reads alone: a retailer still sees an active banner', async () => {
    const shop = await createRetailer();
    const id = await insertBanner({ title: 'Readable' });
    const { rows } = await as(db, shop, (tx) =>
      tx.query<{ id: string }>('select id from banners where id = $1', [id])
    );
    expect(rows).toHaveLength(1);
  });

  it('keeps a draft hidden from the retailer', async () => {
    const shop = await createRetailer();
    const id = await insertBanner({ title: 'Draft', status: 'draft', is_active: true });
    const { rows } = await as(db, shop, (tx) =>
      tx.query<{ id: string }>('select id from banners where id = $1', [id])
    );
    expect(rows).toHaveLength(0);
  });
});
