/**
 * Which store answers a BUSINESS-data call.
 *
 * The migration is a cutover, not a big bang: for a while some read/write paths
 * are still served by Supabase while their Neon counterparts are proven. This
 * flag names the switch, and it is read ONLY on the server (never a
 * `NEXT_PUBLIC_` variable, so a browser cannot choose a database).
 *
 *   BUSINESS_DATA_BACKEND unset / 'supabase'  → the existing Supabase path
 *   BUSINESS_DATA_BACKEND=neon                → the Neon path
 *
 * The default is Supabase on purpose: an environment that has not been prepared
 * must keep behaving exactly as it does today, and an unknown value fails loudly
 * instead of guessing. Flipping a path to `neon` is a reviewed change with its
 * own test run — see docs/neon/FINAL_REPORT.md for which paths are switched.
 */

export type BusinessDataBackend = 'supabase' | 'neon';

/**
 * Minimal shape of the environment. Deliberately `Record<string, string |
 * undefined>` rather than `NodeJS.ProcessEnv`: the function only reads one key,
 * and a caller (or a test) must be able to pass a plain object without casting.
 */
export type BusinessBackendEnv = Readonly<Record<string, string | undefined>>;

export function businessDataBackend(env: BusinessBackendEnv = process.env): BusinessDataBackend {
  const raw = env.BUSINESS_DATA_BACKEND?.trim().toLowerCase();
  if (!raw || raw === 'supabase') return 'supabase';
  if (raw === 'neon') return 'neon';
  throw new Error('BUSINESS_DATA_BACKEND must be either "supabase" or "neon".');
}

/** True when the caller should use the Neon path. */
export function usesNeonBusinessData(env: BusinessBackendEnv = process.env): boolean {
  return businessDataBackend(env) === 'neon';
}
