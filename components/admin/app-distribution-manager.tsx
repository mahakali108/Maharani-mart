'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  History,
  Loader2,
  RefreshCw,
  Rocket,
  ShieldCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { createClient } from '@/lib/supabase/client';
import {
  createExternalReleaseAction,
  createUploadTicketAction,
  disableReleaseAction,
  enableReleaseAction,
  finalizeUploadAction,
  publishReleaseAction,
  rollbackReleaseAction,
  updateReleaseMetadataAction,
} from '@/lib/app-distribution/actions';
import { formatIndiaDateTime } from '@/lib/datetime/india';
import {
  ANDROID_MIN_SDK,
  APK_MAX_BYTES,
  UPDATE_MODES,
  formatBytes,
  type AppReleaseEvent,
  type AppReleaseRow,
  type ReleaseMetadataInput,
  type UpdateMode,
} from '@/lib/app-distribution/types';

function formatDate(value: string | null): string {
  return formatIndiaDateTime(value);
}

function statusBadge(release: AppReleaseRow) {
  if (release.is_current) {
    return <span className="rounded-full bg-mint-100 px-2.5 py-1 text-xs font-semibold text-mint-800">Current · live</span>;
  }
  if (release.status === 'published') {
    return <span className="rounded-full bg-primary-100 px-2.5 py-1 text-xs font-semibold text-primary-800">Published</span>;
  }
  if (release.status === 'disabled') {
    return <span className="rounded-full bg-ink-100 px-2.5 py-1 text-xs font-semibold text-ink-600">Disabled</span>;
  }
  return <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800">Draft · not public</span>;
}

function metadataFrom(release: AppReleaseRow): ReleaseMetadataInput {
  return {
    versionName: release.version_name,
    versionCode: release.version_code,
    releaseTitle: release.release_title,
    releaseNotes: release.release_notes,
    minSupportedVersionCode: release.min_supported_version_code,
    minSupportedVersionName: release.min_supported_version_name,
    updateMode: release.update_mode,
    signingCertificateSha256: release.signing_certificate_sha256,
  };
}

export function AppDistributionManager({
  releases,
  events,
  stableDownloadUrl,
}: {
  releases: AppReleaseRow[];
  events: AppReleaseEvent[];
  stableDownloadUrl: string;
}) {
  const router = useRouter();
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [isExternalPending, startExternal] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    versionName: '',
    versionCode: '',
    releaseTitle: '',
    releaseNotes: '',
    minSupportedVersionCode: '1',
    minSupportedVersionName: '1.0.0',
    updateMode: 'optional' as UpdateMode,
    signingCertificateSha256: '',
  });

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function metadataFromForm(): ReleaseMetadataInput {
    return {
      versionName: form.versionName.trim(),
      versionCode: Number(form.versionCode),
      releaseTitle: form.releaseTitle.trim(),
      releaseNotes: form.releaseNotes,
      minSupportedVersionCode: Number(form.minSupportedVersionCode),
      minSupportedVersionName: form.minSupportedVersionName.trim(),
      updateMode: form.updateMode,
      signingCertificateSha256: form.signingCertificateSha256.trim() || null,
    };
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    setUploadError(null);
    setUploadSuccess(null);
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setUploadError('Choose the signed .apk file first.');
      return;
    }
    if (file.size > APK_MAX_BYTES) {
      setUploadError('The APK is larger than the 150 MB upload limit.');
      return;
    }
    setIsUploading(true);
    try {
      const metadata = metadataFromForm();
      const ticket = await createUploadTicketAction({ fileName: file.name, fileSize: file.size });
      const supabase = createClient();
      const uploaded = await supabase.storage
        .from(ticket.bucket)
        .uploadToSignedUrl(ticket.path, ticket.token, file, {
          contentType: 'application/vnd.android.package-archive',
        });
      if (uploaded.error) throw new Error(uploaded.error.message);
      const result = await finalizeUploadAction({ uploadId: ticket.uploadId, metadata });
      setUploadSuccess(`APK uploaded and validated as a draft release (${result.releaseId.slice(0, 8)}…).`);
      setForm((current) => ({ ...current, releaseTitle: '', releaseNotes: '', signingCertificateSha256: '' }));
      if (fileRef.current) fileRef.current.value = '';
      router.refresh();
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'The upload failed. Please try again.');
    } finally {
      setIsUploading(false);
    }
  }

  function submitExternal(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setExternalError(null);
    const data = new FormData(event.currentTarget);
    const metadata: ReleaseMetadataInput = {
      versionName: String(data.get('versionName') ?? '').trim(),
      versionCode: Number(data.get('versionCode')),
      releaseTitle: String(data.get('releaseTitle') ?? '').trim(),
      releaseNotes: String(data.get('releaseNotes') ?? ''),
      minSupportedVersionCode: Number(data.get('minSupportedVersionCode')),
      minSupportedVersionName: String(data.get('minSupportedVersionName') ?? '').trim(),
      updateMode: String(data.get('updateMode') ?? 'optional') as UpdateMode,
      signingCertificateSha256: String(data.get('signingCertificateSha256') ?? '').trim() || null,
    };
    startExternal(async () => {
      try {
        await createExternalReleaseAction({
          metadata,
          externalUrl: String(data.get('externalUrl') ?? '').trim(),
          fileSizeBytes: Number(data.get('fileSizeBytes')),
          sha256: String(data.get('sha256') ?? '').trim(),
          fileName: String(data.get('fileName') ?? '').trim() || undefined,
        });
        router.refresh();
      } catch (error) {
        setExternalError(error instanceof Error ? error.message : 'Could not save the external release.');
      }
    });
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-ink-200 bg-white p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-950">
          <Download className="h-4 w-4 text-primary-700" /> Stable download link
        </h2>
        <p className="mt-1 text-sm text-ink-600">
          This URL never changes. Publishing, disabling or rolling back a release changes what it serves.
        </p>
        <p className="mt-2 break-all rounded-xl bg-ink-50 p-3 font-mono text-xs text-ink-800">{stableDownloadUrl}</p>
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-950">
          <UploadCloud className="h-4 w-4 text-primary-700" /> Upload a signed Android APK
        </h2>
        <p className="mt-1 text-sm text-ink-600">
          The file uploads directly to private Supabase Storage, then the server checks the package, version and
          signature structure and computes SHA-256. It is saved as a <strong>draft</strong>; nothing is public until
          you publish it.
        </p>
        <form onSubmit={upload} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="apk-file">Signed APK file</Label>
            <input
              ref={fileRef}
              id="apk-file"
              type="file"
              accept=".apk,application/vnd.android.package-archive"
              required
              className="mt-1 block w-full rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm"
            />
            <p className="mt-1 text-xs text-ink-500">Maximum 150 MB. The APK must be signed with the release key.</p>
          </div>
          <div>
            <Label htmlFor="versionName">Version name</Label>
            <Input id="versionName" required placeholder="1.0.1" value={form.versionName} onChange={(e) => update('versionName', e.target.value)} />
          </div>
          <div>
            <Label htmlFor="versionCode">Version code</Label>
            <Input id="versionCode" required type="number" min={1} placeholder="2" value={form.versionCode} onChange={(e) => update('versionCode', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="releaseTitle">Release title</Label>
            <Input id="releaseTitle" required maxLength={140} placeholder="Faster ordering and bug fixes" value={form.releaseTitle} onChange={(e) => update('releaseTitle', e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="releaseNotes">Release notes</Label>
            <textarea
              id="releaseNotes"
              rows={4}
              maxLength={8000}
              placeholder="What customers will notice in this release…"
              value={form.releaseNotes}
              onChange={(e) => update('releaseNotes', e.target.value)}
              className="w-full rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm text-ink-900 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary-600"
            />
          </div>
          <div>
            <Label htmlFor="minSupportedVersionCode">Minimum supported version code</Label>
            <Input id="minSupportedVersionCode" required type="number" min={1} value={form.minSupportedVersionCode} onChange={(e) => update('minSupportedVersionCode', e.target.value)} />
          </div>
          <div>
            <Label htmlFor="minSupportedVersionName">Minimum supported version name</Label>
            <Input id="minSupportedVersionName" required placeholder="1.0.0" value={form.minSupportedVersionName} onChange={(e) => update('minSupportedVersionName', e.target.value)} />
          </div>
          <div>
            <Label htmlFor="updateMode">Update mode</Label>
            <Select id="updateMode" value={form.updateMode} onChange={(e) => update('updateMode', e.target.value as UpdateMode)}>
              {UPDATE_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode === 'optional' ? 'Optional (Later allowed)' : mode === 'recommended' ? 'Recommended (Later allowed)' : 'Mandatory (must update)'}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="signingCertificateSha256">Signing certificate SHA-256</Label>
            <Input
              id="signingCertificateSha256"
              placeholder="64 hex characters (required before publishing)"
              value={form.signingCertificateSha256}
              onChange={(e) => update('signingCertificateSha256', e.target.value)}
            />
            <p className="mt-1 text-xs text-ink-500">
              Public certificate fingerprint from <code>apksigner --print-certs</code>. Never a private key.
            </p>
          </div>
          <div className="sm:col-span-2">
            {uploadError ? <p role="alert" className="mb-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700">{uploadError}</p> : null}
            {uploadSuccess ? <p role="status" className="mb-3 rounded-xl border border-mint-200 bg-mint-50 px-4 py-3 text-sm text-mint-800">{uploadSuccess}</p> : null}
            <Button type="submit" disabled={isUploading}>
              {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
              {isUploading ? 'Uploading and validating…' : 'Upload APK as draft'}
            </Button>
          </div>
        </form>
      </section>

      <details className="rounded-2xl border border-ink-200 bg-white p-5">
        <summary className="cursor-pointer text-base font-semibold text-ink-950">Register an externally hosted APK</summary>
        <p className="mt-2 text-sm text-ink-600">
          Use this when the APK is hosted on another HTTPS location. The stable download link will redirect there.
          The Android app still refuses the file unless its SHA-256 and signing certificate match.
        </p>
        <form onSubmit={submitExternal} className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="externalUrl">HTTPS APK URL</Label>
            <Input id="externalUrl" name="externalUrl" required type="url" placeholder="https://github.com/…/maha-bazar.apk" />
          </div>
          <div>
            <Label htmlFor="ext-versionName">Version name</Label>
            <Input id="ext-versionName" name="versionName" required placeholder="1.0.1" />
          </div>
          <div>
            <Label htmlFor="ext-versionCode">Version code</Label>
            <Input id="ext-versionCode" name="versionCode" required type="number" min={1} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="ext-releaseTitle">Release title</Label>
            <Input id="ext-releaseTitle" name="releaseTitle" required maxLength={140} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="ext-releaseNotes">Release notes</Label>
            <textarea id="ext-releaseNotes" name="releaseNotes" rows={3} maxLength={8000} className="w-full rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <Label htmlFor="ext-minCode">Minimum supported version code</Label>
            <Input id="ext-minCode" name="minSupportedVersionCode" required type="number" min={1} defaultValue={1} />
          </div>
          <div>
            <Label htmlFor="ext-minName">Minimum supported version name</Label>
            <Input id="ext-minName" name="minSupportedVersionName" required defaultValue="1.0.0" />
          </div>
          <div>
            <Label htmlFor="ext-updateMode">Update mode</Label>
            <Select id="ext-updateMode" name="updateMode" defaultValue="optional">
              {UPDATE_MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="ext-size">File size (bytes)</Label>
            <Input id="ext-size" name="fileSizeBytes" required type="number" min={1} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="ext-sha">APK SHA-256</Label>
            <Input id="ext-sha" name="sha256" required placeholder="64 lowercase hex characters" />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="ext-cert">Signing certificate SHA-256 (required to publish)</Label>
            <Input id="ext-cert" name="signingCertificateSha256" />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="ext-fileName">Download file name (optional)</Label>
            <Input id="ext-fileName" name="fileName" placeholder="maha-bazar-1.0.1.apk" />
          </div>
          <div className="sm:col-span-2">
            {externalError ? <p role="alert" className="mb-3 rounded-xl border border-error-200 bg-error-50 px-4 py-3 text-sm text-error-700">{externalError}</p> : null}
            <Button type="submit" disabled={isExternalPending}>
              {isExternalPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
              Save external release as draft
            </Button>
          </div>
        </form>
      </details>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-950">
          <History className="h-4 w-4 text-primary-700" /> Release history
        </h2>
        {releases.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-ink-200 bg-white p-6 text-sm text-ink-500">
            No Android release has been uploaded yet. The public download page will show “coming soon” until one is
            published.
          </p>
        ) : null}
        {releases.map((release) => (
          <ReleaseRow key={release.id} release={release} onChanged={() => router.refresh()} />
        ))}
      </section>

      <section className="rounded-2xl border border-ink-200 bg-white p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink-950">
          <ShieldCheck className="h-4 w-4 text-primary-700" /> Release audit log
        </h2>
        <p className="mt-1 text-xs text-ink-500">Append-only. Upload, publish, enable/disable and rollback events.</p>
        <ul className="mt-3 max-h-96 space-y-2 overflow-auto text-xs">
          {events.length === 0 ? <li className="text-ink-500">No events recorded yet.</li> : null}
          {events.map((event) => (
            <li key={event.id} className="rounded-xl bg-ink-50 p-3">
              <span className="font-semibold text-ink-900">{event.action}</span>
              <span className="text-ink-500"> · {formatDate(event.created_at)}</span>
              {event.reason ? <span className="text-ink-700"> · {event.reason}</span> : null}
              <span className="block text-ink-400">release {event.release_id?.slice(0, 8) ?? '—'} · actor {event.actor_id?.slice(0, 8) ?? 'system'}</span>
            </li>
          ))}
        </ul>
      </section>

      <p className="text-xs text-ink-500">
        Minimum supported Android platform: API {ANDROID_MIN_SDK} (Android 7.0). The app is native Kotlin/Compose; the
        PWA continues to run separately in the browser.
      </p>
    </div>
  );
}

function ReleaseRow({ release, onChanged }: { release: AppReleaseRow; onChanged: () => void }) {
  const [isEditing, setIsEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const metadata = metadataFrom(release);

  function run(action: () => Promise<void>, confirmText?: string) {
    setError(null);
    if (confirmText && !window.confirm(confirmText)) return;
    startTransition(async () => {
      try {
        await action();
        onChanged();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'The action failed.');
      }
    });
  }

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next: ReleaseMetadataInput = {
      versionName: release.version_name,
      versionCode: release.version_code,
      releaseTitle: String(data.get('releaseTitle') ?? '').trim(),
      releaseNotes: String(data.get('releaseNotes') ?? ''),
      minSupportedVersionCode: Number(data.get('minSupportedVersionCode')),
      minSupportedVersionName: String(data.get('minSupportedVersionName') ?? '').trim(),
      updateMode: String(data.get('updateMode') ?? 'optional') as UpdateMode,
      signingCertificateSha256: String(data.get('signingCertificateSha256') ?? '').trim() || null,
    };
    run(async () => {
      await updateReleaseMetadataAction({ releaseId: release.id, metadata: next });
      setIsEditing(false);
    });
  }

  return (
    <article className="rounded-2xl border border-ink-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-ink-950">
              {release.version_name} <span className="text-sm font-normal text-ink-500">(build {release.version_code})</span>
            </h3>
            {statusBadge(release)}
            <span className="rounded-full bg-ink-50 px-2.5 py-1 text-xs font-medium text-ink-600">{release.update_mode}</span>
          </div>
          <p className="mt-1 text-sm text-ink-700">{release.release_title}</p>
          <p className="mt-1 text-xs text-ink-500">
            Uploaded {formatDate(release.uploaded_at)} · Published {formatDate(release.published_at)} ·{' '}
            {formatBytes(Number(release.file_size_bytes))}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {release.status !== 'published' ? (
            <Button
              size="sm"
              disabled={isPending || !release.signing_certificate_sha256}
              title={release.signing_certificate_sha256 ? 'Publish this release' : 'Add the signing certificate fingerprint first'}
              onClick={() => run(() => publishReleaseAction(release.id, 'Published from Super Admin'), `Publish ${release.version_name} to all customers?`)}
            >
              <Rocket className="h-4 w-4" /> Publish
            </Button>
          ) : null}
          {release.status === 'published' && !release.is_current ? (
            <Button
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => run(() => rollbackReleaseAction(release.id, 'Rollback from Super Admin'), `Roll back the live release to ${release.version_name}? Devices on a newer build will not be downgraded.`)}
            >
              <RefreshCw className="h-4 w-4" /> Rollback to this
            </Button>
          ) : null}
          {release.status === 'published' ? (
            <Button size="sm" variant="outline" disabled={isPending} onClick={() => run(() => disableReleaseAction(release.id, 'Disabled from Super Admin'), `Disable ${release.version_name}? The stable link will fall back to another published release.`)}>
              <XCircle className="h-4 w-4" /> Disable
            </Button>
          ) : null}
          {release.status === 'disabled' && release.published_at ? (
            <Button size="sm" variant="outline" disabled={isPending} onClick={() => run(() => enableReleaseAction(release.id, 'Re-enabled from Super Admin'))}>
              <CheckCircle2 className="h-4 w-4" /> Re-enable
            </Button>
          ) : null}
          <Button size="sm" variant="outline" disabled={isPending} onClick={() => setIsEditing((open) => !open)}>
            {isEditing ? 'Close editor' : 'Edit details'}
          </Button>
        </div>
      </div>

      <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
        <div className="rounded-xl bg-ink-50 p-2.5">
          <dt className="text-ink-500">SHA-256</dt>
          <dd className="break-all font-mono text-ink-800">{release.sha256_checksum}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-2.5">
          <dt className="text-ink-500">Signing certificate SHA-256</dt>
          <dd className="break-all font-mono text-ink-800">{release.signing_certificate_sha256 ?? 'Not recorded — required before publishing'}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-2.5">
          <dt className="text-ink-500">Source</dt>
          <dd className="break-all text-ink-800">{release.external_url ?? 'Private Supabase Storage'}</dd>
        </div>
        <div className="rounded-xl bg-ink-50 p-2.5">
          <dt className="text-ink-500">Minimum supported app version</dt>
          <dd className="text-ink-800">
            {release.min_supported_version_name} (build {release.min_supported_version_code})
          </dd>
        </div>
      </dl>

      {release.release_notes ? <p className="mt-3 whitespace-pre-line text-sm text-ink-700">{release.release_notes}</p> : null}
      {error ? <p role="alert" className="mt-3 rounded-xl border border-error-200 bg-error-50 px-3 py-2 text-sm text-error-700">{error}</p> : null}

      {isEditing ? (
        <form onSubmit={save} className="mt-4 grid gap-3 rounded-2xl bg-ink-50 p-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor={`title-${release.id}`}>Release title</Label>
            <Input id={`title-${release.id}`} name="releaseTitle" required maxLength={140} defaultValue={metadata.releaseTitle} />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor={`notes-${release.id}`}>Release notes</Label>
            <textarea id={`notes-${release.id}`} name="releaseNotes" rows={3} maxLength={8000} defaultValue={metadata.releaseNotes} className="w-full rounded-xl border border-ink-200 bg-white px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <Label htmlFor={`min-code-${release.id}`}>Minimum supported version code</Label>
            <Input id={`min-code-${release.id}`} name="minSupportedVersionCode" type="number" min={1} required defaultValue={metadata.minSupportedVersionCode} />
          </div>
          <div>
            <Label htmlFor={`min-name-${release.id}`}>Minimum supported version name</Label>
            <Input id={`min-name-${release.id}`} name="minSupportedVersionName" required defaultValue={metadata.minSupportedVersionName} />
          </div>
          <div>
            <Label htmlFor={`mode-${release.id}`}>Update mode</Label>
            <Select id={`mode-${release.id}`} name="updateMode" defaultValue={metadata.updateMode}>
              {UPDATE_MODES.map((mode) => <option key={mode} value={mode}>{mode}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor={`cert-${release.id}`}>Signing certificate SHA-256</Label>
            <Input id={`cert-${release.id}`} name="signingCertificateSha256" defaultValue={metadata.signingCertificateSha256 ?? ''} />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" size="sm" disabled={isPending}>
              {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save details
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}