'use client';

/**
 * Reusable file picker that routes every upload through the
 * `uploadMediaAction` Server Action.
 *
 * The browser only ever states *what kind* of media it is uploading and which
 * record it belongs to; the server re-derives the bucket, the file id, the
 * path and the permission check. No storage SDK is loaded in the browser.
 */

import { useRef, useState } from 'react';
import { Upload, Loader2, RotateCcw } from 'lucide-react';

import { uploadMediaAction } from '@/lib/media/actions';
import { optimizeImageForUpload } from '@/lib/media/optimize';
import { MEDIA_KIND_CONFIG, type MediaKind } from '@/lib/media/types';
import type { UploadedMedia } from '@/lib/media/types';
import { cn } from '@/lib/utils/cn';

export interface MediaUploadFieldProps {
  kind: MediaKind;
  /** Owning record id. `null` is only valid for kinds that allow drafts. */
  ownerId: string | null;
  onUploaded: (media: UploadedMedia) => void | Promise<void>;
  label?: string;
  replaceLabel?: string;
  hasExisting?: boolean;
  disabled?: boolean;
  className?: string;
  /** Allow selecting multiple files at once (admin galleries). */
  multiple?: boolean;
  /** Max files when multiple (defense against huge selections). */
  maxFiles?: number;
  /**
   * Optimistic local previews: called with `blob:` object URLs as soon as files
   * are picked, and with `[]` once the batch settles (success or failure).
   * This field creates and revokes the object URLs itself; callers only render.
   */
  onPreviewUrls?: (urls: string[]) => void;
}

/** `1.4 MB` from a byte count, so an operator can see what they uploaded. */
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Upload with REAL byte progress.
 *
 * `fetch` cannot report request progress, and a Server Action only resolves when
 * the work is finished, so neither can drive a percentage. `XMLHttpRequest`
 * exposes `upload.onprogress`, which is the browser's own count of bytes handed
 * to the socket — not an estimate and not a timer.
 *
 * The bytes reported are the bytes sent, which is why the bar reaches 100%
 * before the response arrives: at that point the store is still validating and
 * writing, so the label switches to "Processing…" rather than lying about being
 * finished.
 *
 * Falls back to the existing Server Action when `XMLHttpRequest` is unavailable
 * (some test environments), so the field keeps working everywhere.
 */
function uploadWithProgress(
  formData: FormData,
  onProgress: (percent: number) => void
): Promise<import('@/lib/media/types').UploadMediaResult> {
  if (typeof XMLHttpRequest === 'undefined') return uploadMediaAction(formData);

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media/upload');
    xhr.responseType = 'text';

    // Distinguishes "never reached the server" from "sent some bytes, then
    // failed". The first is safe to retry through the Server Action; the second
    // is not, because the object may already exist.
    let bytesSent = false;

    xhr.upload.onprogress = (event) => {
      if (event.loaded > 0) bytesSent = true;
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText) as import('@/lib/media/types').UploadMediaResult);
      } catch {
        resolve({ ok: false, error: 'The upload response could not be read. Please try again.' });
      }
    };
    xhr.onerror = () => {
      // Nothing left the browser (no host, no route, no JS fetch at all — the
      // case in a test renderer): make the attempt through the Server Action,
      // which is the same validation over a different transport. Once a single
      // byte has been sent we do NOT retry, because the object may exist.
      if (!bytesSent) {
        uploadMediaAction(formData).then(resolve, (cause: unknown) =>
          resolve({ ok: false, error: cause instanceof Error ? cause.message : 'Upload failed.' })
        );
        return;
      }
      resolve({ ok: false, error: 'The upload could not be sent. Check your connection.' });
    };
    xhr.onabort = () => resolve({ ok: false, error: 'The upload was cancelled.' });
    xhr.send(formData);
  });
}

export function MediaUploadField({
  kind,
  ownerId,
  onUploaded,
  label = 'Upload image',
  replaceLabel = 'Replace image',
  hasExisting = false,
  disabled = false,
  className,
  multiple = false,
  maxFiles = 10,
  onPreviewUrls,
}: MediaUploadFieldProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  /** 0–100 while bytes are in flight; `null` when nothing is uploading. */
  const [percent, setPercent] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /**
   * The files that failed, kept so the operator can retry them WITHOUT
   * re-picking from the file system. A failed upload used to leave only a
   * message behind, so retrying meant finding the same file again — and on
   * mobile, often re-downloading it.
   */
  const [failedFiles, setFailedFiles] = useState<File[]>([]);
  /** Size and type of the last successful upload, shown to the operator. */
  const [lastUpload, setLastUpload] = useState<{ name: string; bytes: number } | null>(null);

  const accept = MEDIA_KIND_CONFIG[kind].mimeTypes.join(',');

  async function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files;
    if (!picked || picked.length === 0) return;
    const files = Array.from(picked).slice(0, multiple ? maxFiles : 1);
    if (picked.length > maxFiles && multiple) {
      setError(`You can upload up to ${maxFiles} images at once. Only the first ${maxFiles} were taken.`);
    } else {
      setError(null);
    }
    await uploadFiles(files);
  }

  /**
   * Upload one or more already-picked files.
   *
   * Split out of `handleChange` so the RETRY control can re-run exactly the
   * batch that failed without touching the file input (which the browser
   * clears after every selection, and which a phone user may not be able to
   * reproduce cheaply).
   */
  async function uploadFiles(files: File[]) {
    if (files.length === 0) return;
    setError(null);
    setFailedFiles([]);
    setIsUploading(true);
    setProgress(multiple && files.length > 1 ? `Uploading 1/${files.length}…` : null);

    // Optimistic previews: hand the caller blob: URLs for the picked files.
    let previewUrls: string[] = [];
    if (onPreviewUrls && typeof URL.createObjectURL === 'function') {
      previewUrls = files.map((file) => URL.createObjectURL(file));
      onPreviewUrls(previewUrls);
    }

    try {
      for (let idx = 0; idx < files.length; idx += 1) {
        const original = files[idx]!;
        if (multiple && files.length > 1) setProgress(`Uploading ${idx + 1}/${files.length}…`);
        // Best-effort client-side downscale. The server still validates.
        const file = await optimizeImageForUpload(kind, original);

        const formData = new FormData();
        formData.set('kind', kind);
        if (ownerId) formData.set('ownerId', ownerId);
        formData.set('file', file);

        // Real byte progress from the browser's own upload counter. The
        // percentage is per file, so a batch still reports its own position.
        const result = await uploadWithProgress(formData, (percent) => {
          setPercent(percent);
          setProgress(
            multiple && files.length > 1
              ? `Uploading ${idx + 1}/${files.length} · ${percent}%`
              : `Uploading · ${percent}%`
          );
        });
        setPercent(null);

        if (!result.ok) {
          setError(result.error);
          // Keep the failed file so the operator can retry it in place, and
          // don't abort the whole batch — report and continue so the admin sees
          // which file failed and can retry just that one.
          setFailedFiles((current) => (current.some((f) => f === original) ? current : [...current, original]));
          if (!multiple) return;
          continue;
        }
        setLastUpload({ name: result.fileName ?? original.name, bytes: result.size });

        await onUploaded({
          ref: result.ref,
          bucket: result.bucket,
          path: result.path,
          url: result.url,
          fileName: result.fileName,
          mimeType: result.mimeType,
          size: result.size,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
      setProgress(null);
      setPercent(null);
      if (previewUrls.length > 0) {
        for (const url of previewUrls) {
          if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
        }
        onPreviewUrls?.([]);
        previewUrls = [];
      }
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className={cn('space-y-2', className)}>
      {error ? (
        <div className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-700">
          {error}
        </div>
      ) : null}
      {progress ? (
        <div>
          <p className="text-xs font-medium text-ink-500">{progress}</p>
          {/* The percentage the BROWSER counted, shown as a bar as well as text.
              It reaches 100% when the last byte is handed to the socket, which
              is why the label says "Uploading" and the server may still be
              validating — the bar never claims the write is finished. */}
          {percent !== null ? (
            <div
              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-ink-200"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Upload progress"
            >
              <div className="h-full rounded-full bg-primary-600 transition-[width]" style={{ width: `${percent}%` }} />
            </div>
          ) : null}
        </div>
      ) : null}

      {/* What was actually stored, in the operator's units. Without this the
          studio could warn that a 3 MB file "will be compressed" and then give
          no confirmation of what reached storage. */}
      {lastUpload && !isUploading ? (
        <p className="text-xs text-ink-500">
          Uploaded <span className="font-medium text-ink-700">{lastUpload.name}</span> · {formatBytes(lastUpload.bytes)}
        </p>
      ) : null}

      {/* Retry in place: the same files, one tap, no file-system round trip. */}
      {failedFiles.length > 0 && !isUploading ? (
        <button
          type="button"
          onClick={() => void uploadFiles(failedFiles)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary-300 bg-primary-50 px-3 py-1.5 text-xs font-bold text-primary-700 transition hover:bg-primary-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry {failedFiles.length === 1 ? 'upload' : `${failedFiles.length} uploads`}
        </button>
      ) : null}

      <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-ink-300 px-4 py-2.5 text-sm font-medium text-ink-600 hover:border-primary-400 hover:text-primary-600">
        {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        {isUploading ? (progress ?? 'Uploading…') : hasExisting ? replaceLabel : label}
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={handleChange}
          disabled={disabled || isUploading}
        />
      </label>
      {multiple ? <p className="text-[11px] text-ink-400">PNG, JPEG or WebP, up to 5 MB each. You can select several at once.</p> : null}
    </div>
  );
}
