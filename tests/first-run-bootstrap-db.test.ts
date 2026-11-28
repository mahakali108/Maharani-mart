/**
 * FIRST-RUN PATH — "we have not filled any text yet".
 *
 * The owner's situation: complete schema, zero content, zero accounts. Before a
 * single policy page can be written or published someone has to become the first
 * Super Admin, and that must work from a cold start without any hand-written SQL
 * beyond the one documented allowlist row.
 *
 * Everything below is executed against real PostgreSQL 16 (PGlite), not asserted
 * from source text:
 *
 *   admins can write text  →  needs a Super Admin
 *   a Super Admin          →  needs the guarded bootstrap (0106)
 *   a page becomes visible →  needs publish_site_page() (0104)
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { as, createArea, createMigratedDb } from './helpers/pg-harness';

let db: PGlite;

const OWNER_EMAIL = 'owner@example.invalid';

beforeAll(async () => {
  db = await createMigratedDb();
});

afterAll(async () => {
  await db.close();
});

/**
 * A public signup, exactly as `handle_new_user()` receives one.
 *
 * `area_id` is required: registration must name a CURRENTLY CONFIGURED area, so
 * on a database with no areas configured the insert is refused with
 * `invalid_area`. That is the correct fail-closed behaviour — an account must
 * never be bound to a guessed district — and it is why the first-run checklist
 * configures an area before inviting retailers (README §1.4).
 */
async function createAuthUser(email: string, fullName: string): Promise<string> {
  const areaId = await createArea(db);
  // Distinct phone per account: the signup guard refuses a duplicate number.
  const phone = `+91${String(9_000_000_000 + Math.floor(Math.random() * 900_000_000))}`;
  const { rows } = await db.query<{ id: string }>(
    `insert into auth.users (email, phone, raw_user_meta_data, email_confirmed_at)
     values ($1, $2, jsonb_build_object('full_name', $3::text, 'area_id', $4::text, 'phone', $2::text), now())
     returning id`,
    [email, phone, fullName, areaId],
  );
  return rows[0]!.id;
}

async function profileRole(userId: string): Promise<string | null> {
  const { rows } = await db.query<{ role: string }>(
    'select role from public.profiles where id = $1',
    [userId],
  );
  return rows[0]?.role ?? null;
}

describe('cold start: a brand-new signup can never be an administrator', () => {
  it('creates an ordinary retailer profile on signup', async () => {
    const userId = await createAuthUser('not-an-admin@example.invalid', 'Curious Visitor');
    expect(await profileRole(userId)).toBe('retailer');
  });

  it('refuses a self-promotion through the API', async () => {
    const userId = await createAuthUser('promoter@example.invalid', 'Self Promoter');
    // An authenticated API caller trying to make themselves a Super Admin.
    // Whether the attempt raises or is silently filtered by RLS, the stored role
    // must be unchanged — that is the security property.
    await as(db, userId, async (tx) => {
      await tx.query("update public.profiles set role = 'super_admin' where id = $1", [userId]);
    }).catch(() => undefined);
    expect(await profileRole(userId)).toBe('retailer');
  });
});

describe('the documented bootstrap makes exactly one Super Admin, once', () => {
  it('refuses to run before the owner writes the allowlist row', async () => {
    // No allowlist row yet: the guarded function must refuse outright.
    const userId = await createAuthUser(OWNER_EMAIL, 'Shop Owner');
    await expect(db.query('select public.bootstrap_super_admin($1)', [userId])).rejects.toThrow();
    expect(await profileRole(userId)).not.toBe('super_admin');
  });

  it('promotes only the allowlisted account, and records the event', async () => {
    // The allowlist row is written by the database owner in SQL, exactly as
    // documented for 0106 / README §1.4.
    await db.query(
      `insert into public.super_admin_bootstrap_allowlist (email, full_name, phone, note)
       values ($1::text, 'Shop Owner', '9000000001', 'owner')`,
      [OWNER_EMAIL],
    );
    const { rows } = await db.query<{ id: string }>(
      'select id from public.profiles where id in (select id from auth.users where email = $1::text)',
      [OWNER_EMAIL],
    );
    const ownerId = rows[0]!.id;

    // A different account is not eligible, even though the allowlist row exists.
    const stranger = await createAuthUser('stranger@example.invalid', 'Stranger');
    await expect(db.query('select public.bootstrap_super_admin($1)', [stranger])).rejects.toThrow();
    expect(await profileRole(stranger)).not.toBe('super_admin');

    await db.query('select public.bootstrap_super_admin($1)', [ownerId]);
    expect(await profileRole(ownerId)).toBe('super_admin');

    const events = await db.query<{ count: string }>(
      'select count(*)::text as count from public.super_admin_bootstrap_events',
    );
    expect(events.rows[0]!.count).toBe('1');
  });

  it('is one-time: a second bootstrap call is refused', async () => {
    const another = await createAuthUser('second@example.invalid', 'Second Owner');
    await expect(db.query('select public.bootstrap_super_admin($1)', [another])).rejects.toThrow();
    const admins = await db.query<{ count: string }>(
      `select count(*)::text as count from public.profiles where role = 'super_admin'`,
    );
    expect(admins.rows[0]!.count).toBe('1');
  });

  it('is not reachable by any API role', async () => {
    for (const role of ['anon', 'authenticated', 'service'] as const) {
      await expect(
        as(db, role, async (tx) => {
          await tx.query('select public.bootstrap_super_admin(gen_random_uuid())');
        }),
      ).rejects.toThrow();
    }
  });
});

describe('an unpublished policy stays invisible until it is published', () => {
  it('answers "unpublished" — a designed state, not an error', async () => {
    const { rows } = await db.query<{ state: string }>(
      `select public.published_page('privacy')::jsonb ->> 'state' as state`,
    );
    expect(rows[0]!.state).toBe('unpublished');
  });

  it('becomes publicly readable after publish_site_page() by the Super Admin', async () => {
    const { rows } = await db.query<{ id: string }>(
      `select id from public.site_pages where slug = 'privacy'`,
    );
    const pageId = rows[0]!.id;
    const { rows: owner } = await db.query<{ id: string }>(
      `select id from public.profiles where role = 'super_admin'::user_role`,
    );

    // Publishing is an authenticated Super Admin action, not an owner-of-the-
    // database shortcut: run it as that account, exactly like the app does.
    await as(db, owner[0]!.id, async (tx) => {
      await tx.query('select public.publish_site_page($1)', [pageId]);
    });

    const published = await db.query<{ state: string; title: string }>(
      `select public.published_page('privacy')::jsonb ->> 'state' as state,
              public.published_page('privacy')::jsonb -> 'page' ->> 'title' as title`,
    );
    expect(published.rows[0]!.state).toBe('published');
    expect(published.rows[0]!.title?.length ?? 0).toBeGreaterThan(0);

    const listed = await db.query<{ pages: unknown }>('select public.published_pages() as pages');
    const pages = listed.rows[0]!.pages as Array<{ slug: string }>;
    expect(pages.map((page) => page.slug)).toContain('privacy');
  });

  it('keeps every other policy a draft, so publishing is per-document', async () => {
    const { rows } = await db.query<{ status: string; count: string }>(
      'select status, count(*)::text as count from public.site_pages group by status order by status',
    );
    const published = Number(rows.find((row) => row.status === 'published')?.count ?? 0);
    const drafts = Number(rows.find((row) => row.status === 'draft')?.count ?? 0);
    expect(published).toBe(1);
    expect(drafts).toBeGreaterThan(0);
  });
});

describe('the application ships no hardcoded substitute for missing content', () => {
  it('renders published content only — /about and /contact are managed pages', () => {
    const root = path.join(__dirname, '..');
    for (const page of ['app/about/page.tsx', 'app/contact/page.tsx']) {
      const source = readFileSync(path.join(root, page), 'utf8');
      expect(source, page).toContain('ManagedPublicPage');
      // No inline policy/contact copy may stand in for the database.
      expect(source, page).not.toMatch(/Proprietor|Grievance Officer|GSTIN/);
    }
  });
});
