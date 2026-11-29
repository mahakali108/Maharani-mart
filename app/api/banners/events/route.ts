import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { BANNER_PLACEMENTS } from '@/lib/storefront/banner-placements';
import { resolveDeviceClass } from '@/lib/storefront/banner-eligibility';
import {
  istDay,
  parseAnalyticsWindow,
  prepareBannerEvent,
  type BannerEventType,
} from '@/lib/admin/banner-tracking';

/**
 * POST /api/banners/events — record a banner impression or click.
 *
 * WHY A ROUTE HANDLER AND NOT A SERVER ACTION
 * The storefront is a Server-Component tree; an impression is a genuine
 * client-side fact (the slide became visible) and a click happens before the
 * navigation. A `fetch(..., { keepalive: true })` from the browser is the only
 * shape that survives both, and it keeps the analytics write off the render path.
 *
 * WHAT IT DELIBERATELY DOES
 *   * re-checks that the banner is PUBLICLY ELIGIBLE before recording, using the
 *     same rule the renderer used — a draft, an expired campaign or an
 *     unpublished row cannot be given impressions by calling this endpoint;
 *   * hashes the session (salted, per IST day) and never reads or stores an IP;
 *   * answers 204 for everything it accepts, including a duplicate, because a
 *     repeat is not an error the browser should retry;
 *   * answers 202 with `recorded: false` when the row is not eligible, again
 *     without leaking whether the id exists.
 */
export const dynamic = 'force-dynamic';

interface Body {
  bannerId?: unknown;
  eventType?: unknown;
  placement?: unknown;
  surface?: unknown;
}

const ANON_COOKIE = 'maharani_visitor';

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

export async function POST(request: Request): Promise<Response> {
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return new NextResponse(null, { status: 400 });
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const device = resolveDeviceClass(request.headers.get('user-agent'));
  const surface = body.surface === 'android' ? 'android' : body.surface === 'pwa' ? 'pwa' : 'web';

  const prepared = prepareBannerEvent(
    {
      bannerId: typeof body.bannerId === 'string' ? body.bannerId : '',
      eventType: (typeof body.eventType === 'string' ? body.eventType : '') as BannerEventType,
      placement: typeof body.placement === 'string' ? body.placement : '',
      surface,
      deviceClass: device,
      // A signed-in shopper is counted per account; a guest per browser cookie.
      identity: user?.id ?? readCookie(request, ANON_COOKIE),
      salt: process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_URL,
      day: istDay(Date.now()),
    },
    { placements: BANNER_PLACEMENTS }
  );

  if (!prepared.ok) {
    // A malformed event is the browser's problem, not a server fault, and it is
    // never retried — but it must not surface as an error in the shop either.
    return new NextResponse(null, { status: 204 });
  }

  // Eligibility is re-read from the row. A missing row, a draft, or a paused
  // banner all take the same silent path.
  const { data: banner } = await supabase
    .from('banners')
    .select('id, is_active, status, area_id, starts_at, ends_at, placement, target_devices, target_audience, target_category_ids, target_brand_ids, target_product_ids')
    .eq('id', prepared.row.banner_id)
    .maybeSingle<{
      id: string;
      is_active: boolean;
      status: string;
      area_id: string | null;
      starts_at: string | null;
      ends_at: string | null;
      placement: string | null;
      target_devices: string[] | null;
      target_audience: string | null;
      target_category_ids: string[] | null;
      target_brand_ids: string[] | null;
      target_product_ids: string[] | null;
    }>();

  const { evaluateBannerEligibility } = await import('@/lib/storefront/banner-eligibility');
  if (!banner) return NextResponse.json({ recorded: false }, { status: 202 });

  const { data: retailer } = user
    ? await supabase.from('retailers').select('area_id').eq('id', user.id).maybeSingle<{ area_id: string | null }>()
    : { data: null };

  const eligible = evaluateBannerEligibility(
    banner,
    prepared.row.placement as never,
    {
      isRetailer: !!retailer,
      areaId: retailer?.area_id ?? null,
      device,
      surface,
    },
    Date.now()
  );
  if (!eligible.eligible) return NextResponse.json({ recorded: false }, { status: 202 });

  // `ignoreDuplicates` maps onto `on conflict do nothing`: the unique index is
  // the de-duplication, so a second impression for the same session and day is
  // silently absorbed rather than inflating the count.
  const { error } = await supabase
    .from('banner_events')
    .upsert(prepared.row as never, { onConflict: 'banner_id,event_type,occurred_on,session_hash', ignoreDuplicates: true });

  if (error) {
    // Analytics must never be a source of customer-visible failure. The admin
    // report shows what was actually recorded.
    return NextResponse.json({ recorded: false }, { status: 202 });
  }
  return NextResponse.json({ recorded: true }, { status: 202 });
}

/**
 * GET — not supported. Offered explicitly so a probe gets a clear 405 instead of
 * an accidental empty 200 that would look like a working read endpoint.
 */
export function GET(): Response {
  return NextResponse.json(
    { error: 'Use POST with a JSON body. Analytics are read from the admin dashboard.' },
    { status: 405 }
  );
}

export { parseAnalyticsWindow };
