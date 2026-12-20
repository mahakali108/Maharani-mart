/**
 * The ONE interface every business-data access function in this repository
 * accepts.
 *
 * WHY AN INTERFACE INSTEAD OF THE RAW NEON DRIVER
 * ----------------------------------------------
 * The Neon serverless driver cannot be instantiated in a unit test without a
 * network connection, and the migration/verification utilities must be able to
 * run the SAME SQL against an ephemeral PostgreSQL. Every repository function
 * therefore takes a `Queryable`, and two implementations exist:
 *
 *   - `lib/db/client.ts`  → the real Neon HTTP driver / pooled transaction
 *                           client used by Vercel server code;
 *   - `tests/helpers/pglite-driver.ts` → PGlite (PostgreSQL 16 in WASM), so
 *                           the SQL, constraints, triggers and rollback
 *                           behaviour are EXECUTED in the test suite.
 *
 * This module deliberately has no imports, so it can be pulled into a Node
 * script, a Server Action or a test without dragging `server-only` along.
 */

/** A parameterised query function: `$1`/`$2` placeholders only, never text. */
export interface Queryable {
  /**
   * Runs one statement with positional parameters and returns the rows.
   *
   * Implementations MUST pass `params` to the driver separately (never
   * interpolate them into `text`). PostgreSQL infers parameter types from
   * context, so callers should cast where ambiguity is possible (`$1::uuid`).
   */
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<T[]>;
}

/** A UUID as PostgreSQL stores it (Supabase Auth user ids are UUIDs). */
export type Uuid = string;
