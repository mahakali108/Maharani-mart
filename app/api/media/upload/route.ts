import { NextResponse } from 'next/server';

import { uploadMedia } from '@/lib/media';

/**
 * Media upload endpoint — the ONLY reason this exists is progress.
 *
 * `uploadMediaAction` (a Server Action) already uploads correctly, but a Server
 * Action's response only resolves when the work is finished: the browser can
 * observe "started" and "done", never bytes in flight. That made a real
 * percentage impossible, and the studio could only say "Uploading 2/3…".
 *
 * A plain `fetch`/`XMLHttpRequest` POST to a Route Handler DOES expose
 * `xhr.upload.onprogress`, so this route is the transport and
 * `uploadMedia()` stays the single authority for permission, validation and
 * storage. There is no second implementation of any rule here:
 *
 *   - the session, role and ownership check is `authorizeMediaWrite`, run
 *     inside `uploadMedia`;
 *   - magic-byte/content validation is `validateUpload`, also inside it;
 *   - the bucket, object name and path are server-derived, and RLS applies.
 *
 * The client sends `kind`, an optional `ownerId` and `file` — exactly what the
 * Server Action accepted, so the two transports cannot disagree about the
 * contract.
 *
 * Deliberately NOT configurable at request time: the route never accepts a
 * bucket, a path or a MIME type from the browser.
 */

export const runtime = 'nodejs';
// An upload writes to storage; it must never be cached or statically optimised.
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<NextResponse> {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: 'The upload could not be read. Please try again.' }, { status: 400 });
  }

  const file = formData.get('file');
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: 'Choose an image to upload.' }, { status: 400 });
  }

  try {
    const result = await uploadMedia(formData.get('kind'), formData.get('ownerId'), file);
    // A rejected upload is a normal, expected answer (wrong type, too large, no
    // permission) — 200 with `ok: false` keeps the client's error handling in
    // one place instead of branching on HTTP status codes.
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (error) {
    // `requireUser()` redirects when there is no session; a redirect thrown from
    // a route handler surfaces as an exception here. Never leak the internals.
    const message = error instanceof Error && /NEXT_REDIRECT/.test(error.message) ? 'Please sign in again.' : null;
    return NextResponse.json(
      { ok: false, error: message ?? 'The upload could not be completed. Please try again.' },
      { status: message ? 401 : 500 }
    );
  }
}
