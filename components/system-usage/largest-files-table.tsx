'use client';

import Link from 'next/link';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  FileWarning,
  Loader2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/system-usage/metrics';
import type { LargestFile } from '@/lib/system-usage/report';
import {
  deleteSingleStorageFileAction,
  inspectLargestFileForDeleteAction,
} from '@/lib/system-usage/actions';
import type { StorageFileInspection } from '@/lib/system-usage/storage-delete';

interface LargestFilesTableProps {
  files: LargestFile[];
  /** Defense-in-depth UI flag: rendered only on the Super Admin System Usage page. */
  isSuperAdmin?: boolean;
}

function baseFileName(path: string): string {
  const parts = path.split('/');
  return parts[parts.length - 1] || path;
}

export function LargestFilesTable({ files, isSuperAdmin = true }: LargestFilesTableProps) {
  const router = useRouter();
  const [selectedFile, setSelectedFile] = useState<LargestFile | null>(null);
  const [inspection, setInspection] = useState<StorageFileInspection | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [confirmActiveOverride, setConfirmActiveOverride] = useState(false);
  const [reason, setReason] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [isDeleting, startDeleteTransition] = useTransition();

  // Close modal on Escape when not mid-delete
  useEffect(() => {
    if (!selectedFile) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !isDeleting) {
        closeModal();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFile, isDeleting]);

  function closeModal() {
    if (isDeleting) return;
    setSelectedFile(null);
    setInspection(null);
    setInspecting(false);
    setInspectError(null);
    setConfirmActiveOverride(false);
    setReason('');
    setDeleteError(null);
  }

  async function openDeleteModal(file: LargestFile) {
    setBannerNotice(null);
    setSelectedFile(file);
    setInspection(null);
    setInspectError(null);
    setDeleteError(null);
    setConfirmActiveOverride(false);
    setReason('');
    setInspecting(true);

    try {
      const res = await inspectLargestFileForDeleteAction({
        bucket: file.bucket,
        path: file.name,
      });
      if (!res.ok) {
        setInspectError(res.error);
      } else {
        setInspection(res.inspection);
      }
    } catch (err) {
      setInspectError(
        err instanceof Error ? err.message : 'Could not verify file dependencies. Please try again.',
      );
    } finally {
      setInspecting(false);
    }
  }

  function handleConfirmDelete() {
    if (!selectedFile) return;
    setDeleteError(null);

    startDeleteTransition(async () => {
      try {
        const res = await deleteSingleStorageFileAction({
          bucket: selectedFile.bucket,
          path: selectedFile.name,
          expectedSizeBytes: selectedFile.sizeBytes,
          confirmActiveDependency: confirmActiveOverride,
          reason: reason.trim() || null,
        });

        if (!res.ok) {
          setDeleteError(res.error);
          if (res.dependencies && inspection) {
            setInspection({
              ...inspection,
              classification: 'active_dependency',
              requiresForceConfirmation: true,
              dependencies: res.dependencies,
            });
          }
          return;
        }

        const deletedSize = formatBytes(res.sizeBytes ?? selectedFile.sizeBytes);
        const deletedPath = selectedFile.name;
        const deletedBucket = selectedFile.bucket;

        // Reset modal state and trigger live refresh of Storage Used, file count & Largest Files
        setSelectedFile(null);
        setInspection(null);
        setConfirmActiveOverride(false);
        setReason('');
        setDeleteError(null);
        setBannerNotice({
          tone: 'success',
          text: `Deleted "${deletedPath}" (${deletedSize}) from "${deletedBucket}". Storage metrics and Largest Files have been refreshed.`,
        });
        router.refresh();
      } catch (err) {
        setDeleteError(
          err instanceof Error ? err.message : 'File deletion failed unexpectedly. Please try again.',
        );
      }
    });
  }

  const displayedFiles = files.slice(0, 10);
  const activeDependencies = inspection?.dependencies.filter((d) => d.isActive) ?? [];
  const inactiveDependencies = inspection?.dependencies.filter((d) => !d.isActive) ?? [];

  const canSubmitDelete =
    Boolean(selectedFile) &&
    !inspecting &&
    !inspectError &&
    Boolean(inspection?.canDelete) &&
    (!inspection?.requiresForceConfirmation || confirmActiveOverride) &&
    !isDeleting;

  return (
    <div className="mt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-ink-900">Largest files</h3>
        {isSuperAdmin ? (
          <span className="text-xs text-ink-500">
            Super Admin · Single-file delete ·{' '}
            <Link
              href="/admin/control-center?tab=audit"
              className="font-medium text-primary-700 underline-offset-2 hover:underline"
            >
              Super Admin Audit Log
            </Link>
          </span>
        ) : null}
      </div>

      {bannerNotice ? (
        <div
          role="status"
          className={`mb-3 flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs sm:text-sm ${
            bannerNotice.tone === 'success'
              ? 'border-mint-200 bg-mint-50 text-mint-800'
              : 'border-error-200 bg-error-50 text-error-800'
          }`}
        >
          <div className="flex items-start gap-2">
            {bannerNotice.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-mint-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error-600" />
            )}
            <span className="break-all">{bannerNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            aria-label="Dismiss notice"
            className="rounded p-1 text-current opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {displayedFiles.length === 0 ? (
        <p className="text-sm text-ink-500">No stored files found in Supabase Storage.</p>
      ) : (
        <>
          {/* Mobile / Android / narrow PWA card layout (no horizontal scroll needed) */}
          <div className="space-y-2.5 sm:hidden" data-testid="largest-files-mobile-list">
            {displayedFiles.map((f) => (
              <div
                key={`mobile-${f.bucket}::${f.name}`}
                className="rounded-xl border border-ink-100 bg-ink-50/60 p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="break-all text-sm font-medium text-ink-900">
                      {baseFileName(f.name)}
                    </p>
                    {f.name !== baseFileName(f.name) ? (
                      <p className="mt-0.5 break-all font-mono text-[11px] text-ink-500">
                        {f.name}
                      </p>
                    ) : null}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-600">
                      <span className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] text-ink-700 ring-1 ring-ink-200">
                        {f.bucket}
                      </span>
                      <span className="font-semibold text-ink-800">
                        {formatBytes(f.sizeBytes)}
                      </span>
                    </div>
                  </div>
                  {isSuperAdmin ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="md"
                      onClick={() => openDeleteModal(f)}
                      aria-label={`Delete ${f.name} from ${f.bucket}`}
                      className="shrink-0 border-error-200 text-error-700 hover:bg-error-50"
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop / tablet table layout */}
          <div className="hidden overflow-x-auto sm:block" data-testid="largest-files-desktop-table">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-100 text-left text-xs uppercase tracking-wide text-ink-500">
                  <th className="py-2 pr-4 font-medium">File</th>
                  <th className="py-2 pr-4 font-medium">Bucket</th>
                  <th className="py-2 pr-4 font-medium">Size</th>
                  {isSuperAdmin ? (
                    <th className="py-2 text-right font-medium">Action</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {displayedFiles.map((f) => (
                  <tr key={`${f.bucket}::${f.name}`}>
                    <td className="max-w-xs py-2.5 pr-4 md:max-w-md">
                      <div className="truncate font-medium text-ink-800" title={f.name}>
                        {baseFileName(f.name)}
                      </div>
                      {f.name !== baseFileName(f.name) ? (
                        <div className="truncate font-mono text-xs text-ink-500" title={f.name}>
                          {f.name}
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 font-mono text-xs text-ink-600">
                      {f.bucket}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pr-4 text-ink-700">
                      {formatBytes(f.sizeBytes)}
                    </td>
                    {isSuperAdmin ? (
                      <td className="whitespace-nowrap py-2.5 text-right">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openDeleteModal(f)}
                          aria-label={`Delete ${f.name} from ${f.bucket}`}
                          className="border-error-200 text-error-700 hover:bg-error-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {selectedFile ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="storage-delete-modal-title"
        >
          <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-error-50 text-error-700">
                  <Trash2 className="h-4 w-4" />
                </span>
                <div>
                  <h2
                    id="storage-delete-modal-title"
                    className="text-base font-semibold text-ink-950 sm:text-lg"
                  >
                    Confirm Storage File Deletion
                  </h2>
                  <p className="text-xs text-ink-500">
                    Only this exact file will be deleted from Supabase Storage.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={isDeleting}
                aria-label="Close confirmation dialog"
                className="rounded-lg p-1.5 text-ink-400 hover:bg-ink-100 hover:text-ink-700 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* File Summary: Filename, Bucket, Size */}
            <dl className="mt-4 space-y-2 rounded-xl border border-ink-100 bg-ink-50 p-3.5 text-sm">
              <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">
                  Filename
                </dt>
                <dd className="break-all font-medium text-ink-950 sm:text-right">
                  {baseFileName(selectedFile.name)}
                </dd>
              </div>
              {selectedFile.name !== baseFileName(selectedFile.name) ? (
                <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                  <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">
                    Exact Path
                  </dt>
                  <dd className="break-all font-mono text-xs text-ink-700 sm:text-right">
                    {selectedFile.name}
                  </dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-4">
                <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">
                  Bucket
                </dt>
                <dd className="font-mono text-xs font-semibold text-ink-900">
                  {selectedFile.bucket}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-xs font-medium uppercase tracking-wide text-ink-500">
                  File Size
                </dt>
                <dd className="font-semibold text-ink-900">
                  {formatBytes(inspection?.sizeBytes ?? selectedFile.sizeBytes)}
                </dd>
              </div>
            </dl>

            {/* Dependency check status */}
            <div className="mt-4">
              {inspecting ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-ink-200 bg-white px-3.5 py-3 text-xs text-ink-700">
                  <Loader2 className="h-4 w-4 animate-spin text-ink-500" />
                  <span>
                    Checking dependencies across active banners, products, categories, and brands…
                  </span>
                </div>
              ) : inspectError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-error-200 bg-error-50 px-3.5 py-3 text-xs text-error-800"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error-600" />
                    <div>
                      <p className="font-semibold">Dependency check failed</p>
                      <p className="mt-0.5">{inspectError}</p>
                    </div>
                  </div>
                </div>
              ) : inspection?.classification === 'protected' || !inspection?.exists ? (
                <div
                  role="alert"
                  className="rounded-xl border border-error-200 bg-error-50 px-3.5 py-3 text-xs text-error-800"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-error-600" />
                    <div>
                      <p className="font-semibold">Deletion blocked</p>
                      <p className="mt-0.5">
                        {inspection?.blockReason ??
                          'This file cannot be deleted from System Usage.'}
                      </p>
                    </div>
                  </div>
                </div>
              ) : inspection.classification === 'active_dependency' ? (
                <div
                  role="alert"
                  className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2">
                    <FileWarning className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div>
                      <p className="font-semibold text-amber-950">
                        Warning: File is currently used in {activeDependencies.length} active item(s)
                      </p>
                      <p className="mt-0.5 text-amber-900">
                        Deleting this file while it is still attached will cause broken images on
                        live storefront/app surfaces until replaced.
                      </p>
                    </div>
                  </div>
                  <ul className="space-y-1 rounded-lg border border-amber-200 bg-white/80 p-2.5 text-xs text-ink-900">
                    {inspection.dependencies.map((dep) => (
                      <li
                        key={`${dep.entityType}-${dep.entityId}-${dep.field}`}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>
                          <strong>{dep.entityLabel}:</strong> {dep.entityName}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            dep.isActive
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-ink-100 text-ink-600'
                          }`}
                        >
                          {dep.statusLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-300 bg-white p-2.5 text-xs font-medium text-ink-900">
                    <input
                      type="checkbox"
                      checked={confirmActiveOverride}
                      onChange={(e) => setConfirmActiveOverride(e.target.checked)}
                      disabled={isDeleting}
                      className="mt-0.5 h-4 w-4 rounded border-ink-300"
                    />
                    <span>
                      I understand this file is actively in use and explicitly confirm deleting it
                      anyway.
                    </span>
                  </label>
                </div>
              ) : inspection.classification === 'inactive_dependency' ? (
                <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-950">
                  <p className="font-semibold">
                    Draft / inactive reference ({inactiveDependencies.length})
                  </p>
                  <p className="text-sky-900">
                    Not used in any active live banner, product, category, or brand. Referenced only
                    by draft/inactive/archived item(s):
                  </p>
                  <ul className="space-y-1 rounded-lg border border-sky-200 bg-white/80 p-2 text-xs text-ink-800">
                    {inactiveDependencies.map((dep) => (
                      <li
                        key={`${dep.entityType}-${dep.entityId}-${dep.field}`}
                        className="flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>
                          <strong>{dep.entityLabel}:</strong> {dep.entityName}
                        </span>
                        <span className="rounded-full bg-ink-100 px-2 py-0.5 text-[11px] text-ink-600">
                          {dep.statusLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-xl border border-mint-200 bg-mint-50 px-3.5 py-3 text-xs text-mint-900">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-mint-700" />
                  <div>
                    <p className="font-semibold">No active dependencies found (orphan / draft file)</p>
                    <p className="mt-0.5 text-mint-800">
                      This file is not referenced by any banner, product, category, or brand and can
                      be safely deleted.
                    </p>
                  </div>
                </div>
              )}
            </div>

            {/* Optional audit reason */}
            {inspection?.canDelete ? (
              <label className="mt-3 block text-xs font-medium text-ink-800">
                Audit note (optional — recorded in Super Admin Audit Log)
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  disabled={isDeleting}
                  maxLength={240}
                  placeholder="e.g. Unused draft image / freeing storage space"
                  className="mt-1 block w-full rounded-lg border border-ink-200 px-3 py-2 text-sm text-ink-900 focus:border-primary-500 focus:outline-none"
                />
              </label>
            ) : null}

            {/* Failed deletion error */}
            {deleteError ? (
              <div
                role="alert"
                className="mt-3 flex items-start gap-2 rounded-xl border border-error-200 bg-error-50 px-3.5 py-3 text-xs text-error-800"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-error-600" />
                <span className="break-words">{deleteError}</span>
              </div>
            ) : null}

            {/* Modal footer */}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="ghost"
                size="md"
                onClick={closeModal}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="md"
                disabled={!canSubmitDelete}
                onClick={handleConfirmDelete}
                className="bg-error-600 text-white hover:bg-error-700 active:bg-error-800 disabled:bg-ink-300"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Deleting file…
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    Confirm Delete
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
