'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useMemo, useState, useTransition } from 'react';
import { Archive, BarChart3, CheckCircle2, Loader2, PauseCircle, PlayCircle, X } from 'lucide-react';
import { BannerRowActions } from '@/components/admin/banner-row-actions';
import { bulkBannerAction } from '@/lib/admin/banners-actions';
import { cn } from '@/lib/utils/cn';
import type { DerivedBannerStatus } from '@/lib/storefront/banner-schedule';

export interface BannerTableRow {
  id: string;
  title: string;
  campaignName: string | null;
  areaName: string;
  imageUrl: string;
  linkUrl: string | null;
  placementLabel: string;
  scheduleLabel: string;
  updatedLabel: string;
  audience: string | null;
  secondaryPosition: number | null;
  derivedStatus: DerivedBannerStatus;
  statusLabel: string;
  status: string;
  isActive: boolean;
  performance: { impressions: number; clicks: number; ctr: number | null } | null;
}

type BulkAction = 'publish' | 'unpublish' | 'pause' | 'resume' | 'archive';

const BULK_BUTTONS: { action: BulkAction; label: string; icon: typeof CheckCircle2 }[] = [
  { action: 'publish', label: 'Publish', icon: CheckCircle2 },
  { action: 'resume', label: 'Resume', icon: PlayCircle },
  { action: 'pause', label: 'Pause', icon: PauseCircle },
  { action: 'unpublish', label: 'Unpublish', icon: Archive },
  { action: 'archive', label: 'Archive', icon: Archive },
];

/**
 * The banner list table.
 *
 * A Client Component because selection is real here: each row has a checkbox and
 * the batch buttons act on exactly the ticked rows. `bulkBannerAction` runs the
 * same `banners.manage` check and the same publish checklist as a single-row
 * publish, so a batch can never publish something the single control would
 * refuse — it reports the refusals per banner instead of hiding them.
 *
 * Rows arrive fully formatted from the server (RSC → client boundary): dates,
 * derived status and performance are computed once, with the server's clock, so
 * a slow browser clock cannot change what "scheduled" means.
 */
export function BannerTable({ rows }: { rows: BannerTableRow[] }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const visibleIds = useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
  // A filter change can hide selected rows; keep only what is still visible so a
  // batch never touches a banner the operator can no longer see.
  const effectiveSelection = useMemo(
    () => [...selected].filter((id) => visibleIds.has(id)),
    [selected, visibleIds]
  );
  const allSelected = rows.length > 0 && effectiveSelection.length === rows.length;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((row) => row.id)));
  }

  function run(action: BulkAction) {
    if (effectiveSelection.length === 0) return;
    const ids = [...effectiveSelection];
    setMessage(null);
    startTransition(async () => {
      const result = await bulkBannerAction(ids, action);
      if (result.failed.length === 0) {
        setMessage({
          tone: 'ok',
          text: `${result.succeeded} banner${result.succeeded === 1 ? '' : 's'} updated.`,
        });
        setSelected(new Set());
      } else {
        setMessage({
          tone: 'warn',
          text: `${result.succeeded} updated, ${result.failed.length} skipped — ${result.failed
            .slice(0, 3)
            .map((failure) => `${failure.title}: ${failure.message}`)
            .join('; ')}${result.failed.length > 3 ? '…' : ''}`,
        });
        setSelected(new Set(result.failed.map((failure) => failure.id)));
      }
    });
  }

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-ink-200 bg-white p-3" aria-live="polite">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink-700">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-200"
              aria-label={allSelected ? 'Clear selection' : 'Select all banners in this view'}
            />
            {effectiveSelection.length > 0 ? `${effectiveSelection.length} selected` : 'Select all'}
          </label>

          <span className="h-5 w-px bg-ink-100" aria-hidden="true" />

          {BULK_BUTTONS.map(({ action, label, icon: Icon }) => (
            <button
              key={action}
              type="button"
              onClick={() => run(action)}
              disabled={pending || effectiveSelection.length === 0}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-ink-200 bg-white px-2.5 text-xs font-semibold text-ink-700 transition hover:border-primary-200 hover:text-primary-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {label}
            </button>
          ))}

          {pending ? (
            <span className="inline-flex items-center gap-1 text-xs text-ink-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Applying…
            </span>
          ) : null}

          {effectiveSelection.length > 0 && !pending ? (
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-500 hover:text-ink-800"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear
            </button>
          ) : null}
        </div>

        {message ? (
          <p
            role="status"
            className={cn(
              'mt-2 rounded-md px-2.5 py-1.5 text-xs font-medium',
              message.tone === 'ok' ? 'bg-mint-50 text-mint-700' : 'bg-amber-50 text-amber-800'
            )}
          >
            {message.text}
          </p>
        ) : null}
      </div>

      <div className="table-scroll rounded-xl border border-ink-200 bg-white">
        <table className="w-full min-w-[980px] text-sm">
          <thead className="border-b border-ink-100 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
            <tr>
              <th className="w-10 px-3 py-3">
                <span className="sr-only">Select</span>
              </th>
              <th className="px-3 py-3 font-medium">Preview</th>
              <th className="px-3 py-3 font-medium">Banner</th>
              <th className="px-3 py-3 font-medium">Placement</th>
              <th className="px-3 py-3 font-medium">Schedule (IST)</th>
              <th className="px-3 py-3 font-medium">Status</th>
              <th className="px-3 py-3 font-medium">Performance</th>
              <th className="px-3 py-3 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.map((row, index) => (
              <tr key={row.id} className="align-top hover:bg-ink-50/40">
                <td className="px-3 py-3">
                  <input
                    type="checkbox"
                    checked={selected.has(row.id)}
                    onChange={() => toggle(row.id)}
                    className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-200"
                    aria-label={`Select ${row.title}`}
                  />
                </td>
                <td className="px-3 py-3">
                  <div className="relative h-10 w-20 overflow-hidden rounded-lg border border-ink-100">
                    <Image src={row.imageUrl} alt="" fill className="object-cover" unoptimized />
                  </div>
                </td>
                <td className="max-w-[260px] px-3 py-3">
                  <p className="truncate font-medium text-ink-900">
                    {row.linkUrl ? (
                      <a href={row.linkUrl} target="_blank" rel="noreferrer" className="hover:text-primary-600">
                        {row.title}
                      </a>
                    ) : (
                      row.title
                    )}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-ink-500">
                    {row.campaignName ? `${row.campaignName} · ` : ''}
                    {row.areaName}
                    {row.secondaryPosition != null ? ` · #${row.secondaryPosition}` : ''}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-400">{row.updatedLabel}</p>
                </td>
                <td className="px-3 py-3 text-xs text-ink-600">{row.placementLabel}</td>
                <td className="px-3 py-3 text-xs text-ink-500">{row.scheduleLabel}</td>
                <td className="px-3 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <span className={statusPillClass(row.derivedStatus)}>{row.statusLabel}</span>
                    {row.derivedStatus === 'paused' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] text-ink-500">
                        <PauseCircle className="h-3 w-3" aria-hidden="true" /> switched off
                      </span>
                    ) : null}
                    {row.audience && row.audience !== 'all' ? (
                      <span className="inline-flex w-fit rounded-full bg-ink-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-600">
                        {row.audience === 'guest' ? 'Guests' : 'Retailers'}
                      </span>
                    ) : null}
                  </div>
                </td>
                <td className="px-3 py-3 text-xs text-ink-600">
                  {row.performance ? (
                    <dl className="space-y-0.5">
                      <div className="flex gap-1">
                        <dt className="text-ink-400">Impr.</dt>
                        <dd className="font-mono text-ink-800">{row.performance.impressions.toLocaleString('en-IN')}</dd>
                      </div>
                      <div className="flex gap-1">
                        <dt className="text-ink-400">Clicks</dt>
                        <dd className="font-mono text-ink-800">{row.performance.clicks.toLocaleString('en-IN')}</dd>
                      </div>
                      <div className="flex gap-1">
                        <dt className="text-ink-400">CTR</dt>
                        <dd className="font-mono text-ink-800">
                          {row.performance.ctr === null ? 'no clicks' : `${row.performance.ctr.toFixed(2)}%`}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <span className="text-ink-400">No data yet</span>
                  )}
                </td>
                <td className="px-3 py-3">
                  <BannerRowActions
                    bannerId={row.id}
                    isActive={row.isActive}
                    status={row.status === 'published' ? 'published' : 'draft'}
                    derivedStatus={row.derivedStatus}
                    isFirst={index === 0}
                    isLast={index === rows.length - 1}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="flex items-center gap-1.5 text-[11px] text-ink-400">
        <BarChart3 className="h-3 w-3" aria-hidden="true" />
        Impressions and clicks are recorded by the storefront only. A banner with no traffic shows “No data yet”.
        {' '}
        <Link href="/admin/banners/analytics" className="font-semibold text-primary-700 hover:underline">
          Open analytics
        </Link>
      </p>
    </div>
  );
}

function statusPillClass(status: DerivedBannerStatus): string {
  const base = 'inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-medium';
  switch (status) {
    case 'live':
      return `${base} bg-mint-50 text-mint-700`;
    case 'scheduled':
      return `${base} bg-primary-50 text-primary-700`;
    case 'expired':
      return `${base} bg-amber-50 text-amber-800`;
    case 'archived':
      return `${base} bg-ink-100 text-ink-500`;
    default:
      return `${base} bg-ink-100 text-ink-600`;
  }
}
