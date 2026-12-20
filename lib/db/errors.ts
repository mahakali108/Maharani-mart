/**
 * Database error normalisation and redaction.
 *
 * WHY
 * ---
 * Raw driver errors reach three audiences with very different needs:
 *   - the customer, who must be told something true and actionable and must
 *     never see a table name, a connection string or another customer's data;
 *   - the operator reading logs, who needs the PostgreSQL SQLSTATE;
 *   - an attacker, who must learn nothing about schema or secrets.
 *
 * `toDatabaseError()` therefore keeps the SQLSTATE, a short stable `kind`, and a
 * generic `publicMessage`, and drops the driver's `detail`/`hint` (which often
 * contain ROW CONTENT — PostgreSQL echoes the conflicting key value in a
 * unique-violation detail) as well as the query parameters.
 */

export type DatabaseErrorKind =
  | 'unique_violation'
  | 'foreign_key_violation'
  | 'check_violation'
  | 'not_null_violation'
  | 'serialization_failure'
  | 'deadlock'
  | 'timeout'
  | 'insufficient_privilege'
  | 'authentication'
  | 'undefined_table'
  | 'undefined_column'
  | 'connection'
  | 'unknown';

const KIND_BY_SQLSTATE: Record<string, DatabaseErrorKind> = {
  '23505': 'unique_violation',
  '23503': 'foreign_key_violation',
  '23514': 'check_violation',
  '23502': 'not_null_violation',
  '40001': 'serialization_failure',
  '40P01': 'deadlock',
  '57014': 'timeout',
  '42501': 'insufficient_privilege',
  '28000': 'authentication',
  '28P01': 'authentication',
  '42P01': 'undefined_table',
  '42703': 'undefined_column',
  '08000': 'connection',
  '08003': 'connection',
  '08006': 'connection',
};

/** Kinds where retrying the same operation can legitimately succeed. */
const RETRYABLE = new Set<DatabaseErrorKind>(['serialization_failure', 'deadlock', 'connection']);

export class DatabaseError extends Error {
  /** PostgreSQL SQLSTATE, when the driver supplied one. */
  readonly code: string | null;
  readonly kind: DatabaseErrorKind;
  /** Safe to return to the browser. Contains no schema, value or parameter. */
  readonly publicMessage: string;
  readonly retryable: boolean;

  constructor(kind: DatabaseErrorKind, code: string | null, publicMessage: string) {
    super(`Database error [${kind}${code ? ` ${code}` : ''}]`);
    this.name = 'DatabaseError';
    this.kind = kind;
    this.code = code;
    this.publicMessage = publicMessage;
    this.retryable = RETRYABLE.has(kind);
  }
}

/**
 * Errors raised by repository business rules (not by PostgreSQL). Kept separate
 * so a route can map them to 400/409/403 without inspecting message text.
 */
export class BusinessRuleError extends Error {
  readonly code: string;
  readonly publicMessage: string;
  readonly status: number;

  constructor(code: string, publicMessage: string, status = 400) {
    super(`${code}: ${publicMessage}`);
    this.name = 'BusinessRuleError';
    this.code = code;
    this.publicMessage = publicMessage;
    this.status = status;
  }
}

const PUBLIC_MESSAGES: Record<DatabaseErrorKind, string> = {
  unique_violation: 'This record already exists.',
  foreign_key_violation: 'A related record is missing or still in use.',
  check_violation: 'The supplied values are not allowed.',
  not_null_violation: 'A required value is missing.',
  serialization_failure: 'The request conflicted with another change. Please retry.',
  deadlock: 'The request conflicted with another change. Please retry.',
  timeout: 'The database took too long to respond. Please retry.',
  insufficient_privilege: 'This operation is not permitted.',
  authentication: 'The database rejected the configured credentials.',
  undefined_table: 'A required part of the database is not available.',
  undefined_column: 'A required part of the database is not available.',
  connection: 'The database is temporarily unavailable. Please retry.',
  unknown: 'The request could not be completed.',
};

/** Reads a SQLSTATE from anything a driver throws, without trusting its shape. */
export function sqlStateOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const value = (error as { code?: unknown }).code;
  return typeof value === 'string' ? value : null;
}

/**
 * True when the failure is a PostgreSQL unique violation, whatever the driver
 * wrapped it in. Repositories use this instead of `instanceof DatabaseError`,
 * because a test (or a future driver change) may surface the raw pg error.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (error instanceof DatabaseError) return error.kind === 'unique_violation';
  return sqlStateOf(error) === '23505';
}

/** True for a timeout produced by our own AbortSignal rather than PostgreSQL. */
function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

/**
 * Converts any thrown value into a `DatabaseError`.
 *
 * Deliberately DISCARDS `message`, `detail`, `hint` and `where` from the driver:
 * `detail` on a unique violation contains the offending value (a phone number,
 * a GSTIN, an email), which must not be logged or returned. The original error
 * is attached as `cause` for a server-side stack trace but is never serialised
 * to a response.
 */
export function toDatabaseError(error: unknown): DatabaseError {
  if (error instanceof DatabaseError) return error;
  const code = sqlStateOf(error);
  if (isAbortError(error)) {
    return new DatabaseError('timeout', null, PUBLIC_MESSAGES.timeout);
  }
  const kind: DatabaseErrorKind = (code && KIND_BY_SQLSTATE[code]) || 'unknown';
  const wrapped = new DatabaseError(kind, code, PUBLIC_MESSAGES[kind]);
  // `cause` is for server logs only; Next.js never serialises it into a
  // response body for a route handler that returns `publicMessage`.
  Object.defineProperty(wrapped, 'cause', { value: error, enumerable: false });
  return wrapped;
}

/**
 * A log-safe one-line summary: kind + SQLSTATE + the error's FIRST line only.
 * Never includes parameters, connection strings or row data (the driver message
 * describes the statement, not the values).
 */
export function describeDatabaseErrorForLog(error: unknown): string {
  const dbError = toDatabaseError(error);
  const cause = (dbError as { cause?: unknown }).cause;
  let firstLine = '';
  if (cause instanceof Error) firstLine = cause.message.split('\n')[0]?.slice(0, 300) ?? '';
  return `${dbError.kind}${dbError.code ? ` (${dbError.code})` : ''}${firstLine ? `: ${firstLine}` : ''}`;
}

/** Minimum shape a route needs to build a safe JSON error response. */
export function databaseErrorResponse(error: unknown): { status: number; body: { error: string; code: string } } {
  if (error instanceof BusinessRuleError) {
    return { status: error.status, body: { error: error.publicMessage, code: error.code } };
  }
  const dbError = toDatabaseError(error);
  const status =
    dbError.kind === 'timeout' || dbError.kind === 'connection'
      ? 503
      : dbError.kind === 'authentication'
        ? 500
        : dbError.kind === 'insufficient_privilege'
          ? 403
          : dbError.kind === 'unique_violation'
            ? 409
            : 400;
  return { status, body: { error: dbError.publicMessage, code: dbError.kind } };
}
