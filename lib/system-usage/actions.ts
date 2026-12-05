'use server';

import { revalidatePath } from 'next/cache';
import { createClient, createServiceRoleClient } from '@/lib/supabase/server';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { recordSuperAdminAudit } from '@/lib/admin/super-admin-audit';
import {
  ALERT_CONFIG_KEY,
  normalizeAlertConfig,
  type AlertConfig,
} from './metrics';
import { invalidateSystemUsageCache } from './report';
import {
  inspectStorageFileForDeletion,
  readExactStorageObject,
  validateExactStorageTarget,
  type StorageDependencyMatch,
  type StorageFileInspection,
} from './storage-delete';

export type AlertConfigResult = { ok: true; config: AlertConfig } | { ok: false; error: string };

/**
 * Update the system-usage alert configuration (Super Admin only).
 * Thresholds are validated server-side; the change is audited and the
 * cached report is invalidated so the new thresholds apply immediately.
 */
export async function updateAlertConfigAction(input: {
  enabled: boolean;
  thresholds: number[];
  cooldownHours: number;
}): Promise<AlertConfigResult> {
  let user;
  try {
    user = await requireSuperAdmin();
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Access denied. Super Admin authorization required.',
    };
  }

  const thresholds = [...new Set(input.thresholds.filter((t) => Number.isFinite(t) && t >= 1 && t <= 100))].sort(
    (a, b) => a - b,
  );
  if (thresholds.length === 0) {
    return { ok: false, error: 'Select at least one alert threshold (1–100%).' };
  }
  const cooldownHours = Math.floor(input.cooldownHours);
  if (!Number.isFinite(cooldownHours) || cooldownHours < 1 || cooldownHours > 24 * 30) {
    return { ok: false, error: 'Cooldown must be between 1 and 720 hours.' };
  }

  const config = normalizeAlertConfig({ enabled: input.enabled, thresholds, cooldownHours });
  const supabase = await createClient();

  const { data: before } = await supabase
    .from('platform_settings' as never)
    .select('value')
    .eq('key', ALERT_CONFIG_KEY)
    .maybeSingle<{ value: unknown }>();

  const { error } = await supabase.from('platform_settings' as never).upsert(
    {
      key: ALERT_CONFIG_KEY,
      value: config as never,
      description: 'System-usage alert thresholds and de-duplication cooldown for /admin/system-usage.',
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: 'key' },
  );
  if (error) return { ok: false, error: `Alert configuration could not be saved: ${error.message}` };

  await recordSuperAdminAudit(supabase, {
    actorId: user.id,
    actorRole: user.role,
    action: 'SYSTEM_USAGE_ALERT_CONFIG_CHANGED',
    beforeData: { config: before?.value ?? null },
    afterData: { config },
    reason: 'Super Admin updated system-usage alert thresholds',
  });

  invalidateSystemUsageCache();
  revalidatePath('/admin/system-usage');
  revalidatePath('/admin/dashboard');
  return { ok: true, config };
}

// ---------------------------------------------------------------------------
// Single Storage File Dependency Check & Deletion (Super Admin only)
// ---------------------------------------------------------------------------

export type InspectStorageFileResult =
  | { ok: true; inspection: StorageFileInspection }
  | { ok: false; error: string };

export type DeleteStorageFileResult =
  | {
      ok: true;
      bucket: string;
      path: string;
      sizeBytes: number | null;
      deletedAt: string;
    }
  | {
      ok: false;
      error: string;
      code?:
        | 'UNAUTHORIZED'
        | 'INVALID_INPUT'
        | 'SERVICE_UNAVAILABLE'
        | 'NOT_FOUND'
        | 'PROTECTED_BUCKET'
        | 'ACTIVE_DEPENDENCY_CONFIRMATION_REQUIRED'
        | 'AUDIT_FAILED'
        | 'STORAGE_DELETE_FAILED';
      dependencies?: StorageDependencyMatch[];
    };

/**
 * Step 1 (Confirmation Modal Opening):
 * Verify Super Admin permission, check exact object existence/metadata in
 * Supabase Storage, and scan active banners, products, categories, brands,
 * profiles and website pages for references to this exact file.
 */
export async function inspectLargestFileForDeleteAction(input: {
  bucket: string;
  path: string;
}): Promise<InspectStorageFileResult> {
  try {
    await requireSuperAdmin();
  } catch {
    return { ok: false, error: 'Access denied. Only Super Admin can inspect or delete storage files.' };
  }

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return {
      ok: false,
      error:
        'Supabase service-role access is not configured on this server (SUPABASE_SERVICE_ROLE_KEY). Storage inspection cannot proceed.',
    };
  }

  return inspectStorageFileForDeletion(service, input.bucket, input.path);
}

/**
 * Step 2 (Confirmed Single-File Deletion):
 * Re-validates Super Admin session, re-checks exact path safety, re-runs
 * dependency check server-side (enforcing explicit `confirmActiveDependency`
 * when any active banner/product/category/brand uses the file), writes an
 * append-only row into `super_admin_audit_logs`, deletes ONLY the single
 * exact object `[validated.path]`, verifies removal, and invalidates the
 * 5-minute System Usage cache so Storage Used, file count and Largest Files
 * refresh immediately.
 */
export async function deleteSingleStorageFileAction(input: {
  bucket: string;
  path: string;
  expectedSizeBytes?: number | null;
  confirmActiveDependency?: boolean;
  reason?: string | null;
}): Promise<DeleteStorageFileResult> {
  let user;
  try {
    user = await requireSuperAdmin();
  } catch {
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Access denied. Only Super Admin has permission to delete storage files.',
    };
  }

  const validated = validateExactStorageTarget(input.bucket, input.path);
  if (!validated.ok) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      error: validated.error,
    };
  }

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return {
      ok: false,
      code: 'SERVICE_UNAVAILABLE',
      error:
        'Supabase service-role access is not configured on this server. The file was not deleted.',
    };
  }

  const inspected = await inspectStorageFileForDeletion(service, validated.bucket, validated.path);
  if (!inspected.ok) {
    return {
      ok: false,
      code: 'STORAGE_DELETE_FAILED',
      error: inspected.error,
    };
  }

  const { inspection } = inspected;

  if (!inspection.exists) {
    // Refresh cache so stale entry disappears on reload
    invalidateSystemUsageCache();
    revalidatePath('/admin/system-usage');
    return {
      ok: false,
      code: 'NOT_FOUND',
      error: `File "${validated.path}" was not found in bucket "${validated.bucket}". It may have already been deleted.`,
    };
  }

  if (inspection.classification === 'protected') {
    return {
      ok: false,
      code: 'PROTECTED_BUCKET',
      error:
        inspection.blockReason ??
        `Files in bucket "${validated.bucket}" are protected and cannot be deleted from System Usage.`,
    };
  }

  if (inspection.requiresForceConfirmation && input.confirmActiveDependency !== true) {
    return {
      ok: false,
      code: 'ACTIVE_DEPENDENCY_CONFIRMATION_REQUIRED',
      error:
        'This file is currently used in an active banner, product, category, brand, or page. Review the warning and confirm explicit override before deleting.',
      dependencies: inspection.dependencies,
    };
  }

  const supabase = await createClient();

  // Execute exact single-object removal: NEVER pass more than one path, NEVER pass a prefix.
  const singlePathTuple: [string] = [validated.path];
  const { error: removeError } = await service.storage
    .from(validated.bucket)
    .remove(singlePathTuple);

  if (removeError) {
    return {
      ok: false,
      code: 'STORAGE_DELETE_FAILED',
      error: `Failed to delete "${validated.fileName}" from "${validated.bucket}": ${removeError.message}`,
    };
  }

  // Verify the object is actually gone (guards against silent no-op).
  const postCheck = await readExactStorageObject(service, validated.bucket, validated.path);
  if (postCheck.ok && postCheck.object.exists) {
    return {
      ok: false,
      code: 'STORAGE_DELETE_FAILED',
      error: `Supabase Storage reported success, but "${validated.path}" still exists in "${validated.bucket}". Check bucket policies or storage locks.`,
    };
  }

  const deletedAt = new Date().toISOString();
  const trimmedReason = input.reason?.trim() || null;
  const targetLabel = `${validated.bucket}/${validated.path}`;
  const defaultReason =
    inspection.classification === 'active_dependency'
      ? `Deleted ${targetLabel} from System Usage (confirmed ${inspection.dependencies.filter((d) => d.isActive).length} active dependency reference(s))`
      : inspection.classification === 'inactive_dependency'
        ? `Deleted ${targetLabel} from System Usage (referenced only by inactive/draft/archived record(s))`
        : `Deleted orphan/draft storage file ${targetLabel} from System Usage`;

  // Record in Super Admin Audit Log (`super_admin_audit_logs`).
  const { error: auditError } = await supabase.from('super_admin_audit_logs' as never).insert({
    actor_id: user.id,
    target_id: null,
    action: 'SYSTEM_USAGE_STORAGE_FILE_DELETED',
    before_data: {
      bucket: validated.bucket,
      path: validated.path,
      file_name: validated.fileName,
      size_bytes: inspection.sizeBytes ?? input.expectedSizeBytes ?? null,
      mime_type: inspection.mimeType,
      updated_at: inspection.updatedAt,
      classification: inspection.classification,
      active_dependency_override: inspection.requiresForceConfirmation ? true : false,
      dependencies: inspection.dependencies,
    },
    after_data: {
      deleted: true,
      deleted_at: deletedAt,
    },
    reason: trimmedReason ? `${defaultReason}: ${trimmedReason}` : defaultReason,
  } as never);

  // Refresh cached usage metrics and revalidate Super Admin views regardless so UI reflects reality.
  invalidateSystemUsageCache();
  revalidatePath('/admin/system-usage');
  revalidatePath('/admin/control-center');
  revalidatePath('/admin/dashboard');

  if (auditError) {
    return {
      ok: false,
      code: 'AUDIT_FAILED',
      error: `The file was deleted from Storage, but recording the Super Admin Audit Log entry failed: ${auditError.message}`,
    };
  }

  return {
    ok: true,
    bucket: validated.bucket,
    path: validated.path,
    sizeBytes: inspection.sizeBytes ?? input.expectedSizeBytes ?? null,
    deletedAt,
  };
}
