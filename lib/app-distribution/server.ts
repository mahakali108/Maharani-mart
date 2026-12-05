import 'server-only';

import { createServiceRoleClient, createClient } from '@/lib/supabase/server';

import {
  STABLE_DOWNLOAD_PATH,
  type AppReleaseEvent,
  type AppReleaseRow,
  type PublicAppRelease,
  type ReleaseStatus,
  type UpdateMode,
} from './types';

/**
 * Canonical production origin; previews may override with NEXT_PUBLIC_SITE_URL.
 * The configured value must be a credential-free HTTPS origin/path, otherwise
 * the stable production URL is used. A malformed deployment variable must not
 * turn the Android download URL into cleartext or an arbitrary scheme.
 */
export function siteOrigin(): string {
  const fallback = 'https://maharanitraders.vercel.app';
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!configured) return fallback;
  try {
    const url = new URL(configured);
    if (url.protocol !== 'https:' || url.username || url.password) return fallback;
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

export function stableDownloadUrl(): string {
  return `${siteOrigin()}${STABLE_DOWNLOAD_PATH}`;
}

export interface PublicReleaseRow {
  id: string;
  version_name: string;
  version_code: number;
  release_title: string;
  release_notes: string;
  min_supported_version_code: number;
  min_supported_version_name: string;
  update_mode: string;
  file_size_bytes: number | string;
  sha256_checksum: string;
  signing_certificate_sha256: string | null;
  published_at: string | null;
  download_path?: string;
}

export function toPublicRelease(row: PublicReleaseRow): PublicAppRelease {
  return {
    id: row.id,
    versionName: row.version_name,
    versionCode: Number(row.version_code),
    releaseTitle: row.release_title,
    releaseNotes: row.release_notes,
    minSupportedVersionCode: Number(row.min_supported_version_code),
    minSupportedVersionName: row.min_supported_version_name,
    updateMode: (['optional', 'recommended', 'mandatory'].includes(row.update_mode)
      ? row.update_mode
      : 'optional') as UpdateMode,
    fileSizeBytes: Number(row.file_size_bytes),
    sha256: row.sha256_checksum,
    signingCertificateSha256: row.signing_certificate_sha256,
    publishedAt: row.published_at,
    downloadPath: row.download_path ?? STABLE_DOWNLOAD_PATH,
  };
}

/** Public read through the server; the RPC is executable only by service_role. */
export async function getCurrentPublicRelease(): Promise<PublicAppRelease | null> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase.rpc('current_app_release' as never);
  if (error) throw new Error(`release lookup failed: ${error.message}`);
  const rows = Array.isArray(data) ? (data as PublicReleaseRow[]) : [];
  return rows[0] ? toPublicRelease(rows[0]) : null;
}

export interface PublicReleaseHistoryEntry {
  id: string;
  versionName: string;
  versionCode: number;
  releaseTitle: string;
  releaseNotes: string;
  fileSizeBytes: number;
  sha256: string;
  publishedAt: string | null;
  isCurrent: boolean;
}

export async function getPublicReleaseHistory(limit = 6): Promise<PublicReleaseHistoryEntry[]> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase.rpc('app_release_history' as never, { p_limit: limit } as never);
  if (error) throw new Error(`release history lookup failed: ${error.message}`);
  const rows = Array.isArray(data) ? (data as (PublicReleaseRow & { is_current: boolean })[]) : [];
  return rows.map((row) => ({
    id: row.id,
    versionName: row.version_name,
    versionCode: Number(row.version_code),
    releaseTitle: row.release_title,
    releaseNotes: row.release_notes,
    fileSizeBytes: Number(row.file_size_bytes),
    sha256: row.sha256_checksum,
    publishedAt: row.published_at,
    isCurrent: row.is_current === true,
  }));
}

/** Super-Admin list. RLS restricts this to super_admin; the page also guards. */
export async function getAdminReleases(): Promise<AppReleaseRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('app_releases' as never)
    .select('*')
    .order('version_code', { ascending: false })
    .returns<AppReleaseRow[]>();
  if (error) throw new Error(`release list failed: ${error.message}`);
  return data ?? [];
}

export async function getReleaseEvents(limit = 100): Promise<AppReleaseEvent[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('app_release_events' as never)
    .select('*')
    .order('id', { ascending: false })
    .limit(Math.max(1, Math.min(limit, 200)))
    .returns<AppReleaseEvent[]>();
  if (error) throw new Error(`release audit lookup failed: ${error.message}`);
  return data ?? [];
}

/**
 * Resolve the actual download target for the stable public route. Uses the
 * service role because the bucket is private; the route itself is public and
 * only ever redirects to the currently published release.
 */
export async function resolveCurrentDownloadTarget(): Promise<
  | { kind: 'storage'; bucket: string; path: string }
  | { kind: 'external'; url: string }
  | null
> {
  const service = createServiceRoleClient();
  const { data, error } = await service
    .from('app_releases' as never)
    .select('storage_bucket, storage_path, external_url')
    .eq('platform', 'android')
    .eq('status', 'published')
    .order('is_current', { ascending: false })
    .order('version_code', { ascending: false })
    .limit(1)
    .returns<Pick<AppReleaseRow, 'storage_bucket' | 'storage_path' | 'external_url'>[]>();
  if (error) throw new Error(`download lookup failed: ${error.message}`);
  const row = data?.[0];
  if (!row) return null;
  if (row.external_url) return { kind: 'external', url: row.external_url };
  if (row.storage_bucket && row.storage_path) {
    return { kind: 'storage', bucket: row.storage_bucket, path: row.storage_path };
  }
  return null;
}

export async function signedDownloadUrl(bucket: string, path: string): Promise<string> {
  const service = createServiceRoleClient();
  const { data, error } = await service.storage.from(bucket).createSignedUrl(path, 300, {
    download: 'maha-bazar.apk',
  });
  if (error || !data?.signedUrl) {
    throw new Error(`could not sign download URL: ${error?.message ?? 'unknown error'}`);
  }
  return data.signedUrl;
}

export function statusLabel(status: ReleaseStatus): string {
  switch (status) {
    case 'draft':
      return 'Draft — uploaded, not published';
    case 'published':
      return 'Published';
    case 'disabled':
      return 'Disabled';
  }
}