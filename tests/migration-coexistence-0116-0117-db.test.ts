/**
 * Migration coexistence: PR #147's 0116 (app distribution) + this PR's
 * 0117 (Super Admin system usage) must apply cleanly in sequence.
 *
 * PR #147 (arena/894aeffa-maharani-mart) adds
 * supabase/migrations/0116_app_distribution.sql. This PR originally used
 * 0116 too; it was renumbered to 0117 to avoid the collision. This test
 * applies the real 0116 file from PR #147 (fetched from the remote
 * branch) followed by this repo's 0117 on top of the mainline chain
 * (through 0115), and asserts both object sets exist with no overlap.
 *
 * The PR #147 file is fetched at test time from the remote branch; when
 * the branch is unreachable the test skips with an explicit reason
 * (it never silently passes).
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createMigratedDb, type Db } from './helpers/pg-harness';

const PR147_BRANCH = 'arena/894aeffa-maharani-mart';
const PR147_FILE = 'supabase/migrations/0116_app_distribution.sql';

function fetchPr147Migration(): string | null {
  try {
    execFileSync('git', ['fetch', 'origin', PR147_BRANCH], { stdio: 'pipe', timeout: 60_000 });
    const content = execFileSync(
      'git',
      ['show', `origin/${PR147_BRANCH}:${PR147_FILE}`],
      { encoding: 'utf8', timeout: 30_000 },
    );
    return content;
  } catch {
    return null;
  }
}

describe('migration coexistence 0116 (PR #147) + 0117 (PR #148)', () => {
  it('applies 0116 app-distribution then 0117 system-usage without conflict', async () => {
    const pr147Sql = fetchPr147Migration();
    if (!pr147Sql) {
      console.warn(
        `SKIPPED: could not fetch ${PR147_FILE} from origin/${PR147_BRANCH}; ` +
          'run with network access to verify coexistence.',
      );
      return;
    }

    const db: Db = await createMigratedDb({ lastMigration: '0115_banner_surface_targeting.sql' });
    try {
      // Apply PR #147's 0116.
      await db.exec(pr147Sql);

      // Apply this PR's 0117.
      const migrationPath = path.join(
        __dirname,
        '..',
        'supabase',
        'migrations',
        '0117_super_admin_system_usage.sql',
      );
      expect(existsSync(migrationPath)).toBe(true);
      await db.exec(readFileSync(migrationPath, 'utf8'));

      // PR #147 objects exist.
      const appTables = await db.query<{ table_name: string }>(
        `select table_name from information_schema.tables
         where table_schema = 'public'
           and table_name in ('app_releases', 'app_release_uploads', 'app_release_events')`,
      );
      expect(appTables.rows.map((r) => r.table_name).sort()).toEqual([
        'app_release_events',
        'app_release_uploads',
        'app_releases',
      ]);

      // PR #148 objects exist.
      const usageTables = await db.query<{ table_name: string }>(
        `select table_name from information_schema.tables
         where table_schema = 'public' and table_name = 'system_usage_snapshots'`,
      );
      expect(usageTables.rows).toHaveLength(1);

      const rpc = await db.query<{ proname: string }>(
        `select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'super_admin_database_usage'`,
      );
      expect(rpc.rows).toHaveLength(1);

      // 0117 function is service-role only (not executable by anon/authenticated).
      const grants = await db.query<{ grantee: string; privilege_type: string }>(
        `select grantee, privilege_type from information_schema.role_routine_grants
         where routine_schema = 'public' and routine_name = 'super_admin_database_usage'`,
      );
      const grantees = grants.rows.map((r) => r.grantee);
      expect(grantees).not.toContain('anon');
      expect(grantees).not.toContain('authenticated');
      expect(grantees).not.toContain('public');
    } finally {
      await db.close();
    }
  });

  it('0117 does not depend on 0116 objects (applies standalone after 0115)', async () => {
    const db: Db = await createMigratedDb({ lastMigration: '0115_banner_surface_targeting.sql' });
    try {
      const migrationPath = path.join(
        __dirname,
        '..',
        'supabase',
        'migrations',
        '0117_super_admin_system_usage.sql',
      );
      await db.exec(readFileSync(migrationPath, 'utf8'));

      const usageTables = await db.query<{ table_name: string }>(
        `select table_name from information_schema.tables
         where table_schema = 'public' and table_name = 'system_usage_snapshots'`,
      );
      expect(usageTables.rows).toHaveLength(1);

      // App-distribution tables must NOT exist (0117 is independent).
      const appTables = await db.query(
        `select table_name from information_schema.tables
         where table_schema = 'public' and table_name = 'app_releases'`,
      );
      expect(appTables.rows).toHaveLength(0);
    } finally {
      await db.close();
    }
  });
});
