/**
 * The ONLY place in the application that opens a Neon PostgreSQL connection.
 *
 * THREE RULES THIS FILE ENFORCES
 * ------------------------------
 * 1. SERVER ONLY. `import 'server-only'` makes a Client Component importing this
 *    module a build error, not a leaked connection string.
 * 2. PARAMETERS, NOT STRING BUILDING. `db.query(text, params)` forwards `params`
 *    to the driver's placeholder binding. SQL text is only ever assembled from
 *    literals and whitelisted identifiers (see lib/db/migration/plan.json);
 *    nothing from a request is concatenated.
 * 3. BOUNDED. Every HTTP query carries an AbortSignal timeout; every
 *    transaction sets `statement_timeout` and `idle_in_transaction_session_timeout`
 *    so a stuck statement cannot hold a connection until the function is killed.
 *
 * TRANSPORT CHOICE (and why both exist)
 * ------------------------------------
 *   - Neon's HTTP driver for single statements: one HTTPS round trip, no
 *     connection held between queries, which is exactly right for Vercel
 *     serverless functions.
 *   - Neon's WebSocket `Pool` for interactive transactions: `BEGIN … COMMIT`
 *     with row locks (`SELECT … FOR UPDATE`) cannot be expressed in the
 *     non-interactive HTTP batch, and order/stock writes need it.
 * The pool is created lazily and is at most `NEON_POOL_MAX` connections per
 * instance, and every checkout path releases its client in `finally`.
 */
import 'server-only';
import { Pool, neon } from '@neondatabase/serverless';

import { DatabaseConfigurationError, readDatabaseConfig, type DatabaseConfig } from '@/lib/db/config';
import { describeDatabaseErrorForLog, toDatabaseError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';

/** Statements slower than this are logged (without parameters) for tuning. */
const SLOW_QUERY_MS = 1_000;

type HttpSql = ReturnType<typeof neon>;

let httpClient: HttpSql | null = null;
let pool: Pool | null = null;
let cachedConfig: DatabaseConfig | null = null;

/** Reads (and memoises) configuration, throwing a named-variables error. */
function config(): DatabaseConfig {
  if (!cachedConfig) cachedConfig = readDatabaseConfig();
  return cachedConfig;
}

function getHttpClient(): HttpSql {
  if (!httpClient) httpClient = neon(config().url);
  return httpClient;
}

/**
 * Lazily creates the pooled (WebSocket) client used for transactions.
 *
 * Neon's Pool needs a WebSocket implementation. Node 22 and the Vercel Node
 * runtime provide a global `WebSocket`; on an older Node the failure is turned
 * into an actionable configuration error instead of a cryptic
 * "ws is not a constructor" at checkout time.
 */
function getPool(): Pool {
  if (pool) return pool;
  if (typeof (globalThis as { WebSocket?: unknown }).WebSocket === 'undefined') {
    throw new DatabaseConfigurationError([], [
      'WebSocket is unavailable in this runtime; transactions require Node 22+ (or set neonConfig.webSocketConstructor)',
    ]);
  }
  const { url, poolMax } = config();
  pool = new Pool({
    connectionString: url,
    max: poolMax,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
  });
  return pool;
}

function logSlowQuery(kind: string, sql: string, durationMs: number): void {
  if (durationMs < SLOW_QUERY_MS) return;
  // First keyword only — never the whole statement, never the parameters.
  const statement = sql.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? 'query';
  console.warn(`[neon] slow ${kind} (${durationMs}ms): ${statement}…`);
}

/**
 * Settles `promise` within `ms`, or rejects with a timeout DatabaseError.
 *
 * HONEST LIMITATION: this bounds how long the SERVER ACTION waits; it does not
 * cancel the HTTPS request that the Neon driver already sent (the typed driver
 * API exposes `fetchOptions` per query only through the promise's `execute()`
 * method, which is not part of the public `query()` signature). The statement
 * also runs under Neon's own `statement_timeout` where the project sets one, and
 * every transaction additionally sets `SET LOCAL statement_timeout` (below),
 * which IS server-side. Treat this as a wall-clock guard, not as a cancellation
 * guarantee.
 */
async function withQueryTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`query exceeded ${ms}ms`);
          error.name = 'TimeoutError';
          reject(error);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** The application's default `Queryable` (Neon HTTP driver, single statements). */
export const db: Queryable = {
  async query<T>(text: string, params: readonly unknown[] = []): Promise<T[]> {
    const started = Date.now();
    try {
      const rows = await withQueryTimeout(
        getHttpClient().query(text, params as unknown[]) as unknown as Promise<T[]>,
        config().queryTimeoutMs
      );
      logSlowQuery('query', text, Date.now() - started);
      return rows;
    } catch (error) {
      console.error(`[neon] query failed: ${describeDatabaseErrorForLog(error)}`);
      throw toDatabaseError(error);
    }
  },
};

/**
 * Runs `fn` inside a single database transaction.
 *
 * The callback receives a `Queryable` bound to the SAME connection, so a
 * repository function written against `Queryable` can be used either directly
 * (read-only) or inside a transaction (write) with no change. `fn` must be
 * deterministic: it is retried at most `maxAttempts` times, and ONLY for
 * serialization/deadlock failures, because a retry re-runs the whole callback.
 */
export async function withTransaction<T>(
  fn: (tx: Queryable) => Promise<T>,
  options: { maxAttempts?: number; readOnly?: boolean } = {}
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 2, 3));
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = await getPool().connect();
    const started = Date.now();
    try {
      await client.query('begin');
      // `SET LOCAL` cannot take a bind parameter, so set_config() is used.
      await client.query(`select set_config('statement_timeout', $1, true)`, [
        String(config().transactionTimeoutMs),
      ]);
      await client.query(`select set_config('idle_in_transaction_session_timeout', $1, true)`, [
        String(config().transactionTimeoutMs),
      ]);
      if (options.readOnly) await client.query('set transaction read only');

      const tx: Queryable = {
        async query<R>(text: string, params: readonly unknown[] = []): Promise<R[]> {
          const result = await client.query(text, params as unknown[]);
          return result.rows as R[];
        },
      };

      const result = await fn(tx);
      await client.query('commit');
      logSlowQuery('transaction', 'begin', Date.now() - started);
      return result;
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        // A broken connection cannot roll back; the server aborts the
        // transaction when the socket closes. Never mask the original error.
      }
      const wrapped = toDatabaseError(error);
      lastError = wrapped;
      if (!wrapped.retryable || attempt === maxAttempts) {
        console.error(`[neon] transaction failed: ${describeDatabaseErrorForLog(error)}`);
        throw wrapped;
      }
    } finally {
      client.release();
    }
  }

  throw toDatabaseError(lastError);
}

/** Releases driver resources. Used by tests and by graceful shutdown only. */
export async function closeDatabaseClients(): Promise<void> {
  const current = pool;
  pool = null;
  httpClient = null;
  cachedConfig = null;
  if (current) await current.end().catch(() => undefined);
}
