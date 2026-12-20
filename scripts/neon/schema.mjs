#!/usr/bin/env node
/**
 * Neon schema migration runner.
 *
 *   node scripts/neon/schema.mjs --status
 *   node scripts/neon/schema.mjs --apply --dry-run
 *   node scripts/neon/schema.mjs --apply
 *   node scripts/neon/schema.mjs --apply --rollback=0006
 *
 * PROPERTIES (each one is a requirement, not a nicety)
 *   * ORDERED — files in neon/migrations are applied by zero-padded filename.
 *   * CHECKSUMMED — an applied file whose sha256 changed aborts the run. Editing
 *     history is how environments silently diverge.
 *   * IDEMPOTENT — an applied file with a matching checksum is skipped; every
 *     migration is also written with `if not exists`/`create or replace`.
 *   * OPT-IN WRITES — nothing is written without `--apply`. The default is a
 *     read-only status/dry-run.
 *   * PRODUCTION-GUARDED — a Neon production-looking host requires
 *     `--allow-production`, which has no environment-variable equivalent.
 *   * RECORDED — `business.schema_migrations` stores version, name, checksum,
 *     applied_at and execution_ms, which `lib/db/health.ts` reads at runtime.
 *
 * USES THE UNPOOLED URL when configured: DDL through a transaction pooler is
 * slower and can behave differently around session state.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { neonConfig, Pool } from '@neondatabase/serverless';

import { redactConnectionString } from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const MIGRATIONS = path.join(ROOT, 'neon', 'migrations');
const ROLLBACKS = path.join(ROOT, 'neon', 'rollbacks');

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (prefix) => {
  const match = args.find((arg) => arg.startsWith(`${prefix}=`));
  return match ? match.slice(prefix.length + 1) : null;
};

const APPLY = has('--apply') && !has('--dry-run');
const STATUS = has('--status') || (!has('--apply') && !has('--rollback'));
const ROLLBACK_VERSION = valueOf('--rollback');
const UPTO = valueOf('--upto');
const ALLOW_PRODUCTION = has('--allow-production');

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

function connectionString() {
  const url = process.env.DATABASE_URL_UNPOOLED?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) fail('DATABASE_URL_UNPOOLED or DATABASE_URL is required.');
  if (!/^postgres(ql)?:\/\//i.test(url)) fail('The database URL must be a postgres:// URL.');
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    fail('The database URL could not be parsed.');
  }
  const looksProduction = host.endsWith('.neon.tech') && !/(dev|test|stage|staging|preview|sandbox|ephemeral)/i.test(host);
  if (looksProduction && !ALLOW_PRODUCTION) {
    fail(
      'Refusing to run migrations against what looks like a PRODUCTION Neon branch.\n' +
        'Point DATABASE_URL_UNPOOLED at a development branch, or pass --allow-production explicitly.'
    );
  }
  return { url, host };
}

function migrationFiles() {
  return readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith('.sql'))
    .sort();
}

function checksum(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function main() {
  const { url, host } = connectionString();
  console.log(`Neon schema runner → ${host} (${redactConnectionString(url).replace(/:[^:@/]*@/, ':***@')})`);

  if (typeof globalThis.WebSocket === 'undefined') {
    fail('This Node runtime has no global WebSocket. Use Node 22+ or install `ws`.');
  }
  neonConfig.webSocketConstructor = globalThis.WebSocket;

  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  let exitCode = 0;

  try {
    await client.query(`set statement_timeout = '180s'`);
    await client.query(`create schema if not exists business`);
    await client.query(`
      create table if not exists business.schema_migrations (
        version text primary key,
        name text not null,
        checksum text not null,
        applied_at timestamptz not null default now(),
        execution_ms integer
      )`);

    if (STATUS) {
      await printStatus(client);
    } else if (ROLLBACK_VERSION) {
      await rollback(client, ROLLBACK_VERSION);
    } else if (APPLY) {
      await applyAll(client);
    } else {
      await printStatus(client);
    }
  } catch (error) {
    console.error(`\n✖ ${error.message}\n`);
    exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
  process.exit(exitCode);
}

async function appliedMap(client) {
  const { rows } = await client.query(`select version, name, checksum, applied_at from business.schema_migrations`);
  return new Map(rows.map((row) => [row.version, row]));
}

async function printStatus(client) {
  const applied = await appliedMap(client);
  let pending = 0;
  console.log('\n  version  state     file');
  console.log('  -------  --------  ----');
  for (const file of migrationFiles()) {
    const version = file.slice(0, 4);
    const record = applied.get(version);
    let state = 'pending';
    if (record) {
      state = record.checksum === checksum(path.join(MIGRATIONS, file)) ? 'applied' : 'CHANGED';
      if (state === 'CHANGED') {
        console.log(`\n  ⚠ ${file} was applied with a different checksum. The schema on this database is NOT what the repository describes.`);
      }
    } else {
      pending += 1;
    }
    console.log(`  ${version}     ${state.padEnd(8)}  ${file}`);
  }
  console.log(`\n  ${applied.size} applied, ${pending} pending.\n`);
}

async function applyAll(client) {
  const applied = await appliedMap(client);

  for (const file of migrationFiles()) {
    if (UPTO && file.slice(0, 4) > UPTO) break;
    const version = file.slice(0, 4);
    const full = path.join(MIGRATIONS, file);
    const sum = checksum(full);
    const record = applied.get(version);

    if (record) {
      if (record.checksum !== sum) {
        fail(
          `${file} has ALREADY been applied with a different checksum.\n` +
            'Refusing to continue: fix forward with a new migration instead of editing history.'
        );
      }
      console.log(`  = ${file} (already applied)`);
      continue;
    }

    if (!APPLY) {
      console.log(`  + ${file} (would apply — dry run)`);
      continue;
    }

    const started = Date.now();
    process.stdout.write(`  + ${file} … `);
    // Simple-query protocol: the file is one unit containing its own BEGIN/COMMIT,
    // so a failure inside it leaves the database unchanged.
    await client.query(readFileSync(full, 'utf8'));
    const elapsed = Date.now() - started;
    await client.query(
      `insert into business.schema_migrations (version, name, checksum, execution_ms)
       values ($1, $2, $3, $4)
       on conflict (version) do update set checksum = excluded.checksum, execution_ms = excluded.execution_ms`,
      [version, file, sum, elapsed]
    );
    console.log(`ok (${elapsed}ms)`);
  }
  console.log('');
}

async function rollback(client, version) {
  const file = migrationFiles().find((name) => name.startsWith(version));
  if (!file) fail(`No migration starts with version ${version}`);
  const down = `${file.replace(/\.sql$/, '')}.down.sql`;
  const full = path.join(ROLLBACKS, down);
  let sql;
  try {
    sql = readFileSync(full, 'utf8');
  } catch {
    fail(`No rollback file ${path.relative(ROOT, full)}`);
  }

  const applied = await appliedMap(client);
  if (!applied.has(version)) fail(`${file} is not applied on this database; nothing to roll back.`);

  if (!APPLY) {
    console.log(`  − ${down} (would run — dry run; add --apply to execute)\n`);
    return;
  }

  console.log(`  − ${down} …`);
  await client.query(sql);
  await client.query(`delete from business.schema_migrations where version = $1`, [version]);
  console.log('  done.\n');
}

main();
