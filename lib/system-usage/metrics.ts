/**
 * Pure, testable helpers for the Super Admin system-usage dashboard.
 *
 * Honesty rules enforced here:
 *  - Every metric carries a `quality` label: 'measured' (read from the
 *    database/storage catalog), 'provider' (reported by the provider),
 *    'estimated' (calculated from measured inputs, formula stated), or
 *    'unavailable' (no source — the UI must explain how to verify it).
 *  - Limits are NEVER invented. A limit is only shown when the owner has
 *    configured the official plan value via environment variables
 *    (see readQuota*). Otherwise limit/remaining/percent are null and the
 *    UI renders "Not Available".
 */

export type MetricQuality = 'measured' | 'provider' | 'estimated' | 'unavailable';

export interface UsageMetric {
  key: string;
  label: string;
  /** Measured or provider-reported usage. Null when unavailable. */
  used: number | null;
  /** Official plan limit from owner-configured env. Null when not configured. */
  limit: number | null;
  /** Calculated as limit - used when both are known; otherwise null. */
  remaining: number | null;
  /** used / limit * 100 when both are known and limit > 0; otherwise null. */
  percent: number | null;
  quality: MetricQuality;
  unit: 'bytes' | 'count' | 'percent' | 'days' | 'tokens' | 'currency';
  /** Short note explaining the source or why the metric is unavailable. */
  note: string;
  /** How the owner can verify this metric in the Supabase dashboard. */
  verifyHow?: string;
}

export const QUALITY_LABEL: Record<MetricQuality, string> = {
  measured: 'Measured',
  provider: 'Provider-reported',
  estimated: 'Estimated',
  unavailable: 'Not Available',
};

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return 'Not Available';
  if (bytes < 0) return 'Not Available';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unit]}`;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not Available';
  return Math.round(value).toLocaleString('en-IN');
}

export function formatPercent(percent: number | null | undefined): string {
  if (percent === null || percent === undefined || !Number.isFinite(percent)) return 'Not Available';
  return `${percent.toFixed(1)}%`;
}

export function formatMetricValue(metric: UsageMetric): string {
  if (metric.used === null) return 'Not Available';
  if (metric.unit === 'bytes') return formatBytes(metric.used);
  if (metric.unit === 'percent') return formatPercent(metric.used);
  if (metric.unit === 'days') return `${metric.used.toFixed(1)} days`;
  return formatCount(metric.used);
}

/** Build a metric, deriving remaining/percent only when both inputs exist. */
export function makeMetric(input: {
  key: string;
  label: string;
  used: number | null;
  limit?: number | null;
  quality: MetricQuality;
  unit: UsageMetric['unit'];
  note: string;
  verifyHow?: string;
}): UsageMetric {
  const limit = input.limit ?? null;
  const used = input.used;
  const remaining = used !== null && limit !== null ? Math.max(0, limit - used) : null;
  const percent = used !== null && limit !== null && limit > 0 ? (used / limit) * 100 : null;
  return {
    key: input.key,
    label: input.label,
    used,
    limit,
    remaining,
    percent,
    quality: input.quality,
    unit: input.unit,
    note: input.note,
    verifyHow: input.verifyHow,
  };
}

export function unavailableMetric(input: {
  key: string;
  label: string;
  unit?: UsageMetric['unit'];
  note: string;
  verifyHow: string;
}): UsageMetric {
  return makeMetric({
    key: input.key,
    label: input.label,
    used: null,
    limit: null,
    quality: 'unavailable',
    unit: input.unit ?? 'count',
    note: input.note,
    verifyHow: input.verifyHow,
  });
}

/**
 * Read an owner-configured official plan quota (bytes or count) from env.
 * Returns null when unset/invalid — the caller must then show the limit as
 * unavailable rather than guessing the plan.
 */
export function readQuota(env: Record<string, string | undefined>, name: string): number | null {
  const raw = env[name]?.trim();
  if (!raw) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.floor(value);
}

/** Estimated days until a byte quota is exhausted, from measured growth. */
export function estimateDaysUntilLimit(
  usedBytes: number | null,
  limitBytes: number | null,
  growthBytesPerDay: number | null,
): number | null {
  if (usedBytes === null || limitBytes === null || growthBytesPerDay === null) return null;
  if (growthBytesPerDay <= 0) return null;
  const remaining = limitBytes - usedBytes;
  if (remaining <= 0) return 0;
  return remaining / growthBytesPerDay;
}

// ---------------------------------------------------------------------------
// Alert thresholds + de-duplication
// ---------------------------------------------------------------------------

export const DEFAULT_ALERT_THRESHOLDS = [70, 85, 95, 100] as const;
export const ALERT_CONFIG_KEY = 'system_usage_alert_config';
export const ALERT_STATE_KEY = 'system_usage_alert_state';

export interface AlertConfig {
  enabled: boolean;
  thresholds: number[];
  /** Hours before the same metric+threshold may alert again. */
  cooldownHours: number;
}

export const DEFAULT_ALERT_CONFIG: AlertConfig = {
  enabled: true,
  thresholds: [...DEFAULT_ALERT_THRESHOLDS],
  cooldownHours: 24,
};

export function normalizeAlertConfig(value: unknown): AlertConfig {
  if (!value || typeof value !== 'object') return { ...DEFAULT_ALERT_CONFIG };
  const raw = value as Partial<AlertConfig>;
  const thresholds = Array.isArray(raw.thresholds)
    ? [...new Set(raw.thresholds.filter((t): t is number => typeof t === 'number' && t >= 1 && t <= 100))]
        .sort((a, b) => a - b)
    : [...DEFAULT_ALERT_THRESHOLDS];
  const cooldown =
    typeof raw.cooldownHours === 'number' && raw.cooldownHours >= 1 && raw.cooldownHours <= 24 * 30
      ? raw.cooldownHours
      : DEFAULT_ALERT_CONFIG.cooldownHours;
  return {
    enabled: raw.enabled !== false,
    thresholds: thresholds.length ? thresholds : [...DEFAULT_ALERT_THRESHOLDS],
    cooldownHours: cooldown,
  };
}

export interface TriggeredAlert {
  metricKey: string;
  metricLabel: string;
  threshold: number;
  percent: number;
  used: number | null;
  limit: number | null;
  unit: UsageMetric['unit'];
}

/** Highest configured threshold each metric has crossed (if any). */
export function evaluateAlerts(metrics: UsageMetric[], config: AlertConfig): TriggeredAlert[] {
  if (!config.enabled) return [];
  const triggered: TriggeredAlert[] = [];
  for (const metric of metrics) {
    const percent = metric.percent;
    if (percent === null || metric.used === null) continue;
    const crossed = config.thresholds.filter((t) => percent >= t);
    if (!crossed.length) continue;
    const threshold = Math.max(...crossed);
    triggered.push({
      metricKey: metric.key,
      metricLabel: metric.label,
      threshold,
      percent,
      used: metric.used,
      limit: metric.limit,
      unit: metric.unit,
    });
  }
  return triggered;
}

export type AlertState = Record<string, { lastAlertAt: string; threshold: number }>;

/**
 * De-duplication: an alert fires only when the metric has crossed a HIGHER
 * threshold than last time, or the cooldown has elapsed since the last
 * alert for the same metric+threshold. This prevents notification spam
 * while still re-alerting if usage keeps climbing.
 */
export function shouldAlert(
  state: AlertState,
  alert: TriggeredAlert,
  now: Date,
  cooldownHours: number,
): boolean {
  const previous = state[alert.metricKey];
  if (!previous) return true;
  if (alert.threshold > previous.threshold) return true;
  const last = new Date(previous.lastAlertAt).getTime();
  if (!Number.isFinite(last)) return true;
  return now.getTime() - last >= cooldownHours * 60 * 60 * 1000;
}

export function nextAlertState(
  state: AlertState,
  alerts: TriggeredAlert[],
  now: Date,
): AlertState {
  const next: AlertState = { ...state };
  for (const alert of alerts) {
    next[alert.metricKey] = { lastAlertAt: now.toISOString(), threshold: alert.threshold };
  }
  return next;
}
