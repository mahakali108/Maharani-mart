import type { Metadata } from 'next';
import Link from 'next/link';
import { Download, ShieldCheck, Smartphone, Sparkles, CheckCircle2, Headset, History } from 'lucide-react';

import { BRAND } from '@/lib/brand';
import { formatIndiaDate } from '@/lib/datetime/india';
import { getAuthoritativeContactGrievance } from '@/lib/admin/business-settings/server';
import { getCurrentPublicRelease, getPublicReleaseHistory, stableDownloadUrl } from '@/lib/app-distribution/server';
import {
  ANDROID_MIN_VERSION_LABEL,
  PUBLIC_DOWNLOAD_PATH,
  formatBytes,
} from '@/lib/app-distribution/types';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: `Download Android App — ${BRAND.name}`,
  description: `Install ${BRAND.name} directly on Android. Latest version, release notes, checksum and installation instructions.`,
  alternates: { canonical: PUBLIC_DOWNLOAD_PATH },
};

function releaseDate(value: string | null): string {
  if (!value) return 'Not published yet';
  return formatIndiaDate(value, 'Not published yet');
}

export default async function DownloadPage({
  searchParams,
}: {
  searchParams: Promise<{ unavailable?: string }>;
}) {
  const { unavailable } = await searchParams;
  const [release, history, contact] = await Promise.all([
    getCurrentPublicRelease().catch(() => null),
    getPublicReleaseHistory(6).catch(() => []),
    getAuthoritativeContactGrievance().catch(() => null),
  ]);
  const previous = history.filter((entry) => entry.id !== release?.id).slice(0, 4);
  const supportEmail = contact?.isConfigured ? contact.supportEmail : null;
  const supportPhone = contact?.isConfigured ? contact.officialPhone : null;

  return (
    <main className="min-h-screen bg-gradient-to-b from-primary-50 via-white to-white">
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <header className="flex flex-col items-center text-center">
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand SVG */}
          <img src="/logos/maha-bazar-logo.svg" alt={BRAND.name} className="h-20 w-20 rounded-3xl shadow-sm" />
          <p className="mt-4 text-sm font-semibold uppercase tracking-wide text-primary-700">{BRAND.tradingStyle}</p>
          <h1 className="mt-1 text-3xl font-bold text-ink-950 sm:text-4xl">{BRAND.name}</h1>
          <p className="mt-2 max-w-xl text-sm text-ink-600 sm:text-base">
            {BRAND.tagline} Order directly from your neighbourhood wholesale partner — now as a native Android app.
          </p>
        </header>

        {unavailable === '1' ? (
          <p role="alert" className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            The APK is not available right now. Please try again shortly or contact support.
          </p>
        ) : null}

        <section className="mt-8 rounded-3xl border border-ink-200 bg-white p-5 shadow-sm sm:p-7" aria-label="Latest Android release">
          {release ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary-700">
                    <Sparkles className="h-4 w-4" /> Latest Android release
                  </p>
                  <h2 className="mt-1 text-2xl font-bold text-ink-950">{release.releaseTitle}</h2>
                  <p className="mt-1 text-sm text-ink-600">
                    Version {release.versionName} <span className="text-ink-400">(build {release.versionCode})</span>
                  </p>
                </div>
                <span className="rounded-full bg-mint-50 px-3 py-1 text-xs font-semibold text-mint-700">
                  {release.updateMode === 'mandatory' ? 'Required update' : 'Latest'}
                </span>
              </div>

              <dl className="mt-5 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div className="rounded-2xl bg-ink-50 p-3">
                  <dt className="text-xs text-ink-500">APK size</dt>
                  <dd className="mt-0.5 font-semibold text-ink-950">{formatBytes(release.fileSizeBytes)}</dd>
                </div>
                <div className="rounded-2xl bg-ink-50 p-3">
                  <dt className="text-xs text-ink-500">Released</dt>
                  <dd className="mt-0.5 font-semibold text-ink-950">{releaseDate(release.publishedAt)}</dd>
                </div>
                <div className="rounded-2xl bg-ink-50 p-3">
                  <dt className="text-xs text-ink-500">Requires</dt>
                  <dd className="mt-0.5 font-semibold text-ink-950">Android 7.0+</dd>
                </div>
                <div className="rounded-2xl bg-ink-50 p-3">
                  <dt className="text-xs text-ink-500">Package</dt>
                  <dd className="mt-0.5 break-all font-semibold text-ink-950">com.maharanitraders.app</dd>
                </div>
              </dl>

              <a
                href={release.downloadPath}
                className="mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary-700 px-5 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-primary-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2"
              >
                <Download className="h-5 w-5" /> Download Android App
              </a>
              <p className="mt-2 break-all text-center text-xs text-ink-500">
                Stable link: <span className="font-medium text-ink-700">{stableDownloadUrl()}</span>
              </p>

              <div className="mt-5 flex items-start gap-2 rounded-2xl bg-mint-50 p-3 text-xs text-mint-800">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  Every download is checked against the published SHA-256 checksum. The Android app also verifies the
                  signing certificate before opening the installer. We never install or update silently.
                </p>
              </div>

              {release.releaseNotes ? (
                <div className="mt-6">
                  <h3 className="text-base font-semibold text-ink-950">What&apos;s new</h3>
                  <p className="mt-2 whitespace-pre-line text-sm leading-6 text-ink-700">{release.releaseNotes}</p>
                </div>
              ) : null}

              <p className="mt-5 break-all rounded-xl bg-ink-50 p-3 font-mono text-[11px] text-ink-600">
                SHA-256: {release.sha256}
              </p>
            </>
          ) : (
            <div className="py-6 text-center">
              <Smartphone className="mx-auto h-10 w-10 text-ink-400" />
              <h2 className="mt-3 text-xl font-semibold text-ink-950">Android app coming soon</h2>
              <p className="mt-1 text-sm text-ink-600">
                The first signed release has not been published yet. You can keep using the web app on any device.
              </p>
              <Link href="/login" className="mt-4 inline-flex min-h-11 items-center rounded-xl bg-primary-700 px-5 text-sm font-semibold text-white">
                Open web app
              </Link>
            </div>
          )}
        </section>

        <section className="mt-6 rounded-3xl border border-ink-200 bg-white p-5 shadow-sm sm:p-7" aria-label="Installation instructions">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-950">
            <Smartphone className="h-5 w-5 text-primary-700" /> Install on Android
          </h2>
          <ol className="mt-4 space-y-3">
            {[
              'Tap “Download Android App” above. The file is saved as maha-bazar.apk.',
              'Open the downloaded file from the browser or the Downloads notification.',
              'If Android asks, allow your browser to install apps. This is a one-time system permission for direct installs.',
              'Review the app name and version, then tap Install. Future updates are offered automatically inside the app.',
            ].map((step, index) => (
              <li key={step} className="flex gap-3 text-sm text-ink-700">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-800">
                  {index + 1}
                </span>
                <span className="pt-0.5">{step}</span>
              </li>
            ))}
          </ol>
          <p className="mt-4 flex items-start gap-2 text-xs text-ink-500">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-mint-600" />
            Requires {ANDROID_MIN_VERSION_LABEL}. Installing over an existing Maha Bazar app keeps your account and app data.
          </p>
        </section>

        {previous.length > 0 ? (
          <section className="mt-6 rounded-3xl border border-ink-200 bg-white p-5 shadow-sm sm:p-7" aria-label="Previous releases">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-950">
              <History className="h-5 w-5 text-primary-700" /> Previous releases
            </h2>
            <ul className="mt-4 divide-y divide-ink-100">
              {previous.map((entry) => (
                <li key={entry.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold text-ink-950">
                      {entry.versionName} <span className="text-xs font-normal text-ink-500">(build {entry.versionCode})</span>
                    </p>
                    <p className="text-xs text-ink-500">
                      {releaseDate(entry.publishedAt)} · {formatBytes(entry.fileSizeBytes)}
                    </p>
                  </div>
                  <p className="mt-0.5 text-sm text-ink-700">{entry.releaseTitle}</p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-ink-500">
              For your security only the latest published release is offered for download.
            </p>
          </section>
        ) : null}

        <section className="mt-6 rounded-3xl border border-ink-200 bg-white p-5 text-sm shadow-sm sm:p-7" aria-label="Support">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-950">
            <Headset className="h-5 w-5 text-primary-700" /> Need help?
          </h2>
          <p className="mt-2 text-ink-600">
            Contact our support team if the download or installation does not complete.
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            {supportPhone ? (
              <a href={`tel:${supportPhone}`} className="inline-flex min-h-11 items-center rounded-xl border border-ink-200 px-4 font-medium text-primary-800">
                Call {supportPhone}
              </a>
            ) : null}
            {supportEmail ? (
              <a href={`mailto:${supportEmail}`} className="inline-flex min-h-11 items-center rounded-xl border border-ink-200 px-4 font-medium text-primary-800">
                {supportEmail}
              </a>
            ) : null}
            <Link href="/contact" className="inline-flex min-h-11 items-center rounded-xl border border-ink-200 px-4 font-medium text-primary-800">
              Support &amp; contact page
            </Link>
          </div>
        </section>

        <footer className="mt-8 text-center text-xs text-ink-500">
          <p>
            {BRAND.name} · {BRAND.tradingStyle}
          </p>
          <p className="mt-1">
            <Link href="/privacy" className="underline">Privacy</Link>
            <span aria-hidden> · </span>
            <Link href="/terms" className="underline">Terms</Link>
            <span aria-hidden> · </span>
            <Link href="/login" className="underline">Web app</Link>
          </p>
        </footer>
      </div>
    </main>
  );
}