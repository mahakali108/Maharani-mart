import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { missingSupabaseEnv } from '@/lib/supabase/env';

// Always evaluated per request — a health probe must never be prerendered.
// (createClient reads cookies; without this, the build attempts a static
// render and the catch below would swallow Next's DynamicServerError signal.)
export const dynamic = 'force-dynamic';

/**
 * Health check endpoint for uptime monitoring / Vercel deployment checks.
 * Verifies the app can reach Supabase, not just that Next.js is running.
 * GET /api/health
 *
 * Answers three distinct states, none of which leaks driver text:
 *   200 { status: 'ok' }              — app up, database reachable
 *   503 { status: 'degraded', database: 'unreachable' } — app up, database not
 *   503 { status: 'degraded', database: 'not_configured', missing: [...] }
 *       — the deployment has no Supabase settings. Without this branch
 *         createClient() throws and the endpoint reports a generic 500, which
 *         reads like an application bug rather than a missing environment
 *         variable. Only the public variable NAMES are returned.
 */
export async function GET() {
  const startedAt = Date.now();

  const missing = missingSupabaseEnv();
  if (missing.length > 0) {
    console.error('[health] Supabase environment is incomplete:', missing.join(', '));
    return NextResponse.json(
      { status: 'degraded', database: 'not_configured', missing },
      { status: 503 }
    );
  }

  try {
    const supabase = (await createClient());
    const { error } = await supabase.from('areas').select('id', { count: 'exact', head: true });

    if (error) {
      // Log the real reason server-side; never echo driver/SQL details to
      // an unauthenticated caller (this endpoint is public by design).
      console.error('[health] database check failed:', error.message);
      return NextResponse.json(
        { status: 'degraded', database: 'unreachable' },
        { status: 503 }
      );
    }

    return NextResponse.json({
      status: 'ok',
      database: 'reachable',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[health] check threw:', err instanceof Error ? err.message : err);
    return NextResponse.json(
      { status: 'error' },
      { status: 500 }
    );
  }
}
