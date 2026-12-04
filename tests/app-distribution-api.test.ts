import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCurrentPublicRelease: vi.fn(),
  getPublicReleaseHistory: vi.fn(),
  resolveCurrentDownloadTarget: vi.fn(),
  signedDownloadUrl: vi.fn(),
}));

vi.mock('@/lib/app-distribution/server', () => ({
  getCurrentPublicRelease: mocks.getCurrentPublicRelease,
  getPublicReleaseHistory: mocks.getPublicReleaseHistory,
  resolveCurrentDownloadTarget: mocks.resolveCurrentDownloadTarget,
  signedDownloadUrl: mocks.signedDownloadUrl,
  stableDownloadUrl: () => 'https://maharanitraders.vercel.app/download/apk',
}));

import { GET as releaseGET, POST as releasePOST } from '@/app/api/mobile/v1/app-release/route';
import { GET as downloadGET, POST as downloadPOST } from '@/app/download/apk/route';
import { resetRateLimits } from '@/lib/mobile/rate-limit';

const release = {
  id: 'release-1',
  versionName: '1.0.1',
  versionCode: 2,
  releaseTitle: 'Maha Bazar 1.0.1',
  releaseNotes: '- Faster checkout',
  minSupportedVersionCode: 1,
  minSupportedVersionName: '1.0.0',
  updateMode: 'optional' as const,
  fileSizeBytes: 12_345_678,
  sha256: 'a'.repeat(64),
  signingCertificateSha256: 'b'.repeat(64),
  publishedAt: '2026-12-03T00:00:00.000Z',
  downloadPath: '/download/apk',
};

beforeEach(() => {
  vi.clearAllMocks();
  resetRateLimits();
  mocks.getCurrentPublicRelease.mockResolvedValue(release);
});

describe('GET /api/mobile/v1/app-release', () => {
  it('returns the published release and stable URL without storage internals', async () => {
    const response = await releaseGET(new Request('https://maharanitraders.vercel.app/api/mobile/v1/app-release'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.json();
    expect(body.data.release).toMatchObject({
      versionName: '1.0.1',
      versionCode: 2,
      sha256: 'a'.repeat(64),
      signingCertificateSha256: 'b'.repeat(64),
      downloadPath: '/download/apk',
    });
    expect(body.data.downloadUrl).toBe('https://maharanitraders.vercel.app/download/apk');
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('storage_path');
    expect(serialized).not.toContain('storage_bucket');
    expect(serialized).not.toContain('app-releases');
  });

  it('returns null when nothing is published', async () => {
    mocks.getCurrentPublicRelease.mockResolvedValue(null);
    const response = await releaseGET(new Request('https://maharanitraders.vercel.app/api/mobile/v1/app-release'));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.data.release).toBeNull();
    expect(body.data.downloadUrl).toBe('https://maharanitraders.vercel.app/download/apk');
  });

  it('answers a release read failure as a retryable 503 without driver text', async () => {
    mocks.getCurrentPublicRelease.mockRejectedValue(new Error('postgres://user:secret@host/release'));
    const response = await releaseGET(new Request('https://maharanitraders.vercel.app/api/mobile/v1/app-release'));
    expect(response.status).toBe(503);
    const text = JSON.stringify(await response.json());
    expect(text).not.toContain('secret@host');
  });

  it('rejects non-GET methods', async () => {
    expect((await releasePOST()).status).toBe(405);
  });
});

describe('GET /download/apk', () => {
  it('redirects the stable URL to a short-lived private-storage signed URL', async () => {
    mocks.resolveCurrentDownloadTarget.mockResolvedValue({
      kind: 'storage',
      bucket: 'app-releases',
      path: 'android/release.apk',
    });
    mocks.signedDownloadUrl.mockResolvedValue('https://project.supabase.co/storage/v1/object/sign/app-releases/android/release.apk?token=short');

    const response = await downloadGET(new Request('https://maharanitraders.vercel.app/download/apk'));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toContain('token=short');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(mocks.signedDownloadUrl).toHaveBeenCalledWith('app-releases', 'android/release.apk');
  });

  it('redirects to an approved external HTTPS release host', async () => {
    mocks.resolveCurrentDownloadTarget.mockResolvedValue({
      kind: 'external',
      url: 'https://downloads.example.com/maha-bazar.apk',
    });
    const response = await downloadGET(new Request('https://maharanitraders.vercel.app/download/apk'));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://downloads.example.com/maha-bazar.apk');
  });

  it('falls back to the public page when no release is published', async () => {
    mocks.resolveCurrentDownloadTarget.mockResolvedValue(null);
    const response = await downloadGET(new Request('https://maharanitraders.vercel.app/download/apk'));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toContain('/download?unavailable=1');
  });

  it('does not redirect to a private or cleartext external target', async () => {
    mocks.resolveCurrentDownloadTarget.mockResolvedValue({
      kind: 'external',
      url: 'https://127.0.0.1/app.apk',
    });
    const response = await downloadGET(new Request('https://maharanitraders.vercel.app/download/apk'));
    expect(response.headers.get('location')).toContain('/download?unavailable=1');
  });

  it('rejects non-GET methods', async () => {
    expect((await downloadPOST()).status).toBe(405);
  });
});