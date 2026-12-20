/**
 * Database-backed rate limiting (Neon `business.consume_rate_limit`).
 *
 * WHY NOT AN IN-MEMORY COUNTER
 * ----------------------------
 * Vercel starts a new instance whenever it likes, and several run concurrently.
 * A `Map` in module scope therefore counts per instance, which is not a limit at
 * all for the traffic that matters (repeated stock adjustments, repeated invoice
 * attempts, credential stuffing against a sign-in endpoint). The counter lives in
 * PostgreSQL because PostgreSQL is already the one shared, transactional store —
 * no Redis, no second database, no extra provider.
 *
 * ATOMICITY
 *   `consume_rate_limit()` performs a single INSERT … ON CONFLICT DO UPDATE and
 *   returns the new hit count, so two concurrent callers cannot both read
 *   "limit - 1". The SQL function is defined in
 *   neon/migrations/0011_rate_limit.sql.
 *
 * BUCKET KEYS
 *   A bucket key is a primary-key column, so it is built here from HASHED
 *   trusted values (`rateLimitKey`) instead of raw strings. Callers pass the
 *   actor id, the action name and — only when genuinely needed — a hashed IP.
 *   Never pass a request body field, an email address or a token: a hash keeps
 *   the row from becoming a personal-data store, and the fixed prefixes make
 *   keys greppable in logs.
 *
 * FAILURE MODE
 *   If the limiter itself fails (database down, function missing), the caller
 *   sees a thrown `BusinessRuleError('rate_limited', …, 429)`. That is
 *   fail-CLOSED: an unavailable limiter must not silently allow unlimited
 *   writes. Read-only traffic does not call this function at all.
 */
import { createHash } from 'node:crypto';

import { BusinessRuleError, toDatabaseError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAt: string;
  currentHits: number;
}

export interface RateLimitOptions {
  /** Logical limit name, e.g. `inventory.adjust`. Must be a stable literal. */
  scope: string;
  /** Who/what is being limited: a verified actor id, or a hashed IP. */
  subject: string;
  /** Maximum allowed hits per window. */
  limit: number;
  /** Window length in seconds (1 … 86400). */
  windowSeconds: number;
}

/**
 * Builds a stable, non-reversible bucket key.
 *
 * `sha256(scope + ':' + subject)` truncated to 32 hex chars: long enough that two
 * subjects do not collide in practice, short enough for an index key, and it does
 * not store the subject itself. The scope is kept in clear text as a prefix so an
 * operator can see which limiter a row belongs to.
 */
export function rateLimitKey(scope: string, subject: string): string {
  const safeScope = scope.replace(/[^a-z0-9._-]/gi, '').slice(0, 40) || 'default';
  const digest = createHash('sha256').update(`${safeScope}:${subject}`, 'utf8').digest('hex');
  return `${safeScope}:${digest.slice(0, 32)}`;
}

/**
 * Takes one slot from the window and returns the verdict.
 *
 * This is the raw primitive: it does not throw on `allowed: false`, so a caller
 * can decide to degrade (e.g. queue the work) instead of failing the request.
 */
export async function consumeRateLimit(
  db: Queryable,
  options: RateLimitOptions
): Promise<RateLimitDecision> {
  const bucket = rateLimitKey(options.scope, options.subject);
  const limit = Math.trunc(options.limit);
  const windowSeconds = Math.trunc(options.windowSeconds);
  // Misconfiguration is refused instead of being silently clamped into a
  // different limit than the caller asked for: `limit: 0` must never mean
  // "one hit allowed".
  if (!Number.isFinite(limit) || limit < 1 || limit > 100_000) {
    throw new BusinessRuleError('invalid_rate_limit', 'The rate limit configuration is invalid.', 500);
  }
  if (!Number.isFinite(windowSeconds) || windowSeconds < 1 || windowSeconds > 86_400) {
    throw new BusinessRuleError('invalid_rate_limit', 'The rate limit configuration is invalid.', 500);
  }

  try {
    const [row] = await db.query<{
      allowed: boolean;
      remaining: number;
      resetAt: string;
      currentHits: number;
    }>(
      `select allowed, remaining::int as remaining,
              reset_at as "resetAt", current_hits::int as "currentHits"
         from business.consume_rate_limit($1, $2, $3)`,
      [bucket, limit, windowSeconds]
    );
    if (!row) throw new Error('consume_rate_limit returned no row');
    return row;
  } catch (error) {
    const dbError = toDatabaseError(error);
    // Redacted on purpose: the caller is told the limiter is unavailable, not
    // which function or schema failed.
    // `dbError.kind` is the SQLSTATE class only; it is safe for logs and carries
    // no parameters or row content.
    void dbError;
    throw new BusinessRuleError(
      'rate_limiter_unavailable',
      'This action is temporarily unavailable. Please try again in a moment.',
      429
    );
  }
}

/**
 * Enforces a limit, throwing 429 when the caller is over it.
 *
 * The returned `resetAt` is logged by the route so support can answer "when can I
 * try again" without exposing the bucket key.
 */
export async function enforceRateLimit(
  db: Queryable,
  options: RateLimitOptions
): Promise<RateLimitDecision> {
  const decision = await consumeRateLimit(db, options);
  if (!decision.allowed) {
    throw new BusinessRuleError(
      'rate_limited',
      'Too many attempts. Please wait a moment and try again.',
      429
    );
  }
  return decision;
}
