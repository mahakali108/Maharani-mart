/**
 * Accounts & Access — RPC contract, error classification and no-leak guards.
 *
 * WHY THIS SUITE EXISTS
 *   Production showed the raw PostgREST error
 *   ("Could not find the function public.super_admin_account_overview without
 *   parameters in the schema cache") on /admin/accounts, because migration
 *   0129 was never applied to the live database. The fix had to satisfy three
 *   things at once, and each is pinned here:
 *
 *   1. CONTRACT — the page calls a ZERO-argument RPC whose name, schema,
 *      return columns, security mode and grants are exactly what migration
 *      0129 defines, with exactly ONE definition in the whole migration set
 *      (no duplicate function, no second migration).
 *   2. CLASSIFICATION — a failed read becomes one of three honest states
 *      (not deployed / permission denied / database error) with a stable
 *      diagnostic reference, never the raw message.
 *   3. NO LEAK — the raw database message, credentials-adjacent detail and
 *      fake zeros never reach the user-facing copy.
 *
 * The executed proof (RLS, EXECUTE grants, raised errors of real calls) lives
 * in tests/accounts-invitations-db.test.ts; this file is the fast,
 * deterministic contract layer.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyAccountsFailure, overviewCounts, type OverviewRow } from '@/lib/accounts/overview';

const ROOT = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8');

const RAW_PGRST202 =
  'Could not find the function public.super_admin_account_overview without parameters in the schema cache';

// ---------------------------------------------------------------------------
// 1. Migration contract — one function, one definition, exact signature
// ---------------------------------------------------------------------------

describe('super_admin_account_overview migration contract', () => {
  const definingFiles = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .filter((file) =>
      /create\s+or\s+replace\s+function\s+public\.super_admin_account_overview\s*\(/i.test(
        readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')
      )
    );

  it('is defined exactly once in the migration set — no duplicate or parallel migration', () => {
    expect(definingFiles).toEqual(['0129_account_invitations_and_ca_reporting.sql']);
  });

  const migration = read('supabase/migrations/0129_account_invitations_and_ca_reporting.sql');
  const definition = migration.slice(
    migration.search(/create\s+or\s+replace\s+function\s+public\.super_admin_account_overview/i),
    migration.search(/revoke\s+all\s+on\s+function\s+public\.super_admin_account_overview/i)
  );

  it('takes NO parameters — the signature the page invokes', () => {
    expect(definition).toMatch(/public\.super_admin_account_overview\(\s*\)/);
    // No alternate overloaded signature exists in the file either.
    expect(definition).not.toMatch(/public\.super_admin_account_overview\([^)]+\w/);
  });

  it('returns exactly the columns the page renders, and nothing credential-shaped', () => {
    for (const column of ['user_id uuid', 'email text', 'role public.user_role', 'is_active boolean', 'created_at timestamptz', 'last_sign_in_at timestamptz']) {
      expect(definition).toContain(column);
    }
    for (const forbidden of ['password', 'encrypted_password', 'token', 'raw_user_meta_data', 'phone']) {
      expect(definition).not.toMatch(new RegExp(`\\b${forbidden}\\b`, 'i'));
    }
  });

  it('is SECURITY DEFINER with a pinned search_path and a Super Admin assertion as the first statement', () => {
    expect(definition).toContain('security definer');
    expect(definition).toContain('set search_path = public, pg_temp');
    const firstRaise = definition.indexOf('raise exception');
    const authCheck = definition.indexOf("auth.role() is distinct from 'authenticated'");
    const roleCheck = definition.indexOf("public.current_user_role() is distinct from 'super_admin'");
    expect(authCheck).toBeGreaterThan(-1);
    expect(roleCheck).toBeGreaterThan(authCheck);
    expect(firstRaise).toBeGreaterThan(roleCheck);
  });

  it('grants EXECUTE to authenticated only and reads last sign-in from auth.users', () => {
    expect(migration).toContain('revoke all on function public.super_admin_account_overview() from public, anon;');
    expect(migration).toContain('grant execute on function public.super_admin_account_overview() to authenticated;');
    expect(definition).toContain('join auth.users u on u.id = p.id');
    expect(definition).toContain('u.last_sign_in_at');
  });

  it('is the object the rollback drops — the pair stays reversible', () => {
    const rollback = read('supabase/rollbacks/0129_account_invitations_and_ca_reporting.down.sql');
    expect(rollback).toContain('drop function if exists public.super_admin_account_overview();');
  });
});

// ---------------------------------------------------------------------------
// 2. Page contract — right RPC, right guard, no raw message in the UI path
// ---------------------------------------------------------------------------

describe('/admin/accounts page contract', () => {
  const page = read('app/admin/accounts/page.tsx');

  it('invokes the zero-argument RPC by its exact name', () => {
    expect(page).toContain("supabase.rpc('super_admin_account_overview' as never)");
    // Any second argument would break the PostgREST resolution contract.
    expect(page).not.toMatch(/rpc\(\s*'super_admin_account_overview'\s*,/);
  });

  it('runs the Super Admin page guard before any data access', () => {
    const guard = page.indexOf('await requireSuperAdminPage()');
    const client = page.indexOf('await createClient()');
    expect(guard).toBeGreaterThan(-1);
    expect(client).toBeGreaterThan(guard);
  });

  it('classifies both reads instead of rendering raw error text', () => {
    expect(page).toContain("classifyAccountsFailure(inviteResult.error, 'invitations')");
    expect(page).toContain("classifyAccountsFailure(overviewResult.error, 'overview')");
    // The pre-fix render path — gone.
    expect(page).not.toContain('Account overview unavailable:');
    expect(page).not.toContain('overviewError.message');
  });

  it('renders counts only when the overview read succeeded', () => {
    expect(page).toContain('{!overviewFailure ? (');
    expect(page).toContain('{counts.businessAdmins}');
    expect(page).toContain('{counts.accountants}');
  });
});

// ---------------------------------------------------------------------------
// 3. Classification — four honest states, stable reference, no message leak
// ---------------------------------------------------------------------------

describe('classifyAccountsFailure', () => {
  it('maps the production PGRST202 failure to "not deployed" with a migration reference', () => {
    const failure = classifyAccountsFailure(
      { code: 'PGRST202', message: RAW_PGRST202 },
      'overview'
    );
    expect(failure.kind).toBe('not_deployed');
    expect(failure.title).toBe('Account overview is not deployed in this database');
    expect(failure.reference).toContain('PGRST202');
    expect(failure.reference).toContain('public.super_admin_account_overview');
    expect(failure.reference).toContain('migration 0129');
    // The raw message never survives classification.
    expect(JSON.stringify(failure)).not.toContain('schema cache');
    expect(JSON.stringify(failure)).not.toContain('Could not find the function');
  });

  it('detects a missing object from the message alone when no code exists', () => {
    const failure = classifyAccountsFailure({ message: RAW_PGRST202 }, 'overview');
    expect(failure.kind).toBe('not_deployed');
    expect(failure.reference).toContain('PGRST202');
  });

  it('maps a missing account_invites table to the same root cause', () => {
    const failure = classifyAccountsFailure(
      { code: '42P01', message: 'relation "public.account_invites" does not exist' },
      'invitations'
    );
    expect(failure.kind).toBe('not_deployed');
    expect(failure.title).toBe('Invitations are not deployed in this database');
    expect(failure.reference).toContain('public.account_invites');
    expect(failure.reference).toContain('migration 0129');
  });

  it('maps 42501 / the function\'s own refusal to "permission denied"', () => {
    for (const error of [
      { code: '42501', message: 'Super Admin authorization required.' },
      { code: '42501', message: 'permission denied for function super_admin_account_overview' },
      { message: 'permission denied for table account_invites' },
    ]) {
      const failure = classifyAccountsFailure(error, 'overview');
      expect(failure.kind).toBe('permission_denied');
      expect(failure.title).toBe('Permission denied — Super Admin only');
      expect(failure.guidance).toContain('Ayush Kumar');
    }
  });

  it('maps anything else to a database error with a deterministic reference', () => {
    const error = { code: null as string | null, message: 'server closed the connection unexpectedly' };
    const failure = classifyAccountsFailure(error, 'overview');
    expect(failure.kind).toBe('database_error');
    expect(failure.title).toBe('Database error — account overview could not be loaded');
    expect(failure.reference).toMatch(/^OVW-[0-9a-f]{8} · public\.super_admin_account_overview$/);
    expect(JSON.stringify(failure)).not.toContain('connection unexpectedly');

    // Same message → same reference (deterministic), different subject →
    // different prefix, so support can tell the two reads apart.
    expect(classifyAccountsFailure(error, 'overview').reference).toBe(failure.reference);
    expect(classifyAccountsFailure(error, 'invitations').reference.startsWith('INV-')).toBe(true);
  });

  it('never returns the raw message in any field', () => {
    const nasty = { code: 'XX000', message: `password=supersecret ${RAW_PGRST202}` };
    for (const subject of ['overview', 'invitations'] as const) {
      const failure = classifyAccountsFailure(nasty, subject);
      expect(failure.title).not.toContain('password');
      expect(failure.guidance).not.toContain('password');
      expect(failure.reference).not.toContain('password');
      expect(failure.reference).not.toContain('supersecret');
    }
  });
});

describe('overviewCounts', () => {
  const rows: OverviewRow[] = [
    { user_id: '1', email: 'owner@test.local', role: 'super_admin', is_active: true, created_at: 'x', last_sign_in_at: null },
    { user_id: '2', email: 'ajay@test.local', role: 'business_admin', is_active: true, created_at: 'x', last_sign_in_at: null },
    { user_id: '3', email: 'ca1@test.local', role: 'chartered_accountant', is_active: true, created_at: 'x', last_sign_in_at: null },
    { user_id: '4', email: 'ca2@test.local', role: 'chartered_accountant', is_active: false, created_at: 'x', last_sign_in_at: null },
    { user_id: '5', email: 'staff@test.local', role: 'staff', is_active: true, created_at: 'x', last_sign_in_at: null },
  ];

  it('counts only from the rows it is given', () => {
    expect(overviewCounts(rows)).toEqual({ total: 5, businessAdmins: 1, accountants: 2 });
  });

  it('returns genuine zeros for a successfully loaded empty list', () => {
    expect(overviewCounts([])).toEqual({ total: 0, businessAdmins: 0, accountants: 0 });
  });
});
