import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/session';
import { isRoleAdmittedToPrefix } from '@/lib/auth/roles';
import { AdminShell } from '@/components/layout/admin-shell';
import { loadFooterLinks } from '@/lib/site-content/nav';

/**
 * Admin/Super Admin shell.
 *
 * Three independent gates protect /admin/*, in this order:
 *   1. `middleware.ts` — authenticated + active profile + role prefix
 *      (`ROLE_ROUTE_PREFIXES['/admin']` = super_admin, admin, business_admin).
 *   2. this layout — the SAME role-prefix rule, re-evaluated server-side so a
 *      direct server render (a streamed RSC request, a future rewrite, or
 *      middleware being misconfigured) cannot paint an admin page for a
 *      retailer, staff member, Chartered Accountant or salesman. A Business
 *      Admin is further confined to the operational allowlist in
 *      `lib/auth/roles.ts`, which middleware applies per request path.
 *   3. page-level `requirePermission(...)` / `requirePagePermission(...)` for
 *      narrower powers inside the admin area (e.g. super-admin-only screens).
 *
 * RLS remains the real data boundary; this is defence in depth, exactly like
 * app/staff/layout.tsx and app/salesman/layout.tsx.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  // Prefix-level admission (super_admin, admin, business_admin). The finer
  // Business Admin operational ALLOWLIST is path-specific, so it is enforced by
  // middleware for each request — a layout has no pathname — and again by every
  // page's requirePermission()/requireSuperAdminPage() guard.
  if (!isRoleAdmittedToPrefix(user.role, '/admin')) {
    redirect('/unauthorized');
  }
  const footerLinks = await loadFooterLinks();
  return (
    <AdminShell fullName={user.fullName} role={user.role} footerLinks={footerLinks}>
      {children}
    </AdminShell>
  );
}
