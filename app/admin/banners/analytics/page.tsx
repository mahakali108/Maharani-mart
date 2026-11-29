import Link from 'next/link';
import { ArrowLeft, BarChart3, Info } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card } from '@/components/ui/card';
import { formatIndiaDate } from '@/lib/datetime/india';
import {
  compareCampaigns,
  dailyBannerSeries,
  rollUpBannerPerformance,
  type BannerEventRow,
} from '@/lib/storefront/banner-schedule';
import { ctrLabel } from '@/lib/admin/banner-studio';
import { currentDate, currentEpochMs } from '@/lib/utils/clock';

/**
 * Banner analytics — computed ONLY from `banner_events` rows the storefront
 * actually recorded.
 *
 * There is no estimated traffic, no modelled CTR and no placeholder graph. When
 * the table is empty the page says so, because a fabricated trend line would be
 * worse than no page at all: an operator would spend money on it.
 *
 * Windows are a URL parameter (`?days=7|30|90`), the daily series is bucketed in
 * IST days (the same day boundary the tracking dedupe uses), and a banner with
 * zero impressions is listed as zero rather than hidden — "nobody saw it" is a
 * finding.
 */
export default async function BannerAnalyticsPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ days?: string; banner?: string }>;
}) {
  await requirePagePermission('banners.manage');
  const searchParams = await searchParamsPromise;
  const days = [7, 30, 90].includes(Number(searchParams.days)) ? Number(searchParams.days) : 30;
  const focusBanner = searchParams.banner?.trim() || null;
  const supabase = await createClient();

  // One reading of "now" for the whole request: the window must not drift
  // between the bounds and the day buckets if the clock ticks mid-render.
  const nowMs = currentEpochMs();
  const fromDate = new Date(nowMs - days * 86_400_000);
  const fromDay = fromDate.toISOString().slice(0, 10);
  const toDay = currentDate().toISOString().slice(0, 10);

  let eventQuery = supabase
    .from('banner_events')
    .select('banner_id, event_type, occurred_on')
    .gte('occurred_on', fromDay)
    .lte('occurred_on', toDay)
    .limit(50_000);
  if (focusBanner) eventQuery = eventQuery.eq('banner_id', focusBanner);

  const [eventResult, bannerResult] = await Promise.all([
    eventQuery,
    supabase.from('banners').select('id, title, campaign_name, status, is_active, placement').order('sort_order').limit(500),
  ]);

  const events = (eventResult.data ?? []) as unknown as BannerEventRow[];
  const performance = rollUpBannerPerformance(events);
  const banners = (bannerResult.data ?? []) as unknown as {
    id: string;
    title: string;
    campaign_name: string | null;
    status: string;
    is_active: boolean;
    placement: string | null;
  }[];
  const series = dailyBannerSeries(events, fromDay, toDay);
  // One insight row per banner, measured only from recorded events.
  const campaigns = compareCampaigns(
    banners.map((banner) => ({ id: banner.id, title: banner.title, placement: banner.placement })),
    performance
  ).slice(0, 8);

  const totals = [...performance.values()].reduce(
    (accumulator, entry) => ({
      impressions: accumulator.impressions + entry.impressions,
      clicks: accumulator.clicks + entry.clicks,
    }),
    { impressions: 0, clicks: 0 }
  );
  const peak = Math.max(1, ...series.map((point) => point.impressions));
  const rows = banners
    .map((banner) => ({ banner, stats: performance.get(banner.id) ?? null }))
    .sort((a, b) => (b.stats?.impressions ?? -1) - (a.stats?.impressions ?? -1));

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/banners" className="inline-flex items-center gap-1 text-xs font-semibold text-ink-500 transition hover:text-ink-800">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All banners
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-ink-950">Banner analytics</h1>
        <p className="mt-1 text-sm text-ink-500">
          Impressions and clicks recorded by the storefront between {formatIndiaDate(fromDay)} and {formatIndiaDate(toDay)}.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {[7, 30, 90].map((window) => (
          <Link
            key={window}
            href={`?days=${window}${focusBanner ? `&banner=${focusBanner}` : ''}`}
            aria-current={window === days ? 'page' : undefined}
            className={
              window === days
                ? 'inline-flex h-8 items-center rounded-full bg-ink-900 px-3 text-xs font-semibold text-white'
                : 'inline-flex h-8 items-center rounded-full border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-600 hover:border-ink-300'
            }
          >
            Last {window} days
          </Link>
        ))}
        {focusBanner ? (
          <Link
            href={`?days=${days}`}
            className="inline-flex h-8 items-center rounded-full border border-primary-200 bg-primary-50 px-3 text-xs font-semibold text-primary-700"
          >
            Showing one banner · show all
          </Link>
        ) : null}
      </div>

      {eventResult.error ? (
        <Card className="border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-ink-900">Analytics could not be loaded</p>
          <p className="mt-1 text-sm text-ink-600">
            The figures below are empty because the event query failed, not because there was no traffic.
          </p>
          <p className="mt-2 font-mono text-xs text-ink-500">{eventResult.error.message}</p>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Impressions" value={totals.impressions > 0 ? totals.impressions.toLocaleString('en-IN') : '—'} />
        <Stat label="Clicks" value={totals.clicks > 0 ? totals.clicks.toLocaleString('en-IN') : '—'} />
        <Stat
          label="CTR"
          value={totals.impressions > 0 ? ctrLabel((totals.clicks / totals.impressions) * 100) : '—'}
        />
        <Stat label="Banners with data" value={String(performance.size)} />
      </div>

      {events.length === 0 ? (
        <Card className="p-6 text-center">
          <BarChart3 className="mx-auto h-7 w-7 text-ink-300" aria-hidden="true" />
          <p className="mt-2 text-sm font-semibold text-ink-800">No banner events in this window</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-ink-500">
            Events are recorded once the storefront serves a published banner (one impression per banner per IST day per
            browser session, and one click per tap). If banners are live and this stays empty, check that the
            <code className="mx-1 rounded bg-ink-100 px-1">0114</code> migration — which creates
            <code className="mx-1 rounded bg-ink-100 px-1">banner_events</code> — has been applied to this project.
          </p>
        </Card>
      ) : (
        <Card className="p-4">
          <h2 className="text-sm font-semibold text-ink-950">Impressions per day (IST)</h2>
          <div className="mt-3 flex h-32 items-end gap-[2px]" role="img" aria-label="Daily impressions bar chart">
            {series.map((point) => (
              <div
                key={point.date}
                className="group relative flex-1 rounded-t-sm bg-primary-200 transition hover:bg-primary-500"
                style={{ height: `${Math.max(2, (point.impressions / peak) * 100)}%` }}
                title={`${formatIndiaDate(point.date)}: ${point.impressions} impressions, ${point.clicks} clicks`}
              />
            ))}
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-ink-400">
            <span>{formatIndiaDate(fromDay)}</span>
            <span>{formatIndiaDate(toDay)}</span>
          </div>
        </Card>
      )}

      {campaigns.length > 0 ? (
        <Card className="p-4">
          <h2 className="text-sm font-semibold text-ink-950">Banner comparison</h2>
          <p className="text-[11px] text-ink-400">
            Only measured figures. A click-through rate is called out only above 25 impressions — below that a single
            click makes the number meaningless.
          </p>
          <div className="table-scroll mt-2">
            <table className="w-full min-w-[420px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="py-2 font-medium">Banner</th>
                  <th className="py-2 font-medium">Impressions</th>
                  <th className="py-2 font-medium">Clicks</th>
                  <th className="py-2 font-medium">CTR</th>
                  <th className="py-2 font-medium">Finding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {campaigns.map((campaign) => (
                  <tr key={campaign.bannerId}>
                    <td className="py-2 font-medium text-ink-900">{campaign.title}</td>
                    <td className="py-2 font-mono text-xs text-ink-700">
                      {(campaign.performance?.impressions ?? 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 font-mono text-xs text-ink-700">
                      {(campaign.performance?.clicks ?? 0).toLocaleString('en-IN')}
                    </td>
                    <td className="py-2 font-mono text-xs text-ink-700">
                      {campaign.performance?.ctr == null ? '—' : `${campaign.performance.ctr.toFixed(2)}%`}
                    </td>
                    <td className="py-2 text-[11px] text-ink-500">{campaign.note ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <Card className="table-scroll p-0">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-ink-100 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
            <tr>
              <th className="px-4 py-3 font-medium">Banner</th>
              <th className="px-4 py-3 font-medium">Placement</th>
              <th className="px-4 py-3 font-medium">Impressions</th>
              <th className="px-4 py-3 font-medium">Clicks</th>
              <th className="px-4 py-3 font-medium">CTR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.map(({ banner, stats }) => (
              <tr key={banner.id}>
                <td className="px-4 py-2.5">
                  <Link href={`/admin/banners/${banner.id}`} className="font-medium text-ink-900 hover:text-primary-700">
                    {banner.title}
                  </Link>
                  {banner.campaign_name ? <p className="text-[11px] text-ink-400">{banner.campaign_name}</p> : null}
                </td>
                <td className="px-4 py-2.5 text-xs text-ink-600">{banner.placement ?? 'homepage_hero'}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-ink-700">
                  {stats ? stats.impressions.toLocaleString('en-IN') : <span className="text-ink-400">none</span>}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-ink-700">
                  {stats ? stats.clicks.toLocaleString('en-IN') : <span className="text-ink-400">none</span>}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs text-ink-700">
                  {stats && stats.ctr !== null ? `${stats.ctr.toFixed(2)}%` : <span className="text-ink-400">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <p className="flex items-start gap-1.5 rounded-lg bg-ink-50 px-3 py-2 text-[11px] leading-5 text-ink-500">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Impressions are deduplicated per banner per IST day per browser session, so a shopper who reloads the home page
          five times counts once. Clicks are counted per tap. No IP address is stored. These are the only figures the
          platform can honestly report — there is no modelled or estimated traffic anywhere on this page.
        </span>
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-ink-200 bg-white p-3">
      <p className="text-[11px] font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-ink-950">{value}</p>
    </div>
  );
}
