/**
 * Migration coexistence: PR #147's 0116 (app distribution) + this PR's
 * 0117 (Super Admin system usage) must apply cleanly in sequence.
 *
 * PR #147's app-distribution migration is now part of the repository as
 * supabase/migrations/0116_app_distribution.sql. This PR originally used
 * 0116 too; it was renumbered to 0117 to avoid the collision. This test
 * applies the committed 0116 file followed by this repo's 0117 on top of
 * the baseline through 0115, and asserts both object sets coexist.
 *
 * The test uses the checked-in migration, never a remote branch ref, so it
 * is deterministic in local, CI, and shallow-clone environments.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createMigratedDb, type Db } from './helpers/pg-harness';

const APP_DISTRIBUTION_MIGRATION = path.join(
  __dirname,
  '..',
  'supabase',
  'migrations',
  '0116_app_distribution.sql',
);

function readAppDistributionMigration(): string {
  if (!existsSync(APP_DISTRIBUTION_MIGRATION)) {
    throw new Error(`Committed migration is missing: ${APP_DISTRIBUTION_MIGRATION}`);
  }
  return readFileSync(APP_DISTRIBUTION_MIGRATION, 'utf8');
}

describe('migration coexistence: committed 0116 app distribution + 0117 system usage', () => {
  it('applies 0116 app-distribution then 0117 system-usage without conflict', async () => {
    const appDistributionSql = readAppDistributionMigration();
    const db: Db = await createMigratedDb({ lastMigration: '0115_banner_surface_targeting.sql' });
    try {
      // Apply the committed app-distribution migration 0116.
      await db.exec(appDistributionSql);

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

      // App-distribution objects exist.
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

      // System-usage objects exist.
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
