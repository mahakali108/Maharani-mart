import { readFileSync } from 'node:fs';

import { beforeAll, describe, expect, it } from 'vitest';

import { as, createMigratedDb, createUser, errorOf, type Db } from './helpers/pg-harness';

/**
 * Executable contract for migration 0116.
 *
 * The table is closed to anon/authenticated. Only super_admin may create and
 * publish releases; the public projections expose safe columns only and are
 * reachable by the server (service_role), never directly by API roles.
 */
let db: Db;
let superAdminId: string;
let adminId: string;

beforeAll(async () => {
  db = await createMigratedDb();
  superAdminId = await createUser(db, 'super_admin', 'Release Owner');
  adminId = await createUser(db, 'admin', 'Ordinary Admin');
}, 180_000);

const insertSql = `
  insert into public.app_releases (
    version_name, version_code, release_title, release_notes,
    min_supported_version_code, min_supported_version_name, update_mode,
    storage_bucket, storage_path, file_name, file_size_bytes,
    sha256_checksum, signing_certificate_sha256, uploaded_by
  ) values ($1, $2, $3, '', 1, '1.0.0', $4, 'app-releases', $5, $6, 1024, $7, $8, $9)
  returning id`;

async function insertRelease(
  actor: string,
  options: {
    code: number;
    name?: string;
    mode?: string;
    certificate?: string | null;
    sha?: string;
  },
): Promise<string> {
  return as(db, actor, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(insertSql, [
      options.name ?? `1.0.${options.code}`,
      options.code,
      `Release ${options.code}`,
      options.mode ?? 'optional',
      `android/${options.code}.apk`,
      `maha-bazar-${options.code}.apk`,
      options.sha ?? String(options.code).repeat(64).slice(0, 64),
      options.certificate === undefined ? 'a'.repeat(64) : options.certificate,
      actor,
    ]);
    return rows[0]!.id;
  });
}

describe('0116 app distribution', () => {
  it('creates a private release bucket and keeps the table closed to API roles', async () => {
    const buckets = await db.query<{ id: string; public: boolean }>(
      `select id, public from storage.buckets where id = 'app-releases'`,
    );
    expect(buckets.rows).toEqual([{ id: 'app-releases', public: false }]);

    const anonRead = await errorOf(db, 'anon', (tx) => tx.query(`select * from public.app_releases`));
    expect(anonRead).not.toBeNull();
    const authenticatedRows = await as(db, 'authenticated', (tx) =>
      tx.query(`select * from public.app_releases`),
    );
    expect(authenticatedRows.rows).toEqual([]);
  });

  it('exposes public projections only to service_role, never anon/authenticated', async () => {
    const rows = await db.query<{ fn: string; anon: boolean; authn: boolean }>(
      `select p.oid::regprocedure::text as fn,
              has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') as authn
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname in ('current_app_release', 'app_release_history')
        order by 1`,
    );
    expect(rows.rows).toHaveLength(2);
    for (const row of rows.rows) {
      expect(row.anon, row.fn).toBe(false);
      expect(row.authn, row.fn).toBe(false);
    }
  });

  it('lets only super_admin create a release and enforces monotonic version codes', async () => {
    const denied = await errorOf(db, adminId, (tx) =>
      tx.query(insertSql, [
        '9.9.9',
        999,
        'Rogue',
        'optional',
        'android/999.apk',
        'rogue.apk',
        'b'.repeat(64),
        'a'.repeat(64),
        adminId,
      ]),
    );
    expect(denied).not.toBeNull();

    const first = await insertRelease(superAdminId, { code: 2, name: '1.0.1' });
    expect(first).toBeTruthy();
    const duplicate = await errorOf(db, superAdminId, (tx) =>
      tx.query(insertSql, [
        '1.0.2',
        3,
        'Out of order',
        'optional',
        'android/3.apk',
        'three.apk',
        'c'.repeat(64),
        'a'.repeat(64),
        superAdminId,
      ]).then(() => tx.query(insertSql, [
        '1.0.1-again',
        2,
        'Duplicate',
        'optional',
        'android/2b.apk',
        'two-b.apk',
        'd'.repeat(64),
        'a'.repeat(64),
        superAdminId,
      ])),
    );
    expect(duplicate).not.toBeNull();
  });

  it('publishes atomically, exposes only safe columns, rolls back, and disables', async () => {
    const v2 = await insertRelease(superAdminId, { code: 4, name: '1.1.0', mode: 'recommended' });
    const v3 = await insertRelease(superAdminId, { code: 5, name: '1.2.0', mode: 'mandatory' });

    await as(db, superAdminId, (tx) => tx.query(`select public.publish_app_release($1, 'go live')`, [v2]));
    await as(db, superAdminId, (tx) => tx.query(`select public.publish_app_release($1, 'newer')`, [v3]));

    const current = await as(db, 'service', (tx) =>
      tx.query<Record<string, unknown>>(`select * from public.current_app_release()`),
    );
    expect(current.rows).toHaveLength(1);
    expect(current.rows[0]).toMatchObject({
      id: v3,
      version_code: 5,
      version_name: '1.2.0',
      update_mode: 'mandatory',
      download_path: '/download/apk',
      signing_certificate_sha256: 'a'.repeat(64),
    });
    expect(Object.keys(current.rows[0]!)).not.toContain('storage_path');
    expect(Object.keys(current.rows[0]!)).not.toContain('storage_bucket');

    // Rollback points the stable channel at the older release without deleting
    // the newer one, and never rewrites history.
    await as(db, superAdminId, (tx) => tx.query(`select public.rollback_app_release($1, 'bad release')`, [v2]));
    const rolledBack = await as(db, 'service', (tx) =>
      tx.query<{ version_code: number }>(`select version_code from public.current_app_release()`),
    );
    expect(rolledBack.rows[0]!.version_code).toBe(4);

    const history = await as(db, 'service', (tx) =>
      tx.query<{ version_code: number; is_current: boolean }>(`select * from public.app_release_history(10)`),
    );
    expect(history.rows.map((row) => row.version_code)).toEqual([5, 4]);
    expect(history.rows.find((row) => row.version_code === 4)!.is_current).toBe(true);

    // Disabling the current release removes it from the public projection.
    await as(db, superAdminId, (tx) => tx.query(`select public.disable_app_release($1, 'pause')`, [v2]));
    const afterDisable = await as(db, 'service', (tx) =>
      tx.query<{ version_code: number }>(`select version_code from public.current_app_release()`),
    );
    expect(afterDisable.rows.map((row) => row.version_code)).toEqual([5]);
  });

  it('refuses to publish an artifact without a signing certificate and records audit events', async () => {
    const noCert = await insertRelease(superAdminId, { code: 6, name: '1.3.0', certificate: null });
    const denied = await errorOf(db, superAdminId, (tx) =>
      tx.query(`select public.publish_app_release($1)`, [noCert]),
    );
    expect(denied).toContain('certificate');

    const events = await as(db, superAdminId, (tx) =>
      tx.query<{ action: string }>(`select action from public.app_release_events order by id`),
    );
    expect(events.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['release.uploaded', 'release.published', 'release.rollback', 'release.disabled']),
    );

    const immutable = await errorOf(db, superAdminId, (tx) =>
      tx.query(`delete from public.app_release_events`),
    );
    expect(immutable).not.toBeNull();
  });

  it('makes the APK-derived version and certificate immutable for storage releases', async () => {
    const release = await insertRelease(superAdminId, { code: 8, name: '1.5.0' });
    const rename = await errorOf(db, superAdminId, (tx) =>
      tx.query(`update public.app_releases set version_name = '9.9.9' where id = $1`, [release]),
    );
    expect(rename).toContain('immutable');
    const recertify = await errorOf(db, superAdminId, (tx) =>
      tx.query(`update public.app_releases set signing_certificate_sha256 = $2 where id = $1`, [
        release,
        'b'.repeat(64),
      ]),
    );
    expect(recertify).toContain('immutable');
  });

  it('replays idempotently after releases exist', async () => {
    const sql = readFileSync('supabase/migrations/0116_app_distribution.sql', 'utf8');
    await db.exec(sql);
    const count = await db.query<{ n: number }>(`select count(*)::int as n from public.app_releases`);
    expect(count.rows[0]!.n).toBeGreaterThan(0);
  });

  it('does not let an admin publish or change the release lifecycle', async () => {
    const release = await insertRelease(superAdminId, { code: 9, name: '1.6.0' });
    const denied = await errorOf(db, adminId, (tx) =>
      tx.query(`select public.publish_app_release($1)`, [release]),
    );
    expect(denied).toContain('Super Admin');
  });

  it('rejects publishing or enabling a release with a different signing certificate', async () => {
    const approved = await insertRelease(superAdminId, { code: 10, name: '2.0.0', certificate: 'a'.repeat(64) });
    await as(db, superAdminId, (tx) => tx.query(`select public.publish_app_release($1)`, [approved]));

    const rogue = await insertRelease(superAdminId, { code: 11, name: '2.1.0', certificate: 'b'.repeat(64) });
    const publishError = await errorOf(db, superAdminId, (tx) =>
      tx.query(`select public.publish_app_release($1)`, [rogue]),
    );
    expect(publishError).toContain('approved signing certificate');

    // Re-enabling a previously published row with a different identity is
    // blocked by the same database invariant, not only by the UI.
    const direct = await errorOf(db, superAdminId, (tx) =>
      tx.query(`update public.app_releases set status = 'published' where id = $1`, [rogue]),
    );
    expect(direct).toContain('approved signing certificate');

    // The certificate of the already-published row itself cannot be swapped.
    const recertify = await errorOf(db, superAdminId, (tx) =>
      tx.query(`update public.app_releases set signing_certificate_sha256 = $2 where id = $1`, [
        approved,
        'b'.repeat(64),
      ]),
    );
    expect(recertify).toContain('immutable');
  });

  it('forces a pre-existing public app-releases bucket to private with the required limits', async () => {
    const pre = await createMigratedDb({ lastMigration: '0115_banner_surface_targeting.sql' });
    await pre.query(
      `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
       values ('app-releases', 'app-releases', true, 1, array['text/plain'])`,
    );
    const sql = readFileSync('supabase/migrations/0116_app_distribution.sql', 'utf8');
    await pre.exec(sql);
    const { rows } = await pre.query<{
      public: boolean;
      file_size_limit: number;
      allowed_mime_types: string[];
    }>(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'app-releases'`);
    expect(rows).toEqual([
      {
        public: false,
        file_size_limit: 157286400,
        allowed_mime_types: ['application/vnd.android.package-archive', 'application/octet-stream'],
      },
    ]);
    await pre.close();
  }, 180_000);

  it('rolls the module back cleanly after the data has been exported', async () => {
    const sql = readFileSync('supabase/rollbacks/0116_app_distribution.down.sql', 'utf8');
    await db.exec(sql);
    const tables = await db.query<{ releases: string | null; uploads: string | null; events: string | null }>(
      `select to_regclass('public.app_releases')::text as releases,
              to_regclass('public.app_release_uploads')::text as uploads,
              to_regclass('public.app_release_events')::text as events`,
    );
    expect(tables.rows[0]).toEqual({ releases: null, uploads: null, events: null });
    const bucket = await db.query(`select id from storage.buckets where id = 'app-releases'`);
    expect(bucket.rows).toEqual([]);
  });
});
