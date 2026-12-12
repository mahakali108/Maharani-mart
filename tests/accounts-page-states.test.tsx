/**
 * @vitest-environment jsdom
 *
 * /admin/accounts — the required read states, rendered, plus the real guard.
 *
 * Production regression this pins: migration 0129 is not applied on the live
 * database, so the account-overview RPC failed with PGRST202 and the page
 * printed that raw database message — while the invitations read (same
 * missing migration, missing table) silently rendered "No invitations yet."
 * and the footer displayed 0 · 0 as if it were truth.
 *
 * The assertions cover BOTH directions, as the repo's other read-failure
 * suites do:
 *   * a failed read → classified failure panel + diagnostic reference +
 *     retry, never the raw message, never fake zeros, never an empty state;
 *   * a successful read with zero rows → the genuine empty state and honest
 *     0 · 0 counts (an "always show an error" regression must not pass);
 *   * the REAL requireSuperAdminPage() guard denies before a single byte of
 *     account data is fetched — unauthenticated, plain admin, Business Admin
 *     and Chartered Accountant alike.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  requireUser: vi.fn(),
  redirect: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }));
// The REAL guard (@/lib/admin/control-center/guard) runs — only the session
// reader beneath it and next/navigation's redirect() are replaced, so the
// role gate under test is the production one.
vi.mock('@/lib/auth/session', () => ({ requireUser: mocks.requireUser }));
vi.mock('next/navigation', () => ({
  redirect: mocks.redirect,
  notFound: vi.fn(),
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
  usePathname: () => '/admin/accounts',
  useSearchParams: () => new URLSearchParams(),
}));
// The invite/status forms are client components with their own Server
// Actions — irrelevant to read-state rendering, so they are stubbed (the
// same pattern tests/admin-page-error-states.test.tsx uses for forms).
vi.mock('@/components/admin/accounts-manager', () => ({
  InviteForm: () => null,
  RevokeInviteForm: () => null,
  AccountStatusForm: () => null,
}));

import { supabaseFixture } from './helpers/supabase-fixture';
import AccountsPage from '@/app/admin/accounts/page';
import AccountsLoading from '@/app/admin/accounts/loading';

const superAdmin = { id: 'owner-1', email: 'owner@test.local', fullName: 'Ayush Kumar', role: 'super_admin' };

const PGRST202 = {
  code: 'PGRST202',
  message: 'Could not find the function public.super_admin_account_overview without parameters in the schema cache',
};
const MISSING_TABLE = {
  code: '42P01',
  message: 'relation "public.account_invites" does not exist',
};

const liveInvite = {
  id: 'invite-1',
  email: 'pending.business.admin@example.com',
  role: 'business_admin',
  label: 'AJAY GENERAL',
  created_at: '2026-12-01T10:00:00.000Z',
  expires_at: '2099-01-01T00:00:00.000Z',
  consumed_at: null,
  revoked_at: null,
  invitation_sent_at: null,
};

const overviewRows = [
  {
    user_id: 'owner-1',
    email: 'owner@test.local',
    role: 'super_admin',
    is_active: true,
    created_at: '2026-01-01T00:00:00.000Z',
    last_sign_in_at: '2026-12-10T09:30:00.000Z',
  },
  {
    user_id: 'ba-1',
    email: 'Maharaniownerb2b@gmail.com',
    role: 'business_admin',
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    last_sign_in_at: null,
  },
  {
    user_id: 'ca-1',
    email: 'maharanicab2b@gmail.com',
    role: 'chartered_accountant',
    is_active: false,
    created_at: '2026-12-02T00:00:00.000Z',
    last_sign_in_at: '2026-12-05T12:00:00.000Z',
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireUser.mockResolvedValue(superAdmin);
  mocks.redirect.mockImplementation((path: string) => {
    throw new Error(`redirect:${path}`);
  });
});

afterEach(cleanup);

// ---------------------------------------------------------------------------
// Access: the real guard denies BEFORE any account data is fetched
// ---------------------------------------------------------------------------

describe('Super Admin gate — no account data without the guard', () => {
  it('fetches nothing for an unauthenticated caller', async () => {
    mocks.requireUser.mockRejectedValue(new Error('Not authenticated'));
    await expect(AccountsPage()).rejects.toThrow(/Not authenticated/);
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it.each([
    ['Business Admin', 'business_admin'],
    ['Chartered Accountant', 'chartered_accountant'],
    ['plain admin', 'admin'],
  ])('fetches nothing for a %s — redirected to /unauthorized', async (_label, role) => {
    mocks.requireUser.mockResolvedValue({ ...superAdmin, role });
    await expect(AccountsPage()).rejects.toThrow('redirect:/unauthorized');
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledWith('/unauthorized');
  });
});

// ---------------------------------------------------------------------------
// Failure states
// ---------------------------------------------------------------------------

describe('failed account overview reads', () => {
  it('shows the "not deployed" state with a diagnostic reference — never the raw PGRST202 message', async () => {
    mocks.createClient.mockReturnValue(
      supabaseFixture(
        {},
        { 'rpc:super_admin_account_overview': PGRST202, account_invites: MISSING_TABLE }
      )
    );
    render(await AccountsPage());

    expect(screen.getAllByRole('alert')).toHaveLength(2);

    const overviewAlert = screen
      .getByText('Account overview is not deployed in this database')
      .closest('[role="alert"]') as HTMLElement;
    const invitesAlert = screen
      .getByText('Invitations are not deployed in this database')
      .closest('[role="alert"]') as HTMLElement;
    expect(overviewAlert).not.toBeNull();
    expect(invitesAlert).not.toBeNull();

    // Diagnostic reference, not raw internals.
    expect(within(overviewAlert).getByText(/PGRST202/)).toBeDefined();
    expect(within(overviewAlert).getByText(/migration 0129/)).toBeDefined();
    expect(within(invitesAlert).getByText(/42P01/)).toBeDefined();

    // Raw database message is gone from the UI.
    expect(screen.queryByText(/Could not find the function/)).toBeNull();
    expect(screen.queryByText(/schema cache/)).toBeNull();
    expect(screen.queryByText(/Account overview unavailable/)).toBeNull();

    // A failed read is not an empty list, and not 0 · 0 either.
    expect(screen.queryByText('No invitations yet.')).toBeNull();
    expect(screen.queryByText(/No accounts exist in this database yet/)).toBeNull();
    expect(screen.queryByText(/Business Admin accounts:/)).toBeNull();

    // Retry option for the temporary/after-migration case.
    expect(screen.getAllByRole('button', { name: /try again/i })).toHaveLength(2);
  });

  it('shows "permission denied" distinctly, without counts or empty state', async () => {
    mocks.createClient.mockReturnValue(
      supabaseFixture(
        { account_invites: [] },
        { 'rpc:super_admin_account_overview': { code: '42501', message: 'Super Admin authorization required.' } }
      )
    );
    render(await AccountsPage());

    expect(screen.getByText('Permission denied — Super Admin only')).toBeDefined();
    expect(screen.getByText(/42501/)).toBeDefined();
    expect(screen.queryByText(/Business Admin accounts:/)).toBeNull();
    expect(screen.queryByText(/No accounts exist in this database yet/)).toBeNull();
    expect(screen.queryByText(/Super Admin authorization required/)).toBeNull();
    // The invitations read SUCCEEDED with zero rows → its genuine empty
    // state is correct and must still appear.
    expect(screen.getByText('No invitations yet.')).toBeDefined();
  });

  it('shows a database error with a stable reference instead of the raw message', async () => {
    mocks.createClient.mockReturnValue(
      supabaseFixture(
        { account_invites: [] },
        {
          'rpc:super_admin_account_overview': {
            code: null,
            message: 'server closed the connection unexpectedly',
          },
        }
      )
    );
    render(await AccountsPage());

    expect(screen.getByText('Database error — account overview could not be loaded')).toBeDefined();
    expect(screen.getByText(/OVW-[0-9a-f]{8}/)).toBeDefined();
    expect(screen.queryByText(/connection unexpectedly/)).toBeNull();
    expect(screen.queryByText(/Business Admin accounts:/)).toBeNull();
    expect(screen.getByRole('button', { name: /try again/i })).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Success states — real data, genuine zeros
// ---------------------------------------------------------------------------

describe('successful account overview reads', () => {
  it('renders real accounts, real counts and the invitation list', async () => {
    mocks.createClient.mockReturnValue(
      supabaseFixture({ account_invites: [liveInvite] }, {}, overviewRows)
    );
    render(await AccountsPage());

    expect(screen.queryAllByRole('alert')).toHaveLength(0);

    // Accounts table: status pills, last sign-in, both separated identities.
    expect(screen.getByText('Maharaniownerb2b@gmail.com')).toBeDefined();
    expect(screen.getByText('maharanicab2b@gmail.com')).toBeDefined();
    // Owner + Business Admin are active; the CA is deactivated.
    expect(screen.getAllByText('active')).toHaveLength(2);
    expect(screen.getByText('deactivated')).toBeDefined();

    // Counts come from the successful response: 1 Business Admin, 1 CA.
    expect(screen.getByText(/Business Admin accounts: 1/)).toBeDefined();
    expect(screen.getByText(/Chartered Accountant accounts: 1/)).toBeDefined();
    expect(screen.queryByText(/Business Admin accounts: 0/)).toBeNull();

    // Invitations card shows its own successful counts.
    expect(screen.getByText('Invitations (1 live / 1 total)')).toBeDefined();
    expect(screen.getByText('pending.business.admin@example.com')).toBeDefined();
    expect(screen.queryByText(/not deployed/)).toBeNull();
  });

  it('shows the genuine empty state with honest 0 · 0 when both reads succeed with no rows', async () => {
    mocks.createClient.mockReturnValue(supabaseFixture({ account_invites: [] }, {}, []));
    render(await AccountsPage());

    expect(screen.queryAllByRole('alert')).toHaveLength(0);
    expect(screen.getByText(/No accounts exist in this database yet/)).toBeDefined();
    expect(screen.getByText('No invitations yet.')).toBeDefined();
    expect(screen.getByText(/Business Admin accounts: 0/)).toBeDefined();
    expect(screen.getByText(/Chartered Accountant accounts: 0/)).toBeDefined();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Loading state
// ---------------------------------------------------------------------------

describe('loading state', () => {
  it('offers a visible loading indicator for the streaming navigation', () => {
    render(<AccountsLoading />);
    expect(screen.getByText(/Loading accounts & access/)).toBeDefined();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
