/**
 * Database readiness probe, executed against PGlite.
 *
 * A health endpoint that cannot report "the business schema is missing" is worse
 * than none, so both states are tested: a migrated database and an empty one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';

import { checkDatabaseHealth } from '@/lib/db/health';
import { asQueryable, createBusinessDb, neonMigrationFiles } from './helpers/neon-harness';
import type { BusinessDb } from './helpers/neon-harness';

let migrated: BusinessDb;
let empty: PGlite;

beforeAll(async () => {
  migrated = await createBusinessDb();
  empty = new PGlite({ extensions: { uuid_ossp } });
}, 120_000);

afterAll(async () => {
  await migrated?.close();
  await empty?.close();
});

describe('checkDatabaseHealth', () => {
  it('reports the schema as present on a migrated database', async () => {
    const health = await checkDatabaseHealth(migrated);
    expect(health.ok).toBe(true);
    expect(health.schemaPresent).toBe(true);
    expect(health.error).toBeNull();
    expect(health.serverVersion).toMatch(/^\d+/);
    expect(health.migrationsApplied).toBe(neonMigrationFiles().length);
    expect(health.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('fails closed on a database without the business schema', async () => {
    const health = await checkDatabaseHealth(asQueryable(empty));
    expect(health.ok).toBe(false);
    expect(health.schemaPresent).toBe(false);
    expect(health.migrationsApplied).toBeNull();
    expect(health.error).toMatch(/business schema/);
  });

  it('never leaks a connection string or credential in the failure description', async () => {
    const failing = {
      query: async () => {
        throw Object.assign(new Error('password authentication failed for user "app"'), { code: '28P01' });
      },
    };
    const health = await checkDatabaseHealth(failing);
    expect(health.ok).toBe(false);
    expect(health.error).toBeTruthy();
    expect(health.error).not.toMatch(/postgres(ql)?:\/\//);
    expect(health.error).not.toContain('app');
  });
});
