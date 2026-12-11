/**
 * Invitations for the separated Business Admin / Chartered Accountant
 * accounts — EXECUTED against a database built from every migration.
 *
 * The cases that matter are the refusals: a non-Super-Admin cannot invite, only
 * the two separated roles can be invited, an invitation is single-use and
 * expiring, a revoked or expired one can never create an account, and an
 * unverified public sign-up cannot consume (hijack or squat) one.
 */
import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { as, createMigratedDb, createUser, errorOf, type Db } from './helpers/pg-harness';

let db: Db;
let superAdmin: string;
let plainAdmin: string;
let businessAdmin: string;
let accountant: string;

async function promote(db: Db, id: string, role: string): Promise<void> {
  await db.query(`update profiles set role = $2 where id = $1`, [id, role]);
}

/** Creates an auth user the way GoTrue's admin invite API does (invited_at set). */
async function inviteAuthUser(db: Db, email: string): Promise<string> {
  const id = randomUUID();
  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data, invited_at)
     values ($1, $2, $3, now())`,
    [id, email, JSON.stringify({ full_name: 'Invited Person', phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}` })]
  );
  return id;
}

/** A public, unverified sign-up: no invited_at, no email_confirmed_at. */
async function publicSignup(db: Db, email: string): Promise<string> {
  const id = randomUUID();
  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data)
     values ($1, $2, $3)`,
    [id, email, JSON.stringify({ full_name: 'Public Signup', phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}` })]
  );
  return id;
}

/** Creates an invitation AS the fixture Super Admin (the only permitted caller). */
const createInvite = (email: string, role: string, hours = 72) =>
  as(db, superAdmin, (tx) =>
    tx.query<{ v: string }>(
      `select public.create_account_invite($1, $2::public.user_role, $3, null) as v`,
      [email, role, hours]
    )
  );

/** Runs as the DATABASE OWNER (the Auth server) and returns the error, if any. */
async function authInsertError(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

beforeAll(async () => {
  db = await createMigratedDb();
  superAdmin = await createUser(db, 'super_admin', 'Ayush Kumar (test fixture)');
  plainAdmin = await createUser(db, 'admin', 'Plain admin (test fixture)');
  businessAdmin = await createUser(db, 'retailer', 'Ajay Kumar (test fixture)');
  await promote(db, businessAdmin, 'business_admin');
  accountant = await createUser(db, 'retailer', 'CA (test fixture)');
  await promote(db, accountant, 'chartered_accountant');
}, 180_000);

describe('who may invite', () => {
  it('lets an active Super Admin create an invitation for the CA', async () => {
    const rows = await as(db, superAdmin, async (tx) =>
      (await tx.query<{ v: string }>(
        `select public.create_account_invite('ca.owner@example.com', 'chartered_accountant', 72, 'CA') as v`
      )).rows
    );
    expect(rows[0]!.v).toMatch(/^[0-9a-f-]{36}$/);

    const state = await as(db, superAdmin, async (tx) =>
      (await tx.query<{ role: string; consumed_at: string | null; revoked_at: string | null }>(
        `select role, consumed_at, revoked_at from account_invites where email = 'ca.owner@example.com'`
      )).rows[0]
    );
    expect(state?.role).toBe('chartered_accountant');
    expect(state?.consumed_at).toBeNull();
    expect(state?.revoked_at).toBeNull();
  });

  it('refuses a plain admin', async () => {
    const error = await errorOf(db, plainAdmin, (tx) =>
      tx.query(`select public.create_account_invite('nope@example.com', 'business_admin', 72, null)`)
    );
    expect(error).toMatch(/Super Admin authorization required/);
  });

  it('refuses a Business Admin inviting another account (no self-expansion)', async () => {
    const error = await errorOf(db, businessAdmin, (tx) =>
      tx.query(`select public.create_account_invite('nope2@example.com', 'business_admin', 72, null)`)
    );
    expect(error).toMatch(/Super Admin authorization required/);
  });

  it('refuses a Chartered Accountant', async () => {
    const error = await errorOf(db, accountant, (tx) =>
      tx.query(`select public.create_account_invite('nope3@example.com', 'chartered_accountant', 72, null)`)
    );
    expect(error).toMatch(/Super Admin authorization required/);
  });

  it('refuses an anonymous caller at the privilege level', async () => {
    const error = await errorOf(db, 'anon', (tx) =>
      tx.query(`select public.create_account_invite('nope4@example.com', 'business_admin', 72, null)`)
    );
    expect(error).toMatch(/permission denied|Super Admin authorization required/);
  });
});

describe('what may be invited', () => {
  it.each(['super_admin', 'admin', 'staff', 'salesman', 'retailer', 'seller'])(
    'refuses to invite a %s',
    async (role) => {
      const error = await errorOf(db, superAdmin, (tx) =>
        tx.query(`select public.create_account_invite('role-test@example.com', $1::public.user_role, 72, null)`, [role])
      );
      expect(error).toMatch(/ACCOUNT_INVITE_ROLE_REFUSED/);
    }
  );

  it('refuses a malformed address', async () => {
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite('not-an-email', 'business_admin', 72, null)`)
    );
    expect(error).toMatch(/ACCOUNT_INVITE_EMAIL_INVALID/);
  });

  it('refuses an expiry beyond the seven-day maximum', async () => {
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite('long@example.com', 'business_admin', 200, null)`)
    );
    expect(error).toMatch(/ACCOUNT_INVITE_EXPIRY_INVALID/);
  });

  it('refuses a second LIVE invitation for the same address', async () => {
    const first = await createInvite('duplicate@example.com', 'business_admin');
    expect(first.rows[0]!.v).toBeTruthy();
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite('duplicate@example.com', 'chartered_accountant', 72, null)`)
    );
    expect(error).toMatch(/ACCOUNT_INVITE_DUPLICATE/);
  });

  it('refuses to invite an address that already has an account', async () => {
    const existing = await db.query<{ email: string }>(`select email from auth.users where id = $1`, [plainAdmin]);
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite($1, 'business_admin', 72, null)`, [existing.rows[0]!.email])
    );
    expect(error).toMatch(/ACCOUNT_INVITE_ALREADY_REGISTERED/);
  });
});

describe('invitation rows are immutable from the API', () => {
  it('cannot be inserted, updated or deleted directly by a Super Admin session', async () => {
    const id = (await createInvite('immutable@example.com', 'business_admin')).rows[0]!.v;

    // No INSERT grant, no INSERT policy: the API role cannot even attempt it.
    const insertError = await errorOf(db, superAdmin, (tx) =>
      tx.query(
        `insert into account_invites (email, role, created_by) values ('direct@example.com', 'business_admin', $1)`,
        [superAdmin]
      )
    );
    expect(insertError).toMatch(/permission denied for table account_invites|row-level security|violates/);

    // UPDATE and DELETE were REVOKEd from authenticated as well, so a Super
    // Admin session cannot rewrite history or resurrect a dead invitation.
    const updateError = await errorOf(db, superAdmin, (tx) =>
      tx.query(`update account_invites set consumed_at = now(), consumed_by = $1 where id = $2`, [superAdmin, id])
    );
    expect(updateError).toMatch(/permission denied for table account_invites/);

    const deleteError = await errorOf(db, superAdmin, (tx) =>
      tx.query(`delete from account_invites where id = $1`, [id])
    );
    expect(deleteError).toMatch(/permission denied for table account_invites/);

    // Nothing changed: the row is still live and untouched.
    const after = await db.query<{ consumed_at: string | null; n: number }>(
      `select consumed_at, count(*) over ()::int as n from account_invites where id = $1`,
      [id]
    );
    expect(after.rows[0]!.consumed_at).toBeNull();
    expect(after.rows[0]!.n).toBe(1);
  });

  it('is readable only by a Super Admin', async () => {
    const counts = await Promise.all(
      [superAdmin, plainAdmin, businessAdmin, accountant].map((who) =>
        as(db, who, async (tx) =>
          (await tx.query<{ n: number }>(`select count(*)::int as n from account_invites`)).rows[0]!.n
        )
      )
    );
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts.slice(1)).toEqual([0, 0, 0]);
  });
});

describe('consumption (role assignment) is one-time and verified', () => {
  it('assigns the invited role to an Auth-invited address and consumes the row', async () => {
    await createInvite('consume.ba@example.com', 'business_admin');
    const userId = await inviteAuthUser(db, 'consume.ba@example.com');

    const profile = await db.query<{ role: string }>(`select role from profiles where id = $1`, [userId]);
    expect(profile.rows[0]!.role).toBe('business_admin');

    const invite = await db.query<{ consumed_at: string | null; consumed_by: string | null }>(
      `select consumed_at, consumed_by from account_invites where email = 'consume.ba@example.com'`
    );
    expect(invite.rows[0]!.consumed_at).not.toBeNull();
    expect(invite.rows[0]!.consumed_by).toBe(userId);
  });

  it('assigns the CA role and creates no retailer row', async () => {
    await createInvite('consume.ca@example.com', 'chartered_accountant');
    const userId = await inviteAuthUser(db, 'consume.ca@example.com');

    const profile = await db.query<{ role: string }>(`select role from profiles where id = $1`, [userId]);
    expect(profile.rows[0]!.role).toBe('chartered_accountant');
    const retailer = await db.query<{ n: number }>(`select count(*)::int as n from retailers where id = $1`, [userId]);
    expect(retailer.rows[0]!.n).toBe(0);
  });

  it('refuses an UNVERIFIED public sign-up for an invited address, creating nothing', async () => {
    await createInvite('hijack@example.com', 'business_admin');
    const error = await authInsertError(() => publicSignup(db, 'hijack@example.com'));
    expect(error).toMatch(/account_invite_email_unverified/);

    const invite = await db.query<{ consumed_at: string | null }>(
      `select consumed_at from account_invites where email = 'hijack@example.com'`
    );
    expect(invite.rows[0]!.consumed_at).toBeNull();
  });

  it('refuses an EXPIRED invitation and creates no account', async () => {
    await createInvite('expired@example.com', 'business_admin');
    // Backdated by the database owner: the seven-day-window constraint still
    // holds (created_at moves with it), and the row is now genuinely expired.
    await db.query(
      `update account_invites
          set created_at = now() - interval '8 days',
              expires_at = now() - interval '1 day'
        where email = 'expired@example.com'`
    );
    const error = await authInsertError(() =>
      db.query(
        `insert into auth.users (id, email, email_confirmed_at) values ($1, 'expired@example.com', now())`,
        [randomUUID()]
      )
    );
    expect(error).toMatch(/account_invite_inactive/);
  });

  it('refuses a REVOKED invitation', async () => {
    const id = (await createInvite('revoked@example.com', 'chartered_accountant')).rows[0]!.v;
    await as(db, superAdmin, (tx) =>
      tx.query(`select public.revoke_account_invite($1, 'owner changed their mind')`, [id])
    );

    const revoked = await db.query<{ revoked_at: string | null; revoked_by: string | null }>(
      `select revoked_at, revoked_by from account_invites where id = $1`,
      [id]
    );
    expect(revoked.rows[0]!.revoked_at).not.toBeNull();
    expect(revoked.rows[0]!.revoked_by).toBe(superAdmin);

    const error = await authInsertError(() =>
      db.query(
        `insert into auth.users (id, email, email_confirmed_at) values ($1, 'revoked@example.com', now())`,
        [randomUUID()]
      )
    );
    expect(error).toMatch(/account_invite_inactive/);
  });
});

describe('revocation rules', () => {
  it('requires a reason and a Super Admin', async () => {
    const id = (await createInvite('revoke-rules@example.com', 'business_admin')).rows[0]!.v;

    const shortReason = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.revoke_account_invite($1, 'x')`, [id])
    );
    expect(shortReason).toMatch(/ACCOUNT_INVITE_REASON_REQUIRED/);

    const notSuper = await errorOf(db, plainAdmin, (tx) =>
      tx.query(`select public.revoke_account_invite($1, 'not my decision')`, [id])
    );
    expect(notSuper).toMatch(/Super Admin authorization required/);
  });

  it('cannot revoke an invitation that was already consumed', async () => {
    await createInvite('consumed-revoke@example.com', 'chartered_accountant');
    await inviteAuthUser(db, 'consumed-revoke@example.com');

    const id = await db.query<{ id: string }>(
      `select id from account_invites where email = 'consumed-revoke@example.com'`
    );
    const error = await errorOf(db, superAdmin, (tx) =>
      tx.query(`select public.revoke_account_invite($1, 'too late')`, [id.rows[0]!.id])
    );
    expect(error).toMatch(/ACCOUNT_INVITE_ALREADY_CONSUMED/);
  });
});

describe('the signup path stays closed for everything else', () => {
  it('refuses a public sign-up claiming an admin account_type', async () => {
    const error = await authInsertError(() =>
      db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'self-admin@example.com', $2)`, [
        randomUUID(),
        JSON.stringify({
          account_type: 'admin',
          full_name: 'Self Admin',
          phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}`,
        }),
      ])
    );
    expect(error).toMatch(/seller_invite_required/);
  });

  it('still refuses a staff invite that requests the retired seller role', async () => {
    const email = `seller-try-${randomUUID()}@example.com`;
    await db.query(`insert into staff_account_invites (email, role) values ($1, 'staff')`, [email]);
    await db.query(`update staff_account_invites set role = 'staff' where email = $1`, [email]);
    // The 0127 constraint permits only staff/salesman; assert it is in force.
    const constraint = await errorOf(db, 'service', (tx) =>
      tx.query(`insert into staff_account_invites (email, role) values ($1, 'seller')`, [
        `seller-constraint-${randomUUID()}@example.com`,
      ])
    );
    expect(constraint).toMatch(/violates check constraint/);
  });
});

describe('Super Admin account overview', () => {
  it('is refused to a plain admin, a Business Admin and a CA', async () => {
    for (const who of [plainAdmin, businessAdmin, accountant]) {
      const error = await errorOf(db, who, (tx) => tx.query(`select * from public.super_admin_account_overview()`));
      expect(error).toMatch(/Super Admin authorization required/);
    }
  });

  it('returns role, active flag and last sign-in — and no credential column', async () => {
    const rows = await as(db, superAdmin, async (tx) =>
      (await tx.query<Record<string, unknown>>(`select * from public.super_admin_account_overview()`)).rows
    );
    expect(rows.length).toBeGreaterThan(0);
    const columns = Object.keys(rows[0]!);
    expect(columns).toEqual(
      expect.arrayContaining(['user_id', 'email', 'role', 'is_active', 'created_at', 'last_sign_in_at'])
    );
    for (const forbidden of ['encrypted_password', 'password', 'refresh_token', 'token', 'recovery_token']) {
      expect(columns).not.toContain(forbidden);
    }
  });
});
