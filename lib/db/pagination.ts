/**
 * Bounded, validated pagination for every list query on the Neon side.
 *
 * WHY NOT `limit`/`offset` FROM THE QUERY STRING
 * ---------------------------------------------
 * An unbounded `select *` on `orders` or `stock_movements` is the classic way a
 * serverless function dies: the row count grows with the business, and the
 * function's memory/time budget does not. So:
 *   - `limit` is clamped to [1, MAX_PAGE_SIZE] (default 25, never unset);
 *   - the cursor is a KEYSET cursor (the sort key of the last row), not an
 *     offset, so page 2 does not shift when a row is inserted between pages;
 *   - a malformed/mutated cursor is refused instead of being forwarded to SQL.
 */

export const MAX_PAGE_SIZE = 100;
export const DEFAULT_PAGE_SIZE = 25;

/** The sort key of the last row in a keyset-paginated list. */
export interface PageCursor {
  /** ISO timestamp of the row's `created_at`/`placed_at` (the sort column). */
  at: string;
  /** UUID tiebreaker, because timestamps are not unique. */
  id: string;
}

export function clampLimit(value: unknown, fallback: number = DEFAULT_PAGE_SIZE): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(Math.floor(parsed), MAX_PAGE_SIZE);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Encodes a cursor as opaque base64url. Base64 only obfuscates; never trust it. */
export function encodeCursor(cursor: PageCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/**
 * Decodes and validates a cursor. `null` means "first page" and is returned for
 * an absent, malformed, or tampered cursor — the caller must NOT throw, because
 * a stale bookmark should not 500 the page; it simply restarts at page 1.
 *
 * The UUID syntax check matters: the decoded id is later bound as a parameter,
 * but validating here keeps a garbage value out of the query entirely.
 */
export function decodeCursor(value: string | null | undefined): PageCursor | null {
  if (!value || typeof value !== 'string' || value.length > 512) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { at, id } = parsed as { at?: unknown; id?: unknown };
  if (typeof at !== 'string' || typeof id !== 'string') return null;
  if (Number.isNaN(Date.parse(at))) return null;
  if (!UUID_PATTERN.test(id)) return null;
  return { at, id };
}

/** Builds the next cursor from the last row of a page, or null on a short page. */
export function nextCursor<T extends { id?: string }>(
  rows: readonly T[],
  atOf: (row: T) => string | Date | null | undefined
): string | null {
  if (rows.length === 0) return null;
  const last = rows[rows.length - 1]!;
  const at = atOf(last);
  if (!at || !last.id) return null;
  const iso = at instanceof Date ? at.toISOString() : new Date(at).toISOString();
  return encodeCursor({ at: iso, id: last.id });
}
