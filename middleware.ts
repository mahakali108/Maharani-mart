import { NextResponse, type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import { SupabaseConfigurationError } from '@/lib/supabase/env';
import { configurationRequiredResponse } from '@/lib/supabase/configuration-required';
import { homeForRole, isRetiredPath, isRetiredRole, isRoleAllowedForPath, isSupportedRole, type UserRole } from '@/lib/auth/roles';
import type { RetailerStatusEnum } from '@/types/database.types';

interface ProfileRoleActiveRow {
  // Read as a plain string so an unknown or future role value can be refused
  // explicitly instead of being trusted by a cast.
  role: string;
  is_active: boolean;
}

interface RetailerStatusRow {
  status: RetailerStatusEnum;
}

interface AccessPeriodRow {
  status: string;
  expires_at: string | null;
}

// The seller workspace (`/seller/*`) belonged to the multi-seller marketplace
// that migration 0127 reverses. It is a RETIRED path: it is NOT protected
// here (a protected prefix would redirect a stray visit to /login and imply the
// workspace exists); it falls through to the retired-path check and then to
// Next's 404 instead.
// `/ca` is the Chartered Accountant's read-only preparation-report surface
// (migration 0128/0129). It is protected exactly like the operational areas.
const PROTECTED_PREFIXES = ['/admin', '/staff', '/salesman', '/retailer', '/ca', '/pending-approval'];

function isProtectedPath(pathname: string) {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

/** Preserve refreshed and cleared auth cookies across every middleware redirect. */
function redirectWithCookies(url: URL, response: NextResponse) {
  const redirect = NextResponse.redirect(url);
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  return redirect;
}

/**
 * Check if a user's access period is still valid.
 * Super Admin is NEVER blocked by the access period system.
 */
async function isAccessValid(supabase: ReturnType<typeof updateSession> extends Promise<infer R> ? (R extends { supabase: infer S } ? S : never) : never, userId: string, role: UserRole): Promise<boolean> {
  // Super Admin always has unlimited access
  if (role === 'super_admin') return true;

  const { data: accessPeriod } = await supabase
    .from('user_access_periods')
    .select('status, expires_at')
    .eq('user_id', userId)
    .in('status', ['active', 'expiring_soon', 'unlimited'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<AccessPeriodRow>();

  // No access record = allow (backward compatibility)
  if (!accessPeriod) return true;

  // Unlimited access
  if (accessPeriod.status === 'unlimited') return true;

  // Check expiry
  if (!accessPeriod.expires_at) return true;
  return new Date(accessPeriod.expires_at) > new Date();
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // Public worker bootstrap and byte-pinned fallback must never depend on a session.
  if (['/offline.html', '/pwa-release.js', '/sw.js'].includes(pathname)) return NextResponse.next();

  // A deployment without NEXT_PUBLIC_SUPABASE_URL / _ANON_KEY cannot resolve a
  // session at all: createServerClient() throws, and because this function runs
  // on every matched request that used to surface as a 500 on EVERY page, with a
  // stack trace naming the Supabase client rather than the missing variable.
  //
  // The failure is caught where it happens rather than pre-checked, so this
  // function keeps a single flow: only the configuration error is turned into
  // the setup page, and any other error still propagates to Next's error
  // handling instead of being disguised as a configuration problem.
  //
  // Machine-readable routes are excluded so they answer in their own format:
  // /api/health reports `database: 'not_configured'` and the mobile API returns
  // its sanitized JSON error. A human browsing the site gets the setup page.
  let session: Awaited<ReturnType<typeof updateSession>>;
  try {
    session = await updateSession(request);
  } catch (error) {
    if (!(error instanceof SupabaseConfigurationError)) throw error;
    console.error('[middleware] Supabase environment is incomplete:', error.missing.join(', '));
    if (pathname === '/api/health' || pathname.startsWith('/api/mobile/')) return NextResponse.next();
    return configurationRequiredResponse();
  }
  const { response, supabase, user } = session;

  // Retired seller/supplier paths no longer exist. Let them fall through to
  // Next's 404 instead of redirecting (a redirect would either loop through
  // /login or imply the module is still available).
  if (isRetiredPath(pathname)) {
    return response;
  }

  // Not logged in and hitting a protected route -> send to login.
  if (!user && isProtectedPath(pathname)) {
    const redirectUrl = new URL('/login', request.url);
    redirectUrl.searchParams.set('redirect', pathname);
    return redirectWithCookies(redirectUrl, response);
  }

  // Logged in -> look up role + (if retailer) approval status, then
  // enforce role-based routing and the pending-approval gate.
  if (user) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role, is_active')
      .eq('id', user.id)
      .single<ProfileRoleActiveRow>();

    if (!profile || !profile.is_active) {
      await supabase.auth.signOut();
      const redirectUrl = new URL('/login', request.url);
      redirectUrl.searchParams.set('error', 'account_inactive');
      return redirectWithCookies(redirectUrl, response);
    }

    const role = profile.role as UserRole;

    // Check access period (7-day expiry system).
    // Super Admin is NEVER blocked.
    if (role !== 'super_admin' && isProtectedPath(pathname) && pathname !== '/access-expired') {
      const accessValid = await isAccessValid(supabase, user.id, role);
      if (!accessValid) {
        return redirectWithCookies(new URL('/access-expired', request.url), response);
      }
    }

    if (role === 'retailer' && pathname !== '/pending-approval') {
      const { data: retailer } = await supabase
        .from('retailers')
        .select('status')
        .eq('id', user.id)
        .single<RetailerStatusRow>();

      if (retailer?.status === 'pending_approval' && isProtectedPath(pathname)) {
        return redirectWithCookies(new URL('/pending-approval', request.url), response);
      }
      if (retailer?.status === 'suspended') {
        await supabase.auth.signOut();
        const redirectUrl = new URL('/login', request.url);
        redirectUrl.searchParams.set('error', 'account_suspended');
        return redirectWithCookies(redirectUrl, response);
      }
    }

    // RETIRED ROLE REFUSAL. `RETIRED_ROLES` is currently empty because 0126
    // restored the multi-seller marketplace and `seller` is a supported role
    // again. The machinery stays wired so that retiring a role in future is a
    // one-line change here rather than a hunt through every entry point. When a
    // role IS listed, its session is destroyed here and it is returned to
    // /login: a hard refusal, not a redirect into a page, so a stale JWT cannot
    // land anywhere. The same rule is enforced in requireUser() and
    // assertSignInAllowed().
    if (isRetiredRole(profile.role)) {
      await supabase.auth.signOut();
      const redirectUrl = new URL('/login', request.url);
      redirectUrl.searchParams.set('error', 'role_retired');
      return redirectWithCookies(redirectUrl, response);
    }

    // Any other unknown role value is a data-integrity fault: fail closed.
    if (!isSupportedRole(profile.role)) {
      await supabase.auth.signOut();
      const redirectUrl = new URL('/login', request.url);
      redirectUrl.searchParams.set('error', 'account_inactive');
      return redirectWithCookies(redirectUrl, response);
    }

    // Already logged in, don't let them sit on login/register screens.
    if (pathname === '/login' || pathname === '/register-retailer') {
      return redirectWithCookies(new URL(homeForRole(role), request.url), response);
    }

    // Role-prefix check, INCLUDING the Business Admin operational allowlist
    // (`isRoleAllowedForPath`). A Business Admin typing /admin/control-center,
    // /admin/database-management or /admin/team by hand is redirected here, not
    // rendered and then refused deeper in the tree.
    if (isProtectedPath(pathname) && pathname !== '/pending-approval' && !isRoleAllowedForPath(role, pathname)) {
      return redirectWithCookies(new URL('/unauthorized', request.url), response);
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all paths except static assets and Next internals.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
