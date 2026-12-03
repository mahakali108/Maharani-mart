import {
  enforceRateLimit,
  failure,
  jsonOk,
  logServerError,
  methodNotAllowed,
  mobileFailureResponse,
  newRequestId,
} from '@/lib/mobile';
import { getCurrentPublicRelease, stableDownloadUrl } from '@/lib/app-distribution/server';
import type { PublicAppRelease } from '@/lib/app-distribution/types';

/**
 * GET /api/mobile/v1/app-release
 *
 * Public update metadata for the native Android app. It is intentionally
 * unauthenticated: an installed app must be able to discover a critical
 * security update even when the customer's session has expired.
 *
 * The response contains NO bucket name, object path, credential or private
 * signing material. The APK itself is fetched from the stable download URL and
 * must match `sha256` and the published signing certificate before Android's
 * package installer is opened.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const requestId = newRequestId();
  const limited = enforceRateLimit('read.release', request, { requestId });
  if (limited) return limited;

  let release: PublicAppRelease | null;
  try {
    release = await getCurrentPublicRelease();
  } catch (cause) {
    logServerError('app-release', requestId, cause);
    return mobileFailureResponse(failure('database_unavailable'), requestId);
  }

  try {
    const response = jsonOk(
      {
        release,
        serverTime: new Date().toISOString(),
        downloadUrl: stableDownloadUrl(),
      },
      { requestId },
    );
    response.headers.set('Cache-Control', 'no-store, max-age=0');
    return response;
  } catch (cause) {
    logServerError('app-release', requestId, cause);
    return mobileFailureResponse(failure('internal_error'), requestId);
  }
}

export async function POST(): Promise<Response> {
  return methodNotAllowed(['GET'], newRequestId());
}