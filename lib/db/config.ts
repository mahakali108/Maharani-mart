/**
 * Neon PostgreSQL connection configuration.
 *
 * ARCHITECTURE (non-negotiable, see docs/neon/NEON_ARCHITECTURE.md)
 * -----------------------------------------------------------------
 *   Supabase → authentication and user identity ONLY.
 *   Neon     → ALL business/application data.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The previous codebase read `process.env.NEXT_PUBLIC_SUPABASE_URL!` inline and
 * let the library throw an opaque error from inside the middleware. The same
 * mistake with a database URL is worse: a missing variable would fail at the
 * first business query (possibly mid-checkout, after stock was reserved), and a
 * `NEXT_PUBLIC_DATABASE_URL` would ship the credential to every browser.
 *
 * So configuration is validated HERE, once, as data:
 *   - the variable NAMES are returned in errors, never a value or a URL;
 *   - a `NEXT_PUBLIC_*` database/secret variable is treated as a hard
 *     configuration error, because that name prefix means "compiled into the
 *     client bundle";
 *   - production targeting requires an explicit acknowledgement, so the data
 *     migration utility cannot touch production by accident.
 *
 * This module is pure (no `server-only`, no driver import) so the guard rails
 * themselves are unit-tested.
 */

/** Names of the server-side variables the Neon runtime reads. */
export const NEON_ENV_KEYS = ['DATABASE_URL', 'DATABASE_URL_UNPOOLED'] as const;
export type NeonEnvKey = (typeof NEON_ENV_KEYS)[number];

/**
 * Variable-name prefixes that would leak a database credential to the browser.
 * `NEXT_PUBLIC_` values are inlined into client JavaScript at build time.
 */
const FORBIDDEN_PUBLIC_PATTERN = /^NEXT_PUBLIC_.*(DATABASE|NEON|POSTGRES|PG|SECRET|SERVICE_ROLE)/i;

export interface DatabaseConfig {
  /** Pooled connection string used at request time (Neon `-pooler` host). */
  url: string;
  /** Direct (unpooled) connection string, used by migrations ONLY. */
  unpooledUrl: string | null;
  /** Statement timeout applied to a single HTTP query. */
  queryTimeoutMs: number;
  /** Statement timeout applied inside a transaction. */
  transactionTimeoutMs: number;
  /** Maximum pooled connections held by one serverless instance. */
  poolMax: number;
  /** True when the URL string's host looks like a Neon production endpoint. */
  looksLikeProduction: boolean;
  /** Value of MAHA_DB_ENV, when the deployment declares one. */
  declaredEnvironment: string | null;
}

/**
 * A configuration failure that names the missing/invalid variables.
 *
 * Callers render this as a 503 "setup required" page (see
 * `lib/supabase/configuration-required.ts` for the equivalent Supabase path)
 * rather than a 500 with a stack trace, and it never carries a secret.
 */
export class DatabaseConfigurationError extends Error {
  readonly missing: string[];
  readonly invalid: string[];

  constructor(missing: string[], invalid: string[] = []) {
    const parts: string[] = [];
    if (missing.length) parts.push(`missing ${missing.join(', ')}`);
    if (invalid.length) parts.push(`invalid ${invalid.join(', ')}`);
    super(`Neon PostgreSQL is not configured: ${parts.join('; ') || 'unknown configuration error'}.`);
    this.name = 'DatabaseConfigurationError';
    this.missing = missing;
    this.invalid = invalid;
  }
}

function trimmed(value: string | undefined | null): string | null {
  const v = value?.trim();
  return v ? v : null;
}

function parsePositiveInt(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

/**
 * Rejects anything that is not a `postgres://` / `postgresql://` URL.
 * Returns a reason (never echoing the value) instead of the parsed URL.
 */
function urlProblem(value: string): string | null {
  if (!/^postgres(ql)?:\/\//i.test(value)) return 'must be a postgres:// or postgresql:// URL';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return 'must be a valid URL';
  }
  if (!parsed.hostname) return 'must include a host';
  if (!parsed.pathname || parsed.pathname === '/') return 'must include a database name';
  // Neon requires TLS. `sslmode=disable` is the one setting that would send the
  // password in clear text over the network; never allow it in this project.
  const sslmode = parsed.searchParams.get('sslmode');
  if (sslmode && ['disable', 'allow', 'prefer'].includes(sslmode.toLowerCase())) {
    return 'must require TLS (sslmode=require/verify-full); sslmode=disable/prefer is refused';
  }
  if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
    // Allowed for a local PostgreSQL used by a developer, but never in a
    // Vercel deployment where it cannot resolve to anything useful.
    return null;
  }
  return null;
}

/** Host of a connection string, for logs (`null` when unparseable). */
export function databaseHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/**
 * A host that is a Neon *production* branch endpoint. Heuristic and documented
 * as such: it is used only to require an explicit `--allow-production` flag in
 * tooling, never to decide authorization.
 */
export function looksLikeProductionHost(url: string): boolean {
  const host = databaseHost(url);
  if (!host) return false;
  // Neon format: ep-<name>-<id>[-pooler].<region>.aws.neon.tech
  if (!host.endsWith('.neon.tech')) return false;
  // A branch whose name carries an obvious non-production marker is treated as
  // safe; everything else requires the explicit flag.
  return !/(dev|test|stage|staging|preview|sandbox|ephemeral)/i.test(host);
}

/**
 * Parses and validates the environment into a `DatabaseConfig`.
 *
 * Throws `DatabaseConfigurationError` naming the offending VARIABLES only. No
 * value, host, user or password is ever included in the message.
 */
export function readDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  // A public database variable is a leaked credential, not a typo: refuse to
  // continue at all rather than silently ignoring it.
  const publicLeaks = Object.keys(env)
    .filter((key) => FORBIDDEN_PUBLIC_PATTERN.test(key) && trimmed(env[key]))
    .sort();
  if (publicLeaks.length > 0) {
    throw new DatabaseConfigurationError([], [
      `${publicLeaks.join(', ')} (database credentials must NEVER use the NEXT_PUBLIC_ prefix)`,
    ]);
  }

  const missing: string[] = [];
  const invalid: string[] = [];

  const url = trimmed(env.DATABASE_URL);
  if (!url) missing.push('DATABASE_URL');
  else {
    const problem = urlProblem(url);
    if (problem) invalid.push(`DATABASE_URL (${problem})`);
  }

  const unpooled = trimmed(env.DATABASE_URL_UNPOOLED);
  if (unpooled) {
    const problem = urlProblem(unpooled);
    if (problem) invalid.push(`DATABASE_URL_UNPOOLED (${problem})`);
  }

  if (missing.length > 0 || invalid.length > 0) {
    throw new DatabaseConfigurationError(missing, invalid);
  }

  return {
    url: url as string,
    unpooledUrl: unpooled,
    queryTimeoutMs: parsePositiveInt(env.NEON_QUERY_TIMEOUT_MS, 8_000, 60_000),
    transactionTimeoutMs: parsePositiveInt(env.NEON_TRANSACTION_TIMEOUT_MS, 15_000, 120_000),
    poolMax: parsePositiveInt(env.NEON_POOL_MAX, 5, 20),
    looksLikeProduction: looksLikeProductionHost(url as string),
    declaredEnvironment: trimmed(env.MAHA_DB_ENV),
  };
}

/** Names (never values) of the required variables that are absent or blank. */
export function missingDatabaseEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  return NEON_ENV_KEYS.filter((key) => key === 'DATABASE_URL' && !trimmed(env[key]));
}

/** True when a `DATABASE_URL` is present and well-formed. */
export function hasDatabaseEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    readDatabaseConfig(env);
    return true;
  } catch {
    return false;
  }
}

/**
 * Refuses to point tooling at a database it was not explicitly told to touch.
 *
 * Used by the schema-migration and data-migration CLIs. `--allow-production`
 * must be passed by a human; there is no environment variable that silently
 * grants it, because that variable could ship in a deployment.
 */
export function assertSafeDatabaseTarget(
  config: { url: string; looksLikeProduction: boolean },
  options: { allowProduction?: boolean } = {}
): void {
  if (config.looksLikeProduction && !options.allowProduction) {
    throw new DatabaseConfigurationError([], [
      'refusing to run against what looks like a production Neon branch; pass --allow-production explicitly',
    ]);
  }
}
