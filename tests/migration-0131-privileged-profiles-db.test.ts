/**
 * Migration 0131 + the direct-creation backend — EXECUTED on PostgreSQL
 * (PGlite, built from every migration in order).
 *
 * What this proves instead of claims:
 *   1. the order guard refuses 0131 before 0128's role labels exist;
 *   2. the partial unique index allows exactly one business_admin and one
 *      chartered_accountant — even when a second attempt uses a DIFFERENT
 *      email (the case application pre-checks cannot catch under a race);
 *   3. profiles.phone's original UNIQUE constraint still rejects duplicate
 *      regular phones — 0131 weakened nothing;
 *   4. the end-to-end auth path works the way lib/admin/account-actions.ts
 *      drives it: create_account_invite (Super Admin) → auth.users insert
 *      with email_confirmed_at → handle_new_user consumes the invite and
 *      assigns the role with the placeholder phone;
 *   5. re-running 0131 is a no-op, and the .down.sql rollback drops only the
 *      index (phone uniqueness intact afterwards).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createMigratedDb, createUser, errorOf, type Db } from './helpers/pg-harness';

const MIGRATIONS = path.join(__dirname, '..', 'supabase', 'migrations');
const ROLLBACKS = path.join(__dirname, '..', 'supabase', 'rollbacks');
const migration = (name: string) => readFileSync(path.join(MIGRATIONS, name), 'utf8');
const rollback = (name: string) => readFileSync(path.join(ROLLBACKS, name), 'utf8');

const M0131 = '0131_single_privileged_account_role.sql';

const BA_EMAIL = 'maharaniownerb2b@gmail.com';
const CA_EMAIL = 'maharanicab2b@gmail.com';

let db: Db;
let superAdmin: string;

async function indexExists(name: string): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>(
    `select exists(select 1 from pg_indexes where schemaname='public' and indexname = $1) as ok`,
    [name]
  );
  return rows[0]!.ok;
}

async function privilegedCount(role: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `select count(*)::int as n from profiles where role = $1::public.user_role`,
    [role]
  );
  return rows[0]!.n;
}

/** Creates an invitation AS the fixture Super Admin (the only permitted caller). */
const createInvite = (email: string, role: string) =>
  as(db, superAdmin, (tx) =>
    tx.query<{ v: string }>(
      `select public.create_account_invite($1, $2::public.user_role, 1, null) as v`,
      [email, role]
    )
  );

/**
 * The Auth server's side of direct creation: admin createUser with
 * email_confirm: true (no invited_at — that belongs to the email-invitation
 * flow). The trigger must accept the confirmed address and consume the invite.
 */
async function authServerCreateUser(email: string, fullName: string, phone: string): Promise<string | null> {
  try {
    const { rows } = await db.query<{ id: string }>(
      `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
       values ($1, $2, $3, now())
       returning id`,
      [randomUUID(), email, JSON.stringify({ full_name: fullName, phone })]
    );
    return rows[0]!.id;
  } catch (error) {
    return (error as Error).message;
  }
}

beforeAll(async () => {
  db = await createMigratedDb();
  superAdmin = await createUser(db, 'super_admin', 'Owner');
}, 180_000);

describe('0131 order guard and index', () => {
  it('refuses to apply before 0128 (MIGRATION ORDER VIOLATION)', async () => {
    const early = await createMigratedDb({ lastMigration: '0127_single_seller_own_inventory.sql' });
    const message = await (async () => {
      try {
        await early.exec(migration(M0131));
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(message).toContain('0131 MIGRATION ORDER VIOLATION');
    await early.close();
  }, 180_000);

  it('exists after the full chain and re-applying is a no-op', async () => {
    expect(await indexExists('uq_profiles_single_privileged_role')).toBe(true);
    await db.exec(migration(M0131));
    expect(await indexExists('uq_profiles_single_privileged_role')).toBe(true);
  });

  it('the original profiles.phone UNIQUE constraint is untouched', async () => {
    const { rows } = await db.query<{ def: string }>(
      `select pg_get_constraintdef(oid) as def
         from pg_constraint
        where conrelid = 'public.profiles'::regclass and contype = 'u'
          and pg_get_constraintdef(oid) like '%phone%'`
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.def).toContain('phone');
  });
});

describe('direct-creation backend, executed end to end', () => {
  it('creates the Business Admin and the CA from pinned invites with placeholder phones', async () => {
    // 1) Super Admin reserves the authorization (create_account_invite).
    const invite = await createInvite(BA_EMAIL, 'business_admin');
    expect(String(invite.rows[0]!.v)).toMatch(/^[0-9a-f-]{36}$/);

    // 2) The Auth server creates the confirmed user — no invitation link,
    //    exactly what auth.admin.createUser({ email_confirm: true }) does.
    const baId = await authServerCreateUser(BA_EMAIL, 'Ajay Kumar', '__privileged_business_admin__');
    expect(baId).not.toContain('ERROR');

    const { rows: baProfile } = await db.query<{ role: string; phone: string }>(
      `select role::text as role, phone from profiles where id = $1`,
      [baId as string]
    );
    expect(baProfile[0]).toEqual({ role: 'business_admin', phone: '__privileged_business_admin__' });

    // The invite is consumed exactly once.
    const { rows: consumed } = await db.query<{ consumed_by: string | null }>(
      `select consumed_by::text from account_invites where email = $1`,
      [BA_EMAIL]
    );
    expect(consumed[0]!.consumed_by).toBe(baId);

    // 3) Same for the CA — both placeholder phones coexist (they are distinct,
    //    so profiles.phone UNIQUE holds without being weakened).
    await createInvite(CA_EMAIL, 'chartered_accountant');
    const caId = await authServerCreateUser(CA_EMAIL, 'R. Sharma', '__privileged_chartered_accountant__');
    expect(caId).not.toContain('ERROR');
    expect(await privilegedCount('business_admin')).toBe(1);
    expect(await privilegedCount('chartered_accountant')).toBe(1);
  });

  it('the database refuses a second business_admin on two independent constraints', async () => {
    // Application pre-checks catch a duplicate PINNED address at
    // create_account_invite (asserted below); what remains is protected by
    // TWO independent constraints, both exercised here:
    //   a) the auth-trigger path with the role-derived placeholder phone
    //      (identical for the role) is refused outright — profiles.phone
    //      UNIQUE fires inside handle_new_user();
    //   b) even with a different phone, a direct second row of the same role
    //      hits the 0131 partial unique index — the race-proof backstop.
    await createInvite('second-ba@example.test', 'business_admin');
    const samePhone = await authServerCreateUser(
      'second-ba@example.test',
      'Other BA',
      '__privileged_business_admin__'
    );
    expect(String(samePhone)).toContain('phone_already_registered');

    const direct = await (async () => {
      try {
        await db.query(
          `insert into profiles (id, role, full_name, phone) values ($1, 'business_admin', 'Other BA', '9111111111')`,
          [randomUUID()]
        );
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(String(direct)).toContain('uq_profiles_single_privileged_role');
    expect(await privilegedCount('business_admin')).toBe(1);
  });

  it('create_account_invite refuses re-inviting an address that already has an account', async () => {
    const message = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite($1, $2::public.user_role, 1, null)`, [
        BA_EMAIL,
        'business_admin',
      ])
    );
    expect(message).toContain('ACCOUNT_INVITE_ALREADY_REGISTERED');
  });

  it('duplicate regular phones are still refused (0131 weakened nothing)', async () => {
    const first = await createUser(db, 'staff', 'Staff One');
    const { rows } = await db.query<{ phone: string }>(`select phone from profiles where id = $1`, [first]);
    const phone = rows[0]!.phone;
    const message = await (async () => {
      try {
        await db.query(`insert into profiles (id, role, full_name, phone) values ($1, 'staff', 'Twin', $2)`, [
          randomUUID(),
          phone,
        ]);
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(message).toContain('profiles_phone_key');
  });
});

describe('0131 rollback', () => {
  it('drops only the index; phone uniqueness survives; re-apply restores it', async () => {
    await db.exec(rollback('0131_single_privileged_account_role.down.sql'));
    expect(await indexExists('uq_profiles_single_privileged_role')).toBe(false);

    // profiles.phone UNIQUE still enforced after the rollback.
    const message = await (async () => {
      try {
        await db.query(`insert into profiles (id, role, full_name, phone) values ($1, 'staff', 'Twin2', $2)`, [
          randomUUID(),
          (await db.query<{ phone: string }>(`select phone from profiles where role = 'staff' limit 1`)).rows[0]!
            .phone,
        ]);
        return null;
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(message).toContain('profiles_phone_key');

    // The privileged accounts created above still exist (no data was touched).
    expect(await privilegedCount('business_admin')).toBe(1);

    await db.exec(migration(M0131));
    expect(await indexExists('uq_profiles_single_privileged_role')).toBe(true);
  });
});
