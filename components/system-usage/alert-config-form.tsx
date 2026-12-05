'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { updateAlertConfigAction } from '@/lib/system-usage/actions';
import type { AlertConfig } from '@/lib/system-usage/metrics';

const ALL_THRESHOLDS = [70, 85, 95, 100];

export function AlertConfigForm({ config }: { config: AlertConfig }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(config.enabled);
  const [thresholds, setThresholds] = useState<number[]>(config.thresholds);
  const [cooldownHours, setCooldownHours] = useState(config.cooldownHours);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggleThreshold(threshold: number) {
    setThresholds((current) =>
      current.includes(threshold) ? current.filter((t) => t !== threshold) : [...current, threshold].sort((a, b) => a - b),
    );
  }

  function save() {
    setMessage(null);
    startTransition(async () => {
      const result = await updateAlertConfigAction({ enabled, thresholds, cooldownHours });
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      setMessage(`Alert configuration saved: ${result.config.thresholds.join(', ')}% thresholds, ${result.config.cooldownHours}h cooldown.`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm text-ink-900">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
        Enable usage alerts
      </label>
      <fieldset>
        <legend className="text-sm font-medium text-ink-900">Alert thresholds (% of limit)</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {ALL_THRESHOLDS.map((threshold) => (
            <label
              key={threshold}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink-200 px-3 py-2 text-sm text-ink-900"
            >
              <input
                type="checkbox"
                checked={thresholds.includes(threshold)}
                onChange={() => toggleThreshold(threshold)}
                className="h-4 w-4"
              />
              {threshold}%
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block text-sm text-ink-900">
        De-duplication cooldown (hours)
        <input
          type="number"
          min={1}
          max={720}
          value={cooldownHours}
          onChange={(e) => setCooldownHours(Number(e.target.value))}
          className="mt-1 block w-40 rounded-lg border border-ink-200 px-3 py-2 text-sm"
        />
        <span className="mt-1 block text-xs text-ink-500">
          The same metric alerts again only after this cooldown, or sooner if usage crosses a higher threshold.
        </span>
      </label>
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={pending || thresholds.length === 0}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Save alert configuration
        </Button>
        {message ? <p className="text-xs text-ink-600">{message}</p> : null}
      </div>
      <p className="text-xs text-ink-500">
        Alerts appear here, on the Super Admin Dashboard, and as in-app notifications. No plan is ever upgraded
        automatically and no resources are purchased.
      </p>
    </div>
  );
}
