#!/usr/bin/env node
/**
 * Post-copy reconciliation for the Supabase → Neon migration.
 *
 *   node scripts/neon/verify.mjs                 # verify against the plan
 *   node scripts/neon/verify.mjs --tolerance=25  # live-source tolerance
 *   node scripts/neon/verify.mjs --out=report.json
 *
 * WHAT IT CHECKS (and reports honestly)
 *   1. ROW COUNTS — source vs target, per copy-enabled table. Zero connection to
 *      Supabase is required for the integrity half; counts need the read-only
 *      source credentials.
 *   2. REFERENTIAL INTEGRITY — orders→retailers, items→orders/products,
 *      customers→identity accounts, stock→products.
 *   3. FINANCIAL TOTALS — order subtotal vs the sum of its lines (1 paise
 *      tolerance), plus register totals.
 *   4. INVENTORY TOTALS — non-negative balances and reservations, and the stock
 *      ledger's net per product against the live balance.
 *   5. CUSTOMER OWNERSHIP — every order's customer exists and has an identity
 *      account, so no order can be orphaned and no customer can be impersonated
 *      by an id that was never migrated.
 *   6. GUARDS THAT MUST STILL HOLD — at most one active Super Admin, and no
 *      sellable product in an unapproved (e.g. food/blocked) category.
 *
 * It writes `business.migration_runs` + `business.migration_discrepancies` when
 * `--record` is passed, so the evidence lives next to the data it describes.
 * Exit code 1 when any ERROR-level check fails.
 */
import { neon } from '@neondatabase/serverless';
import { writeFileSync } from 'node:fs';

import {
  TARGET_INTEGRITY_CHECKS,
  loadPlan,
  orderedCopyTables,
  reconcileCount,
  redactConnectionString,
  summariseChecks,
} from './lib.mjs';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (prefix) => {
  const match = args.find((arg) => arg.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : null;
};

const TOLERANCE = Math.max(0, Number.parseInt(valueOf('--tolerance') ?? '0', 10) || 0);
const OUT = valueOf('--out');
const RECORD = has('--record');

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

async function sourceCount(baseUrl, serviceKey, table) {
  const url = new URL(`/rest/v1/${table}`, baseUrl);
  url.searchParams.set('select', '*');
  url.searchParams.set('limit', '1');
  const response = await fetch(url, {
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${serviceKey}`,
      prefer: 'count=exact',
      accept: 'application/json',
    },
  });
  if (!response.ok) return null;
  const total = (response.headers.get('content-range') || '').split('/')[1];
  return total && total !== '*' ? Number(total) : null;
}

async function main() {
  const targetUrl = (process.env.DATABASE_URL || '').trim();
  if (!targetUrl) fail('DATABASE_URL is required (the Neon target).');
  const sourceUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  console.log(`verify → ${redactConnectionString(targetUrl).replace(/:[^:@/]*@/, ':***@')}`);
  if (!sourceUrl || !serviceKey) {
    console.log('note: source credentials are absent, so ROW COUNTS are skipped. Integrity checks still run.');
  }

  const plan = loadPlan(process.cwd());
  const sql = neon(targetUrl);
  const checks = [];
  const counts = [];

  // 1. Row counts.
  if (sourceUrl && serviceKey) {
    for (const table of orderedCopyTables(plan)) {
      if (table.name === 'profiles') continue;
      const source = await sourceCount(sourceUrl, serviceKey, table.name).catch(() => null);
      const [row] = await sql.query(`select count(*)::int as count from ${quote(table.target)}`);
      counts.push(reconcileCount({ table: table.name, sourceCount: source, targetCount: row?.count, tolerance: TOLERANCE }));
    }
  }

  // 2-6. Integrity, totals and guards — fixed SQL, no identifiers from the env.
  for (const check of TARGET_INTEGRITY_CHECKS) {
    const [row] = await sql.query(check.sql);
    const offending = Number(row?.rows ?? 0);
    checks.push({
      label: check.name,
      description: check.description,
      status: offending === 0 ? 'match' : check.errorOnRows ? 'error' : 'warning',
      offending,
    });
  }

  const [totals] = await sql.query(`
    select
      (select count(*)::int from business.orders) as orders,
      (select coalesce(sum(grand_total), 0) from business.orders) as order_value,
      (select coalesce(sum(amount_paise), 0) from business.payment_collections) as collected_paise,
      (select coalesce(sum(quantity), 0)::int from business.inventory_stock) as stock_units,
      (select count(*)::int from business.invoices) as invoices
  `);

  const failures = [...counts, ...checks].filter((entry) => entry.status === 'error');
  const summary = summariseChecks([...counts, ...checks]);

  console.log('\n  row counts');
  if (counts.length === 0) console.log('    (skipped — source credentials absent)');
  for (const entry of counts) console.log(`    ${symbol(entry.status)} ${entry.table}: ${entry.message}`);

  console.log('\n  integrity');
  for (const entry of checks) {
    console.log(`    ${symbol(entry.status)} ${entry.label}: ${entry.offending} offending row(s) — ${entry.description}`);
  }

  console.log('\n  totals');
  console.log(`    orders=${totals?.orders} order_value=${totals?.order_value} collected_paise=${totals?.collected_paise}`);
  console.log(`    stock_units=${totals?.stock_units} invoices=${totals?.invoices}`);

  const report = {
    generatedAt: new Date().toISOString(),
    mode: 'verify',
    status: summary.status,
    errors: summary.errors,
    warnings: summary.warnings,
    tolerance: TOLERANCE,
    counts,
    integrity: checks,
    totals: totals ?? null,
  };

  if (OUT) {
    writeFileSync(OUT, JSON.stringify(report, null, 2) + '\n');
    console.log(`\n  report written to ${OUT}`);
  }

  if (RECORD) {
    const [run] = await sql.query(
      `insert into business.migration_runs (mode, status, finished_at, report)
       values ('verify', $1, now(), $2::jsonb) returning id`,
      [summary.status === 'failed' ? 'failed' : 'completed', JSON.stringify(report)]
    );
    for (const entry of failures) {
      await sql.query(
        `insert into business.migration_discrepancies (run_id, source_table, check_name, severity, detail)
         values ($1::uuid, $2, $3, 'error', $4::jsonb)`,
        [run.id, entry.table ?? 'integrity', entry.label ?? entry.table ?? 'count', JSON.stringify(entry)]
      );
    }
    console.log('  evidence recorded in business.migration_runs / migration_discrepancies');
  }

  console.log(`\n  RESULT: ${summary.status.toUpperCase()} (${summary.errors} error(s), ${summary.warnings} warning(s))\n`);
  process.exit(summary.errors > 0 ? 1 : 0);
}

function quote(target) {
  const [schema, table] = target.split('.');
  if (!/^[a-z_][a-z0-9_]*$/.test(schema) || !/^[a-z_][a-z0-9_]*$/.test(table)) {
    throw new Error(`Refusing to query unsafe target ${target}`);
  }
  return `"${schema}"."${table}"`;
}

function symbol(status) {
  return status === 'match' ? '✓' : status === 'warning' ? '⚠' : status === 'unknown' ? '?' : '✖';
}

main().catch((error) => fail(error.stack || error.message));
