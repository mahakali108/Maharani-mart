import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Real upload progress, and the proof that it is not fabricated.
 *
 * The distinction this file pins is the one the requirement turns on: the
 * percentage must come from bytes the BROWSER counted leaving the socket, not
 * from a timer, not from a step counter, and not from the number of files in the
 * batch. So the assertions are on WHERE the number comes from, not on how it
 * looks.
 */

const ROOT = join(__dirname, '..');
const FIELD = readFileSync(join(ROOT, 'components/media/media-upload-field.tsx'), 'utf8');
const ROUTE = readFileSync(join(ROOT, 'app/api/media/upload/route.ts'), 'utf8');

describe('upload transport', () => {
  it('sends bytes through a route handler, because only that can report progress', () => {
    expect(FIELD).toContain("xhr.open('POST', '/api/media/upload')");
    // A Server Action cannot emit progress; the field must not pretend it does.
    expect(FIELD).toContain('uploadWithProgress');
  });

  it('takes the percentage from the browser upload counter', () => {
    expect(FIELD).toContain('xhr.upload.onprogress');
    expect(FIELD).toContain('event.loaded / event.total');
  });

  it('never animates or times a percentage', () => {
    // No timer, no interval, no synthetic ramp: a fake bar would need one.
    expect(FIELD).not.toMatch(/setInterval\([^)]*setPercent/);
    expect(FIELD).not.toMatch(/setTimeout\([^)]*setPercent/);
  });

  it('only offers a fallback when nothing left the browser', () => {
    // Retrying after a partial send would risk a duplicate object, so the
    // fallback is gated on `bytesSent`.
    expect(FIELD).toContain('let bytesSent = false');
    expect(FIELD).toContain('if (!bytesSent)');
  });

  it('shows the bar only while a real percentage exists', () => {
    expect(FIELD).toContain("percent !== null ?");
    expect(FIELD).toContain('aria-valuenow={percent}');
    // The batch position is still reported as text, so a multi-file upload says
    // which file it is on even before the first progress event arrives.
    expect(FIELD).toContain('Uploading ${idx + 1}/${files.length}');
  });
});

describe('upload route', () => {
  it('delegates validation and authorization instead of re-implementing them', () => {
    expect(ROUTE).toContain("import { uploadMedia } from '@/lib/media'");
    expect(ROUTE).toContain('await uploadMedia(');
    // Checked on CODE, not comments: the doc comment explains that these two
    // rules live inside `uploadMedia`, and an explanation is not a duplication.
    const code = ROUTE.split('\n')
      .filter((line) => !line.trimStart().startsWith('*') && !line.trimStart().startsWith('//'))
      .join('\n');
    expect(code).not.toContain('validateUpload');
    expect(code).not.toContain('authorizeMediaWrite');
  });

  it('does not accept a bucket, a path or a MIME type from the client', () => {
    expect(ROUTE).not.toMatch(/formData\.get\('bucket'\)/);
    expect(ROUTE).not.toMatch(/formData\.get\('path'\)/);
    expect(ROUTE).not.toMatch(/formData\.get\('mimeType'\)/);
  });

  it('is dynamic and never cached', () => {
    expect(ROUTE).toContain("export const dynamic = 'force-dynamic'");
    expect(ROUTE).toContain("export const runtime = 'nodejs'");
  });
});
