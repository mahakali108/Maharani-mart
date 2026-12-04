import { Activity, AlertTriangle, ShieldCheck } from 'lucide-react';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { MetricTable } from '@/components/system-usage/metric-table';
import { AlertConfigForm } from '@/components/system-usage/alert-config-form';
import {
  evaluateAndNotifyUsageAlerts,
  gatherSystemUsageReport,
} from '@/lib/system-usage/report';
import { formatBytes, formatCount } from '@/lib/system-usage/metrics';
import { formatIndiaDate, formatIndiaDateTime } from '@/lib/datetime/india';

export const dynamic = 'force-dynamic';

/**
 * Super Admin — Supabase Usage & Limits Dashboard (/admin/system-usage).
 *
 * Authorization: requirePagePermission('system_usage.view') — held by
 * super_admin only. Data comes from measured application-visible sources
 * (migration 0116 RPC, storage catalog, exact app counts, ai_audit_logs).
 * Provider-metered metrics (bandwidth, API requests, realtime, edge
 * functions, backups, logs) are shown as Not Available with verification
 * steps — never invented. Limits come only from owner-configured
 * environment variables holding official plan values.
 */
export default async function SystemUsagePage() {
  await requirePagePermission('system_usage.view');

  const report = await gatherSystemUsageReport();
  // De-duplicated notifications for crossed thresholds (no spam: cooldown
  // + threshold-escalation rules in lib/system-usage/metrics.ts).
  const notified = await evaluateAndNotifyUsageAlerts(report);

  const byKey = new Map(report.metrics.map((m) => [m.key, m]));
  const pick = (...keys: string[]) =>
    keys.map((k) => byKey.get(k)).filter((m): m is NonNullable<typeof m> => Boolean(m));

  const databaseMetrics = pick('database_size', 'table_count', 'total_rows');
  const storageMetrics = pick('storage_used', 'storage_files', 'storage_images_sample', 'storage_apk_sample');
  const bandwidthMetrics = pick('bandwidth_egress', 'api_requests', 'realtime_usage');
  const authMetrics = pick(
    'auth_users_total',
    'auth_users_active',
    'auth_users_30d',
    'retailer_accounts',
    'auth_monthly_active',
    'auth_requests',
    'otp_requests',
    'failed_logins',
  );
  const computeMetrics = pick('edge_invocations', 'edge_errors', 'compute_cpu', 'scheduled_jobs');
  const otherMetrics = pick('backups', 'logs_retention', 'vector_storage', 'queues');
  const aiMetrics = pick('ai_requests_30d', 'ai_tokens_30d', 'ai_error_rate_30d', 'ai_estimated_cost_30d');

  return (
    <div className="space-y-6">
      <div>
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-950">
            <Activity className="h-5 w-5 text-white" />
          </span>
          <h1 className="text-xl font-semibold text-ink-950 sm:text-2xl">System Usage & Limits</h1>
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
          <ShieldCheck className="h-3.5 w-3.5 text-mint-600" />
          Super Admin only · Measured data labelled by source · Provider metrics shown as Not Available, never invented
        </p>
        <p className="mt-1 text-xs text-ink-500">
          Generated {formatIndiaDateTime(report.generatedAt)} · Metrics are cached for 5 minutes; no
          background polling is used.
        </p>
        {report.configNote ? (
          <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {report.configNote}
          </p>
        ) : null}
      </div>

      {report.activeAlerts.length > 0 ? (
        <Card className="border-amber-200 bg-amber-50">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-amber-900">
              <AlertTriangle className="h-4 w-4" /> Active usage alerts ({report.activeAlerts.length})
            </CardTitle>
          </CardHeader>
          <ul className="space-y-1 text-sm text-amber-900">
            {report.activeAlerts.map((alert) => (
              <li key={alert.metricKey}>
                <strong>{alert.metricLabel}</strong> is at {alert.percent.toFixed(1)}% of its configured limit
                (threshold {alert.threshold}%).
              </li>
            ))}
          </ul>
          {notified.length > 0 ? (
            <p className="mt-2 text-xs text-amber-800">
              {notified.length} alert notification(s) sent to Super Admins (de-duplicated by cooldown).
            </p>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>How to read this dashboard</CardTitle>
        </CardHeader>
        <div className="grid gap-2 text-xs text-ink-600 sm:grid-cols-2 lg:grid-cols-4">
          <p><strong>Measured</strong> — read directly from the database/storage catalog.</p>
          <p><strong>Provider-reported</strong> — returned by the provider through these interfaces.</p>
          <p><strong>Estimated</strong> — calculated from measured inputs; the formula is stated.</p>
          <p><strong>Not Available</strong> — no application-visible source; verification steps are shown.</p>
        </div>
        <p className="mt-2 text-xs text-ink-500">
          Limits are never guessed. Set the official plan values in environment variables
          (SUPABASE_DATABASE_QUOTA_BYTES, SUPABASE_STORAGE_QUOTA_BYTES, SUPABASE_BANDWIDTH_QUOTA_BYTES,
          SUPABASE_API_REQUEST_QUOTA, SUPABASE_REALTIME_CONNECTION_QUOTA,
          SUPABASE_EDGE_FUNCTION_INVOCATION_QUOTA) to enable Remaining and Percentage. Until then those columns
          show Not Available.
        </p>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>A. Database</CardTitle>
        </CardHeader>
        <MetricTable metrics={databaseMetrics} />
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="mb-2 text-sm font-medium text-ink-900">Largest tables (measured size; row counts estimated)</h3>
            {report.largestTables.length === 0 ? (
              <p className="text-sm text-ink-500">
                Not Available — requires migration 0116 (super_admin_database_usage). Verify in Supabase dashboard →
                Database → Tables.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-ink-100 text-left text-xs uppercase tracking-wide text-ink-500">
                    <th className="py-2 pr-4 font-medium">Table</th>
                    <th className="py-2 pr-4 font-medium">Size</th>
                    <th className="py-2 pr-4 font-medium">Rows (est.)</th>
                    <th className="py-2 font-medium">Last analyzed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-100">
                  {report.largestTables.map((t) => (
                    <tr key={t.tableName}>
                      <td className="py-2 pr-4 font-medium text-ink-900">{t.tableName}</td>
                      <td className="py-2 pr-4 text-ink-700">{formatBytes(t.sizeBytes)}</td>
                      <td className="py-2 pr-4 text-ink-700">{formatCount(t.rowsEstimate)}</td>
                      <td className="py-2 text-ink-500">
                        {t.lastAnalyze ? formatIndiaDate(t.lastAnalyze) : 'Not Available'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-medium text-ink-900">Database growth</h3>
            <dl className="space-y-1 text-sm text-ink-700">
              <div className="flex justify-between gap-4">
                <dt>Growth per day</dt>
                <dd className="font-medium">
                  {report.databaseGrowth.bytesPerDay === null
                    ? 'Not Available'
                    : `${formatBytes(Math.max(0, report.databaseGrowth.bytesPerDay))}/day`}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Estimated days until storage limit</dt>
                <dd className="font-medium">
                  {report.databaseGrowth.daysUntilLimit === null
                    ? 'Not Available'
                    : `${report.databaseGrowth.daysUntilLimit.toFixed(1)} days`}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt>Measured snapshots</dt>
                <dd className="font-medium">{report.databaseGrowth.snapshotCount}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-ink-500">{report.databaseGrowth.note}</p>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>B. Storage</CardTitle>
        </CardHeader>
        <MetricTable metrics={storageMetrics} />
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-medium text-ink-900">Bucket-wise usage</h3>
          {report.storageByBucket.length === 0 ? (
            <p className="text-sm text-ink-500">Not Available — storage measurement failed. Verify in Supabase dashboard → Storage.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-100 text-left text-xs uppercase tracking-wide text-ink-500">
                  <th className="py-2 pr-4 font-medium">Bucket</th>
                  <th className="py-2 pr-4 font-medium">Files</th>
                  <th className="py-2 pr-4 font-medium">Used</th>
                  <th className="py-2 font-medium">Completeness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {report.storageByBucket.map((b) => (
                  <tr key={b.bucket}>
                    <td className="py-2 pr-4 font-medium text-ink-900">{b.bucket}</td>
                    <td className="py-2 pr-4 text-ink-700">{formatCount(b.fileCount)}</td>
                    <td className="py-2 pr-4 text-ink-700">{formatBytes(b.sizeBytes)}</td>
                    <td className="py-2 text-ink-500">{b.truncated ? 'Approximate (walk capped)' : 'Complete'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {report.largestFiles.length > 0 ? (
          <div className="mt-4">
            <h3 className="mb-2 text-sm font-medium text-ink-900">Largest files</h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-ink-100 text-left text-xs uppercase tracking-wide text-ink-500">
                  <th className="py-2 pr-4 font-medium">File</th>
                  <th className="py-2 pr-4 font-medium">Bucket</th>
                  <th className="py-2 font-medium">Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {report.largestFiles.slice(0, 10).map((f, i) => (
                  <tr key={`${f.bucket}-${f.name}-${i}`}>
                    <td className="max-w-md truncate py-2 pr-4 text-ink-700">{f.name}</td>
                    <td className="py-2 pr-4 text-ink-500">{f.bucket}</td>
                    <td className="py-2 text-ink-700">{formatBytes(f.sizeBytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>C. Bandwidth & Network</CardTitle>
        </CardHeader>
        <MetricTable metrics={bandwidthMetrics} />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>D. Authentication</CardTitle>
        </CardHeader>
        <MetricTable metrics={authMetrics} />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>E. Edge Functions & Compute</CardTitle>
        </CardHeader>
        <MetricTable metrics={computeMetrics} />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>F. Other Supabase Resources</CardTitle>
        </CardHeader>
        <MetricTable metrics={otherMetrics} />
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>G. AI Usage & Cost Control</CardTitle>
        </CardHeader>
        <MetricTable metrics={aiMetrics} />
        <dl className="mt-4 grid gap-2 text-sm text-ink-700 sm:grid-cols-2">
          <div className="flex justify-between gap-4">
            <dt>Configured provider</dt>
            <dd className="font-medium">{report.aiUsage.configuredProvider ?? 'Not Available'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Configured model</dt>
            <dd className="font-medium">{report.aiUsage.configuredModel ?? 'Not Available'}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Input tokens (30d)</dt>
            <dd className="font-medium">{formatCount(report.aiUsage.inputTokens)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Output tokens (30d)</dt>
            <dd className="font-medium">{formatCount(report.aiUsage.outputTokens)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Failed requests (30d)</dt>
            <dd className="font-medium">{formatCount(report.aiUsage.failures30d)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>Estimated cost (30d)</dt>
            <dd className="font-medium">
              {report.aiUsage.estimatedCost === null
                ? 'Not Available'
                : `${report.aiUsage.estimatedCost.toFixed(2)} ${report.aiUsage.costCurrency}`}
            </dd>
          </div>
        </dl>
        {report.aiUsage.providers.length > 0 ? (
          <div className="mt-3">
            <h3 className="mb-1 text-sm font-medium text-ink-900">Model usage (30 days)</h3>
            <ul className="text-sm text-ink-700">
              {report.aiUsage.providers.map((p) => (
                <li key={`${p.provider}-${p.model}`}>
                  {p.provider} / {p.model}: {formatCount(p.requests)} request(s)
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {report.aiUsage.warning ? (
          <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {report.aiUsage.warning}
          </p>
        ) : null}
        <p className="mt-2 text-xs text-ink-500">{report.aiUsage.costNote}</p>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>H. Usage Alerts</CardTitle>
        </CardHeader>
        <AlertConfigForm config={report.alertConfig} />
      </Card>
    </div>
  );
}
