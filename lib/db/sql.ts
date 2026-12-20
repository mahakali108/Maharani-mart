/**
 * The only string manipulation allowed near SQL.
 *
 * RULE: a value never becomes SQL text. It is bound as `$n`. The functions here
 * exist for the two cases where a string does reach the statement — a LIKE
 * pattern (still bound) and an identifier chosen by the migration tool (checked
 * against a strict pattern) — and for nothing else.
 */

/**
 * Escapes LIKE metacharacters and wraps the term in `%…%`.
 *
 * WHY: a customer searching for `100%` or `a_b` should not turn the search into
 * a wildcard query, and `%` repeated thousands of times is a cheap way to make
 * PostgreSQL scan a table. The escaped pattern is still passed as a bind
 * parameter; this only fixes the SEMANTICS of the wildcards.
 */
export function likePattern(term: string, position: 'contains' | 'prefix' = 'contains'): string {
  const escaped = term.replace(/[\\%_]/g, (match) => `\\${match}`);
  return position === 'prefix' ? `${escaped}%` : `%${escaped}%`;
}

/** A bare identifier PostgreSQL will accept when quoted. */
const SAFE_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Asserts that a string is a safe, lowercase SQL identifier.
 *
 * Used by the schema/data migration tooling, where table and column names come
 * from a committed plan file. Throws instead of quoting an unexpected value:
 * a plan file is code, and a typo there must fail the run, not reach the server.
 */
export function assertIdentifier(value: string): string {
  if (!SAFE_IDENTIFIER.test(value)) {
    throw new Error(`Unsafe SQL identifier: ${JSON.stringify(value.slice(0, 64))}`);
  }
  return value;
}

/** Quotes an already-asserted identifier for interpolation into DDL/DML. */
export function quoteIdentifier(value: string): string {
  return `"${assertIdentifier(value)}"`;
}

/** Normalises a driver `numeric`/`bigint` (returned as string) to a number. */
export function toNumber(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** ISO timestamp for a driver value, or null. */
export function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Serialises a list for a `text[]`/`uuid[]` bind parameter.
 *
 * WHY THIS EXISTS
 *   The two drivers in play disagree about array binding: Neon's HTTP driver maps
 *   a JS array to a PostgreSQL array, while PGlite (used by the real-SQL test
 *   harness) stringifies it. Rather than depend on either behaviour, every list
 *   parameter is bound as ONE text value in PostgreSQL's own array literal format
 *   (`{a,b}`) and cast in SQL (`$1::text[]`). Escaping follows the PostgreSQL
 *   rules: backslash, quote and brace are escaped, and the whole element is
 *   double-quoted.
 *
 * The value is still a BIND PARAMETER — this function never becomes SQL text.
 */
export function pgArrayLiteral(values: readonly string[]): string {
  const elements = values.map((value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
  return `{${elements.join(',')}}`;
}
