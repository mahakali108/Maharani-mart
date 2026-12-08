import { redirect } from 'next/navigation';
import Link from 'next/link';
import { FileSpreadsheet, ShieldCheck } from 'lucide-react';
import { requireUser } from '@/lib/auth/session';
import { ROLE_LABELS, isRoleAllowedForPath } from '@/lib/auth/roles';
import { logoutAction } from '@/lib/auth/actions';

/**
 * Chartered Accountant workspace.
 *
 * Four independent gates protect /ca/*:
 *   1. `middleware.ts` — authenticated + active + role prefix `/ca`
 *      (chartered_accountant, super_admin, admin).
 *   2. THIS layout — the same role-prefix rule re-evaluated server-side, so a
 *      direct RSC render cannot paint the CA surface for a retailer, salesman,
 *      staff member or Business Admin.
 *   3. `requirePagePermission('finance.reports.view')` in the page.
 *   4. The database — migration 0128 denies a CA session every direct table
 *      read/write, and 0129's report functions assert the role themselves.
 *
 * The CA has no operational navigation at all: one page, read-only reports.
 */
export default async function CaLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!isRoleAllowedForPath(user.role, '/ca')) {
    redirect('/unauthorized');
  }

  return (
    <div className="min-h-screen bg-ink-50">
      <header className="sticky top-0 z-30 border-b border-ink-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-950">
              <FileSpreadsheet className="h-5 w-5 text-white" />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink-950">Chartered Accountant — preparation data</p>
              <p className="flex items-center gap-1 text-xs text-ink-500">
                <ShieldCheck className="h-3.5 w-3.5 text-mint-600" />
                {ROLE_LABELS[user.role]} · read-only · no filing, no GSTN
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/ca/reports" className="text-xs font-medium text-ink-600 hover:text-ink-900">
              Reports
            </Link>
            <form action={logoutAction}>
              <button
                type="submit"
                className="flex h-9 items-center rounded-lg border border-ink-200 px-2.5 text-xs font-medium text-ink-600 transition hover:bg-ink-50"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl px-4 py-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-6">
        {children}
      </main>
    </div>
  );
}
