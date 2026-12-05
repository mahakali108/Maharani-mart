import {
  QUALITY_LABEL,
  formatBytes,
  formatCount,
  formatPercent,
  type UsageMetric,
} from '@/lib/system-usage/metrics';
import { cn } from '@/lib/utils/cn';

const QUALITY_STYLES: Record<UsageMetric['quality'], string> = {
  measured: 'bg-mint-50 text-mint-700 border-mint-200',
  provider: 'bg-sky-50 text-sky-700 border-sky-200',
  estimated: 'bg-amber-50 text-amber-700 border-amber-200',
  unavailable: 'bg-slate-100 text-slate-600 border-slate-200',
};

function formatValue(metric: UsageMetric, value: number | null): string {
  if (value === null) return 'Not Available';
  if (metric.unit === 'bytes') return formatBytes(value);
  if (metric.unit === 'percent') return formatPercent(value);
  if (metric.unit === 'currency') return value.toFixed(2);
  if (metric.unit === 'days') return `${value.toFixed(1)} days`;
  return formatCount(value);
}

export function MetricTable({ metrics }: { metrics: UsageMetric[] }) {
  if (metrics.length === 0) {
    return <p className="text-sm text-ink-500">No metrics in this section.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-ink-100 text-left text-xs uppercase tracking-wide text-ink-500">
            <th className="py-2 pr-4 font-medium">Metric</th>
            <th className="py-2 pr-4 font-medium">Used</th>
            <th className="py-2 pr-4 font-medium">Total Limit</th>
            <th className="py-2 pr-4 font-medium">Remaining</th>
            <th className="py-2 pr-4 font-medium">Percentage</th>
            <th className="py-2 pr-4 font-medium">Source</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {metrics.map((metric) => (
            <tr key={metric.key} className="align-top">
              <td className="py-3 pr-4">
                <div className="font-medium text-ink-900">{metric.label}</div>
                <div className="mt-0.5 max-w-md text-xs text-ink-500">{metric.note}</div>
                {metric.verifyHow ? (
                  <div className="mt-0.5 max-w-md text-xs text-ink-400">Verify: {metric.verifyHow}</div>
                ) : null}
              </td>
              <td className="py-3 pr-4 font-medium text-ink-900">{formatValue(metric, metric.used)}</td>
              <td className="py-3 pr-4 text-ink-700">{formatValue(metric, metric.limit)}</td>
              <td className="py-3 pr-4 text-ink-700">{formatValue(metric, metric.remaining)}</td>
              <td className="py-3 pr-4">
                <span
                  className={cn(
                    'font-medium',
                    metric.percent !== null && metric.percent >= 95
                      ? 'text-error-700'
                      : metric.percent !== null && metric.percent >= 85
                        ? 'text-amber-700'
                        : 'text-ink-900',
                  )}
                >
                  {formatPercent(metric.percent)}
                </span>
                {metric.percent !== null ? (
                  <span className="mt-1 block h-1.5 w-24 overflow-hidden rounded-full bg-ink-100">
                    <span
                      className={cn(
                        'block h-full rounded-full',
                        metric.percent >= 95
                          ? 'bg-error-600'
                          : metric.percent >= 85
                            ? 'bg-amber-500'
                            : metric.percent >= 70
                              ? 'bg-amber-500'
                              : 'bg-mint-500',
                      )}
                      style={{ width: `${Math.min(100, metric.percent)}%` }}
                    />
                  </span>
                ) : null}
              </td>
              <td className="py-3">
                <span
                  className={cn(
                    'inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium',
                    QUALITY_STYLES[metric.quality],
                  )}
                >
                  {QUALITY_LABEL[metric.quality]}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
