import { NextResponse } from 'next/server';

import { missingSupabaseEnv } from '@/lib/supabase/env';

/**
 * The "this deployment is not configured yet" page.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every Supabase factory used to pass `process.env.NEXT_PUBLIC_SUPABASE_URL!`
 * straight into `createServerClient()`. The non-null assertion silences
 * TypeScript but does nothing at runtime, so a missing (or renamed, or blank)
 * variable made `@supabase/ssr` throw from inside `updateSession()` — which the
 * middleware runs on EVERY matched request. Every page of the deployment
 * answered 500, with a stack trace naming the Supabase client instead of the
 * variable that was actually missing.
 *
 * The fix has two halves: `lib/supabase/env.ts` names the missing variables, and
 * this module renders that as an honest 503 for a human, so the operator sees
 * the exact names to set. 503 (not 500) is deliberate — the application is up
 * and healthy, its configuration is not, and a monitoring probe should read it
 * that way.
 *
 * Safety: no value is ever read into the output, only the (public) variable
 * NAMES. The page needs no cookies, no session and no database, so it can be
 * rendered even when nothing else in the app can.
 */

const SETUP_HTML = (missing: readonly string[]) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Setup required — Maha Bazar</title>
<style>body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:2rem;background:#FFFBF4;color:#1e293b}
main{max-width:44rem;margin:0 auto}code{background:#f1f5f9;border-radius:.375rem;padding:.15rem .4rem;font-size:.95em}
h1{font-size:1.5rem;margin:0 0 1rem}p{line-height:1.6}li{margin:.25rem 0}</style>
</head>
<body><main>
<h1>This deployment is not configured yet</h1>
<p>The application needs its Supabase connection settings before it can show any page. The following
required environment variables are missing or empty:</p>
<ul>${missing.map((key) => `<li><code>${key}</code></li>`).join('')}</ul>
<p>Set them in the hosting project (Vercel → Project → Settings → Environment Variables) or, for
local development, copy <code>.env.local.example</code> to <code>.env.local</code> and fill in the
values from the Supabase project's API settings. Then redeploy or restart the dev server.</p>
<p>No page data is shown until this is fixed — this is deliberate: serving a catalogue or a policy
page without a database would mean inventing content.</p>
</main></body></html>`;

export function configurationRequiredResponse(): NextResponse {
  return new NextResponse(SETUP_HTML(missingSupabaseEnv()), {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
