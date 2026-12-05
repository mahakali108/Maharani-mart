'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import { recordSuperAdminAudit } from '@/lib/admin/super-admin-audit';
import {
  ALERT_CONFIG_KEY,
  normalizeAlertConfig,
  type AlertConfig,
} from './metrics';
import { invalidateSystemUsageCache } from './report';

export type AlertConfigResult = { ok: true; config: AlertConfig } | { ok: false; error: string };

/**
 * Update the system-usage alert configuration (Super Admin only).
 * Thresholds are validated server-side; the change is audited and the
 * cached report is invalidated so the new thresholds apply immediately.
 */
export async function updateAlertConfigAction(input: {
  enabled: boolean;
  thresholds: number[];
  cooldownHours: number;
}): Promise<AlertConfigResult> {
  const user = await requireSuperAdmin();

  const thresholds = [...new Set(input.thresholds.filter((t) => Number.isFinite(t) && t >= 1 && t <= 100))].sort(
    (a, b) => a - b,
  );
  if (thresholds.length === 0) {
    return { ok: false, error: 'Select at least one alert threshold (1–100%).' };
  }
  const cooldownHours = Math.floor(input.cooldownHours);
  if (!Number.isFinite(cooldownHours) || cooldownHours < 1 || cooldownHours > 24 * 30) {
    return { ok: false, error: 'Cooldown must be between 1 and 720 hours.' };
  }

  const config = normalizeAlertConfig({ enabled: input.enabled, thresholds, cooldownHours });
  const supabase = (await createClient());

  const { data: before } = await supabase
    .from('platform_settings' as never)
    .select('value')
    .eq('key', ALERT_CONFIG_KEY)
    .maybeSingle<{ value: unknown }>();

  const { error } = await supabase.from('platform_settings' as never).upsert(
    {
      key: ALERT_CONFIG_KEY,
      value: config as never,
      description: 'System-usage alert thresholds and de-duplication cooldown for /admin/system-usage.',
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    } as never,
    { onConflict: 'key' },
  );
  if (error) return { ok: false, error: `Alert configuration could not be saved: ${error.message}` };

  await recordSuperAdminAudit(supabase, {
    actorId: user.id,
    actorRole: user.role,
    action: 'SYSTEM_USAGE_ALERT_CONFIG_CHANGED',
    beforeData: { config: before?.value ?? null },
    afterData: { config },
    reason: 'Super Admin updated system-usage alert thresholds',
  });

  invalidateSystemUsageCache();
  revalidatePath('/admin/system-usage');
  revalidatePath('/admin/dashboard');
  return { ok: true, config };
}
