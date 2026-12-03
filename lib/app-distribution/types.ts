/**
 * Android app distribution — shared types and constants.
 *
 * The public website and the native Android app both read the SAME published
 * release row, so a customer who installs from the stable download link and a
 * customer who updates from inside the app can never be offered different
 * versions, checksums or release notes.
 *
 * Nothing in this module is secret. The private signing key never appears in
 * the database, the website or the app: the only signing-related value stored
 * here is the PUBLIC certificate fingerprint, which the Android client uses to
 * refuse an APK signed by an unexpected identity.
 */

export const ANDROID_PACKAGE_NAME = 'com.maharanitraders.app' as const;
export const ANDROID_MIN_SDK = 24 as const;
export const ANDROID_MIN_VERSION_LABEL = 'Android 7.0 (Nougat) or newer' as const;
export const APP_RELEASE_BUCKET = 'app-releases' as const;
/** 150 MB: comfortably above the measured ~9 MB release, below abuse range. */
export const APK_MAX_BYTES = 150 * 1024 * 1024;
export const STABLE_DOWNLOAD_PATH = '/download/apk' as const;
export const PUBLIC_DOWNLOAD_PATH = '/download' as const;

export const UPDATE_MODES = ['optional', 'recommended', 'mandatory'] as const;
export type UpdateMode = (typeof UPDATE_MODES)[number];

export const RELEASE_STATUSES = ['draft', 'published', 'disabled'] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

export interface AppReleaseRow {
  id: string;
  platform: 'android';
  version_name: string;
  version_code: number;
  release_title: string;
  release_notes: string;
  min_supported_version_code: number;
  min_supported_version_name: string;
  update_mode: UpdateMode;
  status: ReleaseStatus;
  is_current: boolean;
  storage_bucket: string | null;
  storage_path: string | null;
  external_url: string | null;
  file_name: string | null;
  file_size_bytes: number;
  sha256_checksum: string;
  signing_certificate_sha256: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
  published_at: string | null;
  published_by: string | null;
  disabled_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Safe public projection. Never carries the storage path or bucket. */
export interface PublicAppRelease {
  id: string;
  versionName: string;
  versionCode: number;
  releaseTitle: string;
  releaseNotes: string;
  minSupportedVersionCode: number;
  minSupportedVersionName: string;
  updateMode: UpdateMode;
  fileSizeBytes: number;
  sha256: string;
  signingCertificateSha256: string | null;
  publishedAt: string | null;
  downloadPath: string;
}

/** The JSON payload returned to the Android app and the public website. */
export interface AppReleasePayload {
  release: PublicAppRelease | null;
  serverTime: string;
  downloadPath: string;
}

export interface AppReleaseUploadTicket {
  uploadId: string;
  bucket: string;
  path: string;
  token: string;
  signedUrl: string;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

/** Accepts `AA:BB:…`, spaces or bare hex; returns lowercase 64-char hex or null. */
export function normalizeSha256Fingerprint(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/[\s:_-]/g, '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(normalized) ? normalized : null;
}

export function isSha256Hex(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export type CertificateApproval =
  | 'approved'
  | 'missing_configuration'
  | 'invalid_configuration'
  | 'mismatch';

/**
 * Publishing is fail-closed: the operator must configure the independently
 * approved permanent certificate (the public fingerprint from the recovered
 * signing identity) in `ANDROID_RELEASE_CERT_SHA256`. A release may only be
 * published when its server-derived/recorded certificate matches it.
 */
export function checkCertificateApproval(
  releaseCertificate: string | null | undefined,
  configuredCertificate: string | null | undefined,
): CertificateApproval {
  const configured = configuredCertificate?.trim();
  if (!configured) return 'missing_configuration';
  const approved = normalizeSha256Fingerprint(configured);
  if (!approved) return 'invalid_configuration';
  const release = normalizeSha256Fingerprint(releaseCertificate);
  if (!release || release !== approved) return 'mismatch';
  return 'approved';
}

export function isPlainVersionName(value: string): boolean {
  return /^[0-9]+\.[0-9]+\.[0-9]+$/.test(value);
}

/**
 * External download locations must be HTTPS and must not point at a local or
 * link-local host. This is an SSRF/typo guard for the redirect route, not a
 * claim that the remote host is trustworthy — the Android client still verifies
 * the checksum and signing certificate.
 */
export function isSafeExternalDownloadUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return false;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return false;
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) return false;
  if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(host)) return false;
  if (/^0\./.test(host) || host === '0.0.0.0') return false;
  return true;
}

/**
 * The update decision shared by tests and the Android app's equivalent Kotlin
 * policy. A release is offered only when strictly newer; the effective
 * mandatory flag also covers devices below the release's minimum supported
 * version. Returns null when there is nothing to offer.
 */
export function decideUpdate(
  installedVersionCode: number,
  release: Pick<PublicAppRelease, 'versionCode' | 'updateMode' | 'minSupportedVersionCode'> | null,
): { mandatory: boolean; reason: 'new_release' | 'below_minimum_supported' } | null {
  if (!release) return null;
  if (!Number.isSafeInteger(installedVersionCode) || installedVersionCode < 0) return null;
  if (!Number.isSafeInteger(release.versionCode) || release.versionCode <= installedVersionCode) return null;
  const belowMinimum = installedVersionCode < release.minSupportedVersionCode;
  return {
    mandatory: belowMinimum || release.updateMode === 'mandatory',
  reason: belowMinimum ? 'below_minimum_supported' : 'new_release',
  };
}

/** Server-side release input validation (used by both upload and actions). */
export interface ReleaseMetadataInput {
  versionName: string;
  versionCode: number;
  releaseTitle: string;
  releaseNotes: string;
  minSupportedVersionCode: number;
  minSupportedVersionName: string;
  updateMode: UpdateMode;
  signingCertificateSha256?: string | null;
}

export function validateReleaseMetadata(input: ReleaseMetadataInput): string | null {
  if (!isPlainVersionName(input.versionName)) return 'Version name must be MAJOR.MINOR.PATCH.';
  if (!Number.isSafeInteger(input.versionCode) || input.versionCode < 1) return 'Version code must be a positive integer.';
  if (!input.releaseTitle.trim() || input.releaseTitle.trim().length > 140) return 'Release title is required (max 140 characters).';
  if (input.releaseNotes.length > 8000) return 'Release notes are too long (max 8000 characters).';
  if (!Number.isSafeInteger(input.minSupportedVersionCode) || input.minSupportedVersionCode < 1) {
    return 'Minimum supported version code must be a positive integer.';
  }
  if (input.minSupportedVersionCode > input.versionCode) {
    return 'Minimum supported version cannot be newer than the release itself.';
  }
  if (!isPlainVersionName(input.minSupportedVersionName)) return 'Minimum supported version name must be MAJOR.MINOR.PATCH.';
  if (!UPDATE_MODES.includes(input.updateMode)) return 'Unknown update mode.';
  if (input.signingCertificateSha256 && !isSha256Hex(input.signingCertificateSha256)) {
    return 'Signing certificate fingerprint must be 64 hexadecimal characters (SHA-256).';
  }
  return null;
}
export interface AppReleaseEvent {
  id: number;
  release_id: string | null;
  actor_id: string | null;
  action: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}
