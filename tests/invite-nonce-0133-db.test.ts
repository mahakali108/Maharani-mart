/**
 * 0133 — INVITATION SIGNUP AGAINST THE REAL GO TRUE CALL ORDER.
 *
 * Error D was reported as "The invitation was recorded but the Auth server did
 * not issue a link (Database error saving new user)". The Auth server's own
 * source (supabase/auth internal/api/mail.go, invite.go) shows why:
 *   * an admin invite INSERTs the auth row and only sets `invited_at` in a
 *     FOLLOWING update, so a trigger that tests `invited_at` refuses every
 *     invitation;
 *   * the Auth server is the caller for BOTH an admin invite and a stranger's
 *     public signup, so the database role cannot tell them apart either.
 * The only thing that distinguishes an invitation is possession of a secret
 * the public cannot obtain: the nonce reserved server-side when the invitation
 * was created (0133, following 0126's seller-nonce precedent).
 *
 * This suite replays the exact sequence on a database built from every
 * migration, and proves the defences that must survive.
 */
import { createHash, randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { adaptMigration, as, createMigratedDb, errorOf, type Db } from './helpers/pg-harness';

const ROLLBACKS = path.join(__dirname, '..', 'supabase', 'rollbacks');

let db: Db;
let superAdmin: string;
let area: string;

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** 0106 allowlist bootstrap, the only way to mint a Super Admin under 0128. */
async function createSuperAdmin(target: Db): Promise<{ id: string; area: string }> {
  const areaId = randomUUID();
  await target.query(`insert into areas (id, name, is_active) values ($1, $2, true)`, [areaId, `Area ${areaId}`]);
  const id = randomUUID();
  const phone = `+91${Math.floor(1e9 + Math.random() * 8e9)}`;
  const email = `sa-${id}@test.local`;
  await target.query(
    `insert into auth.users (id, email, raw_user_meta_data, phone, email_confirmed_at)
     values ($1, $2, $3, $4, now())`,
    [id, email, JSON.stringify({ full_name: 'Ayush Kumar', phone, area_id: areaId }), phone]
  );
  await target.query(
    `insert into super_admin_bootstrap_allowlist (id, email, full_name, phone, note)
     values (1, $1, 'Ayush Kumar', $2, '0133 fixture: sole owner')`,
    [email, phone.replace('+91', '')]
  );
  await target.query(`select public.bootstrap_super_admin($1)`, [id]);
  return { id, area: areaId };
}

/** Reserves a nonce-bound invitation AS the fixture Super Admin. */
async function createNonceInvite(email: string, role: string): Promise<{ id: string; nonce: string }> {
  const nonce = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
  const result = await as(db, superAdmin, (tx) =>
    tx.query<{ v: string }>(
      `select public.create_account_invite($1, $2::public.user_role, 72, null, $3) as v`,
      [email, role, sha256(nonce)]
    )
  );
  return { id: result.rows[0]!.v, nonce };
}

/**
 * GoTrue's admin invite, replayed: INSERT (invited_at NULL) carrying the nonce
 * in user_metadata, then the later UPDATE that sets invited_at.
 */
async function gotrueInvite(
  email: string,
  nonce: string
): Promise<{ id: string; error: null } | { id: null; error: string }> {
  const id = randomUUID();
  try {
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
      id,
      email,
      JSON.stringify({ account_invite_nonce: nonce }),
    ]);
  } catch (error) {
    return { id: null, error: (error as Error).message };
  }
  await db.query(`update auth.users set invited_at = now() where id = $1`, [id]);
  return { id, error: null };
}

async function profileOf(id: string): Promise<{ role: string; phone: string } | undefined> {
  const result = await db.query<{ role: string; phone: string }>(
    `select role::text as role, phone from profiles where id = $1`,
    [id]
  );
  return result.rows[0];
}

beforeAll(async () => {
  db = await createMigratedDb();
  // Fixture-only: several cases create a business_admin / CA across the run,
  // which 0131's single-instance index forbids. The index itself is proven by
  // tests/migration-0131-privileged-profiles-db.test.ts; no invitation rule
  // under test here depends on it.
  await db.exec(`drop index if exists uq_profiles_single_privileged_role`);
  const owner = await createSuperAdmin(db);
  superAdmin = owner.id;
  area = owner.area;
}, 300_000);

afterAll(async () => {
  await db.close();
});

describe('the GoTrue invite call order now works', () => {
  it('the INSERT (invited_at still NULL) consumes the invitation and assigns the role', async () => {
    const email = `gotrue.ba.${randomUUID()}@example.com`;
    const invite = await createNonceInvite(email, 'business_admin');

    const invited = await gotrueInvite(email, invite.nonce);
    expect(invited.error).toBeNull();

    expect((await profileOf(invited.id!))?.role).toBe('business_admin');

    const row = await db.query<{
      consumed_at: string | null;
      consumed_by: string | null;
      auth_user_id: string | null;
      invite_nonce_hash: string | null;
    }>(`select consumed_at, consumed_by, auth_user_id, invite_nonce_hash from account_invites where email = $1`, [email]);
    expect(row.rows[0]!.consumed_at).not.toBeNull();
    expect(row.rows[0]!.consumed_by).toBe(invited.id);
    expect(row.rows[0]!.auth_user_id).toBe(invited.id);
    // The nonce is one-time: its hash is cleared the moment it is spent.
    expect(row.rows[0]!.invite_nonce_hash).toBeNull();
  });

  it('assigns the CA role, creates no retailer row, and writes one consumption audit row', async () => {
    const email = `gotrue.ca.${randomUUID()}@example.com`;
    const invite = await createNonceInvite(email, 'chartered_accountant');
    const invited = await gotrueInvite(email, invite.nonce);
    expect(invited.error).toBeNull();

    expect((await profileOf(invited.id!))?.role).toBe('chartered_accountant');
    const retailer = await db.query<{ n: number }>(`select count(*)::int as n from retailers where id = $1`, [invited.id]);
    expect(retailer.rows[0]!.n).toBe(0);

    const audit = await db.query<{ n: number; data: { invite_id?: string; email?: string; role?: string } }>(
      `select count(*)::int as n, max(after_data::text)::jsonb as data
         from super_admin_audit_logs
        where action = 'ACCOUNT_INVITE_CONSUMED_BY_AUTH' and actor_id = $1`,
      [invited.id]
    );
    expect(audit.rows[0]!.n).toBe(1);
    expect(audit.rows[0]!.data.email).toBe(email);
    expect(audit.rows[0]!.data.role).toBe('chartered_accountant');
  });

  it('records no password, token, link or nonce in the audit row', async () => {
    const email = `gotrue.audit.${randomUUID()}@example.com`;
    const invite = await createNonceInvite(email, 'chartered_accountant');
    const invited = await gotrueInvite(email, invite.nonce);

    const keys = await db.query<{ keys: string[] }>(
      `select array_agg(k order by k) as keys
         from super_admin_audit_logs s, jsonb_object_keys(s.after_data) k
        where s.actor_id = $1 and s.action = 'ACCOUNT_INVITE_CONSUMED_BY_AUTH'`,
      [invited.id]
    );
    expect(keys.rows[0]!.keys).toEqual(['auth_caller', 'email', 'invite_id', 'role']);

    const raw = await db.query<{ n: number }>(
      `select count(*)::int as n from super_admin_audit_logs where after_data::text like $1`,
      [`%${invite.nonce}%`]
    );
    expect(raw.rows[0]!.n).toBe(0);
  });

  it('GoTrue may re-invite an existing unconfirmed address: no duplicate user, no duplicate profile', async () => {
    const email = `gotrue.retry.${randomUUID()}@example.com`;
    const invite = await createNonceInvite(email, 'business_admin');
    const first = await gotrueInvite(email, invite.nonce);
    expect(first.error).toBeNull();

    // GoTrue reuses the row (invite.go: isCreate = false) and only re-sends the
    // mail; there is no second INSERT, so no second profile can appear.
    await db.query(`update auth.users set invited_at = now() where id = $1`, [first.id]);
    const users = await db.query<{ n: number }>(`select count(*)::int as n from auth.users where lower(email) = $1`, [email]);
    expect(users.rows[0]!.n).toBe(1);
    const profiles = await db.query<{ n: number }>(`select count(*)::int as n from profiles where id = $1`, [first.id]);
    expect(profiles.rows[0]!.n).toBe(1);
  });

  it('gives the separated accounts distinct, non-colliding placeholder phones', async () => {
    // The bug this suite found: both privileged accounts were created without a
    // phone, so the second insert raised phone_already_registered and the
    // account could never be created at all.
    const baEmail = `phone.ba.${randomUUID()}@example.com`;
    const caEmail = `phone.ca.${randomUUID()}@example.com`;
    const ba = await gotrueInvite(baEmail, (await createNonceInvite(baEmail, 'business_admin')).nonce);
    const ca = await gotrueInvite(caEmail, (await createNonceInvite(caEmail, 'chartered_accountant')).nonce);
    expect(ba.error).toBeNull();
    expect(ca.error).toBeNull();

    const phones = await db.query<{ phone: string }>(`select phone from profiles where id in ($1, $2)`, [ba.id, ca.id]);
    expect(phones.rows).toHaveLength(2);
    expect(phones.rows[0]!.phone).not.toBe(phones.rows[1]!.phone);
    // Still a placeholder no registration form can produce, and never NULL.
    for (const row of phones.rows) expect(row.phone).toMatch(/^__privileged_(business_admin|chartered_accountant)_/);
  });
});

describe('the defences are unchanged', () => {
  it('refuses a public signup of an invited address that carries no nonce', async () => {
    const email = `public.hijack.${randomUUID()}@example.com`;
    await createNonceInvite(email, 'business_admin');

    // The Auth server is still the caller (it is for every public signup), so
    // this fails ONLY because the nonce is absent.
    const error = await db
      .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUUID(),
        email,
        JSON.stringify({ full_name: 'Stranger' }),
      ])
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/account_invite_email_unverified/);

    const invite = await db.query<{ consumed_at: string | null }>(
      `select consumed_at from account_invites where email = $1`,
      [email]
    );
    expect(invite.rows[0]!.consumed_at).toBeNull();
  });

  it('refuses a WRONG nonce — an address reservation plus a guess is not proof', async () => {
    const email = `wrong.nonce.${randomUUID()}@example.com`;
    await createNonceInvite(email, 'business_admin');

    const error = await db
      .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUUID(),
        email,
        JSON.stringify({ account_invite_nonce: 'f'.repeat(64) }),
      ])
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/account_invite_email_unverified/);
  });

  it('refuses an API role (anon/authenticated) outright', async () => {
    const email = `api.caller.${randomUUID()}@example.com`;
    const invite = await createNonceInvite(email, 'business_admin');
    // Even WITH the correct nonce, an API role has no INSERT privilege on
    // auth.users, so no nonce can ever be presented from the browser.
    const error = await errorOf(db, 'authenticated', (tx) =>
      tx.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUUID(),
        email,
        JSON.stringify({ account_invite_nonce: invite.nonce }),
      ])
    );
    expect(error).toMatch(/permission denied/);
  });

  it('a nonce-less (legacy) invitation CANNOT be consumed by a fresh insert — the escalation this suite caught', async () => {
    const email = `legacy.hijack.${randomUUID()}@example.com`;
    // The 4-argument RPC keeps working and records no hash: a legacy invite.
    await as(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite($1, 'chartered_accountant'::public.user_role, 72, null)`, [email])
    );
    const error = await db
      .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUUID(),
        email,
        JSON.stringify({ full_name: 'Stranger', phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}` }),
      ])
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/account_invite_email_unverified/);
  });

  it('a nonce-less invitation still works for the DIRECT path (createUser with email_confirm: true)', async () => {
    const email = `legacy.direct.${randomUUID()}@example.com`;
    await as(db, superAdmin, (tx) =>
      tx.query(`select public.create_account_invite($1, 'business_admin'::public.user_role, 72, null)`, [email])
    );
    const id = randomUUID();
    // lib/admin/account-actions.ts calls createUser({ email, password,
    // email_confirm: true, user_metadata: { full_name, phone: placeholder } }).
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ($1, $2, $3, now())`,
      [id, email, JSON.stringify({ full_name: 'Ajay Kumar', phone: '__privileged_business_admin__' })]
    );
    expect((await profileOf(id))?.role).toBe('business_admin');

    const audit = await db.query<{ n: number }>(
      `select count(*)::int as n from super_admin_audit_logs
        where action = 'ACCOUNT_INVITE_CONSUMED_LEGACY' and actor_id = $1`,
      [id]
    );
    expect(audit.rows[0]!.n).toBe(1);
  });

  it('an expired or revoked invitation is still refused and deletes nothing', async () => {
    const email = `expired.${randomUUID()}@example.com`;
    const invite = await createNonceInvite(email, 'chartered_accountant');
    await db.query(
      `update account_invites
          set created_at = now() - interval '8 days', expires_at = now() - interval '1 day'
        where email = $1`,
      [email]
    );
    const error = await db
      .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUUID(),
        email,
        JSON.stringify({ account_invite_nonce: invite.nonce }),
      ])
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/account_invite_inactive/);

    const rows = await db.query<{ n: number }>(`select count(*)::int as n from account_invites where email = $1`, [email]);
    expect(rows.rows[0]!.n).toBe(1);
  });

  it('never assigns a role from client user_metadata', async () => {
    const email = `roleforge.${randomUUID()}@example.com`;
    const error = await db
      .query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
        randomUUID(),
        email,
        JSON.stringify({
          full_name: 'Forger',
          phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}`,
          area_id: area,
          role: 'super_admin',
          account_type: 'seller',
        }),
      ])
      .then(() => null)
      .catch((e: Error) => e.message);
    expect(error).toMatch(/seller_invite_required/);
  });

  it('a retailer signup still becomes a pending retailer in a real area', async () => {
    const email = `retailer.${randomUUID()}@example.com`;
    const id = randomUUID();
    await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
      id,
      email,
      JSON.stringify({
        full_name: 'Ordinary Retailer',
        phone: `+91${Math.floor(1e9 + Math.random() * 8e9)}`,
        area_id: area,
        shop_name: 'Shop',
        address: 'Address',
      }),
    ]);
    expect((await profileOf(id))?.role).toBe('retailer');
    const retailer = await db.query<{ status: string }>(`select status::text as status from retailers where id = $1`, [id]);
    expect(retailer.rows[0]!.status).toBe('pending_approval');
  });
});

describe('rollback', () => {
  it('restores the pre-0133 body and re-opens the invite-insert failure', async () => {
    const fresh = await createMigratedDb();
    try {
      const owner = await createSuperAdmin(fresh);
      const nonce = 'a'.repeat(64);
      await as(fresh, owner.id, (tx) =>
        tx.query(`select public.create_account_invite($1, 'business_admin'::public.user_role, 72, null, $2)`, [
          'rollback@example.com',
          sha256(nonce),
        ])
      );

      await fresh.exec(adaptMigration(readFileSync(path.join(ROLLBACKS, '0133_invite_nonce_signup_proof.down.sql'), 'utf8')));

      const def = (await fresh.query<{ d: string }>(`select pg_get_functiondef(to_regprocedure('public.handle_new_user()')) as d`)).rows[0]!.d;
      expect(def).not.toContain('account_invite_nonce_hash');

      const error = await fresh
        .query(`insert into auth.users (id, email) values ($1, 'rollback@example.com')`, [randomUUID()])
        .then(() => null)
        .catch((e: Error) => e.message);
      // The exact defect Error D reported: the invitation insert is refused.
      expect(error).toMatch(/account_invite_email_unverified/);
    } finally {
      await fresh.close();
    }
  }, 300_000);
});
