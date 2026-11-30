import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, BarChart3, History, Lock } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { BannerStudioForm, type BannerStudioValues } from '@/components/admin/banner-studio-form';
import { formatIndiaDateTime } from '@/lib/datetime/india';
import { deriveBannerStatus, DERIVED_STATUS_LABELS, rollUpBannerPerformance, type BannerEventRow } from '@/lib/storefront/banner-schedule';
import { parseBannerLayout } from '@/lib/storefront/banner-design';
import { resolveBannerTarget } from '@/lib/retailer/banner-target';
import type { BannerPlacement } from '@/lib/storefront/banner-placements';
import { isBannerPlacement } from '@/lib/storefront/banner-placements';
import { currentEpochMs } from '@/lib/utils/clock';

/**
 * Edit one banner.
 *
 * The editor, the internal note, the real event totals and the AUDIT TRAIL are on
 * the same page, because "who changed this, when, and what did it do" is one
 * question an operator asks. The audit trail comes from `audit_logs` — the table
 * the `log_audit()` trigger on `banners` has been writing to since 0001 — so it
 * is a real record of writes, not a reconstructed guess.
 */
interface BannerDetail {
  id: string;
  title: string;
  subtitle: string | null;
  description: string | null;
  badge_text: string | null;
  alt_text: string | null;
  campaign_name: string | null;
  status: string;
  image_url: string;
  image_url_mobile: string | null;
  link_url: string | null;
  cta_label: string | null;
  placement: string | null;
  secondary_position: number | null;
  sort_order: number;
  area_id: string | null;
  target_devices: string[] | null;
  target_audience: string | null;
  target_category_ids: string[] | null;
  target_retailer_ids: string[] | null;
  image_url_android: string | null;
  image_url_pwa: string | null;
  target_brand_ids: string[] | null;
  target_product_ids: string[] | null;
  starts_at: string | null;
  ends_at: string | null;
  timezone: string | null;
  show_countdown: boolean | null;
  variants_enabled: boolean | null;
  bg_color: string | null;
  text_color: string | null;
  gradient_from: string | null;
  gradient_to: string | null;
  overlay_opacity: number | null;
  layout: unknown;
  is_active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

interface AuditRow {
  id: string | number;
  action: string;
  changed_by: string | null;
  changed_at?: string | null;
  created_at?: string | null;
  new_data: Record<string, unknown> | null;
  old_data: Record<string, unknown> | null;
}

export default async function EditBannerPage({ params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  await requirePagePermission('banners.manage');

  const supabase = await createClient();
  const [bannerResult, areaResult, categoryResult, brandResult, productResult, retailerResult, noteResult, eventResult, auditResult] =
    await Promise.all([
      supabase.from('banners').select('*').eq('id', params.id).maybeSingle<BannerDetail>(),
      supabase.from('areas').select('id, name').eq('is_active', true).order('name'),
      supabase.from('categories').select('id, name').eq('is_active', true).order('name').limit(400),
      supabase.from('brands').select('id, name').eq('is_active', true).order('name').limit(400),
      supabase.from('products').select('id, name').eq('is_active', true).order('name').limit(400),
      // Retailers for the per-retailer scope picker (0115). Read through the
      // caller's own client, so RLS decides which shops this operator may see —
      // an admin outside their scope simply gets a shorter list.
      supabase
        .from('retailers')
        .select('id, shop_name')
        .eq('status', 'active')
        .order('shop_name')
        .limit(500),
      supabase.from('banner_admin_notes').select('note, updated_at').eq('banner_id', params.id).maybeSingle<{
        note: string;
        updated_at: string | null;
      }>(),
      supabase
        .from('banner_events')
        .select('banner_id, event_type, occurred_on')
        .eq('banner_id', params.id)
        .limit(20_000),
      supabase
        .from('audit_logs')
        .select('id, action, changed_by, created_at, old_data, new_data')
        .eq('table_name', 'banners')
        .eq('record_id', params.id)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

  // A failed read is not a missing banner. `maybeSingle()` returns null data
  // for BOTH, and 404-ing on a query error told the operator the banner had
  // been deleted. Only a successful read with no row is a real 404.
  if (bannerResult.error) {
    throw new Error(`Banner ${params.id} could not be loaded: ${bannerResult.error.message}`);
  }
  const banner = bannerResult.data;
  if (!banner) notFound();

  const placement: BannerPlacement = isBannerPlacement(banner.placement) ? banner.placement : 'homepage_hero';
  const { layout, warnings } = parseBannerLayout(banner.layout, placement);
  const performance = rollUpBannerPerformance((eventResult.data ?? []) as unknown as BannerEventRow[]).get(banner.id) ?? null;
  const derived = deriveBannerStatus(banner, currentEpochMs());
  const audit = (auditResult.data ?? []) as unknown as AuditRow[];
  const destination = resolveBannerTarget(banner.link_url);

  const values: BannerStudioValues = {
    title: banner.title,
    subtitle: banner.subtitle,
    description: banner.description,
    badgeText: banner.badge_text,
    altText: banner.alt_text,
    campaignName: banner.campaign_name,
    status: banner.status,
    imageUrl: banner.image_url,
    imageUrlMobile: banner.image_url_mobile,
    imageUrlAndroid: banner.image_url_android,
    imageUrlPwa: banner.image_url_pwa,
    linkUrl: banner.link_url,
    ctaLabel: banner.cta_label,
    placement,
    secondaryPosition: banner.secondary_position,
    sortOrder: banner.sort_order,
    areaId: banner.area_id,
    audience: banner.target_audience ?? 'all',
    devices: banner.target_devices ?? [],
    categoryIds: banner.target_category_ids ?? [],
    brandIds: banner.target_brand_ids ?? [],
    productIds: banner.target_product_ids ?? [],
    retailerIds: banner.target_retailer_ids ?? [],
    startsAt: banner.starts_at,
    endsAt: banner.ends_at,
    timezone: banner.timezone ?? 'Asia/Kolkata',
    showCountdown: !!banner.show_countdown,
    variantsEnabled: banner.variants_enabled !== false,
    bgColor: banner.bg_color,
    textColor: banner.text_color,
    gradientFrom: banner.gradient_from,
    gradientTo: banner.gradient_to,
    overlayOpacity: banner.overlay_opacity ?? 0,
    internalNote: noteResult.data?.note ?? null,
    layout,
    createdLabel: banner.created_at ? formatIndiaDateTime(banner.created_at) : null,
    updatedLabel: banner.updated_at ? formatIndiaDateTime(banner.updated_at) : null,
    updatedByLabel: null,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href="/admin/banners"
            className="inline-flex items-center gap-1 text-xs font-semibold text-ink-500 transition hover:text-ink-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All banners
          </Link>
          <h1 className="mt-1 truncate text-2xl font-semibold text-ink-950">{banner.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-500">
            <span className={statusPill(derived)}>{DERIVED_STATUS_LABELS[derived]}</span>
            {banner.campaign_name ? <span>· {banner.campaign_name}</span> : null}
            {destination ? (
              <a href={destination.href} target="_blank" rel="noreferrer" className="font-medium text-primary-700 hover:underline">
                opens {destination.href}
              </a>
            ) : (
              <span className="text-amber-700">· no destination</span>
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <Link
            href={`/admin/banners/analytics?banner=${banner.id}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-700 transition hover:border-primary-200 hover:text-primary-700"
          >
            <BarChart3 className="h-4 w-4" aria-hidden="true" /> This banner&apos;s analytics
          </Link>
        </div>
      </div>

      {warnings.length > 0 ? (
        <Card className="border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-ink-900">Some saved design values were replaced with defaults</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-ink-700">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-ink-500">Saving this banner again writes the corrected values.</p>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Banner details</CardTitle>
        </CardHeader>
        <div className="p-4 pt-0 sm:p-5 sm:pt-0">
          <BannerStudioForm
            mode="edit"
            bannerId={banner.id}
            values={values}
            areas={areaResult.data ?? []}
            categories={(categoryResult.data ?? []) as { id: string; name: string }[]}
            brands={(brandResult.data ?? []) as { id: string; name: string }[]}
            products={(productResult.data ?? []) as { id: string; name: string }[]}
            retailers={((retailerResult?.data ?? []) as { id: string; shop_name: string }[]).map((row) => ({
              id: row.id,
              name: row.shop_name,
            }))}
          />
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-950">
            <BarChart3 className="h-4 w-4" aria-hidden="true" /> Performance (recorded events)
          </h2>
          {performance ? (
            <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-ink-50 py-2">
                <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-500">Impressions</dt>
                <dd className="font-mono text-sm text-ink-900">{performance.impressions.toLocaleString('en-IN')}</dd>
              </div>
              <div className="rounded-lg bg-ink-50 py-2">
                <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-500">Clicks</dt>
                <dd className="font-mono text-sm text-ink-900">{performance.clicks.toLocaleString('en-IN')}</dd>
              </div>
              <div className="rounded-lg bg-ink-50 py-2">
                <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-500">CTR</dt>
                <dd className="font-mono text-sm text-ink-900">
                  {performance.ctr === null ? '—' : `${performance.ctr.toFixed(2)}%`}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-2 rounded-lg bg-ink-50 px-3 py-2 text-xs text-ink-500">
              No impressions or clicks recorded yet. Figures appear only after the storefront serves this banner — there
              is no estimated traffic here.
            </p>
          )}
          {eventResult.error ? (
            <p className="mt-2 text-[11px] font-medium text-amber-800">Event data could not be read: {eventResult.error.message}</p>
          ) : null}
        </Card>

        <Card className="p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-950">
            <History className="h-4 w-4" aria-hidden="true" /> Status history
          </h2>
          {audit.length > 0 ? (
            <ol className="mt-2 space-y-1.5">
              {audit.map((entry) => {
                const before = (entry.old_data?.status as string | undefined) ?? null;
                const after = (entry.new_data?.status as string | undefined) ?? null;
                const when = entry.created_at;
                return (
                  <li key={String(entry.id)} className="flex items-start justify-between gap-2 rounded-md bg-ink-50 px-2.5 py-1.5 text-[11px]">
                    <span className="text-ink-700">
                      <span className="font-semibold capitalize">{entry.action}</span>
                      {before !== after && after ? ` → ${after}` : ''}
                      {entry.changed_by ? <span className="text-ink-500"> by {entry.changed_by.slice(0, 8)}</span> : null}
                    </span>
                    <span className="whitespace-nowrap text-ink-400">{when ? formatIndiaDateTime(when) : ''}</span>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="mt-2 text-xs text-ink-500">
              {auditResult.error
                ? `The audit trail could not be read: ${auditResult.error.message}`
                : 'No writes recorded for this banner yet.'}
            </p>
          )}
          <p className="mt-2 flex items-center gap-1 text-[10px] text-ink-400">
            <Lock className="h-3 w-3" aria-hidden="true" /> Recorded by the database trigger on every write — not editable.
          </p>
        </Card>
      </div>
    </div>
  );
}

function statusPill(status: ReturnType<typeof deriveBannerStatus>): string {
  const base = 'inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-medium';
  switch (status) {
    case 'live':
      return `${base} bg-mint-50 text-mint-700`;
    case 'scheduled':
      return `${base} bg-primary-50 text-primary-700`;
    case 'expired':
      return `${base} bg-amber-50 text-amber-800`;
    default:
      return `${base} bg-ink-100 text-ink-600`;
  }
}
