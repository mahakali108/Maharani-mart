import { KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requireSuperAdminPage } from '@/lib/admin/control-center/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import {
  AccountStatusForm,
  InviteForm,
  RevokeInviteForm,
} from '@/components/admin/accounts-manager';
import { RetryButton } from '@/components/admin/retry-button';
import {
  classifyAccountsFailure,
  overviewCounts,
  type AccountsFailure,
  type OverviewRow,
} from '@/lib/accounts/overview';
import {
  INVITE_ROLE_LABELS,
  invitationState,
  isInvitableRole,
  type InvitationLike,
} from '@/lib/accounts/rules';
import { ROLE_LABELS } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';

interface InviteRow extends InvitationLike {
  id: string;
  email: string;
  role: string;
  label: string | null;
  created_at: string;
  invitation_sent_at: string | null;
}

const STATE_STYLES: Record<string, string> = {
  pending: 'bg-mint-50 text-mint-800 border-mint-200',
  consumed: 'bg-ink-50 text-ink-700 border-ink-200',
  revoked: 'bg-warning-50 text-warning-900 border-warning-200',
  expired: 'bg-warning-50 text-warning-900 border-warning-200',
};

function formatDate(value: string | null): string {
  if (!value) return 'never';
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * The ONE failure surface for this page. It renders only the classified
 * title / guidance / diagnostic reference — never the raw database message,
 * never a fake zero, never the empty state. The full error is logged
 * server-side (Vercel) for the operator instead.
 */
function FailurePanel({ subject, failure }: { subject: string; failure: AccountsFailure }) {
  return (
    <div role="alert" className="space-y-3 rounded-xl border border-warning-200 bg-warning-50 px-4 py-3">
      <div className="space-y-1">
        <p className="text-sm font-medium text-warning-900">{failure.title}</p>
        <p className="text-xs leading-relaxed text-warning-800">{failure.guidance}</p>
      </div>
      <p className="text-xs text-warning-800">
        Diagnostic reference ({subject}): <code className="font-mono">{failure.reference}</code>
      </p>
      <RetryButton />
    </div>
  );
}

/**
 * /admin/accounts — the ONLY place a separated Business Admin or CA account is
 * created, revoked, deactivated or reactivated.
 *
 * Guards:
 *   * middleware + app/admin/layout.tsx (Super Admin / admin / allowlisted
 *     Business Admin reach /admin at all);
 *   * `requireSuperAdminPage()` here — a plain admin or a Business Admin is
 *     redirected to /unauthorized, so the page never renders for them;
 *   * the underlying Server Actions and the database RPCs re-check
 *     `current_user_role() = 'super_admin'`.
 *
 * Read states (lib/accounts/overview.ts owns the classification):
 *   * success + rows  → real table, real counts;
 *   * success + zero  → genuine empty state, the ONLY place 0 is shown;
 *   * failure         → FailurePanel with title/guidance/reference + retry.
 *     A failed read is NEVER rendered as zero counts or "No invitations yet."
 *
 * No account is created by opening this page, and no email address is ever
 * generated: the owner types the real one.
 */
export default async function AccountsPage() {
  await requireSuperAdminPage();
  const supabase = await createClient();

  const [inviteResult, overviewResult] = await Promise.all([
    supabase
      .from('account_invites' as never)
      .select('id, email, role, label, created_at, expires_at, consumed_at, revoked_at, invitation_sent_at' as never)
      .order('created_at' as never, { ascending: false })
      .limit(100)
      .returns<InviteRow[]>(),
    // The RPC is added by migration 0129, so it is not in the generated
    // Database types yet; the explicit cast keeps the result typed without
    // pretending the function is guaranteed to exist at runtime (an un-migrated
    // database returns an error, classified below instead of being rendered).
    supabase.rpc('super_admin_account_overview' as never) as unknown as Promise<{
      data: OverviewRow[] | null;
      error: { code?: string | null; message: string } | null;
    }>,
  ]);

  // Raw database detail stays server-side (Vercel logs) — the UI gets the
  // classified failure with its diagnostic reference only.
  if (inviteResult.error) {
    console.error(
      '[admin/accounts] invitations read failed:',
      inviteResult.error.code ?? 'no-code',
      inviteResult.error.message
    );
  }
  if (overviewResult.error) {
    console.error(
      '[admin/accounts] account overview read failed:',
      overviewResult.error.code ?? 'no-code',
      overviewResult.error.message
    );
  }

  const invitationsFailure = inviteResult.error
    ? classifyAccountsFailure(inviteResult.error, 'invitations')
    : null;
  const overviewFailure = overviewResult.error
    ? classifyAccountsFailure(overviewResult.error, 'overview')
    : null;

  const invitations = invitationsFailure ? [] : (inviteResult.data ?? []);
  const accounts = overviewFailure ? [] : (overviewResult.data ?? []);
  const liveInvites = invitations.filter((row) => invitationState(row) === 'pending');
  const counts = overviewCounts(accounts);

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-950">
            <KeyRound className="h-5 w-5 text-white" />
          </span>
          <h1 className="text-xl font-semibold text-ink-950 sm:text-2xl">Accounts &amp; access</h1>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-ink-500">
          <ShieldCheck className="h-3.5 w-3.5 text-mint-600" />
          Super Admin only · Invite-only accounts · Every action audit logged
        </p>
      </header>

      <div className="rounded-2xl border border-ink-200 bg-white p-4 text-sm text-ink-700">
        <p className="font-medium text-ink-950">Three separate identities, three separate accounts</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-600">
          <li>
            <strong>Ayush Kumar</strong> — website owner / Super Admin. Full platform control. Not created here.
          </li>
          <li>
            <strong>Ajay Kumar (AJAY GENERAL)</strong> — Business Admin. Business operations only; no platform
            ownership, security settings, user management, pricing or GST configuration.
          </li>
          <li>
            <strong>Chartered Accountant</strong> — read-only preparation reports at <code>/ca/reports</code>. Cannot
            change a product, price, stock, order, invoice, user or payment.
          </li>
        </ul>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-4 w-4" /> Invite the Business Admin or the Chartered Accountant
          </CardTitle>
        </CardHeader>
        <p className="mb-4 text-xs leading-relaxed text-ink-500">
          The invitation is one-time, expires (72 hours by default), can be revoked until it is used, and can only
          create the exact role selected. It requires the person&apos;s real email address — this screen never invents
          one, and no password is set here.
        </p>
        <InviteForm />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {invitationsFailure
              ? 'Invitations'
              : `Invitations (${liveInvites.length} live / ${invitations.length} total)`}
          </CardTitle>
        </CardHeader>
        {invitationsFailure ? (
          <FailurePanel subject="invitation list" failure={invitationsFailure} />
        ) : invitations.length === 0 ? (
          <p className="text-sm text-ink-500">No invitations yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="py-2 pr-3">Email</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">State</th>
                  <th className="py-2 pr-3">Created</th>
                  <th className="py-2 pr-3">Expires</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {invitations.map((row) => {
                  const state = invitationState(row);
                  return (
                    <tr key={row.id} className="border-t border-ink-100 align-middle">
                      <td className="py-2 pr-3 text-ink-900">{row.email}</td>
                      <td className="py-2 pr-3 text-ink-700">
                        {isInvitableRole(row.role) ? INVITE_ROLE_LABELS[row.role] : row.role}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STATE_STYLES[state]}`}>
                          {state}
                        </span>
                      </td>
                      <td className="py-2 pr-3 text-xs text-ink-500">{formatDate(row.created_at)}</td>
                      <td className="py-2 pr-3 text-xs text-ink-500">{formatDate(row.expires_at)}</td>
                      <td className="py-2">{state === 'pending' ? <RevokeInviteForm inviteId={row.id} /> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Accounts, status and last sign-in</CardTitle>
        </CardHeader>
        {overviewFailure ? (
          <FailurePanel subject="account overview" failure={overviewFailure} />
        ) : accounts.length === 0 ? (
          <p className="text-sm text-ink-500">
            No accounts exist in this database yet. The first Super Admin is created by the documented database-owner
            bootstrap (migration 0106), not from this screen.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Role</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Last sign-in</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((row) => (
                  <tr key={row.user_id} className="border-t border-ink-100 align-middle">
                    <td className="py-2 pr-3">
                      <p className="text-ink-900">{row.email ?? '(no email on file)'}</p>
                      <p className="text-xs text-ink-500">created {formatDate(row.created_at)}</p>
                    </td>
                    <td className="py-2 pr-3 text-ink-700">{ROLE_LABELS[row.role] ?? row.role}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                          row.is_active
                            ? 'border-mint-200 bg-mint-50 text-mint-800'
                            : 'border-warning-200 bg-warning-50 text-warning-900'
                        }`}
                      >
                        {row.is_active ? 'active' : 'deactivated'}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-xs text-ink-500">{formatDate(row.last_sign_in_at)}</td>
                    <td className="py-2">
                      {row.role === 'super_admin' ? (
                        <span className="text-xs text-ink-400">protected — manage via bootstrap / another Super Admin</span>
                      ) : (
                        <AccountStatusForm userId={row.user_id} active={row.is_active} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {/* Counts are rendered only from a successful read — a failed query
            must never masquerade as 0 · 0. */}
        {!overviewFailure ? (
          <p className="mt-4 text-xs text-ink-500">
            Business Admin accounts: {counts.businessAdmins} · Chartered Accountant accounts: {counts.accountants}.
            Role changes are deliberately not offered here: a role is set once by the invitation, and an existing
            account&apos;s role is changed from Control Center by a Super Admin.
          </p>
        ) : null}
      </Card>
    </div>
  );
}
