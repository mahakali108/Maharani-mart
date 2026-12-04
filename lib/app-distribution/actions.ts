'use server';

import { randomUUID } from 'node:crypto';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { createServiceRoleClient, createClient } from '@/lib/supabase/server';

import { inspectApk } from './apk';
import {
  ANDROID_PACKAGE_NAME,
  APK_MAX_BYTES,
  APP_RELEASE_BUCKET,
  UPDATE_MODES,
  checkCertificateApproval,
  isSafeExternalDownloadUrl,
  isSha256Hex,
  normalizeSha256Fingerprint,
  validateReleaseMetadata,
  type AppReleaseUploadTicket,
  type ReleaseMetadataInput,
} from './types';

const REVALIDATE_PATHS = ['/admin/app-distribution', '/download'];

function refresh() {
  for (const path of REVALIDATE_PATHS) revalidatePath(path);
}

const metadataSchema = z.object({
  versionName: z.string().trim().regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
  versionCode: z.number().int().min(1),
  releaseTitle: z.string().trim().min(1).max(140),
  releaseNotes: z.string().max(8000).default(''),
  minSupportedVersionCode: z.number().int().min(1),
  minSupportedVersionName: z.string().trim().regex(/^[0-9]+\.[0-9]+\.[0-9]+$/),
  updateMode: z.enum(UPDATE_MODES),
  signingCertificateSha256: z.string().optional().nullable(),
});

function parseMetadata(input: unknown): ReleaseMetadataInput {
  const parsed = metadataSchema.parse(input);
  const fingerprint = parsed.signingCertificateSha256?.trim()
    ? normalizeSha256Fingerprint(parsed.signingCertificateSha256)
    : null;
  if (parsed.signingCertificateSha256?.trim() && !fingerprint) {
    throw new Error('Signing certificate fingerprint must be a SHA-256 value (64 hex characters).');
  }
  const metadata: ReleaseMetadataInput = {
    ...parsed,
    releaseNotes: parsed.releaseNotes ?? '',
    signingCertificateSha256: fingerprint,
  };
  const problem = validateReleaseMetadata(metadata);
  if (problem) throw new Error(problem);
  return metadata;
}

/**
 * Step 1 of a release upload: authorize a single direct-to-Storage upload.
 *
 * The browser never receives the service-role key. It receives a one-time
 * signed upload token for exactly one server-generated object path, then sends
 * the APK bytes straight to Supabase Storage. This avoids the ~4.5 MB Vercel
 * function body ceiling for a real release APK.
 */
export async function createUploadTicketAction(input: {
  fileName: string;
  fileSize: number;
}): Promise<AppReleaseUploadTicket> {
  const user = await requireSuperAdmin();
  const parsed = z
    .object({
      fileName: z.string().trim().min(1).max(180),
      fileSize: z.number().int().positive().max(APK_MAX_BYTES),
    })
    .parse(input);
  if (!/\.apk$/i.test(parsed.fileName)) throw new Error('Choose an .apk file.');

  const uploadId = randomUUID();
  const objectPath = `android/${uploadId}.apk`;
  const supabase = await createClient();
  const { error } = await supabase.from('app_release_uploads' as never).insert({
    id: uploadId,
    bucket: APP_RELEASE_BUCKET,
    object_path: objectPath,
    created_by: user.id,
    file_name: parsed.fileName,
    file_size_bytes: parsed.fileSize,
  } as never);
  if (error) throw new Error(`Could not create the upload ticket: ${error.message}`);

  const service = createServiceRoleClient();
  const signed = await service.storage.from(APP_RELEASE_BUCKET).createSignedUploadUrl(objectPath);
  if (signed.error || !signed.data?.token) {
    throw new Error(`Could not authorize the storage upload: ${signed.error?.message ?? 'no token returned'}`);
  }

  return {
    uploadId,
    bucket: APP_RELEASE_BUCKET,
    path: objectPath,
    token: signed.data.token,
    signedUrl: signed.data.signedUrl,
  };
}

/**
 * Step 2: verify the uploaded object server-side and create a DRAFT release.
 * Nothing is public until publishReleaseAction() runs.
 */
export async function finalizeUploadAction(input: {
  uploadId: string;
  metadata: ReleaseMetadataInput;
}): Promise<{ releaseId: string }> {
  const user = await requireSuperAdmin();
  const uploadId = z.string().uuid().parse(input.uploadId);
  const metadata = parseMetadata(input.metadata);

  const supabase = await createClient();
  const { data: ticket, error: ticketError } = await supabase
    .from('app_release_uploads' as never)
    .select('*')
    .eq('id', uploadId)
    .maybeSingle<{
      id: string;
      bucket: string;
      object_path: string;
      created_by: string;
      file_name: string;
      file_size_bytes: number;
      expires_at: string;
      consumed_at: string | null;
    }>();
  if (ticketError) throw new Error(`Could not read the upload ticket: ${ticketError.message}`);
  if (!ticket) throw new Error('Upload ticket not found. Start the upload again.');
  if (ticket.created_by !== user.id) throw new Error('This upload belongs to another administrator.');
  if (ticket.consumed_at) throw new Error('This upload has already been finalized.');
  if (new Date(ticket.expires_at).getTime() < Date.now()) {
    throw new Error('This upload ticket expired. Choose the APK and upload it again.');
  }

  const service = createServiceRoleClient();
  const downloaded = await service.storage.from(ticket.bucket).download(ticket.object_path);
  if (downloaded.error || !downloaded.data) {
    throw new Error(`The uploaded APK could not be read back: ${downloaded.error?.message ?? 'missing object'}`);
  }
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  if (bytes.length !== Number(ticket.file_size_bytes)) {
    throw new Error('The uploaded APK size differs from the selected file. Upload it again.');
  }

  const inspection = inspectApk(bytes, {
    packageName: ANDROID_PACKAGE_NAME,
    versionCode: metadata.versionCode,
    versionName: metadata.versionName,
  });
  if (!inspection.ok) throw new Error(inspection.error);
  // The server derives the certificate from the APK itself. A value typed into
  // the form is a cross-check, never the source of truth.
  if (
    metadata.signingCertificateSha256 &&
    metadata.signingCertificateSha256 !== inspection.signingCertificateSha256
  ) {
    throw new Error(
      'The signing certificate fingerprint does not match the uploaded APK. ' +
        'Use the release signing key, or leave the field blank to record the APK certificate.',
    );
  }

  const { data: inserted, error: insertError } = await supabase
    .from('app_releases' as never)
    .insert({
      platform: 'android',
      version_name: metadata.versionName,
      version_code: metadata.versionCode,
      release_title: metadata.releaseTitle,
      release_notes: metadata.releaseNotes,
      min_supported_version_code: metadata.minSupportedVersionCode,
      min_supported_version_name: metadata.minSupportedVersionName,
      update_mode: metadata.updateMode,
      status: 'draft',
      is_current: false,
      storage_bucket: ticket.bucket,
      storage_path: ticket.object_path,
      file_name: ticket.file_name,
      file_size_bytes: inspection.sizeBytes,
      sha256_checksum: inspection.sha256,
      signing_certificate_sha256: inspection.signingCertificateSha256,
      uploaded_by: user.id,
    } as never)
    .select('id')
    .single<{ id: string }>();
  if (insertError || !inserted) {
    // Do not leave an unreferenced object behind when the metadata is refused
    // (for example a reused versionCode).
    await service.storage.from(ticket.bucket).remove([ticket.object_path]);
    throw new Error(`Could not save the release: ${insertError?.message ?? 'unknown error'}`);
  }

  const { error: consumeError } = await supabase
    .from('app_release_uploads' as never)
    .update({ consumed_at: new Date().toISOString(), release_id: inserted.id } as never)
    .eq('id', uploadId);
  if (consumeError) throw new Error(`Release saved, but the upload ticket could not be closed: ${consumeError.message}`);

  refresh();
  return { releaseId: inserted.id };
}

/** Register an APK hosted elsewhere (HTTPS). The app still verifies SHA-256. */
export async function createExternalReleaseAction(input: {
  metadata: ReleaseMetadataInput;
  externalUrl: string;
  fileSizeBytes: number;
  sha256: string;
  fileName?: string;
}): Promise<{ releaseId: string }> {
  const user = await requireSuperAdmin();
  const metadata = parseMetadata(input.metadata);
  const externalUrl = z.string().trim().url().max(2000).parse(input.externalUrl);
  if (!isSafeExternalDownloadUrl(externalUrl)) {
    throw new Error('The external download URL must be a public HTTPS URL.');
  }
  const fileSizeBytes = z.number().int().positive().max(APK_MAX_BYTES).parse(input.fileSizeBytes);
  const sha256 = z.string().trim().toLowerCase().parse(input.sha256);
  if (!isSha256Hex(sha256)) throw new Error('Enter the APK SHA-256 checksum (64 lowercase hex characters).');

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('app_releases' as never)
    .insert({
      platform: 'android',
      version_name: metadata.versionName,
      version_code: metadata.versionCode,
      release_title: metadata.releaseTitle,
      release_notes: metadata.releaseNotes,
      min_supported_version_code: metadata.minSupportedVersionCode,
      min_supported_version_name: metadata.minSupportedVersionName,
      update_mode: metadata.updateMode,
      status: 'draft',
      is_current: false,
      external_url: externalUrl,
      file_name: input.fileName?.trim() || `maha-bazar-${metadata.versionName}.apk`,
      file_size_bytes: fileSizeBytes,
      sha256_checksum: sha256,
      signing_certificate_sha256: metadata.signingCertificateSha256 ?? null,
      uploaded_by: user.id,
    } as never)
    .select('id')
    .single<{ id: string }>();
  if (error || !data) throw new Error(`Could not save the external release: ${error?.message ?? 'unknown error'}`);
  refresh();
  return { releaseId: data.id };
}

export async function updateReleaseMetadataAction(input: {
  releaseId: string;
  metadata: ReleaseMetadataInput;
}): Promise<void> {
  await requireSuperAdmin();
  const releaseId = z.string().uuid().parse(input.releaseId);
  const metadata = parseMetadata(input.metadata);
  const supabase = await createClient();
  const { error } = await supabase
    .from('app_releases' as never)
    .update({
      // version_name and version_code are read from the APK itself and are
      // immutable here; editing them would make the public listing disagree
      // with the artifact Android is asked to install.
      release_title: metadata.releaseTitle,
      release_notes: metadata.releaseNotes,
      min_supported_version_code: metadata.minSupportedVersionCode,
      min_supported_version_name: metadata.minSupportedVersionName,
      update_mode: metadata.updateMode,
      signing_certificate_sha256: metadata.signingCertificateSha256 ?? null,
    } as never)
    .eq('id', releaseId);
  if (error) throw new Error(`Could not update the release: ${error.message}`);
  refresh();
}

/**
 * Fail-closed publishing gate. The APK's certificate must equal the owner's
 * independently approved permanent fingerprint, configured server-side as
 * ANDROID_RELEASE_CERT_SHA256. The value is public (a certificate fingerprint),
 * never a private key or passphrase.
 */
async function assertApprovedReleaseCertificate(releaseId: string): Promise<void> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('app_releases' as never)
    .select('signing_certificate_sha256')
    .eq('id', releaseId)
    .maybeSingle<{ signing_certificate_sha256: string | null }>();
  if (error) throw new Error(`Could not verify the release certificate: ${error.message}`);
  const approval = checkCertificateApproval(
    data?.signing_certificate_sha256 ?? null,
    process.env.ANDROID_RELEASE_CERT_SHA256,
  );
  if (approval === 'missing_configuration') {
    throw new Error(
      'Publishing is disabled until ANDROID_RELEASE_CERT_SHA256 is configured with the approved permanent certificate fingerprint.',
    );
  }
  if (approval === 'invalid_configuration') {
    throw new Error('ANDROID_RELEASE_CERT_SHA256 is not a valid SHA-256 certificate fingerprint.');
  }
  if (approval === 'mismatch') {
    throw new Error(
      'This release is signed by a different certificate than the approved permanent identity. It was not published.',
    );
  }
}

async function releaseRpc(fn: 'publish_app_release' | 'rollback_app_release' | 'disable_app_release' | 'enable_app_release', releaseId: string, reason: string | null) {
  const id = z.string().uuid().parse(releaseId);
  const supabase = await createClient();
  const { error } = await supabase.rpc(fn as never, {
    p_release_id: id,
    p_reason: reason?.trim() || null,
  } as never);
  if (error) throw new Error(error.message);
  refresh();
}

export async function publishReleaseAction(releaseId: string, reason?: string): Promise<void> {
  await requireSuperAdmin();
  const id = z.string().uuid().parse(releaseId);
  await assertApprovedReleaseCertificate(id);
  await releaseRpc('publish_app_release', id, reason ?? null);
}

export async function rollbackReleaseAction(releaseId: string, reason?: string): Promise<void> {
  await requireSuperAdmin();
  const id = z.string().uuid().parse(releaseId);
  await assertApprovedReleaseCertificate(id);
  await releaseRpc('rollback_app_release', id, reason ?? null);
}

export async function disableReleaseAction(releaseId: string, reason?: string): Promise<void> {
  await requireSuperAdmin();
  await releaseRpc('disable_app_release', releaseId, reason ?? null);
}

export async function enableReleaseAction(releaseId: string, reason?: string): Promise<void> {
  await requireSuperAdmin();
  const id = z.string().uuid().parse(releaseId);
  await assertApprovedReleaseCertificate(id);
  await releaseRpc('enable_app_release', id, reason ?? null);
}

export async function getReleaseAuditEvents(limit = 100) {
  await requireSuperAdmin();
  const { getReleaseEvents } = await import('./server');
  return getReleaseEvents(limit);
}