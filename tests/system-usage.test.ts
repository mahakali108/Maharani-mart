import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALERT_CONFIG,
  estimateDaysUntilLimit,
  evaluateAlerts,
  formatBytes,
  makeMetric,
  nextAlertState,
  normalizeAlertConfig,
  readQuota,
  shouldAlert,
  unavailableMetric,
} from '@/lib/system-usage/metrics';
import { can } from '@/lib/permissions/permissions';

describe('system-usage metric formatting', () => {
  it('formats bytes with binary units and handles unavailable values', () => {
    expect(formatBytes(0)).toBe('0.00 B');
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatBytes(null)).toBe('Not Available');
    expect(formatBytes(undefined)).toBe('Not Available');
  });

  it('derives remaining and percent only when used and limit are known', () => {
    const metric = makeMetric({
      key: 'db',
      label: 'Database',
      used: 500,
      limit: 1000,
      quality: 'measured',
      unit: 'bytes',
      note: 'test',
    });
    expect(metric.remaining).toBe(500);
    expect(metric.percent).toBe(50);

    const noLimit = makeMetric({
      key: 'db',
      label: 'Database',
      used: 500,
      limit: null,
      quality: 'measured',
      unit: 'bytes',
      note: 'test',
    });
    expect(noLimit.remaining).toBeNull();
    expect(noLimit.percent).toBeNull();

    const unavailable = unavailableMetric({ key: 'bw', label: 'Bandwidth', note: 'n/a', verifyHow: 'dashboard' });
    expect(unavailable.used).toBeNull();
    expect(unavailable.quality).toBe('unavailable');
  });

  it('never invents a quota: unset or invalid env values return null', () => {
    expect(readQuota({}, 'SUPABASE_DATABASE_QUOTA_BYTES')).toBeNull();
    expect(readQuota({ SUPABASE_DATABASE_QUOTA_BYTES: '' }, 'SUPABASE_DATABASE_QUOTA_BYTES')).toBeNull();
    expect(readQuota({ SUPABASE_DATABASE_QUOTA_BYTES: 'abc' }, 'SUPABASE_DATABASE_QUOTA_BYTES')).toBeNull();
    expect(readQuota({ SUPABASE_DATABASE_QUOTA_BYTES: '-5' }, 'SUPABASE_DATABASE_QUOTA_BYTES')).toBeNull();
    expect(readQuota({ SUPABASE_DATABASE_QUOTA_BYTES: '1073741824' }, 'SUPABASE_DATABASE_QUOTA_BYTES')).toBe(1073741824);
  });

  it('estimates days until limit from measured growth only', () => {
    expect(estimateDaysUntilLimit(900, 1000, 10)).toBe(10);
    expect(estimateDaysUntilLimit(900, null, 10)).toBeNull();
    expect(estimateDaysUntilLimit(900, 1000, 0)).toBeNull();
    expect(estimateDaysUntilLimit(900, 1000, null)).toBeNull();
    expect(estimateDaysUntilLimit(1100, 1000, 10)).toBe(0);
  });
});

describe('system-usage alert evaluation and de-duplication', () => {
  const metrics = [
    makeMetric({ key: 'db', label: 'Database', used: 96, limit: 100, quality: 'measured', unit: 'bytes', note: 't' }),
    makeMetric({ key: 'storage', label: 'Storage', used: 10, limit: 100, quality: 'measured', unit: 'bytes', note: 't' }),
    unavailableMetric({ key: 'bw', label: 'Bandwidth', note: 'n/a', verifyHow: 'dashboard' }),
  ];

  it('triggers only the highest crossed threshold and skips unavailable metrics', () => {
    const alerts = evaluateAlerts(metrics, DEFAULT_ALERT_CONFIG);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.metricKey).toBe('db');
    expect(alerts[0]?.threshold).toBe(95);
  });

  it('respects the enabled flag and custom thresholds', () => {
    expect(evaluateAlerts(metrics, { ...DEFAULT_ALERT_CONFIG, enabled: false })).toEqual([]);
    const custom = evaluateAlerts(metrics, { enabled: true, thresholds: [50], cooldownHours: 24 });
    expect(custom[0]?.threshold).toBe(50);
  });

  it('de-duplicates: same threshold within cooldown does not re-alert; higher threshold does', () => {
    const now = new Date('2026-12-03T10:00:00Z');
    const alert = { metricKey: 'db', metricLabel: 'Database', threshold: 95, percent: 96, used: 96, limit: 100, unit: 'bytes' as const };
    const state = nextAlertState({}, [alert], now);
    expect(shouldAlert(state, alert, new Date('2026-12-03T11:00:00Z'), 24)).toBe(false);
    expect(shouldAlert(state, alert, new Date('2026-12-04T11:00:00Z'), 24)).toBe(true);
    expect(shouldAlert(state, { ...alert, threshold: 100 }, new Date('2026-12-03T11:00:00Z'), 24)).toBe(true);
    expect(shouldAlert({}, alert, now, 24)).toBe(true);
  });

  it('normalizes alert config safely', () => {
    expect(normalizeAlertConfig(null)).toEqual(DEFAULT_ALERT_CONFIG);
    expect(normalizeAlertConfig({ thresholds: [100, 70, 70, 999, 'x'], cooldownHours: 0 })).toEqual({
      enabled: true,
      thresholds: [70, 100],
      cooldownHours: 24,
    });
  });
});

describe('system-usage permissions', () => {
  it('system_usage.view and database.manage are super_admin only', () => {
    expect(can('super_admin', 'system_usage.view')).toBe(true);
    expect(can('super_admin', 'database.manage')).toBe(true);
    for (const role of ['admin', 'staff', 'salesman', 'retailer'] as const) {
      expect(can(role, 'system_usage.view'), role).toBe(false);
      expect(can(role, 'database.manage'), role).toBe(false);
    }
  });
});
