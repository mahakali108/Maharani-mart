/**
 * Database readiness, for `/api/health` and for operator diagnostics.
 *
 * WHY A SEPARATE HEALTH MODULE
 * ----------------------------
 * A health endpoint that returns `{ ok: true }` without touching the database
 * is worse than no endpoint: it reports "healthy" while every order fails. This
 * check (a) opens a real connection, (b) proves the business schema is present
 * and (c) reports whether the expected migrations have been applied. It returns
 * no credentials, no host and no data — only booleans, a version string and a
 * migration count.
 */
import 'server-only';

import { describeDatabaseErrorForLog, toDatabaseError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';

export interface DatabaseHealth {
  ok: boolean;
  latencyMs: number;
  /** PostgreSQL server version, e.g. `16.4`. Null when the check failed. */
  serverVersion: string | null;
  /** True when `business.schema_migrations` exists (schema has been applied). */
  schemaPresent: boolean;
  /** Number of applied Neon migrations, when the table exists. */
  migrationsApplied: number | null;
  /** Safe, non-secret failure description. Never includes a connection string. */
  error: string | null;
}

interface VersionRow {
  version: string;
}

interface CountRow {
  count: string;
}

/**
 * Runs the readiness probe against `db`.
 *
 * `db` is injected so the probe is tested against PGlite (proving the SQL) as
 * well as against the real driver in production.
 */
export async function checkDatabaseHealth(db: Queryable): Promise<DatabaseHealth> {
  const started = Date.now();
  const base: DatabaseHealth = {
    ok: false,
    latencyMs: 0,
    serverVersion: null,
    schemaPresent: false,
    migrationsApplied: null,
    error: null,
  };

  try {
    const versionRows = await db.query<VersionRow>(`select current_setting('server_version') as version`);
    base.serverVersion = versionRows[0]?.version ?? null;

    const schemaRows = await db.query<{ present: boolean }>(
      `select to_regclass('business.schema_migrations') is not null as present`
    );
    base.schemaPresent = schemaRows[0]?.present === true;

    if (base.schemaPresent) {
      const rows = await db.query<CountRow>(`select count(*)::text as count from business.schema_migrations`);
      base.migrationsApplied = Number.parseInt(rows[0]?.count ?? '0', 10);
    }

    base.ok = base.schemaPresent;
    if (!base.schemaPresent) base.error = 'business schema is not installed (run scripts/neon/schema.mjs)';
    return { ...base, latencyMs: Date.now() - started };
  } catch (error) {
    const wrapped = toDatabaseError(error);
    console.error(`[neon] health check failed: ${describeDatabaseErrorForLog(error)}`);
    return { ...base, latencyMs: Date.now() - started, error: wrapped.publicMessage };
  }
}
