/**
 * Pure helpers shared by the Neon migration/verification CLIs.
 *
 * WHY PLAIN .mjs
 * --------------
 * These run under `node scripts/neon/*.mjs` on an operator's machine and in CI,
 * with no build step and no TypeScript runtime. They are deliberately free of
 * I/O and of the Neon driver so tests/neon-migration-utility.test.ts can import
 * and execute them directly — the plan validation, the generated SQL and the
 * reconciliation maths are TESTED, not asserted as source text.
 *
 * SAFETY MODEL
 * ------------
 *   * table/column names come from `neon/data-migration/plan.json`, are checked
 *     against `^[a-z_][a-z0-9_]*$`, and are quoted;
 *   * values are ALWAYS bind parameters;
 *   * no statement is built from a request, an environment variable or a
 *     response body.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const CLASSIFICATIONS = ['A', 'B', 'C', 'D'];
export const TARGET_SCHEMAS = ['business', 'identity'];

/** Column names that must never be copied, whatever a future plan says. */
export const SENSITIVE_COLUMN_PATTERN =
  /(pass(word|wd)?|pwd|secret|hash|salt|token|otp|api_?key|private_key|card_number|cvv|refresh|access_token)/i;

const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

export function isSafeIdentifier(value) {
  return typeof value === 'string' && IDENTIFIER.test(value);
}

export function assertSafeIdentifier(value, label = 'identifier') {
  if (!isSafeIdentifier(value)) {
    throw new Error(`Unsafe ${label}: ${JSON.stringify(String(value).slice(0, 64))}`);
  }
  return value;
}

export function quoteIdent(value) {
  return `"${assertSafeIdentifier(value)}"`;
}

/** Splits `business.orders` into its parts, validating both. */
export function splitTarget(target) {
  if (typeof target !== 'string' || !target.includes('.')) {
    throw new Error(`Target must look like <schema>.<table>, got ${JSON.stringify(target)}`);
  }
  const [schema, table] = target.split('.');
  if (!TARGET_SCHEMAS.includes(schema)) {
    throw new Error(`Unsupported target schema ${JSON.stringify(schema)} (allowed: ${TARGET_SCHEMAS.join(', ')})`);
  }
  return { schema, table: assertSafeIdentifier(table, 'target table') };
}

/** Loads and structurally validates the plan file. Returns the parsed plan. */
export function loadPlan(rootDir = process.cwd()) {
  const file = path.join(rootDir, 'neon', 'data-migration', 'plan.json');
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  validatePlan(plan);
  return plan;
}

/**
 * Validates the plan and returns it. Throws on the first problem, naming the
 * table — a broken plan must stop the run before a single row is copied.
 */
export function validatePlan(plan) {
  if (!plan || typeof plan !== 'object') throw new Error('Plan is not an object');
  if (!Array.isArray(plan.tables) || plan.tables.length === 0) throw new Error('Plan has no tables');
  const seen = new Set();
  const orders = new Set();

  for (const table of plan.tables) {
    if (!isSafeIdentifier(table.name)) throw new Error(`Unsafe table name: ${table.name}`);
    if (seen.has(table.name)) throw new Error(`Duplicate table in plan: ${table.name}`);
    seen.add(table.name);

    if (!CLASSIFICATIONS.includes(table.classification)) {
      throw new Error(`${table.name}: unknown classification ${table.classification}`);
    }
    if (!['table', 'view', 'matview'].includes(table.kind)) {
      throw new Error(`${table.name}: unknown kind ${table.kind}`);
    }
    if (!Array.isArray(table.primaryKey)) {
      throw new Error(`${table.name}: primaryKey must be an array (empty for a view)`);
    }
    if (table.kind === 'table' && table.primaryKey.length === 0) {
      throw new Error(`${table.name}: a base table needs a primary key for idempotent copying`);
    }
    for (const column of table.primaryKey) {
      if (!isSafeIdentifier(column)) throw new Error(`${table.name}: unsafe primary key column ${column}`);
    }

    if (table.copyEnabled) {
      if (table.classification !== 'B' && table.target !== 'identity.accounts') {
        throw new Error(`${table.name}: only business data (B) may be copied, got ${table.classification}`);
      }
      splitTarget(table.target);
      if (!Number.isInteger(table.copyOrder) || table.copyOrder <= 0) {
        throw new Error(`${table.name}: copyOrder must be a positive integer`);
      }
      if (orders.has(table.copyOrder)) throw new Error(`Duplicate copyOrder ${table.copyOrder}`);
      orders.add(table.copyOrder);
      // A view has no rows of its own; copying one is always a mistake.
      if (table.kind !== 'table') throw new Error(`${table.name}: only base tables can be copied`);
      // Keyset pagination needs exactly one ordering column.
      if (table.primaryKey.length !== 1) {
        throw new Error(`${table.name}: copy target needs a single-column primary key for keyset pagination`);
      }
      // A copied key that looks like a credential is a red flag worth stopping for.
      if (SENSITIVE_COLUMN_PATTERN.test(table.primaryKey[0])) {
        throw new Error(`${table.name}: primary key ${table.primaryKey[0]} looks like a secret column`);
      }
    } else if (table.target !== null && table.target !== undefined) {
      splitTarget(table.target);
    }
  }

  for (const required of ['orders', 'order_items', 'products', 'retailers', 'stock_movements']) {
    if (!seen.has(required)) throw new Error(`Plan is missing the required table ${required}`);
  }

  return plan;
}

/** Copy-enabled tables in dependency order (parents first). */
export function orderedCopyTables(plan) {
  return plan.tables.filter((t) => t.copyEnabled).sort((a, b) => a.copyOrder - b.copyOrder);
}

/** Classification totals, for the inventory report. */
export function classificationCounts(plan) {
  const counts = { A: 0, B: 0, C: 0, D: 0 };
  for (const table of plan.tables) counts[table.classification] += 1;
  return counts;
}

export function chunk(items, size) {
  const bounded = Math.max(1, Math.floor(size));
  const out = [];
  for (let i = 0; i < items.length; i += bounded) out.push(items.slice(i, i + bounded));
  return out;
}

/**
 * Builds `insert into <schema>.<table> (cols) values ($1…$n) on conflict do nothing`.
 *
 * The conflict target is the primary key, quoted. `excluded` columns are not
 * updated: a migration is a COPY, so re-running it must never overwrite a row an
 * operator corrected afterwards. Rows already present are skipped and reported.
 */
export function buildUpsertStatement({ target, columns, conflictTarget }) {
  const { schema, table } = splitTarget(target);
  if (!Array.isArray(columns) || columns.length === 0) throw new Error('No columns supplied');
  for (const column of columns) assertSafeIdentifier(column, 'column');
  if (SENSITIVE_COLUMN_PATTERN.test(columns.join(' '))) {
    // Only refuse on a whole-word-ish match of a dangerous column name.
    for (const column of columns) {
      if (SENSITIVE_COLUMN_PATTERN.test(column)) {
        throw new Error(`Refusing to copy secret-looking column ${column}`);
      }
    }
  }
  if (!Array.isArray(conflictTarget) || conflictTarget.length === 0) throw new Error('conflictTarget required');
  for (const column of conflictTarget) assertSafeIdentifier(column, 'conflict column');

  const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
  return (
    `insert into ${quoteIdent(schema)}.${quoteIdent(table)} ` +
    `(${columns.map(quoteIdent).join(', ')}) values (${placeholders}) ` +
    `on conflict (${conflictTarget.map(quoteIdent).join(', ')}) do nothing`
  );
}

/** `select $1::uuid as id` guard for the paging key. */
export function buildKeysetPageQuery({ sourceKey, limit }) {
  return {
    limit: Math.max(1, Math.min(Math.floor(limit), 1000)),
    sourceKey: assertSafeIdentifier(sourceKey, 'source key'),
  };
}

/**
 * PostgREST URL for one page.
 *
 * `after` is the last primary-key value already copied (keyset). It is
 * URL-encoded, and the value is never interpolated into SQL — it becomes a
 * filter on the source API and a bind parameter on the target.
 */
export function buildRestPageUrl({ baseUrl, table, primaryKey, after, limit = 200 }) {
  assertSafeIdentifier(table, 'source table');
  const key = assertSafeIdentifier(primaryKey, 'primary key');
  const url = new URL(`/rest/v1/${table}`, baseUrl);
  url.searchParams.set('select', '*');
  url.searchParams.set('order', `${key}.asc`);
  url.searchParams.set('limit', String(Math.max(1, Math.min(Math.floor(limit), 1000))));
  if (after !== null && after !== undefined) url.searchParams.set(key, `gt.${after}`);
  return url.toString();
}

/** Count URL for a source table (PostgREST `count=exact`). */
export function buildRestCountUrl({ baseUrl, table }) {
  assertSafeIdentifier(table, 'source table');
  const url = new URL(`/rest/v1/${table}`, baseUrl);
  url.searchParams.set('select', '*');
  url.searchParams.set('limit', '1');
  return url.toString();
}

/**
 * Refuses to proceed when a source row contains a column that looks like an
 * authentication secret. Runs on the ACTUAL keys returned by the API, so a
 * schema drift cannot smuggle a `password_hash` into Neon.
 */
export function assertNoSecretColumns(table, columns) {
  const offenders = columns.filter((column) => SENSITIVE_COLUMN_PATTERN.test(column));
  if (offenders.length > 0) {
    throw new Error(`${table}: refusing to copy secret-looking column(s): ${offenders.join(', ')}`);
  }
}

/** Strips credentials from a connection string before it is logged. */
export function redactConnectionString(value) {
  if (typeof value !== 'string') return '[invalid]';
  try {
    const url = new URL(value);
    if (url.password) url.password = '***';
    if (url.username) url.username = '***';
    return url.toString();
  } catch {
    return '[unparseable]';
  }
}

/** True when the value is a UUID (used to validate checkpoint keys). */
export function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Compares a source count with a target count.
 *
 * `tolerance` exists for a live source: rows created AFTER the copy started are
 * expected to be missing from the target, so a run reports them as a warning
 * instead of failing. A target count LOWER than the source by more than the
 * tolerance is an error.
 */
export function reconcileCount({ table, sourceCount, targetCount, tolerance = 0 }) {
  // `null` means "the source did not report a count" — never coerce it to 0, which
  // would report a catastrophic shortfall (or a phantom match).
  if (sourceCount === null || sourceCount === undefined || sourceCount === '' || !Number.isFinite(Number(sourceCount))) {
    return { table, status: 'unknown', difference: null, message: 'Source count unavailable' };
  }
  const source = Number(sourceCount);
  const target = Number(targetCount);
  if (!Number.isFinite(target)) {
    return { table, status: 'unknown', difference: null, message: 'Target count unavailable' };
  }
  const difference = target - source;
  if (difference === 0) return { table, status: 'match', difference: 0, message: 'Row counts match' };
  if (difference > 0) {
    return {
      table,
      status: 'warning',
      difference,
      message: `Target has ${difference} more row(s) than the source snapshot (rows created after the copy, or a previous run)`,
    };
  }
  if (Math.abs(difference) <= tolerance) {
    return {
      table,
      status: 'warning',
      difference,
      message: `Target is short by ${Math.abs(difference)} row(s), within the ${tolerance} row tolerance`,
    };
  }
  return {
    table,
    status: 'error',
    difference,
    message: `Target is short by ${Math.abs(difference)} row(s)`,
  };
}

/** Compares two money totals with a one-paise tolerance for driver rounding. */
export function reconcileMoney({ label, sourceTotal, targetTotal, tolerance = 0.01 }) {
  const source = Number(sourceTotal ?? 0);
  const target = Number(targetTotal ?? 0);
  const difference = Number((target - source).toFixed(2));
  const ok = Math.abs(difference) <= tolerance;
  return {
    label,
    status: ok ? 'match' : 'error',
    sourceTotal: source,
    targetTotal: target,
    difference,
  };
}

/** Rolls a list of checks into an exit code and a headline status. */
export function summariseChecks(checks) {
  const errors = checks.filter((check) => check.status === 'error').length;
  const warnings = checks.filter((check) => check.status === 'warning').length;
  return {
    errors,
    warnings,
    status: errors > 0 ? 'failed' : warnings > 0 ? 'passed_with_warnings' : 'passed',
  };
}

/**
 * Integrity checks run by scripts/neon/verify.mjs against the TARGET database.
 * Each entry is fixed SQL (no identifiers from the environment); they assert the
 * relationships the migration must preserve.
 */
export const TARGET_INTEGRITY_CHECKS = [
  {
    name: 'orders_have_customer',
    description: 'Every order references an existing retailer.',
    errorOnRows: true,
    sql: `select count(*)::int as rows from business.orders o
            left join business.retailers r on r.id = o.retailer_id
           where r.id is null`,
  },
  {
    name: 'order_items_have_order',
    description: 'Every order item references an existing order and product.',
    errorOnRows: true,
    sql: `select count(*)::int as rows from business.order_items oi
            left join business.orders o on o.id = oi.order_id
            left join business.products p on p.id = oi.product_id
           where o.id is null or p.id is null`,
  },
  {
    name: 'customers_have_identity',
    description: 'Every retailer id has a provisioned identity account (customer ownership preserved).',
    errorOnRows: true,
    sql: `select count(*)::int as rows from business.retailers r
            left join identity.accounts a on a.user_id = r.id
           where a.user_id is null`,
  },
  {
    name: 'order_totals_match_lines',
    description: 'order.subtotal equals the sum of its line totals (1 paise tolerance).',
    errorOnRows: true,
    sql: `select count(*)::int as rows from (
            select o.id
              from business.orders o
              join business.order_items oi on oi.order_id = o.id
             group by o.id, o.subtotal
            having abs(o.subtotal - sum(oi.line_total)) > 0.01
          ) mismatched`,
  },
  {
    name: 'payment_references_unique',
    description: 'No order has two payments with the same external reference.',
    errorOnRows: true,
    sql: `select count(*)::int as rows from (
            select order_id, reference_number
              from business.payment_collections
             where order_id is not null and reference_number is not null
             group by order_id, reference_number
            having count(*) > 1
          ) duplicates`,
  },
  {
    name: 'stock_balances_non_negative',
    description: 'No negative stock balance or reservation.',
    errorOnRows: true,
    sql: `select count(*)::int as rows from business.inventory_stock
           where quantity < 0 or reserved_quantity < 0 or reserved_quantity > quantity`,
  },
  {
    name: 'stock_ledger_balances',
    description: 'For products with ledger history, ledger net equals the live balance.',
    errorOnRows: true,
    sql: `select count(*)::int as rows from (
            select m.product_id,
                   sum(case when m.direction = 'in' then m.quantity else -m.quantity end) as ledger_net,
                   coalesce(sum(s.quantity), 0) as live_balance
              from business.stock_movements m
              left join business.inventory_stock s on s.product_id = m.product_id
             group by m.product_id
            having sum(case when m.direction = 'in' then m.quantity else -m.quantity end)
                   <> coalesce(sum(s.quantity), 0)
          ) drift`,
  },
  {
    name: 'single_active_super_admin',
    description: 'At most one ACTIVE Super Admin exists.',
    errorOnRows: true,
    sql: `select count(*)::int as rows from (
            select 1 from identity.accounts
             where role = 'super_admin' and status = 'active' and is_active
             having count(*) > 1
          ) extra`,
  },
  {
    name: 'catalogue_compliance_fail_closed',
    description: 'No sellable product sits in an unapproved/blocked category.',
    errorOnRows: false,
    sql: `select count(*)::int as rows from business.products p
            left join business.categories c on c.id = p.category_id
           where p.is_active and coalesce(c.compliance_scope, 'unapproved') <> 'approved'`,
  },
];
