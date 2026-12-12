/**
 * Direct Super Admin account creation (Staff Add screen) — application layer.
 *
 * Drives the REAL Server Action with a mocked Supabase client (the same
 * harness as tests/security-phase0-app.test.ts) and asserts the properties
 * that matter:
 *   - only a Super Admin can create the AJAY GENERAL Business Admin or the CA;
 *     staff, Business Admin and CA callers are refused server-side;
 *   - the owner-pinned addresses are enforced, passwords are confirmed
 *     server-side, and the role is mapped from a closed enum — never read
 *     from a client field;
 *   - duplicates, mis-confirmation and rate limits fail safely with NO
 *     account created;
 *   - partial failures compensate (invite removed / user rolled back);
 *   - the password and the service-role key never appear in audit rows,
 *     state, or client code.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseFixture } from './helpers/supabase-fixture';

const mocks = vi.hoisted(() => ({
  client: vi.fn(),
  service: vi.fn(),
  redirect: vi.fn(),
  getUser: vi.fn(),
  createUser: vi.fn(),
  deleteUser: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.client,
  createServiceRoleClient: mocks.service,
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect, notFound: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { createAccountAction } from '@/lib/admin/account-actions';
import { can } from '@/lib/permissions/permissions';
import {
  DIRECT_CREATE_ACCOUNTS,
  DIRECT_CREATE_ROLE_LABELS,
  privilegedProfilePhone,
} from '@/lib/accounts/rules';

const UID = '00000000-0000-4000-8000-0000000000aa';
const NEW_ID = '00000000-0000-4000-8000-0000000000bb';
const INVITE_ID = '00000000-0000-4000-8000-0000000000cc';
const PASSWORD = 'correct-horse-battery-staple';

const read = (file: string) => readFileSync(path.join(process.cwd(), file), 'utf8');

type Fixture = ReturnType<typeof supabaseFixture>;

/** Service-role client stand-in: routes by table/operation, records deletes. */
function makeService() {
  const state = {
    profileRow: {
      data: { role: 'business_admin', full_name: 'Ajay Kumar', is_active: true } as Record<string, unknown> | null,
      error: null as { message: string } | null,
    },
    deletes: [] as Array<{ table: string; filters: Array<[string, unknown]> }>,
  };
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let op = 'select';
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return q;
    };
    q.is = (column: string, value: unknown) => {
      filters.push([column, value]);
      return q;
    };
    q.delete = () => {
      op = 'delete';
      return q;
    };
    q.maybeSingle = async () =>
      table === 'profiles'
        ? { data: state.profileRow.data, error: state.profileRow.error }
        : { data: null, error: null };
    q.then = (onFulfilled?: unknown, onRejected?: unknown) => {
      if (op === 'delete') state.deletes.push({ table, filters: [...filters] });
      return Promise.resolve({ data: null, error: null }).then(onFulfilled as never, onRejected as never);
    };
    return q;
  };
  const client = {
    auth: { admin: { createUser: mocks.createUser, deleteUser: mocks.deleteUser } },
    from,
  };
  return { client, state };
}

let service: ReturnType<typeof makeService>;

function sessionClient(tables: Record<string, object[]>, rpcResult?: { data: unknown; error: unknown }) {
  const db = supabaseFixture(tables) as Fixture & Record<string, unknown>;
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    db.rpcs.push({ name, args });
    return rpcResult ?? { data: INVITE_ID, error: null };
  });
  Object.assign(db, { auth: { getUser: mocks.getUser, signUp: vi.fn() }, rpc });
  return db;
}

function superAdminSession(tables: Record<string, object[]> = {}, rpcResult?: { data: unknown; error: unknown }) {
  const db = sessionClient(
    {
      profiles: [{ id: UID, role: 'super_admin', full_name: 'Owner', is_active: true }],
      super_admin_audit_logs: [],
      ...tables,
    },
    rpcResult
  );
  mocks.client.mockReturnValue(db);
  return db;
}

function privilegedForm(overrides: Record<string, string> = {}) {
  const form = new FormData();
  const values: Record<string, string> = {
    accountType: 'business_admin',
    fullName: 'Ajay Kumar',
    email: DIRECT_CREATE_ACCOUNTS.business_admin.email,
    password: PASSWORD,
    confirmPassword: PASSWORD,
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) form.set(key, value);
  return form;
}

function staffSession(role: 'staff' | 'salesman') {
  return sessionClient({
    profiles: [{ id: UID, role, full_name: 'Staff Person', is_active: true }],
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.redirect.mockImplementation((to: string) => {
    throw new Error(`redirect:${to}`);
  });
  mocks.getUser.mockResolvedValue({ data: { user: { id: UID, email: 'owner@test.local' } } });
  mocks.createUser.mockResolvedValue({ data: { user: { id: NEW_ID } }, error: null });
  mocks.deleteUser.mockResolvedValue({ data: {}, error: null });
  service = makeService();
  mocks.service.mockReturnValue(service.client);
});

// ---------------------------------------------------------------------------
// Positive paths — Super Admin creates both privileged accounts
// ---------------------------------------------------------------------------

describe('Super Admin direct creation — allowed', () => {
  it('creates the AJAY GENERAL Business Admin with the owner-set password', async () => {
    service.state.profileRow.data = { role: 'business_admin', full_name: 'Ajay Kumar', is_active: true };
    const db = superAdminSession();

    const state = await createAccountAction(null, privilegedForm());

    expect(state?.created).toEqual({
      fullName: 'Ajay Kumar',
      email: 'maharaniownerb2b@gmail.com',
      roleLabel: DIRECT_CREATE_ROLE_LABELS.business_admin,
      status: 'Active — email confirmed',
    });
    // The password never appears in any returned state.
    expect(JSON.stringify(state)).not.toContain(PASSWORD);

    // The authorization was reserved for the pinned address and exact role.
    expect(db.rpcs).toHaveLength(1);
    expect(db.rpcs[0]!.name).toBe('create_account_invite');
    expect(db.rpcs[0]!.args).toMatchObject({
      p_email: 'maharaniownerb2b@gmail.com',
      p_role: 'business_admin',
      p_expires_hours: 1,
      p_label: 'AJAY GENERAL',
    });

    // Auth user created server-side: confirmed, password only in the Auth API
    // call, placeholder phone, and NO role in client-writable metadata.
    expect(mocks.createUser).toHaveBeenCalledTimes(1);
    const createArgs = mocks.createUser.mock.calls[0]![0] as {
      email: string;
      email_confirm: boolean;
      password: string;
      user_metadata: Record<string, unknown>;
    };
    expect(createArgs).toMatchObject({
      email: 'maharaniownerb2b@gmail.com',
      email_confirm: true,
      password: PASSWORD,
    });
    expect(createArgs.user_metadata).toMatchObject({
      full_name: 'Ajay Kumar',
      phone: '__privileged_business_admin__',
    });
    expect(createArgs.user_metadata).not.toHaveProperty('role');
    expect(createArgs.user_metadata).not.toHaveProperty('account_type');

    // Append-only audit row: creator, target, action — never the password.
    const audit = db.queries.find(
      (q) => q.table === 'super_admin_audit_logs' && q.operation === 'insert'
    );
    expect(audit?.payload).toMatchObject({
      actor_id: UID,
      target_id: NEW_ID,
      action: 'ADMIN_ACCOUNT_CREATED',
    });
    expect(JSON.stringify(audit?.payload)).not.toContain(PASSWORD);
    expect(String((audit?.payload as { after_data?: { role?: string } }).after_data?.role)).toBe(
      'business_admin'
    );

    // No rollback: the verified role matched, so no deleteUser happened.
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it('creates the Chartered Accountant with its own pinned address', async () => {
    service.state.profileRow.data = {
      role: 'chartered_accountant',
      full_name: 'CA Person',
      is_active: true,
    };
    const db = superAdminSession();

    const state = await createAccountAction(
      null,
      privilegedForm({
        accountType: 'chartered_accountant',
        fullName: 'CA Person',
        email: DIRECT_CREATE_ACCOUNTS.chartered_accountant.email,
      })
    );

    expect(state?.created).toEqual({
      fullName: 'CA Person',
      email: 'maharanicab2b@gmail.com',
      roleLabel: DIRECT_CREATE_ROLE_LABELS.chartered_accountant,
      status: 'Active — email confirmed',
    });
    expect(db.rpcs[0]!.args).toMatchObject({
      p_email: 'maharanicab2b@gmail.com',
      p_role: 'chartered_accountant',
      p_label: null,
    });
    const createArgs = mocks.createUser.mock.calls[0]![0] as { user_metadata: Record<string, unknown> };
    expect(createArgs.user_metadata.phone).toBe('__privileged_chartered_accountant__');
    expect(JSON.stringify(state)).not.toContain(PASSWORD);
  });

  it('accepts the owner-typed capitalisation of the pinned address', async () => {
    service.state.profileRow.data = { role: 'business_admin', full_name: 'Ajay Kumar', is_active: true };
    const db = superAdminSession();

    const state = await createAccountAction(
      null,
      privilegedForm({ email: 'Maharaniownerb2b@gmail.com' })
    );

    expect(state?.created?.email).toBe('maharaniownerb2b@gmail.com');
    expect(db.rpcs[0]!.args).toMatchObject({ p_email: 'maharaniownerb2b@gmail.com' });
  });
});

// ---------------------------------------------------------------------------
// Negative paths — every non-Super-Admin role is refused server-side
// ---------------------------------------------------------------------------

describe('privileged creation — refused for every other role', () => {
  it.each([
    ['staff', 'business_admin'],
    ['salesman', 'chartered_accountant'],
    ['business_admin', 'business_admin'],
    ['business_admin', 'chartered_accountant'],
    ['chartered_accountant', 'business_admin'],
    ['chartered_accountant', 'chartered_accountant'],
    ['admin', 'business_admin'],
  ] as const)('a %s cannot create a %s account', async (callerRole, accountType) => {
    const db = sessionClient({
      profiles: [{ id: UID, role: callerRole, full_name: 'Caller', is_active: true }],
      super_admin_audit_logs: [],
    });
    mocks.client.mockReturnValue(db);

    await expect(
      createAccountAction(null, privilegedForm({ accountType }))
    ).rejects.toThrow('Super Admin authorization required');
    expect(db.rpcs).toHaveLength(0);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it('plain staff cannot use the staff-creation delegation either', async () => {
    const db = staffSession('staff');
    mocks.client.mockReturnValue(db);

    const form = privilegedForm({ accountType: 'staff', role: 'staff', phone: '9876543210' });
    await expect(createAccountAction(null, form)).rejects.toThrow(/requires "team.manage"/);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Validation, duplicates, rate limit and compensation
// ---------------------------------------------------------------------------

describe('privileged creation — safe refusals and compensation', () => {
  it('rejects a mismatched password confirmation before any database call', async () => {
    const db = superAdminSession();
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(
      null,
      privilegedForm({ confirmPassword: 'different-password' })
    );

    expect(state).toEqual({ error: 'Passwords do not match.' });
    expect(db.rpcs).toHaveLength(0);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it('refuses any address other than the owner-pinned one', async () => {
    const db = superAdminSession();
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(
      null,
      privilegedForm({ email: 'someone-else@example.com' })
    );

    expect(state?.error).toContain('owner-supplied address');
    expect(db.rpcs).toHaveLength(0);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it('refuses an account type outside the closed enum (super_admin is not one)', async () => {
    const db = superAdminSession();
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(null, privilegedForm({ accountType: 'super_admin' }));

    expect(state).toEqual({ error: 'Choose a valid account type.' });
    expect(db.rpcs).toHaveLength(0);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it('surfaces the database duplicate-invite refusal without creating anything', async () => {
    const db = superAdminSession(
      {},
      {
        data: null,
        error: { message: 'ACCOUNT_INVITE_DUPLICATE: a live invitation already exists for this email.' },
      }
    );
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(null, privilegedForm());

    expect(state?.error).toContain('ACCOUNT_INVITE_DUPLICATE');
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it('maps an existing-auth-user failure and removes the reserved invite', async () => {
    const db = superAdminSession();
    mocks.client.mockReturnValue(db);
    mocks.createUser.mockResolvedValue({
      data: null,
      error: { message: 'A user with this email address has already been registered' },
    });

    const state = await createAccountAction(null, privilegedForm());

    expect(state).toEqual({ error: 'An account with this email already exists.' });
    const inviteCleanup = service.state.deletes.find(
      (d) => d.table === 'account_invites' && d.filters.some(([column]) => column === 'id')
    );
    expect(inviteCleanup?.filters).toContainEqual(['id', INVITE_ID]);
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it('rolls the account back when the created role does not match', async () => {
    service.state.profileRow.data = { role: 'retailer', full_name: 'Wrong', is_active: true };
    const db = superAdminSession();
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(null, privilegedForm());

    expect(state?.error).toContain('rolled back');
    expect(mocks.deleteUser).toHaveBeenCalledWith(NEW_ID);
    expect(JSON.stringify(state)).not.toContain(PASSWORD);
  });

  it('refuses when the privileged role already exists (pre-check)', async () => {
    const db = superAdminSession({
      profiles: [
        { id: UID, role: 'super_admin', full_name: 'Owner', is_active: true },
        { id: NEW_ID, role: 'business_admin', full_name: 'Ajay Kumar', is_active: true },
      ],
    });
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(null, privilegedForm());

    expect(state?.error).toContain('already exists');
    expect(db.rpcs).toHaveLength(0);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });

  it('rate-limits to 5 privileged attempts per Super Admin per 15 minutes', async () => {
    const recent = new Date().toISOString();
    const db = superAdminSession({
      super_admin_audit_logs: Array.from({ length: 5 }, (_, i) => ({
        id: `00000000-0000-4000-8000-0000000000${i}`,
        actor_id: UID,
        action: i % 2 === 0 ? 'ACCOUNT_INVITE_CREATED' : 'ADMIN_ACCOUNT_CREATED',
        created_at: recent,
      })),
    });
    mocks.client.mockReturnValue(db);

    const state = await createAccountAction(null, privilegedForm());

    expect(state?.error).toContain('Rate limit');
    expect(db.rpcs).toHaveLength(0);
    expect(mocks.createUser).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Source-level guarantees (things a runtime mock cannot prove)
// ---------------------------------------------------------------------------

describe('source-level security guarantees', () => {
  it('the action is a Server Action with no password logging', () => {
    const src = read('lib/admin/account-actions.ts');
    expect(src.startsWith("'use server';")).toBe(true);
    expect(src).not.toMatch(/console\.(log|info|warn|error|debug)/);
    expect(src).toContain('requireSuperAdmin');
    expect(src).toContain('email_confirm: true');
    // The role for privileged types comes from the closed enum, never from
    // a client `role` field.
    expect(src).not.toMatch(/formData\.get\('role'\)/);
    expect(src).toContain('DIRECT_CREATE_ACCOUNTS');
  });

  it('the form never touches the service-role key or renders a password back', () => {
    const src = read('components/admin/account-create-form.tsx');
    expect(src).not.toMatch(/SUPABASE_SERVICE_ROLE|createServiceRoleClient|NEXT_PUBLIC_SUPABASE/);
    expect(src).toContain('Account type');
    expect(src).toContain('Confirm password');
    expect(src).toContain('aria-label={showPassword ? ');
    expect(src).toContain('account-created');
    // The success panel renders name/email/role/status only.
    const panel = src.slice(src.indexOf('data-testid="account-created"'));
    expect(panel).toContain('Account status');
    expect(panel).not.toContain('{created.password}');
  });

  it('pins the owner-supplied addresses and safe placeholder phones', () => {
    expect(DIRECT_CREATE_ACCOUNTS.business_admin.email).toBe('maharaniownerb2b@gmail.com');
    expect(DIRECT_CREATE_ACCOUNTS.chartered_accountant.email).toBe('maharanicab2b@gmail.com');
    expect(DIRECT_CREATE_ACCOUNTS.business_admin.fullName).toBe('Ajay Kumar');
    const baPhone = privilegedProfilePhone('business_admin');
    const caPhone = privilegedProfilePhone('chartered_accountant');
    expect(baPhone).not.toBe(caPhone);
    // Neither can collide with a real 10-digit mobile number.
    expect(baPhone).not.toMatch(/^[6-9]\d{9}$/);
    expect(caPhone).not.toMatch(/^[6-9]\d{9}$/);
  });

  it('Business Admin and CA hold neither team.manage nor accounts.invite', () => {
    expect(can('business_admin', 'team.manage')).toBe(false);
    expect(can('business_admin', 'accounts.invite')).toBe(false);
    expect(can('chartered_accountant', 'team.manage')).toBe(false);
    expect(can('chartered_accountant', 'accounts.invite')).toBe(false);
    expect(can('staff', 'team.manage')).toBe(false);
    expect(can('super_admin', 'team.manage')).toBe(true);
    expect(can('super_admin', 'accounts.invite')).toBe(true);
  });
});
