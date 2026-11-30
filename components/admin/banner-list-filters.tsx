'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { BANNER_LIST_SORTS } from '@/lib/storefront/banner-placements';
import type { BannerListSort, BannerListStatus } from '@/lib/admin/banner-studio';
import { cn } from '@/lib/utils/cn';

const STATUS_TABS: { value: BannerListStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'draft', label: 'Drafts' },
  { value: 'paused', label: 'Paused' },
  { value: 'expired', label: 'Expired' },
  { value: 'archived', label: 'Archived' },
];

const SORT_LABELS: Record<BannerListSort, string> = {
  updated: 'Recently updated',
  priority: 'Priority',
  performance: 'Best performing',
  start: 'Start date',
};

/**
 * Status tabs, search and sort for the banner studio list.
 *
 * Everything is a URL parameter. That matters for three reasons an operator
 * feels: the view survives a refresh, "here are the paused banners" is a link
 * they can send, and the server does the filtering so a 200-banner project
 * sends 200 rows to the database, not to the browser.
 *
 * The search box is debounced by 300 ms — typing a campaign name should not fire
 * a navigation per keystroke — and the pending state is visible.
 */
export function BannerListFilters({
  status,
  query,
  sort,
  counts,
}: {
  status: BannerListStatus;
  query: string;
  sort: BannerListSort;
  counts: Partial<Record<BannerListStatus | (string & {}), number>> & { all: number };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState(query);
  // A navigation that changes the query (e.g. Clear) must reset the input. This
  // is the documented "adjust state when a prop changes" pattern: React
  // re-renders immediately with the new value instead of painting one frame of
  // stale text, and no effect is involved.
  const [syncedQuery, setSyncedQuery] = useState(query);
  if (syncedQuery !== query) {
    setSyncedQuery(query);
    setDraft(query);
  }

  function navigate(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (!value) next.delete(key);
      else next.set(key, value);
    }
    const search = next.toString();
    startTransition(() => router.replace(search ? `?${search}` : '?', { scroll: false }));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter banners by status">
        {STATUS_TABS.map((tab) => {
          const active = tab.value === status;
          const count = tab.value === 'all' ? counts.all : counts[tab.value];
          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => navigate({ status: tab.value === 'all' ? null : tab.value })}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition',
                active
                  ? 'border-ink-900 bg-ink-900 text-white'
                  : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300 hover:text-ink-900'
              )}
            >
              {tab.label}
              {typeof count === 'number' && count > 0 ? (
                <span
                  className={cn(
                    'rounded-full px-1.5 text-[10px] font-bold',
                    active ? 'bg-white/20 text-white' : 'bg-ink-100 text-ink-600'
                  )}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <form
          className="relative flex-1"
          onSubmit={(event) => {
            event.preventDefault();
            navigate({ q: draft.trim() || null });
          }}
          role="search"
        >
          <label className="sr-only" htmlFor="banner-search">
            Search banners by title or campaign
          </label>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
            aria-hidden="true"
          />
          <input
            id="banner-search"
            type="search"
            value={draft}
            onChange={(event) => {
              const value = event.target.value;
              setDraft(value);
              // Debounce: one navigation after typing settles.
              window.clearTimeout((window as unknown as { __bannerSearch?: number }).__bannerSearch);
              (window as unknown as { __bannerSearch?: number }).__bannerSearch = window.setTimeout(() => {
                navigate({ q: value.trim() || null });
              }, 300);
            }}
            placeholder="Search by title, campaign or note"
            className="h-10 w-full rounded-lg border border-ink-200 bg-white pl-9 pr-9 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
          />
          {draft ? (
            <button
              type="button"
              onClick={() => {
                setDraft('');
                navigate({ q: null });
              }}
              aria-label="Clear search"
              className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-md text-ink-400 hover:bg-ink-50 hover:text-ink-700"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </form>

        <label className="flex items-center gap-2 text-xs font-medium text-ink-600">
          <span className="whitespace-nowrap">Sort</span>
          <select
            value={sort}
            onChange={(event) => navigate({ sort: event.target.value === 'updated' ? null : event.target.value })}
            className="h-10 rounded-lg border border-ink-200 bg-white px-2 text-sm text-ink-900 outline-none focus:border-primary-300"
          >
            {BANNER_LIST_SORTS.map((value) => (
              <option key={value} value={value}>
                {SORT_LABELS[value]}
              </option>
            ))}
          </select>
        </label>

        {pending ? (
          <span className="inline-flex items-center gap-1 text-xs text-ink-500" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Updating
          </span>
        ) : null}
      </div>
    </div>
  );
}
