/**
 * Supabase environment validation.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every server-side Supabase factory used to pass
 * `process.env.NEXT_PUBLIC_SUPABASE_URL!` straight into `createServerClient()`.
 * The non-null assertion silences TypeScript but does nothing at runtime, so a
 * missing (or renamed, or blank) variable made `@supabase/ssr` throw
 * "Your project's URL and Key are required to create a Supabase client!" from
 * inside `updateSession()` — that is, from the middleware, which runs on EVERY
 * matched request. The result was a 500 on every page of the deployment:
 * `/`, `/login`, `/legal/*`, `/api/health`, static-ish routes, all of it, with a
 * stack trace that names the Supabase client rather than the variable.
 *
 * This module turns that failure into a single, explicit, actionable answer:
 * the names of the variables that are missing. It never prints or returns a
 * value, and it is safe to render publicly because the only output is the names
 * of public (`NEXT_PUBLIC_*`) configuration variables.
 *
 * Only the two PUBLIC variables are validated. The service-role key is checked
 * where it is used (`createServiceRoleClient()`), so a deployment that does not
 * use privileged operations is not forced to configure a secret it never needs.
 */

/** The two public variables a Supabase-backed request cannot work without. */
export const REQUIRED_SUPABASE_ENV = [
  'NEXT_PUBLIC_SUPABASE_URL',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY',
] as const;

export type RequiredSupabaseEnv = (typeof REQUIRED_SUPABASE_ENV)[number];

function read(key: RequiredSupabaseEnv): string | null {
  const value = process.env[key]?.trim();
  return value ? value : null;
}

/**
 * Names (never values) of the required variables that are absent or blank.
 * Order is stable so the message is identical between requests.
 */
export function missingSupabaseEnv(): RequiredSupabaseEnv[] {
  return REQUIRED_SUPABASE_ENV.filter((key) => read(key) === null);
}

/** True when every required public Supabase variable is configured. */
export function hasSupabaseEnv(): boolean {
  return missingSupabaseEnv().length === 0;
}

/**
 * A missing-configuration failure, distinguishable from every other error.
 *
 * Callers that can recover (the middleware renders the setup page) must catch
 * THIS and not a bare `Error`, otherwise a genuine bug would be reported to the
 * operator as "not configured yet".
 */
export class SupabaseConfigurationError extends Error {
  readonly missing: RequiredSupabaseEnv[];

  constructor(missing: RequiredSupabaseEnv[]) {
    super(
      `Supabase is not configured: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing. ` +
        'Copy .env.local.example to .env.local and fill in the project values.',
    );
    this.name = 'SupabaseConfigurationError';
    this.missing = missing;
  }
}

/**
 * The configured pair, or a SupabaseConfigurationError naming what is missing.
 * Use this in code paths that cannot continue without Supabase.
 */
export function requireSupabaseEnv(): { url: string; anonKey: string } {
  const url = read('NEXT_PUBLIC_SUPABASE_URL');
  const anonKey = read('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !anonKey) throw new SupabaseConfigurationError(missingSupabaseEnv());
  return { url, anonKey };
}
