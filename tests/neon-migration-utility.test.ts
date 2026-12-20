/**
 * The migration utility's LOGIC, executed.
 *
 * No database and no credentials are involved: these tests prove that the plan is
 * internally consistent, that only whitelisted identifiers reach SQL, that the
 * generated upsert is parameterised and non-destructive, that a credential-shaped
 * column can never be copied, and that the reconciliation maths reports a shortfall
 * as an ERROR and a live-source drift as a WARNING.
 *
 * What is NOT tested here (stated rather than implied): the HTTP copy itself
 * against a real Supabase project and a real Neon branch. That needs credentials
 * this workspace does not have — see docs/neon/TESTING_REPORT.md.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

type Lib = typeof import('../scripts/neon/lib.mjs');

async function loadLib(): Promise<Lib> {
  const file = path.join(__dirname, '..', 'scripts', 'neon', 'lib.mjs');
  return (await import(pathToFileURL(file).href)) as Lib;
}

async function loadPlanFile() {
  return JSON.parse(readFileSync(path.join(__dirname, '..', 'neon', 'data-migration', 'plan.json'), 'utf8'));
}

describe('plan', () => {
  it('validates and covers every required domain', async () => {
    const lib = await loadLib();
    const plan = await lib.loadPlan(path.join(__dirname, '..'));
    expect(plan.tables.length).toBeGreaterThan(100);

    const names = new Set(plan.tables.map((table: { name: string }) => table.name));
    for (const required of [
      'products',
      'product_packs',
      'categories',
      'inventory_stock',
      'stock_movements',
      'orders',
      'order_items',
      'payment_collections',
      'retailers',
      'suppliers',
      'grns',
      'platform_settings',
      'audit_logs',
      'profiles',
    ]) {
      expect(names, `plan must classify ${required}`).toContain(required);
    }
  });

  it('classifies profile/invitation tables as identity-only', async () => {
    const plan = await loadPlanFile();
    const byName = new Map(plan.tables.map((table: { name: string; classification: string }) => [table.name, table.classification]));
    for (const name of ['profiles', 'account_invites', 'staff_account_invites', 'user_access_periods']) {
      expect(byName.get(name)).toBe('A');
    }
    // `profiles` is the single identity table projected into Neon.
    const profiles = plan.tables.find((table: { name: string }) => table.name === 'profiles');
    expect(profiles.target).toBe('identity.accounts');
  });

  it('copies parents before children', async () => {
    const lib = await loadLib();
    const plan = await lib.loadPlan(path.join(__dirname, '..'));
    const order = new Map(
      lib.orderedCopyTables(plan).map((table: { name: string; copyOrder: number }) => [table.name, table.copyOrder])
    );
    const before = (a: string, b: string) => {
      expect(order.get(a), `${a} must be copied before ${b}`).toBeLessThan(order.get(b) as number);
    };
    before('products', 'product_packs');
    before('product_packs', 'order_items');
    before('areas', 'retailers');
    before('retailers', 'orders');
    before('orders', 'order_items');
    before('inventory_batches', 'grn_items');
    before('products', 'stock_movements');
  });

  it('never copies a retired marketplace table', async () => {
    const lib = await loadLib();
    const plan = await lib.loadPlan(path.join(__dirname, '..'));
    const copyNames = lib.orderedCopyTables(plan).map((table: { name: string }) => table.name);
    for (const retired of ['sellers', 'seller_offers', 'seller_ledger', 'sub_orders', 'seller_payouts']) {
      expect(copyNames).not.toContain(retired);
    }
  });

  it('only copies targets that the Neon migrations actually create', async () => {
    const lib = await loadLib();
    const plan = await lib.loadPlan(path.join(__dirname, '..'));
    const migrationsDir = path.join(__dirname, '..', 'neon', 'migrations');
    // Discovered, not hard-coded: a new migration must be covered automatically,
    // and a plan entry whose target no migration creates must fail here.
    const migrationFiles = readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    const sql = readFileSync(path.join(migrationsDir, migrationFiles[0]!), 'utf8');
    const allSql = migrationFiles
      .map((file) => readFileSync(path.join(migrationsDir, file), 'utf8'))
      .join('\n');
    expect(sql.length).toBeGreaterThan(0);

    for (const table of lib.orderedCopyTables(plan) as { target: string; name: string }[]) {
      const { schema, table: tableName } = lib.splitTarget(table.target);
      const pattern = new RegExp(`create table if not exists ${schema}\\.${tableName} \\(`);
      expect(allSql, `${table.name} targets ${table.target}, which no migration creates`).toMatch(pattern);
    }
  });

  it('rejects a tampered plan', async () => {
    const lib = await loadLib();
    const base = await loadPlanFile();
    const clone = () => JSON.parse(JSON.stringify(base));

    const badClass = clone();
    badClass.tables[0].classification = 'X';
    expect(() => lib.validatePlan(badClass)).toThrow(/unknown classification/);

    const unsafeName = clone();
    unsafeName.tables[0].name = 'orders; drop table x';
    expect(() => lib.validatePlan(unsafeName)).toThrow(/Unsafe table name/);

    const duplicateOrder = clone();
    const copies = duplicateOrder.tables.filter((table: { copyEnabled: boolean }) => table.copyEnabled);
    copies[1].copyOrder = copies[0].copyOrder;
    expect(() => lib.validatePlan(duplicateOrder)).toThrow(/Duplicate copyOrder/);

    const viewCopy = clone();
    const view = viewCopy.tables.find((table: { kind: string }) => table.kind === 'view');
    view.copyEnabled = true;
    view.copyOrder = 999;
    view.target = 'business.products';
    expect(() => lib.validatePlan(viewCopy)).toThrow(/base tables/);

    const secretPk = clone();
    const orderable = secretPk.tables.find((table: { copyEnabled: boolean }) => table.copyEnabled);
    orderable.primaryKey = ['password_hash'];
    expect(() => lib.validatePlan(secretPk)).toThrow(/secret column/);
  });
});

describe('SQL generation', () => {
  it('builds a parameterised, non-destructive upsert with quoted identifiers', async () => {
    const lib = await loadLib();
    const statement = lib.buildUpsertStatement({
      target: 'business.orders',
      columns: ['id', 'order_number', 'grand_total'],
      conflictTarget: ['id'],
    });
    expect(statement).toBe(
      'insert into "business"."orders" ("id", "order_number", "grand_total") values ($1, $2, $3) ' +
        'on conflict ("id") do nothing'
    );
    expect(statement).not.toMatch(/update set/i);
  });

  it('refuses unsafe identifiers and secret-looking columns', async () => {
    const lib = await loadLib();
    expect(() =>
      lib.buildUpsertStatement({ target: 'business.orders', columns: ['id); drop table x; --'], conflictTarget: ['id'] })
    ).toThrow();
    expect(() =>
      lib.buildUpsertStatement({ target: 'business.orders', columns: ['password_hash'], conflictTarget: ['id'] })
    ).toThrow(/secret-looking/);
    expect(() =>
      lib.buildUpsertStatement({ target: 'public.orders', columns: ['id'], conflictTarget: ['id'] })
    ).toThrow(/Unsupported target schema/);
  });

  it('detects secret columns in a source row', async () => {
    const lib = await loadLib();
    expect(() => lib.assertNoSecretColumns('profiles', ['id', 'full_name'])).not.toThrow();
    expect(() => lib.assertNoSecretColumns('profiles', ['id', 'encrypted_password'])).toThrow(/encrypted_password/);
    expect(() => lib.assertNoSecretColumns('profiles', ['refresh_token'])).toThrow();
  });

  it('builds a bounded, keyset-paged REST URL', async () => {
    const lib = await loadLib();
    const url = new URL(
      lib.buildRestPageUrl({
        baseUrl: 'https://project.supabase.co',
        table: 'orders',
        primaryKey: 'id',
        after: '5c2b5f17-0000-4000-8000-000000000000',
        limit: 10_000,
      })
    );
    expect(url.pathname).toBe('/rest/v1/orders');
    expect(url.searchParams.get('limit')).toBe('1000');
    expect(url.searchParams.get('order')).toBe('id.asc');
    expect(url.searchParams.get('id')).toBe('gt.5c2b5f17-0000-4000-8000-000000000000');
    expect(() =>
      lib.buildRestPageUrl({ baseUrl: 'https://x', table: 'orders;drop', primaryKey: 'id', after: null })
    ).toThrow();
  });

  it('redacts a connection string before logging', async () => {
    const lib = await loadLib();
    const redacted = lib.redactConnectionString('postgresql://user:supersecret@host:5432/db'); // secret-scan:allow fake fixture
    expect(redacted).not.toContain('supersecret');
    expect(redacted).not.toContain('user');
    expect(redacted).toContain('host');
  });
});

describe('reconciliation', () => {
  it('reports an exact count as a match and a shortfall as an error', async () => {
    const lib = await loadLib();
    expect(lib.reconcileCount({ table: 'orders', sourceCount: 100, targetCount: 100 }).status).toBe('match');
    const short = lib.reconcileCount({ table: 'orders', sourceCount: 100, targetCount: 95 });
    expect(short.status).toBe('error');
    expect(short.difference).toBe(-5);
    expect(short.message).toMatch(/short by 5/);
  });

  it('tolerates live-source growth within an explicit tolerance', async () => {
    const lib = await loadLib();
    expect(lib.reconcileCount({ table: 'orders', sourceCount: 100, targetCount: 97, tolerance: 5 }).status).toBe('warning');
    expect(lib.reconcileCount({ table: 'orders', sourceCount: 100, targetCount: 94, tolerance: 5 }).status).toBe('error');
    // Extra target rows are a warning, never a silent "match".
    expect(lib.reconcileCount({ table: 'orders', sourceCount: 100, targetCount: 101 }).status).toBe('warning');
    expect(lib.reconcileCount({ table: 'orders', sourceCount: null, targetCount: 1 }).status).toBe('unknown');
  });

  it('compares money within a one-paise tolerance', async () => {
    const lib = await loadLib();
    expect(lib.reconcileMoney({ label: 'orders.subtotal', sourceTotal: 1234.56, targetTotal: 1234.56 }).status).toBe('match');
    expect(lib.reconcileMoney({ label: 'orders.subtotal', sourceTotal: 1234.56, targetTotal: 1234.57 }).status).toBe('match');
    expect(lib.reconcileMoney({ label: 'orders.subtotal', sourceTotal: 1234.56, targetTotal: 1200 }).status).toBe('error');
  });

  it('rolls checks up into an exit-code-worthy summary', async () => {
    const lib = await loadLib();
    expect(lib.summariseChecks([{ status: 'match' }]).status).toBe('passed');
    expect(lib.summariseChecks([{ status: 'match' }, { status: 'warning' }]).status).toBe('passed_with_warnings');
    const failed = lib.summariseChecks([{ status: 'match' }, { status: 'error' }]);
    expect(failed.status).toBe('failed');
    expect(failed.errors).toBe(1);
  });

  it('defines integrity checks as fixed SQL over the Neon schema', async () => {
    const lib = await loadLib();
    const names = lib.TARGET_INTEGRITY_CHECKS.map((check: { name: string }) => check.name);
    for (const required of [
      'orders_have_customer',
      'order_items_have_order',
      'customers_have_identity',
      'order_totals_match_lines',
      'payment_references_unique',
      'stock_balances_non_negative',
      'stock_ledger_balances',
      'single_active_super_admin',
      'catalogue_compliance_fail_closed',
    ]) {
      expect(names).toContain(required);
    }
    for (const check of lib.TARGET_INTEGRITY_CHECKS as { sql: string }[]) {
      expect(check.sql).toMatch(/business\.|identity\./);
      expect(check.sql).not.toMatch(/\$\{/);
    }
  });
});
