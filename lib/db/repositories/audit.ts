/**
 * Audit log writes (Neon `business.audit_logs`).
 *
 * APPEND-ONLY AT THE DATABASE LEVEL: triggers reject UPDATE and DELETE from any
 * caller, including this one. So the only operation here is append plus bounded
 * reads — there is deliberately no "fix the audit row" function.
 *
 * `old_data`/`new_data` are JSON SNAPSHOTS. Callers must pass only the fields
 * that changed and must NEVER include a password, token, OTP, card number or full
 * payment credential. `redactAuditPayload()` enforces that for known-dangerous
 * field names instead of trusting every future caller to remember.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import { clampLimit, decodeCursor, nextCursor } from '@/lib/db/pagination';
import type { Queryable } from '@/lib/db/types';

export const AUDIT_ACTIONS = [
  'insert',
  'update',
  'delete',
  'login',
  'logout',
  'role_change',
  'migration',
  'export',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  tableName: string;
  recordId?: string | null;
  action: AuditAction;
  changedBy?: string | null;
  oldData?: Record<string, unknown> | null;
  newData?: Record<string, unknown> | null;
}

const SENSITIVE_FIELD = /(pass(word|wd)?|secret|token|otp|api_?key|card|cvv|pin|salt|hash|authorization|cookie)/i;

/**
 * Recursively replaces sensitive values with `[redacted]`.
 *
 * Depth-bounded (8) so a hostile/cyclic payload cannot hang the request; arrays
 * are mapped, objects are walked, primitives pass through.
 */
export function redactAuditPayload(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (Array.isArray(value)) return value.map((entry) => redactAuditPayload(entry, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_FIELD.test(key) ? '[redacted]' : redactAuditPayload(inner, depth + 1);
    }
    return out;
  }
  return value;
}

/** Appends one audit row. Safe to call inside the business transaction. */
export async function appendAuditLog(db: Queryable, entry: AuditEntry): Promise<{ id: string }> {
  if (!AUDIT_ACTIONS.includes(entry.action)) {
    throw new BusinessRuleError('invalid_audit_action', 'That audit action is not recognised.');
  }
  if (!/^[a-z_][a-z0-9_.]{0,63}$/.test(entry.tableName)) {
    throw new BusinessRuleError('invalid_audit_table', 'That audit table name is not recognised.');
  }

  const [row] = await db.query<{ id: string }>(
    `insert into business.audit_logs
       (table_name, record_id, action, changed_by, old_data, new_data)
     values ($1, $2::uuid, $3, $4::uuid, $5::jsonb, $6::jsonb)
     returning id`,
    [
      entry.tableName,
      entry.recordId ?? null,
      entry.action,
      entry.changedBy ?? null,
      entry.oldData ? JSON.stringify(redactAuditPayload(entry.oldData)) : null,
      entry.newData ? JSON.stringify(redactAuditPayload(entry.newData)) : null,
    ]
  );
  return { id: row!.id };
}

export interface AuditLogRow {
  id: string;
  tableName: string;
  recordId: string | null;
  action: AuditAction;
  changedBy: string | null;
  createdAt: string;
}

/** Bounded, keyset-paginated audit read for the Super Admin console. */
export async function listAuditLogs(
  db: Queryable,
  options: { limit?: number; cursor?: string | null; tableName?: string | null } = {}
): Promise<{ rows: AuditLogRow[]; nextCursor: string | null }> {
  const limit = clampLimit(options.limit, 50);
  const cursor = decodeCursor(options.cursor);
  const rows = await db.query<{
    id: string;
    table_name: string;
    record_id: string | null;
    action: AuditAction;
    changed_by: string | null;
    created_at: Date | string;
  }>(
    `select id, table_name, record_id, action, changed_by, created_at
       from business.audit_logs
      where ($1::text is null or table_name = $1)
        and ($2::timestamptz is null or (created_at, id) < ($2::timestamptz, $3::uuid))
      order by created_at desc, id desc
      limit $4`,
    [options.tableName ?? null, cursor?.at ?? null, cursor?.id ?? null, limit]
  );
  return {
    rows: rows.map((row) => ({
      id: row.id,
      tableName: row.table_name,
      recordId: row.record_id,
      action: row.action,
      changedBy: row.changed_by,
      createdAt: new Date(row.created_at).toISOString(),
    })),
    nextCursor: nextCursor(rows, (row) => row.created_at),
  };
}
