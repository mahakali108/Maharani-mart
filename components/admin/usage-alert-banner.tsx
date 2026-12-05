import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { gatherSystemUsageReport } from '@/lib/system-usage/report';

/**
 * Super Admin dashboard banner: shows active system-usage alerts (cached
 * report, no polling). Renders nothing when there are no alerts or the
 * caller is not a Super Admin — the dashboard page only mounts this for
 * super_admin.
 */
export async function UsageAlertBanner() {
  let report;
  try {
    report = await gatherSystemUsageReport();
  } catch {
    return null;
  }
  if (report.activeAlerts.length === 0) return null;

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
      <div className="flex items-start gap-2 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <strong>System usage alert{report.activeAlerts.length === 1 ? '' : 's'}:</strong>{' '}
          {report.activeAlerts
            .map((a) => `${a.metricLabel} at ${a.percent.toFixed(1)}% (threshold ${a.threshold}%)`)
            .join('; ')}
          . No plan was upgraded automatically.
        </div>
      </div>
      <Link
        href="/admin/system-usage"
        className="rounded-lg bg-amber-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-800"
      >
        View usage
      </Link>
    </div>
  );
}
