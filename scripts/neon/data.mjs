#!/usr/bin/env node
/**
 * Supabase → Neon business-data copy utility.
 *
 *   node scripts/neon/data.mjs                                  # dry run (default)
 *   node scripts/neon/data.mjs --apply --batch=200               # copy, resumable
 *   node scripts/neon/data.mjs --apply --tables=orders,order_items
 *   node scripts/neon/data.mjs --apply --include-identity        # ALSO profiles → identity.accounts
 *   node scripts/neon/data.mjs --apply --restart --tables=orders # ignore the checkpoint
 *
 * WHAT IT GUARANTEES
 *   * DRY RUN BY DEFAULT. Without `--apply` it reads counts only and writes
 *     NOTHING — not even a checkpoint.
 *   * READS ONLY FROM SUPABASE. It never issues an INSERT/UPDATE/DELETE against
 *     the source; the source is accessed through PostgREST GETs with the
 *     service-role key (server-side, never logged).
 *   * COPY, NOT SYNC. `on conflict (pk) do nothing` means a re-run can never
 *     overwrite a row an operator corrected in Neon. Existing rows are counted
 *     as skipped.
 *   * RESUMABLE. A checkpoint per table records the last copied primary key, the
 *     rows copied and the status, so a run that dies at row 271 000 resumes at
 *     271 001 instead of starting over.
 *   * FAIL-CLOSED ON SECRETS. If a source row contains a column that looks like a
 *     password/token/hash, the run stops before copying that table.
 *   * EVIDENCE. Every apply-mode run writes `business.migration_runs` and any
 *     failure writes `business.migration_discrepancies`.
 *
 * WHAT IT DOES NOT DO
 *   It does not migrate the production database, does not touch Supabase data,
 *   and does not claim success. Reconciliation is scripts/neon/verify.mjs.
 */
import { neon } from '@neondatabase/serverless';

import {
  assertNoSecretColumns,
  buildRestCountUrl,
  buildRestPageUrl,
  buildUpsertStatement,
  loadPlan,
  orderedCopyTables,
  redactConnectionString,
} from './lib.mjs';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (prefix) => {
  const match = args.find((arg) => arg.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : null;
};

const APPLY = has('--apply');
const INCLUDE_IDENTITY = has('--include-identity');
const RESTART = has('--restart');
const BATCH = Math.max(1, Math.min(Number.parseInt(valueOf('--batch') ?? '200', 10) || 200, 1000));
const MAX_ROWS = Number.parseInt(valueOf('--max-rows') ?? '', 10);
const ONLY = (valueOf('--tables') ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

function log(message) {
  console.log(message);
}

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function config() {
  const sourceUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const targetUrl = (process.env.DATABASE_URL || '').trim();

  if (!APPLY) {
    log('MODE: dry run (no writes). Add --apply to copy data.');
  }
  if (!targetUrl) fail('DATABASE_URL is required (the Neon TARGET database).');
  if (!sourceUrl) fail('SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) is required (the SOURCE project).');
  if (!serviceKey) fail('SUPABASE_SERVICE_ROLE_KEY is required for a server-side, read-only export.');

  // Production guard on the TARGET only. The source is read-only by design.
  let targetHost = '';
  try {
    targetHost = new URL(targetUrl).hostname;
  } catch {
    fail('DATABASE_URL could not be parsed.');
  }
  const looksProduction = targetHost.endsWith('.neon.tech') && !/(dev|test|stage|staging|preview|sandbox|ephemeral)/i.test(targetHost);
  if (looksProduction && !has('--allow-production')) {
    fail(
      'Refusing to write to what looks like a PRODUCTION Neon branch.\n' +
        'Use a development branch, or pass --allow-production explicitly.'
    );
  }
  if (looksProduction) {
    log('⚠ TARGET LOOKS LIKE PRODUCTION. Proceeding only because --allow-production was given.');
  }

  log(`target: ${redactConnectionString(targetUrl).replace(/:[^:@/]*@/, ':***@')}`);
  log(`source: ${sourceUrl} (read-only)`);

  return { sourceUrl, serviceKey, targetUrl };
}

async function sourceCount({ sourceUrl, serviceKey }, table) {
  const response = await fetch(buildRestCountUrl({ baseUrl: sourceUrl, table }), {
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      prefer: 'count=exact',
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(`count ${table}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
  }
  const range = response.headers.get('content-range') || '';
  const total = range.split('/')[1];
  return total === undefined || total === '*' ? null : Number(total);
}

async function fetchPage({ sourceUrl, serviceKey }, { table, primaryKey, after, limit }) {
  const url = buildRestPageUrl({ baseUrl: sourceUrl, table, primaryKey, after, limit });
  const response = await fetch(url, {
    headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`page ${table}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`);
  }
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error(`page ${table}: expected an array`);
  return rows;
}

/** Target table columns, or null when the table does not exist yet. */
async function targetColumns(sql, target) {
  const [schema, table] = target.split('.');
  const rows = await sql.query(
    `select column_name, is_nullable, column_default
       from information_schema.columns
      where table_schema = $1 and table_name = $2`,
    [schema, table]
  );
  if (rows.length === 0) return null;
  return new Map(rows.map((row) => [row.column_name, row]));
}

function jsonSafe(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

/** profiles → identity.accounts projection (identity flag required). */
function projectProfile(row) {
  const active = row.is_active === true;
  const role = row.role === 'seller' ? 'seller' : row.role;
  // A retired seller may be preserved only as deactivated (schema CHECK).
  const status = !active || role === 'seller' ? 'deactivated' : 'active';
  return {
    user_id: row.id,
    email: null,
    phone: row.phone ?? null,
    full_name: row.full_name ?? '',
    role: role ?? 'retailer',
    status,
    is_active: active && role !== 'seller',
    created_at: row.created_at ?? new Date().toISOString(),
    updated_at: row.updated_at ?? row.created_at ?? new Date().toISOString(),
  };
}

async function getCheckpoint(sql, sourceTable) {
  if (RESTART || !APPLY) return null;
  const rows = await sql.query(
    `select source_table, target_table, last_key, rows_copied, status
       from business.migration_checkpoints where source_table = $1`,
    [sourceTable]
  );
  return rows[0] ?? null;
}

async function saveCheckpoint(sql, checkpoint) {
  if (!APPLY) return;
  await sql.query(
    `insert into business.migration_checkpoints
       (source_table, target_table, last_key, rows_copied, rows_skipped, status, last_error, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, now())
     on conflict (source_table) do update
       set target_table = excluded.target_table,
           last_key = excluded.last_key,
           rows_copied = excluded.rows_copied,
           rows_skipped = excluded.rows_skipped,
           status = excluded.status,
           last_error = excluded.last_error,
           updated_at = now()`,
    [
      checkpoint.sourceTable,
      checkpoint.targetTable,
      checkpoint.lastKey ?? null,
      checkpoint.rowsCopied ?? 0,
      checkpoint.rowsSkipped ?? 0,
      checkpoint.status,
      checkpoint.lastError ?? null,
    ]
  );
}

async function copyTable({ sql, source, table, runId, report }) {
  const sourceTable = table.name;
  const target = table.target;
  const primaryKey = table.primaryKey[0];

  const columns = await targetColumns(sql, target);
  if (!columns) {
    throw new Error(`${target} does not exist in Neon. Run scripts/neon/schema.mjs --apply first.`);
  }

  const total = await sourceCount(source, sourceTable).catch(() => null);
  const checkpoint = await getCheckpoint(sql, sourceTable);
  if (!APPLY) {
    log(`  · ${sourceTable} → ${target}: ${total ?? '?'} row(s) in source ${checkpoint ? `(checkpoint at ${checkpoint.last_key ?? 'start'})` : ''}`);
    report.tables.push({ sourceTable, target, sourceCount: total, planned: true });
    return { copied: 0, skipped: 0, planned: true };
  }

  await saveCheckpoint(sql, {
    sourceTable,
    targetTable: target,
    lastKey: checkpoint?.last_key ?? null,
    rowsCopied: checkpoint?.rows_copied ?? 0,
    rowsSkipped: 0,
    status: 'running',
  });

  let after = checkpoint?.last_key ?? null;
  let copied = 0;
  let skipped = 0;
  let batchNumber = 0;
  let warnedColumns = false;

  for (;;) {
    if (Number.isFinite(MAX_ROWS) && copied + skipped >= MAX_ROWS) break;
    const pageSize = Number.isFinite(MAX_ROWS) ? Math.min(BATCH, MAX_ROWS - (copied + skipped)) : BATCH;
    const rows = await fetchPage(source, { table: sourceTable, primaryKey, after, limit: pageSize });
    if (rows.length === 0) break;
    batchNumber += 1;

    const projected = sourceTable === 'profiles' ? rows.map(projectProfile) : rows;
    const sourceColumns = [...new Set(projected.flatMap((row) => Object.keys(row)))].sort();
    assertNoSecretColumns(sourceTable, sourceColumns);

    const usableColumns = sourceColumns.filter((column) => columns.has(column));
    const extra = sourceColumns.filter((column) => !columns.has(column));
    if (extra.length > 0 && !warnedColumns) {
      warnedColumns = true;
      log(`  ⚠ ${sourceTable}: ${extra.length} source column(s) have no Neon counterpart and will NOT be copied: ${extra.join(', ')}`);
      report.extraSourceColumns.push({ table: sourceTable, columns: extra });
    }
    if (usableColumns.length === 0) {
      throw new Error(`${sourceTable}: no source column maps to ${target}'s columns`);
    }

    const statement = buildUpsertStatement({
      target,
      columns: usableColumns,
      conflictTarget: table.primaryKey,
    });

    // One HTTP transaction per page: either the whole page is applied or none of
    // it is, so a checkpoint never points into a half-written page.
    const queries = projected.map((row) =>
      sql.query(`${statement} returning 1 as inserted`, usableColumns.map((column) => jsonSafe(row[column])))
    );
    const results = await sql.transaction(queries);
    const inserted = results.reduce((sum, result) => sum + (result?.length ?? 0), 0);
    copied += inserted;
    skipped += projected.length - inserted;

    after = String(rows[rows.length - 1][primaryKey]);
    await saveCheckpoint(sql, {
      sourceTable,
      targetTable: target,
      lastKey: after,
      rowsCopied: (checkpoint?.rows_copied ?? 0) + copied,
      rowsSkipped: skipped,
      status: 'running',
    });

    if (rows.length < pageSize) break;
  }

  await saveCheckpoint(sql, {
    sourceTable,
    targetTable: target,
    lastKey: after,
    rowsCopied: (checkpoint?.rows_copied ?? 0) + copied,
    rowsSkipped: skipped,
    status: 'completed',
  });

  log(`  ✓ ${sourceTable} → ${target}: ${copied} inserted, ${skipped} already present`);
  report.tables.push({ sourceTable, target, sourceCount: total, copied, skipped });
  void batchNumber;
  void runId;
  return { copied, skipped };
}

async function main() {
  const source = config();
  const plan = loadPlan(process.cwd());
  const sql = neon(source.targetUrl);

  let tables = orderedCopyTables(plan);
  if (ONLY.length > 0) {
    const unknown = ONLY.filter((name) => !tables.some((table) => table.name === name));
    if (unknown.length > 0) fail(`--tables names table(s) that are not copy-enabled: ${unknown.join(', ')}`);
    tables = tables.filter((table) => ONLY.includes(table.name));
  }
  if (!INCLUDE_IDENTITY) tables = tables.filter((table) => table.name !== 'profiles');

  const report = {
    mode: APPLY ? 'apply' : 'dry-run',
    startedAt: new Date().toISOString(),
    includeIdentity: INCLUDE_IDENTITY,
    batchSize: BATCH,
    tables: [],
    extraSourceColumns: [],
    failures: [],
  };

  let runId = null;
  if (APPLY) {
    const rows = await sql.query(
      `insert into business.migration_runs (mode, status) values ('apply', 'running') returning id`
    );
    runId = rows[0]?.id ?? null;
  }

  for (const table of tables) {
    try {
      await copyTable({ sql, source, table, runId, report });
    } catch (error) {
      const message = error.message.slice(0, 500);
      report.failures.push({ table: table.name, error: message });
      console.error(`  ✖ ${table.name}: ${message}`);
      if (APPLY) {
        await saveCheckpoint(sql, {
          sourceTable: table.name,
          targetTable: table.target,
          lastKey: null,
          status: 'failed',
          lastError: message,
        }).catch(() => undefined);
        if (runId) {
          await sql
            .query(
              `insert into business.migration_discrepancies (run_id, source_table, check_name, severity, detail)
               values ($1::uuid, $2, 'copy_failure', 'error', $3::jsonb)`,
              [runId, table.name, JSON.stringify({ error: message })]
            )
            .catch(() => undefined);
        }
      }
      break; // dependency order: do not copy children of a failed parent
    }
  }

  report.finishedAt = new Date().toISOString();
  const failures = report.failures.length;

  if (APPLY && runId) {
    await sql
      .query(`update business.migration_runs set status = $2, finished_at = now(), report = $3::jsonb where id = $1::uuid`, [
        runId,
        failures > 0 ? 'failed' : 'completed',
        JSON.stringify(report),
      ])
      .catch(() => undefined);
  }

  console.log(`\n${APPLY ? 'Copy' : 'Dry run'} finished: ${tables.length} table(s), ${failures} failure(s).`);
  if (!APPLY) console.log('No rows were written. Re-run with --apply after reviewing the plan.');
  console.log('Next: node scripts/neon/verify.mjs to reconcile counts, totals and ownership.\n');
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((error) => fail(error.stack || error.message));
