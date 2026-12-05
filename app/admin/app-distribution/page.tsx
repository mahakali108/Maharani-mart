import { Smartphone } from 'lucide-react';

import { requireSuperAdminPage } from '@/lib/admin/control-center/guard';
import { getAdminReleases, getReleaseEvents, stableDownloadUrl } from '@/lib/app-distribution/server';
import { AppDistributionManager } from '@/components/admin/app-distribution-manager';

export const dynamic = 'force-dynamic';

export default async function AppDistributionPage() {
  await requireSuperAdminPage();
  const [releases, events] = await Promise.all([
    getAdminReleases().catch(() => []),
    getReleaseEvents(100).catch(() => []),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-950">
              <Smartphone className="h-5 w-5 text-white" />
            </span>
            <h1 className="text-xl font-semibold text-ink-950 sm:text-2xl">APP DISTRIBUTION &amp; UPDATES</h1>
          </div>
          <p className="mt-1 text-xs text-ink-500">
            Super Admin only · Direct Android APK releases · Stable public download link · Every action audit logged
          </p>
        </div>
      </div>

      <AppDistributionManager
        releases={releases}
        events={events}
        stableDownloadUrl={stableDownloadUrl()}
      />
    </div>
  );
}