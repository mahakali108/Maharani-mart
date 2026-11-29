import Link from 'next/link';
import { BarChart3, CalendarClock, Image as ImageIcon, Layers, Plus } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminEmptyState } from '@/components/admin/empty-state';
import { BannerStudioForm } from '@/components/admin/banner-studio-form';
import { BannerListFilters } from '@/components/admin/banner-list-filters';
import { BannerTable, type BannerTableRow } from '@/components/admin/banner-table';
import { formatIndiaDateTime } from '@/lib/datetime/india';
import {
  deriveBannerStatus,
  DERIVED_STATUS_LABELS,
  rollUpBannerPerformance,
  type BannerEventRow,
} from '@/lib/storefront/banner-schedule';
import {
  filterBannerList,
  parseBannerListSort,
  parseBannerListStatus,
  placementSummary,
  ctrLabel,
  type BannerListRow,
} from '@/lib/admin/banner-studio';
import { currentEpochMs } from '@/lib/utils/clock';

/**
 * Banner studio — the list half of the Super Admin control center.
 *
 * One row per banner, with the DERIVED status (live / scheduled / expired /
 * paused / draft / archived) rather than the raw column, because "published but
 * ended last week" is not useful to an operator. Impressions, clicks and CTR come
 * from `banner_events` and are shown only when there is data: no placeholder
 * numbers, no invented percentages.
 *
 * Filters and sorting are URL parameters, so a filtered view can be bookmarked
 * or sent to another admin.
 */
interface BannerRow {
  id: string;
  title: string;
  subtitle: string | null;
  status: string;
  is_active: boolean;
  link_url: string | null;
  image_url: string;
  image_url_mobile: string | null;
  area_id: string | null;
  sort_order: number;
  starts_at: string | null;
  ends_at: string | null;
  placement: string | null;
  secondary_position: number | null;
  campaign_name: string | null;
  status_before_archive: string | null;
  created_at: string | null;
  updated_at: string | null;
  updated_by: string | null;
  target_devices: string[] | null;
  target_audience: string | null;
}

export default async function BannersPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ status?: string; q?: string; sort?: string }>;
}) {
  await requirePagePermission('banners.manage');
  const searchParams = await searchParamsPromise;
  const status = parseBannerListStatus(searchParams.status);
  const sort = parseBannerListSort(searchParams.sort);
  const query = (searchParams.q ?? '').trim();
  const supabase = await createClient();
  const now = currentEpochMs();

  // Separate queries rather than an embed — same reasoning as the fix
  // in app/admin/retailers/page.tsx.
  const [
    { data: bannerRows, error: bannerError },
    { data: areaRows },
    { data: eventRows },
    { data: categoryRows },
    { data: brandRows },
    { data: productRows },
    { data: retailerRows },
  ] = await Promise.all([
    supabase
      .from('banners')
      .select(
        'id, title, subtitle, status, is_active, link_url, image_url, image_url_mobile, area_id, sort_order, starts_at, ends_at, placement, secondary_position, campaign_name, status_before_archive, created_at, updated_at, updated_by, target_devices, target_audience'
      )
      .order('sort_order')
      .order('id'),
    supabase.from('areas').select('id, name'),
    // Bounded read of the last 60 days of events. Analytics are only ever
    // computed from rows that exist; an empty read shows "no data yet".
    supabase
      .from('banner_events')
      .select('banner_id, event_type, occurred_on')
      .gte('occurred_on', new Date(now - 60 * 86_400_000).toISOString().slice(0, 10))
      .limit(20_000),
    // Targeting lists for the create form. Bounded: an operator scrolls the
    // studio's filter box rather than receiving an unbounded taxonomy payload.
    supabase.from('categories').select('id, name').eq('is_active', true).order('name').limit(400),
    supabase.from('brands').select('id, name').eq('is_active', true).order('name').limit(400),
    supabase.from('products').select('id, name').eq('is_active', true).order('name').limit(400),
    // Approved retailers for the per-retailer scope picker (0115). RLS decides
    // which shops this operator may see.
    supabase.from('retailers').select('id, shop_name').eq('status', 'active').order('shop_name').limit(500),
  ]);

  const areaById = new Map(((areaRows ?? []) as unknown as { id: string; name: string }[]).map((a) => [a.id, a.name]));
  const performance = rollUpBannerPerformance((eventRows ?? []) as unknown as BannerEventRow[]);
  const rawBanners = (bannerRows ?? []) as unknown as BannerRow[];
  const allRows: BannerListRow[] = rawBanners.map((banner) => ({ ...banner, performance: performance.get(banner.id) ?? null }));

  const visibleRows = filterBannerList(allRows, { status, query, sort, nowMs: now });
  const visibleIds = new Set(visibleRows.map((row) => row.id));
  const banners = rawBanners.filter((banner) => visibleIds.has(banner.id));

  const tableRows: BannerTableRow[] = banners.map((banner) => {
    const derived = deriveBannerStatus(banner, now);
    const stats = performance.get(banner.id);
    return {
      id: banner.id,
      title: banner.title,
      campaignName: banner.campaign_name,
      areaName: banner.area_id ? areaById.get(banner.area_id) ?? '—' : 'All areas',
      imageUrl: banner.image_url,
      linkUrl: banner.link_url,
      placementLabel: placementSummary(banner.placement),
      scheduleLabel: `${banner.starts_at ? formatIndiaDateTime(banner.starts_at) : 'Any time'}${
        banner.ends_at ? ` – ${formatIndiaDateTime(banner.ends_at)}` : ''
      }`,
      updatedLabel: banner.updated_at ? `Updated ${formatIndiaDateTime(banner.updated_at)}` : 'Never updated',
      audience: banner.target_audience,
      secondaryPosition: banner.secondary_position,
      derivedStatus: derived,
      statusLabel: DERIVED_STATUS_LABELS[derived],
      status: banner.status,
      isActive: banner.is_active,
      performance: stats ?? null,
    };
  });

  const counts = allRows.reduce<Record<string, number>>((accumulator, row) => {
    const derived = deriveBannerStatus(row, now);
    accumulator[derived] = (accumulator[derived] ?? 0) + 1;
    return accumulator;
  }, {});
  const totals = allRows.reduce(
    (accumulator, row) => {
      const stats = performance.get(row.id);
      if (stats) {
        accumulator.impressions += stats.impressions;
        accumulator.clicks += stats.clicks;
      }
      return accumulator;
    },
    { impressions: 0, clicks: 0 }
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink-950">Banner studio</h1>
          <p className="mt-1 text-sm text-ink-500">
            Create, schedule and measure every promotional slot on the storefront — placement by placement.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Link
            href="/admin/banners/analytics"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 font-semibold text-ink-700 transition hover:border-primary-200 hover:text-primary-700"
          >
            <BarChart3 className="h-4 w-4" aria-hidden="true" /> Analytics
          </Link>
          <a
            href="#new-banner"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-ink-900 px-3 font-semibold text-white transition hover:bg-ink-800"
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> New banner
          </a>
        </div>
      </div>

      {bannerError ? (
        /* A failed read must never be rendered as "No banners yet": an empty
           list and a broken query look identical to the operator otherwise. */
        <Card className="border-amber-200 bg-amber-50 p-5">
          <p className="text-sm font-semibold text-ink-900">Banners could not be loaded</p>
          <p className="mt-1 text-sm text-ink-600">
            The list below is empty because the query failed, not because there are no banners. Check that migration
            0074 (banner <code>status</code> and <code>image_url_mobile</code>) and 0114 (studio columns) have been
            applied to this project, then retry.
          </p>
          <p className="mt-2 font-mono text-xs text-ink-500">{bannerError.message}</p>
        </Card>
      ) : null}

      {/* Real totals, or an honest "no data yet". */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Banners" value={String(allRows.length)} hint="all statuses" icon={Layers} />
        <StatTile label="Live now" value={String(counts.live ?? 0)} hint="visible to shoppers" icon={ImageIcon} />
        <StatTile
          label="Impressions"
          value={totals.impressions > 0 ? totals.impressions.toLocaleString('en-IN') : '—'}
          hint={totals.impressions > 0 ? 'last 60 days' : 'no impressions recorded yet'}
          icon={BarChart3}
        />
        <StatTile
          label="Clicks / CTR"
          value={totals.clicks > 0 ? `${totals.clicks.toLocaleString('en-IN')} · ${ctrLabel(totals.clicks / Math.max(1, totals.impressions) * 100)}` : '—'}
          hint={totals.clicks > 0 ? 'last 60 days' : 'no clicks recorded yet'}
          icon={CalendarClock}
        />
      </div>

      {allRows.length > 0 ? (
        <Card className="p-4">
          <BannerListFilters
            status={status}
            query={query}
            sort={sort}
            counts={{ ...counts, all: allRows.length }}
          />
        </Card>
      ) : null}

      {banners.length === 0 ? (
        bannerError ? null : allRows.length > 0 ? (
          <AdminEmptyState
            icon={ImageIcon}
            title="No banners match this filter"
            body="Clear the status filter or the search box to see every banner again."
          />
        ) : (
          <AdminEmptyState
            icon={ImageIcon}
            title="No banners yet"
            body="Create your first banner below — it appears on the storefront once it is published and in its schedule window."
          />
        )
      ) : (
        <BannerTable rows={tableRows} />
      )}

      <Card id="new-banner">
        <CardHeader>
          <CardTitle>Add a new banner</CardTitle>
        </CardHeader>
        <div className="p-4 pt-0 sm:p-5 sm:pt-0">
          <BannerStudioForm
            mode="create"
            defaultPriority={allRows.length * 10}
            areas={areaRows ?? []}
            categories={(categoryRows ?? []) as { id: string; name: string }[]}
            brands={(brandRows ?? []) as { id: string; name: string }[]}
            products={(productRows ?? []) as { id: string; name: string }[]}
            retailers={((retailerRows ?? []) as { id: string; shop_name: string }[]).map((row) => ({
              id: row.id,
              name: row.shop_name,
            }))}
          />
        </div>
      </Card>
    </div>
  );
}

function StatTile({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof Layers;
}) {
  return (
    <div className="rounded-xl border border-ink-200 bg-white p-3">
      <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-ink-500">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {label}
      </p>
      <p className="mt-1 text-lg font-semibold text-ink-950">{value}</p>
      <p className="text-[11px] text-ink-400">{hint}</p>
    </div>
  );
}
