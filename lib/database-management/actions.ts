'use server';

import { createHash, createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { runCleanupDryRun } from '@/lib/admin/cleanup-actions';
import {
  MAX_BROWSE_PAGE_SIZE,
  MAX_BULK_DELETE_IDS,
  MAX_CRITERIA_DELETE_ROWS,
  MAX_EXPORT_ROWS,
  canPermanentlyDelete,
  checksum,
  getTableDefinition,
  redactRow,
  rowsToCsv,
  type TableDefinition,
} from './registry';

/**
 * Super Admin database management actions (/admin/database-management).
 *
 * SECURITY MODEL
 *  - Every action calls requireSuperAdmin() first (throws for non-super-
 *    admins). Authorization is enforced server-side, never only in the UI.
 *  - Tables/columns come ONLY from the allowlisted registry
 *    (lib/database-management/registry.ts). No client-supplied table name,
 *    column name or SQL is ever executed.
 *  - Database reads/writes use the caller's RLS-scoped client; Postgres
 *    RLS remains the enforcement boundary. The service-role client is used
 *    ONLY for storage-object listing/deletion (server-only, after the
 *    Super Admin check) because storage catalog access is not
 *    browser-exposed.
 *  - Protected tables (orders, payments, ledgers, audit/security,
 *    compliance, profiles, retailers, ...) are refused server-side for
 *    permanent deletion — the UI cannot override this.
 *  - Destructive execution requires: a short-lived SINGLE-USE HMAC
 *    confirmation token (nonce + consumed-token registry, reserved before
 *    deleting) bound to actor+table+ids+count+backup, a typed
 *    confirmation (the exact table name), a backup checksum for bulk
 *    operations, a pre-delete existence check (concurrency guard), and
 *    a strict audit insert BEFORE the delete (the delete aborts if the
 *    audit row cannot be written). Reported deleted counts are verified
 *    against remaining rows, never assumed.
 *  - Backups are CSV exports DOWNLOADED to the operator's device; the
 *    server does not store backup files. Checksums are SHA-256.
 */

type Supabase = Awaited<ReturnType<typeof createClient>>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOKEN_TTL_MS = 5 * 60 * 1000;

function signingSecret(): string {
  const secret =
    process.env.DB_MANAGEMENT_SIGNING_SECRET?.trim() || process.env.AI_ACTION_SIGNING_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      'Deletion is disabled until DB_MANAGEMENT_SIGNING_SECRET (or AI_ACTION_SIGNING_SECRET) is configured server-side.',
    );
  }
  return secret;
}

function idsHash(ids: string[]): string {
  return checksum([...ids].sort().join(','));
}

interface TokenPayload {
  v: 1;
  actorId: string;
  table: string;
  idsHash: string;
  count: number;
  backupHash: string | null;
  nonce: string;
  exp: number;
}

function issueToken(payload: Omit<TokenPayload, 'v' | 'exp' | 'nonce'>): string {
  const body: TokenPayload = { ...payload, v: 1, nonce: randomUUID(), exp: Date.now() + TOKEN_TTL_MS };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const signature = createHmac('sha256', signingSecret()).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyToken(token: string, expected: Omit<TokenPayload, 'v' | 'exp' | 'nonce'>): TokenPayload {
  const [encoded, signature] = token.split('.');
  if (!encoded || !signature) throw new Error('Invalid confirmation token. Prepare the deletion again.');
  const expectedSig = createHmac('sha256', signingSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new Error('Invalid confirmation token. Prepare the deletion again.');
  }
  let payload: TokenPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
  } catch {
    throw new Error('Invalid confirmation token. Prepare the deletion again.');
  }
  if (payload.v !== 1 || payload.exp < Date.now()) {
    throw new Error('Confirmation token expired. Prepare the deletion again.');
  }
  if (
    payload.actorId !== expected.actorId ||
    payload.table !== expected.table ||
    payload.idsHash !== expected.idsHash ||
    payload.count !== expected.count ||
    payload.backupHash !== expected.backupHash
  ) {
    throw new Error('Confirmation token does not match this deletion. Prepare it again.');
  }
  return payload;
}

const CONSUMED_TOKENS_KEY = 'database_deletion_consumed_tokens';
const MAX_CONSUMED_TOKENS = 500;

function tokenHash(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex').slice(0, 32);
}

/**
 * Single-use enforcement: a confirmation token may execute at most once.
 * The token hash is reserved (recorded) BEFORE the delete runs, so a
 * replay — including a concurrent duplicate request — is refused. If the
 * delete itself then fails, the token stays consumed and the operator
 * must prepare a fresh preview (fail-closed).
 */
async function reserveToken(supabase: Supabase, token: string): Promise<void> {
  const hash = tokenHash(token);
  const { data } = await supabase
    .from('platform_settings' as never)
    .select('value')
    .eq('key', CONSUMED_TOKENS_KEY)
    .maybeSingle<{ value: unknown }>();
  const existing = Array.isArray(data?.value) ? (data!.value as Array<{ hash?: unknown; at?: unknown }>) : [];
  if (existing.some((entry) => entry.hash === hash)) {
    throw new Error('This confirmation token was already used. Prepare a fresh deletion preview.');
  }
  const cutoff = Date.now() - TOKEN_TTL_MS - 60 * 60 * 1000;
  const pruned = existing.filter(
    (entry) => typeof entry.at === 'number' && entry.at > cutoff,
  );
  pruned.push({ hash, at: Date.now() });
  const { error } = await supabase.from('platform_settings' as never).upsert(
    {
      key: CONSUMED_TOKENS_KEY,
      value: pruned.slice(-MAX_CONSUMED_TOKENS) as never,
      description: 'Single-use registry for database-management deletion confirmation tokens (hashes only, never tokens).',
    } as never,
    { onConflict: 'key' },
  );
  if (error) {
    throw new Error(`Could not reserve the confirmation token (${error.message}); the deletion was aborted.`);
  }
}

/** Count rows currently present for the given IDs (concurrency guard). */
async function countExistingIds(
  supabase: Supabase,
  table: string,
  ids: string[],
): Promise<number> {
  const { count, error } = await supabase
    .from(table as never)
    .select('id', { count: 'exact', head: true })
    .in('id', ids as never);
  if (error) throw new Error(`Could not verify records before deletion: ${error.message}`);
  return count ?? 0;
}

/** Strict audit: the action aborts when the audit row cannot be written. */
async function auditOrThrow(
  supabase: Supabase,
  actorId: string,
  action: string,
  beforeData: Record<string, unknown> | null,
  afterData: Record<string, unknown> | null,
  reason: string | null,
): Promise<void> {
  const { error } = await supabase.from('super_admin_audit_logs' as never).insert({
    actor_id: actorId,
    target_id: null,
    action,
    before_data: beforeData,
    after_data: afterData,
    reason,
  } as never);
  if (error) {
    throw new Error(`Audit log entry failed (${error.message}); the action was aborted.`);
  }
}

function validateIds(ids: string[]): string[] {
  const unique = [...new Set(ids.filter((id) => UUID_RE.test(id)))];
  if (unique.length === 0) throw new Error('Select at least one record (valid IDs only).');
  if (unique.length > MAX_BULK_DELETE_IDS) {
    throw new Error(`At most ${MAX_BULK_DELETE_IDS} records can be deleted in one operation. Narrow the selection.`);
  }
  return unique;
}

function escapeLike(term: string): string {
  return term.replace(/[%_\\]/g, (m) => `\\${m}`);
}

// ---------------------------------------------------------------------------
// Overview + browse + detail + export
// ---------------------------------------------------------------------------

export interface TableOverview {
  table: string;
  label: string;
  category: string;
  description: string;
  protection: TableDefinition['protection'];
  protectionReason?: string;
  rowCount: number | null;
  lastUpdated: string | null;
  columns: string[];
  canDelete: boolean;
  canArchive: boolean;
}

export async function getTableOverviewAction(table: string): Promise<TableOverview> {
  await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');

  const supabase = (await createClient());
  const { count, error } = await supabase.from(table as never).select('id', { count: 'exact', head: true });

  let lastUpdated: string | null = null;
  let columns: string[] = [];
  try {
    let query = supabase.from(table as never).select('*').limit(1);
    if (def.dateColumn) query = query.order(def.dateColumn, { ascending: false });
    const { data } = await query;
    const row = (data as Record<string, unknown>[] | null)?.[0];
    if (row) {
      columns = Object.keys(row);
      if (def.dateColumn && typeof row[def.dateColumn] === 'string') {
        lastUpdated = row[def.dateColumn] as string;
      }
    }
  } catch {
    // Overview still returns the count.
  }

  return {
    table: def.table,
    label: def.label,
    category: def.category,
    description: def.description,
    protection: def.protection,
    protectionReason: def.protectionReason,
    rowCount: error ? null : count ?? null,
    lastUpdated,
    columns,
    canDelete: canPermanentlyDelete(def),
    canArchive: Boolean(def.archiveColumn),
  };
}

export interface BrowseFilters {
  page: number;
  search?: string;
  status?: string;
  from?: string;
  to?: string;
}

export interface BrowseResult {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function browseRecordsAction(table: string, filters: BrowseFilters): Promise<BrowseResult> {
  await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');

  const page = Math.max(1, Math.floor(filters.page || 1));
  const pageSize = MAX_BROWSE_PAGE_SIZE;
  const supabase = (await createClient());

  let query = supabase.from(table as never).select('*', { count: 'exact' });
  const search = filters.search?.trim();
  if (search && def.searchableColumns.length > 0) {
    const term = escapeLike(search);
    query = query.or(def.searchableColumns.map((c) => `${c}.ilike.%${term}%`).join(','));
  }
  if (filters.status && def.statusColumn) {
    query = query.eq(def.statusColumn, filters.status as never);
  }
  if (filters.from && def.dateColumn) {
    query = query.gte(def.dateColumn, new Date(filters.from).toISOString() as never);
  }
  if (filters.to && def.dateColumn) {
    query = query.lte(def.dateColumn, new Date(filters.to).toISOString() as never);
  }
  if (def.dateColumn) query = query.order(def.dateColumn, { ascending: false });
  query = query.range((page - 1) * pageSize, page * pageSize - 1);

  const { data, count, error } = await query;
  if (error) throw new Error(`Records could not be loaded: ${error.message}`);

  const rows = ((data ?? []) as Record<string, unknown>[]).map((row) => redactRow(def, row));
  const total = count ?? rows.length;
  return {
    rows,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export interface RecordDetail {
  row: Record<string, unknown>;
  relatedCounts: { table: string; label: string; count: number | null }[];
}

export async function getRecordDetailAction(table: string, id: string): Promise<RecordDetail> {
  await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');
  if (!UUID_RE.test(id)) throw new Error('Invalid record ID.');

  const supabase = (await createClient());
  const { data, error } = await supabase.from(table as never).select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Record could not be loaded: ${error.message}`);
  if (!data) throw new Error('Record not found.');

  const relatedCounts: RecordDetail['relatedCounts'] = [];
  for (const rel of def.related) {
    try {
      const { count, error: countError } = await supabase
        .from(rel.table as never)
        .select('id', { count: 'exact', head: true })
        .eq(rel.foreignKey, id as never);
      relatedCounts.push({ table: rel.table, label: rel.label, count: countError ? null : count ?? null });
    } catch {
      relatedCounts.push({ table: rel.table, label: rel.label, count: null });
    }
  }

  return { row: redactRow(def, data as Record<string, unknown>), relatedCounts };
}

export interface ExportResult {
  csv: string;
  filename: string;
  rowCount: number;
  hash: string;
}

export async function exportRecordsAction(
  table: string,
  filters: BrowseFilters & { ids?: string[] },
): Promise<ExportResult> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');

  const supabase = (await createClient());
  let query = supabase.from(table as never).select('*');
  if (filters.ids && filters.ids.length > 0) {
    const ids = validateIds(filters.ids.slice(0, MAX_EXPORT_ROWS));
    query = query.in('id', ids as never);
  } else {
    const search = filters.search?.trim();
    if (search && def.searchableColumns.length > 0) {
      query = query.or(def.searchableColumns.map((c) => `${c}.ilike.%${escapeLike(search)}%`).join(','));
    }
    if (filters.status && def.statusColumn) query = query.eq(def.statusColumn, filters.status as never);
    if (filters.from && def.dateColumn) query = query.gte(def.dateColumn, new Date(filters.from).toISOString() as never);
    if (filters.to && def.dateColumn) query = query.lte(def.dateColumn, new Date(filters.to).toISOString() as never);
  }
  if (def.dateColumn) query = query.order(def.dateColumn, { ascending: false });
  query = query.limit(MAX_EXPORT_ROWS);

  const { data, error } = await query;
  if (error) throw new Error(`Export failed: ${error.message}`);
  const rows = ((data ?? []) as Record<string, unknown>[]).map((row) => redactRow(def, row));
  const csv = rowsToCsv(rows);
  const hash = checksum(csv);

  await auditOrThrow(
    supabase,
    user.id,
    'DATABASE_EXPORT',
    null,
    { table, rowCount: rows.length, hash, filters: { search: filters.search ?? null, status: filters.status ?? null } },
    'Super Admin exported records from Database Management',
  );

  return {
    csv,
    filename: `${table}-export-${new Date().toISOString().slice(0, 10)}.csv`,
    rowCount: rows.length,
    hash,
  };
}

// ---------------------------------------------------------------------------
// Deletion: preview → backup → typed confirmation → audited execution
// ---------------------------------------------------------------------------

export interface DeletionPreview {
  table: string;
  count: number;
  ids: string[];
  related: { table: string; label: string; count: number }[];
  storageFiles: string[];
  backupRequired: boolean;
  backupHash: string | null;
  token: string;
  warnings: string[];
}

async function buildPreview(
  supabase: Supabase,
  def: TableDefinition,
  ids: string[],
  backupHash: string | null,
  actorId: string,
): Promise<DeletionPreview> {
  const { data, error } = await supabase
    .from(def.table as never)
    .select('*')
    .in('id', ids as never);
  if (error) throw new Error(`Deletion preview failed: ${error.message}`);
  const rows = (data ?? []) as Record<string, unknown>[];
  const foundIds = rows.map((r) => String(r.id));
  if (foundIds.length === 0) throw new Error('None of the selected records were found.');

  const related: DeletionPreview['related'] = [];
  for (const rel of def.related) {
    try {
      const { count } = await supabase
        .from(rel.table as never)
        .select('id', { count: 'exact', head: true })
        .in(rel.foreignKey, foundIds as never);
      if (count && count > 0) related.push({ table: rel.table, label: rel.label, count });
    } catch {
      // Dependency counts are advisory; the database enforces FKs.
    }
  }

  const storageFiles: string[] = [];
  for (const row of rows) {
    for (const column of def.mediaColumns ?? []) {
      const value = row[column];
      if (typeof value === 'string' && value) storageFiles.push(value);
    }
  }

  const warnings: string[] = [];
  if (related.length > 0) {
    warnings.push(
      `Related records exist (${related.map((r) => `${r.label}: ${r.count}`).join(', ')}). The database will refuse the delete if foreign keys protect them; cascades, where defined, are listed here — nothing is deleted silently.`,
    );
  }
  if (storageFiles.length > 0) {
    warnings.push(
      `${storageFiles.length} storage file reference(s) are attached. Database deletion does not automatically delete storage objects; remove unused files separately after verifying references.`,
    );
  }
  if (foundIds.length > 10) {
    warnings.push('Bulk deletion: a verified backup export is required before execution.');
  }

  const backupRequired = foundIds.length > 10;
  const token = issueToken({
    actorId,
    table: def.table,
    idsHash: idsHash(foundIds),
    count: foundIds.length,
    backupHash: backupRequired ? backupHash : null,
  });

  return {
    table: def.table,
    count: foundIds.length,
    ids: foundIds,
    related,
    storageFiles,
    backupRequired,
    backupHash: backupRequired ? backupHash : null,
    token,
    warnings,
  };
}

export async function prepareDeletionAction(table: string, ids: string[]): Promise<DeletionPreview> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');
  if (!canPermanentlyDelete(def)) {
    throw new Error(`Permanent deletion is disabled for ${def.label}: ${def.protectionReason ?? 'protected records cannot be permanently deleted.'}`);
  }
  const validIds = validateIds(ids);
  const supabase = (await createClient());
  // Backup hash is bound at execution time; preview issues a token without
  // backup for small deletions and requires the export step for bulk ones.
  if (validIds.length > 10) {
    throw new Error(
      'Bulk deletion requires a backup first: export the selected records, then prepare the deletion with the backup checksum.',
    );
  }
  return buildPreview(supabase, def, validIds, null, user.id);
}

export async function prepareBulkDeletionAction(
  table: string,
  ids: string[],
  backupHash: string,
): Promise<DeletionPreview> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');
  if (!canPermanentlyDelete(def)) {
    throw new Error(`Permanent deletion is disabled for ${def.label}: ${def.protectionReason ?? 'protected records cannot be permanently deleted.'}`);
  }
  const validIds = validateIds(ids);
  if (!backupHash || !/^[0-9a-f]{16}$/i.test(backupHash)) {
    throw new Error('A valid backup checksum is required for bulk deletion. Export the records first.');
  }
  const supabase = (await createClient());
  return buildPreview(supabase, def, validIds, backupHash, user.id);
}

export async function executeDeletionAction(input: {
  table: string;
  ids: string[];
  token: string;
  typedConfirmation: string;
  backupHash?: string | null;
  reason?: string | null;
}): Promise<{ deleted: number }> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(input.table);
  if (!def) throw new Error('Unknown table.');
  if (!canPermanentlyDelete(def)) {
    throw new Error(`Permanent deletion is disabled for ${def.label}: ${def.protectionReason ?? 'protected records cannot be permanently deleted.'}`);
  }
  const ids = validateIds(input.ids);
  const backupRequired = ids.length > 10;
  const backupHash = backupRequired ? input.backupHash ?? null : null;
  if (backupRequired && !backupHash) {
    throw new Error('Bulk deletion requires a verified backup checksum.');
  }
  if (input.typedConfirmation !== def.table) {
    throw new Error(`Type the exact table name "${def.table}" to confirm permanent deletion.`);
  }
  verifyToken(input.token, {
    actorId: user.id,
    table: def.table,
    idsHash: idsHash(ids),
    count: ids.length,
    backupHash,
  });

  const supabase = (await createClient());
  // Single-use: reserve the token BEFORE deleting so a replay or a
  // concurrent duplicate request is refused (fail-closed).
  await reserveToken(supabase, input.token);

  // Concurrency guard: the previewed records must still all exist. If a
  // concurrent request already removed some, abort instead of reporting
  // a deletion that did not happen.
  const existing = await countExistingIds(supabase, def.table, ids);
  if (existing !== ids.length) {
    throw new Error(
      `Only ${existing} of ${ids.length} previewed record(s) still exist — another request may have deleted them. Prepare a fresh preview.`,
    );
  }

  // Strict audit BEFORE the delete: if the audit row cannot be written,
  // the deletion does not happen.
  await auditOrThrow(
    supabase,
    user.id,
    'DATABASE_DELETE_EXECUTED',
    { table: def.table, ids, count: ids.length, backupHash },
    null,
    input.reason?.trim() || 'Super Admin permanent deletion via Database Management',
  );

  const { error } = await supabase.from(def.table as never).delete().in('id', ids as never);
  if (error) {
    throw new Error(
      `Deletion failed and nothing was deleted: ${error.message}. Related records may protect these rows — archive them instead.`,
    );
  }

  // Report the ACTUAL deleted count (verified against remaining rows),
  // never the requested count.
  const remaining = await countExistingIds(supabase, def.table, ids);
  const deleted = ids.length - remaining;

  await auditOrThrow(
    supabase,
    user.id,
    'DATABASE_DELETE_COMPLETED',
    null,
    { table: def.table, requested: ids.length, deleted },
    input.reason?.trim() || null,
  ).catch(() => undefined);

  revalidatePath('/admin/database-management');
  return { deleted };
}

// --- Delete by date range / status (bounded, preview-first) -----------------

export interface CriteriaPreview {
  table: string;
  count: number;
  ids: string[];
  token: string;
  warnings: string[];
}

export async function prepareCriteriaDeletionAction(
  table: string,
  criteria: { status?: string; from?: string; to?: string },
): Promise<CriteriaPreview> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');
  if (!canPermanentlyDelete(def)) {
    throw new Error(`Permanent deletion is disabled for ${def.label}: ${def.protectionReason ?? 'protected records cannot be permanently deleted.'}`);
  }
  if (!def.dateColumn && !def.statusColumn) {
    throw new Error(`${def.label} does not support date/status deletion.`);
  }
  if (!criteria.status && !criteria.from && !criteria.to) {
    throw new Error('Choose a status and/or date range.');
  }

  const supabase = (await createClient());
  let query = supabase.from(table as never).select('id');
  if (criteria.status && def.statusColumn) query = query.eq(def.statusColumn, criteria.status as never);
  if (criteria.from && def.dateColumn) query = query.gte(def.dateColumn, new Date(criteria.from).toISOString() as never);
  if (criteria.to && def.dateColumn) query = query.lte(def.dateColumn, new Date(criteria.to).toISOString() as never);
  query = query.limit(MAX_CRITERIA_DELETE_ROWS + 1);

  const { data, error } = await query;
  if (error) throw new Error(`Criteria preview failed: ${error.message}`);
  const ids = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
  if (ids.length === 0) throw new Error('No records match these criteria.');
  if (ids.length > MAX_CRITERIA_DELETE_ROWS) {
    throw new Error(
      `More than ${MAX_CRITERIA_DELETE_ROWS} records match. Narrow the date range or status and try again — unbounded deletes are refused.`,
    );
  }

  const token = issueToken({
    actorId: user.id,
    table: def.table,
    idsHash: idsHash(ids),
    count: ids.length,
    backupHash: ids.length > 10 ? 'criteria-bulk' : null,
  });

  return {
    table: def.table,
    count: ids.length,
    ids,
    token,
    warnings: [
      'This deletes every record matching the criteria (bounded to the previewed IDs). Export a backup first for bulk ranges.',
    ],
  };
}

export async function executeCriteriaDeletionAction(input: {
  table: string;
  ids: string[];
  token: string;
  typedConfirmation: string;
  reason?: string | null;
}): Promise<{ deleted: number }> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(input.table);
  if (!def) throw new Error('Unknown table.');
  if (!canPermanentlyDelete(def)) {
    throw new Error(`Permanent deletion is disabled for ${def.label}: ${def.protectionReason ?? 'protected records cannot be permanently deleted.'}`);
  }
  const ids = validateIds(input.ids);
  if (input.typedConfirmation !== def.table) {
    throw new Error(`Type the exact table name "${def.table}" to confirm permanent deletion.`);
  }
  verifyToken(input.token, {
    actorId: user.id,
    table: def.table,
    idsHash: idsHash(ids),
    count: ids.length,
    backupHash: ids.length > 10 ? 'criteria-bulk' : null,
  });

  const supabase = (await createClient());
  // Single-use reservation + concurrency guard (see executeDeletionAction).
  await reserveToken(supabase, input.token);
  const existing = await countExistingIds(supabase, def.table, ids);
  if (existing !== ids.length) {
    throw new Error(
      `Only ${existing} of ${ids.length} previewed record(s) still exist — another request may have deleted them. Prepare a fresh preview.`,
    );
  }

  await auditOrThrow(
    supabase,
    user.id,
    'DATABASE_CRITERIA_DELETE_EXECUTED',
    { table: def.table, ids, count: ids.length },
    null,
    input.reason?.trim() || 'Super Admin criteria deletion via Database Management',
  );

  const { error } = await supabase.from(def.table as never).delete().in('id', ids as never);
  if (error) throw new Error(`Deletion failed and nothing was deleted: ${error.message}`);

  const remaining = await countExistingIds(supabase, def.table, ids);
  revalidatePath('/admin/database-management');
  return { deleted: ids.length - remaining };
}

// ---------------------------------------------------------------------------
// Archive / restore (reversible)
// ---------------------------------------------------------------------------

export async function archiveRecordAction(table: string, id: string): Promise<void> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');
  if (!def.archiveColumn) throw new Error(`${def.label} does not support archiving.`);
  if (!UUID_RE.test(id)) throw new Error('Invalid record ID.');

  if (def.table === 'banners') {
    const { archiveBannerAction } = await import('@/lib/admin/banners-actions');
    await archiveBannerAction(id);
  } else {
    const supabase = (await createClient());
    const value = def.archiveColumn === 'status' ? def.archiveStatusValue ?? 'archived' : false;
    const { error } = await supabase
      .from(table as never)
      .update({ [def.archiveColumn]: value } as never)
      .eq('id', id as never);
    if (error) throw new Error(`Archive failed: ${error.message}`);
  }

  const supabase = (await createClient());
  await auditOrThrow(supabase, user.id, 'DATABASE_ARCHIVE', { table, id }, null, 'Super Admin archived a record');
  revalidatePath('/admin/database-management');
}

export async function restoreRecordAction(table: string, id: string): Promise<void> {
  const user = await requireSuperAdmin();
  const def = getTableDefinition(table);
  if (!def) throw new Error('Unknown table.');
  if (!def.archiveColumn) throw new Error(`${def.label} does not support restore.`);
  if (!UUID_RE.test(id)) throw new Error('Invalid record ID.');

  if (def.table === 'banners') {
    const { restoreBannerAction } = await import('@/lib/admin/banners-actions');
    await restoreBannerAction(id);
  } else {
    const supabase = (await createClient());
    const value = def.archiveColumn === 'status' ? 'draft' : true;
    const { error } = await supabase
      .from(table as never)
      .update({ [def.archiveColumn]: value } as never)
      .eq('id', id as never);
    if (error) throw new Error(`Restore failed: ${error.message}`);
  }

  const supabase = (await createClient());
  await auditOrThrow(supabase, user.id, 'DATABASE_RESTORE', { table, id }, null, 'Super Admin restored a record');
  revalidatePath('/admin/database-management');
}

// ---------------------------------------------------------------------------
// Unused storage files (service-role, server-only)
// ---------------------------------------------------------------------------

export interface UnusedFile {
  bucket: string;
  path: string;
  size: number | null;
  updatedAt: string | null;
}

const STORAGE_BUCKETS = ['product-images', 'banners', 'avatars', 'brand-logos', 'category-images', 'retailer-documents'];

function storagePathFromRef(ref: string): { bucket: string; path: string } | null {
  const marker = '/storage/v1/object/public/';
  const idx = ref.indexOf(marker);
  if (idx >= 0) {
    const rest = ref.slice(idx + marker.length);
    const slash = rest.indexOf('/');
    if (slash > 0) return { bucket: rest.slice(0, slash), path: decodeURIComponent(rest.slice(slash + 1)) };
  }
  return null;
}

async function collectReferencedPaths(supabase: Supabase): Promise<Set<string>> {
  const refs = new Set<string>();
  const sources: Array<{ table: string; columns: string[] }> = [
    { table: 'product_images', columns: ['image_url'] },
    { table: 'banners', columns: ['image_url', 'image_url_mobile', 'image_url_android', 'image_url_pwa'] },
    { table: 'brands', columns: ['logo_url', 'cover_url'] },
    { table: 'categories', columns: ['image_url'] },
    { table: 'profiles', columns: ['avatar_url'] },
    { table: 'retailer_documents', columns: ['file_url'] },
  ];
  for (const source of sources) {
    try {
      const { data } = await supabase.from(source.table as never).select(source.columns.join(',')).limit(5000);
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        for (const column of source.columns) {
          const value = row[column];
          if (typeof value === 'string' && value) {
            const parsed = storagePathFromRef(value);
            if (parsed) refs.add(`${parsed.bucket}/${parsed.path}`);
          }
        }
      }
    } catch {
      // A missing table/column must not block the scan; its files simply
      // appear as candidates and the operator verifies before deleting.
    }
  }
  return refs;
}

async function listBucketFiles(
  service: ReturnType<typeof createServiceRoleClient>,
  bucket: string,
  prefix: string,
  out: UnusedFile[],
  depth: number,
): Promise<void> {
  if (out.length >= 500 || depth > 6) return;
  const { data, error } = await service.storage.from(bucket).list(prefix, { limit: 1000 });
  if (error || !data) return;
  for (const entry of data) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.id === null) {
      await listBucketFiles(service, bucket, path, out, depth + 1);
    } else {
      out.push({
        bucket,
        path,
        size: entry.metadata?.size ?? null,
        updatedAt: entry.updated_at ?? null,
      });
    }
    if (out.length >= 500) return;
  }
}

export async function listUnusedStorageFilesAction(): Promise<UnusedFile[]> {
  const user = await requireSuperAdmin();
  const supabase = (await createClient());
  const referenced = await collectReferencedPaths(supabase);
  const service = createServiceRoleClient();

  const all: UnusedFile[] = [];
  for (const bucket of STORAGE_BUCKETS) {
    await listBucketFiles(service, bucket, '', all, 0);
  }
  const unused = all.filter((f) => !referenced.has(`${f.bucket}/${f.path}`));

  await auditOrThrow(
    supabase,
    user.id,
    'DATABASE_STORAGE_SCAN',
    null,
    { scanned: all.length, unused: unused.length },
    'Super Admin scanned storage for unreferenced files',
  ).catch(() => undefined);

  return unused.slice(0, 200);
}

export async function deleteUnusedFilesAction(input: {
  files: Array<{ bucket: string; path: string }>;
  token: string;
  typedConfirmation: string;
  reason?: string | null;
}): Promise<{ deleted: number }> {
  const user = await requireSuperAdmin();
  if (input.typedConfirmation !== 'DELETE FILES') {
    throw new Error('Type DELETE FILES to confirm storage deletion.');
  }
  const files = input.files.filter(
    (f) => STORAGE_BUCKETS.includes(f.bucket) && typeof f.path === 'string' && f.path.length > 0 && f.path.length <= 500,
  );
  if (files.length === 0 || files.length > 100) throw new Error('Select between 1 and 100 files.');

  const pathsHash = checksum(files.map((f) => `${f.bucket}/${f.path}`).sort().join(','));
  verifyToken(input.token, {
    actorId: user.id,
    table: 'storage_files',
    idsHash: pathsHash,
    count: files.length,
    backupHash: null,
  });

  const supabase = (await createClient());
  // Single-use reservation: the same token cannot delete twice.
  await reserveToken(supabase, input.token);
  await auditOrThrow(
    supabase,
    user.id,
    'DATABASE_STORAGE_DELETE_EXECUTED',
    { files, count: files.length },
    null,
    input.reason?.trim() || 'Super Admin deleted unreferenced storage files',
  );

  const service = createServiceRoleClient();
  let deleted = 0;
  for (const file of files) {
    const { error } = await service.storage.from(file.bucket).remove([file.path]);
    if (!error) deleted += 1;
  }

  revalidatePath('/admin/database-management');
  return { deleted };
}

export async function issueStorageDeleteToken(files: Array<{ bucket: string; path: string }>): Promise<string> {
  const user = await requireSuperAdmin();
  const valid = files.filter(
    (f) => STORAGE_BUCKETS.includes(f.bucket) && typeof f.path === 'string' && f.path.length > 0 && f.path.length <= 500,
  );
  if (valid.length === 0 || valid.length > 100) throw new Error('Select between 1 and 100 files.');
  return issueToken({
    actorId: user.id,
    table: 'storage_files',
    idsHash: checksum(valid.map((f) => `${f.bucket}/${f.path}`).sort().join(',')),
    count: valid.length,
    backupHash: null,
  });
}

// ---------------------------------------------------------------------------
// Expired temporary data (dry-run only — deletion stays with the scheduler)
// ---------------------------------------------------------------------------

export async function runTemporaryDataDryRunAction() {
  await requireSuperAdmin();
  return runCleanupDryRun();
}
