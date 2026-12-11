/**
 * Migrations 0128/0129 — idempotency and rollback, executed on a real
 * PostgreSQL (PGlite).
 *
 * Two properties this file proves rather than claims:
 *   1. IDEMPOTENCY — re-running either migration on a database that already has
 *      it is a no-op, not an error. (Enum ADD VALUE uses IF NOT EXISTS; every
 *      function is CREATE OR REPLACE; every policy is DROP IF EXISTS + CREATE.)
 *   2. ROLLBACK — the committed .down.sql scripts restore the previous posture,
 *      and 0128's rollback REFUSES to run while an account still holds one of
 *      the new roles (a half-revert is worse than no revert).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { createMigratedDb, createUser, type Db } from './helpers/pg-harness';

const MIGRATIONS = path.join(__dirname, '..', 'supabase', 'migrations');
const ROLLBACKS = path.join(__dirname, '..', 'supabase', 'rollbacks');

const migration = (name: string) => readFileSync(path.join(MIGRATIONS, name), 'utf8');
const rollback = (name: string) => readFileSync(path.join(ROLLBACKS, name), 'utf8');

let db: Db;

beforeAll(async () => {
  db = await createMigratedDb();
}, 180_000);

async function policyCount(db: Db): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace nsp on nsp.oid = c.relnamespace
     where nsp.nspname = 'public' and p.polname = 'ca_readonly_deny'`
  );
  return rows[0]!.n;
}

async function fnExists(db: Db, signature: string): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>(`select to_regprocedure($1) is not null as ok`, [signature]);
  return rows[0]!.ok;
}

describe('idempotency', () => {
  it('re-applying 0128 is a no-op', async () => {
    await db.exec(migration('0128_business_admin_and_ca_roles.sql'));
    await db.exec(migration('0128_business_admin_and_ca_roles.sql'));

    const roles = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = 'user_role' and e.enumlabel in ('business_admin','chartered_accountant')`
    );
    expect(roles.rows[0]!.n).toBe(2);
    expect(await policyCount(db)).toBeGreaterThan(0);
  });

  it('re-applying 0129 is a no-op', async () => {
    await db.exec(migration('0129_account_invitations_and_ca_reporting.sql'));
    await db.exec(migration('0129_account_invitations_and_ca_reporting.sql'));

    expect(await fnExists(db, 'public.create_account_invite(text, user_role, integer, text)')).toBe(true);
    expect(await fnExists(db, 'public.ca_gst_preparation_pack(date, date)')).toBe(true);
    const invites = await db.query<{ n: number }>(`select count(*)::int as n from account_invites`);
    expect(invites.rows[0]!.n).toBe(0);
  });
});

describe('rollback', () => {
  it('0128 refuses to roll back while an account still holds a new role', async () => {
    const id = await createUser(db, 'retailer', 'Held role fixture');
    await db.query(`update profiles set role = 'business_admin' where id = $1`, [id]);

    await expect(db.exec(rollback('0128_business_admin_and_ca_roles.down.sql'))).rejects.toThrow(
      /ROLLBACK BLOCKED/
    );

    // The refused script opened a transaction; clear the aborted state before
    // continuing (a real operator sees the same error and stops).
    await db.exec('rollback');

    // Put the fixture back so the rollback below can proceed.
    await db.query(`update profiles set role = 'retailer' where id = $1`, [id]);
  });

  it('0129 then 0128 restore the previous posture', async () => {
    await db.exec(rollback('0129_account_invitations_and_ca_reporting.down.sql'));
    await db.exec(rollback('0128_business_admin_and_ca_roles.down.sql'));

    expect(await fnExists(db, 'public.ca_sales_register(date, date)')).toBe(false);
    expect(await fnExists(db, 'public.create_account_invite(text, user_role, integer, text)')).toBe(false);
    expect(await fnExists(db, 'public.super_admin_account_overview()')).toBe(false);
    expect(await fnExists(db, 'public.is_business_admin()')).toBe(false);
    expect(await policyCount(db)).toBe(0);

    const table = await db.query<{ ok: boolean }>(`select to_regclass('public.account_invites') is not null as ok`);
    expect(table.rows[0]!.ok).toBe(false);

    // Documented limitation: PostgreSQL cannot drop an enum value, so the two
    // labels remain — but nothing can use them now.
    const labels = await db.query<{ n: number }>(
      `select count(*)::int as n from pg_enum e join pg_type t on t.oid = e.enumtypid
        where t.typname = 'user_role' and e.enumlabel in ('business_admin','chartered_accountant')`
    );
    expect(labels.rows[0]!.n).toBe(2);
  });

  it('re-applying both migrations after the rollback restores the feature', async () => {
    await db.exec(migration('0128_business_admin_and_ca_roles.sql'));
    await db.exec(migration('0129_account_invitations_and_ca_reporting.sql'));

    expect(await fnExists(db, 'public.ca_gst_preparation_pack(date, date)')).toBe(true);
    expect(await policyCount(db)).toBeGreaterThan(0);
  });
});
