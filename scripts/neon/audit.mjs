#!/usr/bin/env node
/**
 * Audit of every remaining Supabase reference to business data.
 *
 *   node scripts/neon/audit.mjs                       # write the report, print a summary
 *   node scripts/neon/audit.mjs --check               # exit 1 if ANY business-data reference remains
 *   node scripts/neon/audit.mjs --json=out.json       # machine-readable inventory
 *
 * WHY THIS EXISTS
 * ---------------
 * "Migrated" is a claim, and a claim needs evidence. This script does not trust
 * a doc: it parses the actual source for
 *   * `.from('<relation>')`        (PostgREST table read/write)
 *   * `supabase.storage.from(...)` (file storage — NOT a database table)
 *   * `.rpc('<function>')`         (server-side SQL function call)
 * and joins every hit against `neon/data-migration/plan.json`, so each reference
 * is classified A (identity), B (business), C (external) or D (retired/deferred).
 *
 * Output: docs/neon/REMAINING_SUPABASE_REFERENCES.md — the explicit list requested
 * by the migration brief. It is regenerated, never hand-edited.
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

import { loadPlan } from './lib.mjs';

const ROOT = process.cwd();
const SOURCE_DIRS = ['lib', 'app', 'components', 'middleware.ts'];
const CHECK = process.argv.includes('--check');
const JSON_OUT = (process.argv.find((arg) => arg.startsWith('--json=')) ?? '').slice('--json='.length);
const REPORT = path.join(ROOT, 'docs', 'neon', 'REMAINING_SUPABASE_REFERENCES.md');

/** Business domains, so the report is readable rather than a flat table dump. */
const DOMAINS = [
  ['catalogue', /^(products?|product_.*|categories|brands|banners?|banner_.*|site_.*|storefront_.*|quantity_offer_labels)$/],
  ['pricing', /^(price_lists|product_tier_prices|product_pricing_tiers|product_wholesale_limits|schemes|wholesale_pricing_rules|coupons?|coupon_redemptions?|offer_price_floors)$/],
  ['inventory', /^(inventory_.*|stock_.*|grns?|grn_.*|suppliers?|supplier_.*)$/],
  ['customers', /^(retailers?|retailer_.*|areas|routes?|route_customers|membership_.*|loyalty_ledger)$/],
  ['orders', /^(orders?|order_.*|sub_orders?|cart_items|payment_collections|collection_allocations|return_requests?|return_request_events|delivery_.*)$/],
  ['finance', /^(invoices?|invoice_.*|audit_logs|super_admin_audit_logs|seller_ledger)$/],
  ['settings', /^(platform_settings|platform_features|user_feature_overrides|data_retention_rules|ad_program_settings|inventory_settings)$/],
  ['operations', /^(notifications?|notification_logs|support_tickets?|support_ticket_messages|visits|follow_ups|attendance|staff_.*|targets_.*|system_usage_snapshots|app_releases?|app_release_.*|ai_.*|cleanup_runs|legal_.*)$/],
];

function domainOf(table) {
  for (const [name, pattern] of DOMAINS) {
    if (pattern.test(table)) return name;
  }
  return 'other';
}

function walk(target, files = []) {
  const full = path.join(ROOT, target);
  let stat;
  try {
    stat = statSync(full);
  } catch {
    return files;
  }
  if (stat.isFile()) {
    if (/\.(ts|tsx)$/.test(full)) files.push(full);
    return files;
  }
  for (const entry of readdirSync(full)) {
    if (['node_modules', '.next', 'tests', '__tests__'].includes(entry)) continue;
    walk(path.join(target, entry), files);
  }
  return files;
}

const files = [...new Set(SOURCE_DIRS.flatMap((dir) => walk(dir)))].sort();

const TABLE_CALL = /\.from\(\s*['"]([a-zA-Z0-9_]+)['"]\s*\)/g;
const RPC_CALL = /\.rpc\(\s*['"]([a-zA-Z0-9_]+)['"]/g;
const STORAGE_CALL = /\.storage\s*\.from\(\s*['"]([a-zA-Z0-9_.-]+)['"]\s*\)/g;

const tableRefs = [];
const rpcRefs = [];
const storageRefs = [];

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');
  const relative = path.relative(ROOT, file);

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    if (/\.storage\s*\.from\(/.test(line)) {
      for (const match of line.matchAll(STORAGE_CALL)) {
        storageRefs.push({ file: relative, line: lineNumber, bucket: match[1] });
      }
      return;
    }
    for (const match of line.matchAll(TABLE_CALL)) {
      tableRefs.push({ file: relative, line: lineNumber, table: match[1] });
    }
    for (const match of line.matchAll(RPC_CALL)) {
      rpcRefs.push({ file: relative, line: lineNumber, fn: match[1] });
    }
  });
}

const plan = loadPlan(ROOT);
const byName = new Map(plan.tables.map((table) => [table.name, table]));

function classificationOf(name) {
  return byName.get(name)?.classification ?? 'UNKNOWN';
}

const businessTables = new Map();
const identityTables = new Map();
const unknownTables = new Map();
const externalTables = new Map();

for (const ref of tableRefs) {
  const classification = classificationOf(ref.table);
  const bucket =
    classification === 'B' ? businessTables : classification === 'A' ? identityTables : classification === 'C' ? externalTables : unknownTables;
  if (!bucket.has(ref.table)) {
    bucket.set(ref.table, { count: 0, files: new Set(), classification });
  }
  const entry = bucket.get(ref.table);
  entry.count += 1;
  entry.files.add(ref.file);
}

const businessRefCount = [...businessTables.values()].reduce((sum, entry) => sum + entry.count, 0);

const filesByTable = new Map();
for (const ref of tableRefs) {
  if (classificationOf(ref.table) !== 'B') continue;
  if (!filesByTable.has(ref.file)) filesByTable.set(ref.file, []);
  filesByTable.get(ref.file).push(ref);
}

const domainCounts = new Map();
for (const [table, entry] of businessTables) {
  const domain = domainOf(table);
  const current = domainCounts.get(domain) ?? { refs: 0, tables: new Set() };
  current.refs += entry.count;
  current.tables.add(table);
  domainCounts.set(domain, current);
}

function tableRowLinesFor(map) {
  return [...map.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .map(([table, entry]) => {
      const planned = byName.get(table);
      const neonTarget = planned?.target ? planned.target : '—';
      const ported = planned?.copyEnabled ? 'yes (#' + planned.copyOrder + ')' : 'no';
      return '| ' + table + ' | ' + domainOf(table) + ' | ' + entry.count + ' | ' + entry.files.size + ' | ' + ported + ' | ' + neonTarget + ' |';
    });
}

const tableRowLines = tableRowLinesFor(businessTables);
const identityTableRowLines = tableRowLinesFor(identityTables);
const unknownTableRowLines = tableRowLinesFor(new Map([...externalTables, ...unknownTables]));

const fileRowLines = [...filesByTable.entries()]
  .sort((a, b) => a[0].localeCompare(b[0]))
  .map(([file, refs]) => {
    const tables = [...new Set(refs.map((ref) => ref.table))].sort();
    return '| ' + file + ' | ' + refs.length + ' | ' + tables.join(', ') + ' |';
  });

const rpcRowLines = rpcRefs
  .sort((a, b) => a.fn.localeCompare(b.fn) || a.file.localeCompare(b.file))
  .map((ref) => '| ' + ref.fn + ' | ' + ref.file + ':' + ref.line + ' |');

const storageRowLines = storageRefs
  .sort((a, b) => a.bucket.localeCompare(b.bucket))
  .map((ref) => '| ' + ref.bucket + ' | ' + ref.file + ':' + ref.line + ' |');

const portedStillReferenced = [...businessTables.entries()]
  .filter(([table]) => byName.get(table)?.copyEnabled)
  .sort((a, b) => b[1].count - a[1].count);

const report = [
  '# Remaining Supabase references to business data',
  '',
  '> Generated by "node scripts/neon/audit.mjs" (' + new Date().toISOString().slice(0, 10) + ').',
  '> **Do not hand-edit.** Re-run after any change to application code.',
  '>',
  '> Scope: lib/, app/, components/, middleware.ts. Every .from(...), .rpc(...) and',
  '> storage.from(...) call, classified against neon/data-migration/plan.json.',
  '',
  '## Headline',
  '',
  '| Metric | Count |',
  '| --- | --- |',
  '| Files scanned | ' + files.length + ' |',
  '| **Business-data table references (classification B)** | **' + businessRefCount + '** |',
  '| Distinct business tables referenced through Supabase | ' + businessTables.size + ' |',
  '| Files containing at least one business-data reference | ' + filesByTable.size + ' |',
  '| Identity-only references (classification A — expected, Supabase keeps auth) | ' +
    [...identityTables.values()].reduce((sum, entry) => sum + entry.count, 0) + ' |',
  '| External-service references (classification C) | ' +
    [...externalTables.values()].reduce((sum, entry) => sum + entry.count, 0) + ' |',
  '| Unclassified / retired references (classification D or absent from plan) | ' +
    [...unknownTables.values()].reduce((sum, entry) => sum + entry.count, 0) + ' |',
  '| rpc() calls (server-side SQL functions still in Supabase) | ' + rpcRefs.length + ' |',
  '| Storage calls (files, **not** database tables) | ' + storageRefs.length + ' |',
  '',
  '**Status: NOT MIGRATED.** ' + businessRefCount + ' business-data references still go to',
  'Supabase. No claim of completion is made while this number is non-zero.',
  '',
  '## Business-data references by domain',
  '',
  '| Domain | References | Tables |',
  '| --- | --- | --- |',
  ...[...domainCounts.entries()]
    .sort((a, b) => b[1].refs - a[1].refs)
    .map(([domain, entry]) => '| ' + domain + ' | ' + entry.refs + ' | ' + entry.tables.size + ' |'),
  '',
  '## Business tables still read/written through Supabase',
  '',
  'Ported shows whether a Neon counterpart exists in this branch. A ported table',
  'can STILL be referenced through Supabase until its consumer is switched — the',
  'column is evidence, not an excuse.',
  '',
  '| Table | Domain | References | Files | Ported to Neon | Neon target |',
  '| --- | --- | --- | --- | --- | --- |',
  ...tableRowLines,
  '',
  '## Ported tables whose consumers still use Supabase (next cutover candidates)',
  '',
  portedStillReferenced.length === 0
    ? '_None._'
    : portedStillReferenced.map(([table, entry]) => '- ' + table + ' — ' + entry.count + ' reference(s) in ' + entry.files.size + ' file(s)').join('\n'),
  '',
  '## Identity-only references (must stay in Supabase)',
  '',
  identityTables.size === 0 ? '_None._' : (() => {
    const lines = ['| Table | Domain | References | Files | Ported to Neon | Neon target |', '| --- | --- | --- | --- | --- | --- |'];
    return identityTableRowLines.length > 0 ? lines.concat(identityTableRowLines).join('\n') : '_None._';
  })(),
  '',
  '## External-service / retired references',
  '',
  unknownTableRowLines.length === 0 ? '_None._' : (() => {
    const lines = ['| Table | Domain | References | Files | Ported to Neon | Neon target |', '| --- | --- | --- | --- | --- | --- |'];
    return lines.concat(unknownTableRowLines).join('\n');
  })(),
  '',
  '## Files with business-data references',
  '',
  '| File | References | Tables |',
  '| --- | --- | --- |',
  ...fileRowLines,
  '',
  '## SQL functions still invoked through Supabase',
  '',
  'Each of these must either be re-implemented as a Neon transaction (see',
  'lib/db/repositories) or retired with its caller.',
  '',
  '| Function | Location |',
  '| --- | --- |',
  ...(rpcRowLines.length ? rpcRowLines : ['| _none_ | — |']),
  '',
  '## Storage references (not database tables)',
  '',
  'Media stays in Supabase Storage by design until a separate, approved media',
  'migration (docs/neon/MEDIA_PLAN.md).',
  '',
  '| Bucket | Location |',
  '| --- | --- |',
  ...(storageRowLines.length ? storageRowLines : ['| _none_ | — |']),
  '',
].join('\n');

mkdirSync(path.dirname(REPORT), { recursive: true });
writeFileSync(REPORT, report);

if (JSON_OUT) {
  writeFileSync(
    JSON_OUT,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        filesScanned: files.length,
        businessReferenceCount: businessRefCount,
        businessTables: [...businessTables.entries()].map(([table, entry]) => ({
          table,
          domain: domainOf(table),
          references: entry.count,
          files: [...entry.files].sort(),
          ported: Boolean(byName.get(table)?.copyEnabled),
        })),
        identityTables: [...identityTables.keys()].sort(),
        rpc: rpcRefs,
        storage: storageRefs,
      },
      null,
      2
    ) + '\n'
  );
}

console.log(
  `audit: ${businessRefCount} business-data references across ${businessTables.size} tables in ${filesByTable.size} files ` +
    `(${identityTables.size} identity tables, ${rpcRefs.length} rpc calls, ${storageRefs.length} storage calls)`
);
console.log(`report: ${path.relative(ROOT, REPORT)}`);

if (CHECK && businessRefCount > 0) {
  console.error('\n✖ business-data Supabase references remain — migration is NOT complete.');
  process.exit(1);
}
