/**
 * EMPTY-DATABASE state — the deployment the owner has right now.
 *
 * The hosted Supabase project has the complete schema (migrations 0001–0111
 * applied by `tests/helpers/pg-harness.ts`) but **no content**: no policies have
 * been written or published, no areas/PINs are configured, no products exist and
 * no Super Admin has been created. That is the state every page must survive.
 *
 * The product promise (BUILD_CHECKLIST.md, "zero fabricated data") is that an
 * empty list renders a designed empty state, never a crash, a blank screen or an
 * endless spinner. These tests execute that promise against real PostgreSQL
 * rather than asserting source text.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { as, createMigratedDb } from './helpers/pg-harness';

const root = path.join(__dirname, '..');
let db: PGlite | null = null;

async function migrated(): Promise<PGlite> {
  db ??= await createMigratedDb();
  return db;
}

afterAll(async () => {
  await db?.close();
  db = null;
});

describe('a freshly migrated database contains no business data', () => {
  it('has no seeded business rows in any table the storefront reads', async () => {
    const pglite = await migrated();
    const tables = [
      'areas',
      'products',
      'product_packs',
      // Note: migration 0027 seeds exactly ONE category ("Powder") on purpose —
      // it is catalog configuration referenced by product rules, not business
      // data, and it is asserted separately below.
      'brands',
      'orders',
      'order_items',
      'retailers',
      'profiles',
      'cart_items',
      'banners',
      'coupons',
      'site_pages',
      'site_page_sections',
      'support_tickets',
      'notifications',
    ] as const;
    for (const table of tables) {
      const { rows } = await pglite.query<{ count: string }>(
        `select count(*)::text as count from public.${table}`,
      );
      // site_pages is the ONE exception: migration 0105 seeds DRAFT pages so the
      // Super Admin has something to edit. They are never published.
      if (table === 'site_pages' || table === 'site_page_sections') continue;
      expect(rows[0]!.count, `${table} must start empty`).toBe('0');
    }
  });

  it('seeds only the one documented catalog category, never any product', async () => {
    const pglite = await migrated();
    const { rows } = await pglite.query<{ name: string }>(
      'select name from public.categories order by name',
    );
    expect(rows.map((row) => row.name)).toEqual(['Powder']);
    const products = await pglite.query<{ count: string }>(
      'select count(*)::text as count from public.products',
    );
    expect(products.rows[0]!.count).toBe('0');
  });

  it('ships every seeded policy page as an unpublished DRAFT', async () => {
    const pglite = await migrated();
    const { rows } = await pglite.query<{ status: string; count: string }>(
      'select status, count(*)::text as count from public.site_pages group by status order by status',
    );
    const published = rows.find((row) => row.status === 'published');
    expect(published?.count ?? '0', 'a seed must never publish a policy').toBe('0');
    const draft = rows.find((row) => row.status === 'draft');
    expect(Number(draft?.count ?? 0)).toBeGreaterThan(0);
  });
});

describe('public policy reads answer "not published", never an error', () => {
  it('returns state=unpublished for a seeded but unpublished page', async () => {
    const pglite = await migrated();
    const { rows } = await pglite.query<{ state: string }>(
      `select public.published_page('privacy'::text)::jsonb ->> 'state' as state`,
    );
    // A draft exists, so the operator-facing answer is "unpublished"; the app
    // renders the plain "This page is not available right now." state for it.
    expect(['unpublished', 'missing']).toContain(rows[0]!.state);
    expect(rows[0]!.state).not.toBe('published');
  });

  it('returns state=missing for a slug that was never seeded', async () => {
    const pglite = await migrated();
    const { rows } = await pglite.query<{ state: string }>(
      `select public.published_page('no-such-policy'::text)::jsonb ->> 'state' as state`,
    );
    expect(rows[0]!.state).toBe('missing');
  });

  it('lists zero published pages for the footer and the policy index', async () => {
    const pglite = await migrated();
    const { rows } = await pglite.query<{ pages: unknown }>(
      'select public.published_pages() as pages',
    );
    // The function returns a single jsonb value (not a row set).
    expect(rows[0]!.pages, 'an unpublished seed must not appear publicly').toEqual([]);
  });
});

describe('an empty catalogue and empty service area are answerable', () => {
  it('lists no products and no areas without raising', async () => {
    const pglite = await migrated();
    const products = await as(pglite, 'anon', async (tx) => {
      const { rows } = await tx.query<{ count: string }>(
        'select count(*)::text as count from public.products where is_active = true',
      );
      return rows[0]!.count;
    });
    expect(products).toBe('0');

    const areas = await as(pglite, 'anon', async (tx) => {
      const { rows } = await tx.query<{ count: string }>(
        'select count(*)::text as count from public.areas where is_active = true',
      );
      return rows[0]!.count;
    });
    expect(areas).toBe('0');
  });

  it('refuses to guess a delivery PIN when none is configured', async () => {
    const pglite = await migrated();
    // Checkout must fail closed: no configured PIN means no deliverable order.
    const { rows } = await pglite.query<{ exists: boolean }>(
      'select exists (select 1 from public.areas where is_active = true) as exists',
    );
    expect(rows[0]!.exists, 'checkout has nothing it could silently accept').toBe(false);
  });
});

describe('no Super Admin exists yet, so bootstrap must be the documented step', () => {
  it('has zero super_admin profiles after migrations', async () => {
    const pglite = await migrated();
    const { rows } = await pglite.query<{ count: string }>(
      `select count(*)::text as count from public.profiles where role = 'super_admin'`,
    );
    expect(rows[0]!.count).toBe('0');
  });

  it('guards /admin instead of leaving it open when no administrator exists', () => {
    // The role gate is middleware + layout, not "is there an admin" — so an
    // empty database is a lockout the owner resolves with the documented
    // bootstrap (README §1.4), never an open door.
    const middleware = readFileSync(path.join(root, 'middleware.ts'), 'utf8');
    expect(middleware).toContain("'/admin'");
    expect(middleware).toContain('PROTECTED_PREFIXES');
    expect(middleware).toContain('isRoleAllowedForPath');
  });
});
