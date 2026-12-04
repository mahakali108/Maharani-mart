import { NextResponse } from 'next/server';

import { isSafeExternalDownloadUrl } from '@/lib/app-distribution/types';
import { resolveCurrentDownloadTarget, signedDownloadUrl } from '@/lib/app-distribution/server';

/**
 * Stable public APK URL: https://maharanitraders.vercel.app/download/apk
 *
 * This address NEVER changes when a new APK is uploaded. It resolves the
 * currently published release and redirects to either its private-storage
 * signed URL (5 minutes) or the Super-Admin-managed external HTTPS location.
 *
 * It is deliberately dynamic and uncached: disabling a release or rolling back
 * must take effect on the next request, not after a CDN TTL.
 */
export const dynamic = 'force-dynamic';

function fallback(request: Request): NextResponse {
  const url = new URL('/download', request.url);
  url.searchParams.set('unavailable', '1');
  const response = NextResponse.redirect(url, 302);
  response.headers.set('Cache-Control', 'no-store, max-age=0');
  return response;
}

export async function GET(request: Request): Promise<Response> {
  try {
    const target = await resolveCurrentDownloadTarget();
    if (!target) return fallback(request);

    if (target.kind === 'external') {
      if (!isSafeExternalDownloadUrl(target.url)) return fallback(request);
      const response = NextResponse.redirect(target.url, 302);
      response.headers.set('Cache-Control', 'no-store, max-age=0');
      return response;
    }

    const signed = await signedDownloadUrl(target.bucket, target.path);
    const response = NextResponse.redirect(signed, 302);
    response.headers.set('Cache-Control', 'no-store, max-age=0');
    return response;
  } catch {
    return fallback(request);
  }
}

export async function POST(): Promise<Response> {
  return NextResponse.json(
    { error: 'Method not allowed' },
    { status: 405, headers: { Allow: 'GET' } },
  );
}