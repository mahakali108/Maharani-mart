import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { can } from '@/lib/permissions/permissions';
import { evaluateBannerEligibility, selectEligibleBanners, type StoredBanner } from '@/lib/storefront/banner-eligibility';
import { prepareBannerEvent } from '@/lib/admin/banner-tracking';

/**
 * Requirement 8 — the security properties of the banner system, asserted rather
 * than asserted-about.
 *
 * Where a property is enforced in the database (RLS, a CHECK) it is proven in
 * `banner-surface-targeting-db.test.ts` and `banner-studio-db.test.ts` against a
 * real PostgreSQL; this file covers the parts that live in code and the wiring
 * between the two, and points at the DB test for the rest so the split is
 * visible rather than implied.
 */

const ROOT = join(__dirname, '..');
const MIGRATION_0114 = readFileSync(join(ROOT, 'supabase/migrations/0114_banner_studio_brand_showcase.sql'), 'utf8');
const MIGRATION_0115 = readFileSync(join(ROOT, 'supabase/migrations/0115_banner_surface_targeting.sql'), 'utf8');

const AREA = '11111111-1111-1111-1111-111111111111';
const NOW = Date.parse('2026-06-01T10:00:00+05:30');

describe('only admin and super admin may manage a banner', () => {
  it('grants banners.manage to super_admin and admin, and to nobody else', () => {
    // Same table the admin UI and every server action check.
    expect(can('super_admin', 'banners.manage')).toBe(true);
    expect(can('admin', 'banners.manage')).toBe(true);
    // `seller` is not in `UserRole` at all: the marketplace was retired in 0110.
    for (const role of ['staff', 'salesman', 'retailer'] as const) {
      expect(can(role, 'banners.manage')).toBe(false);
    }
  });

  it('enforces the same boundary in the database, not only in the UI and the actions', () => {
    // 0115 replaces the 0001 `banners_write` (is_staff_or_above) with an
    // admin-or-above policy. Proven against PGlite in the DB test.
    expect(MIGRATION_0115).toContain('drop policy "banners_write" on public.banners');
    expect(MIGRATION_0115).toContain('create policy "banners_admin_write" on public.banners');
    expect(MIGRATION_0115).toMatch(/using \(public\.is_admin_or_above\(\)\)/);
  });

  it('keeps admin-only notes in their own table, not a column on `banners`', () => {
    // A storefront reader does `select *` on `banners`; a note column there would
    // travel with the banner. 0114 puts notes in `banner_admin_notes`.
    expect(MIGRATION_0114).toContain('create table if not exists public.banner_admin_notes');
    expect(MIGRATION_0114).toContain('create policy "banner_admin_notes_admin_read"');
    expect(MIGRATION_0114).not.toMatch(/alter table public\.banners[\s\S]{0,400}add column if not exists internal_note/);
  });
});

describe('the public sees only published, in-window, eligible banners', () => {
  const base = {
    id: 'b1', title: 'Offer', image_url: '/b.jpg', is_active: true, status: 'published',
    area_id: AREA, starts_at: '2026-01-01', ends_at: '2026-12-31', placement: 'homepage_hero', sort_order: 0,
  } as StoredBanner;
  const viewer = { isRetailer: true, areaId: AREA, device: 'desktop' as const, surface: 'web' as const };

  it('refuses a draft, an archived row and a paused row', () => {
    for (const status of ['draft', 'archived', 'paused', 'rejected']) {
      expect(evaluateBannerEligibility({ ...base, status }, 'homepage_hero', viewer, NOW)).toEqual({ eligible: false, reason: 'status' });
    }
    expect(selectEligibleBanners([{ ...base, is_active: false }], 'homepage_hero', viewer, NOW)).toHaveLength(0);
  });

  it('honours the schedule window in both directions', () => {
    expect(evaluateBannerEligibility({ ...base, starts_at: '2027-01-01' }, 'homepage_hero', viewer, NOW).reason).toBe('schedule');
    expect(evaluateBannerEligibility({ ...base, ends_at: '2026-01-01' }, 'homepage_hero', viewer, NOW).reason).toBe('schedule');
  });

  it('refuses a banner scoped to another area', () => {
    expect(selectEligibleBanners([{ ...base, area_id: '22222222-2222-2222-2222-222222222222' }], 'homepage_hero', viewer, NOW)).toHaveLength(0);
  });

  it('keeps a retailer-only banner away from a guest and a guest-only banner away from a retailer', () => {
    const guest = { ...viewer, isRetailer: false };
    expect(selectEligibleBanners([{ ...base, target_audience: 'retailer' }], 'homepage_hero', guest, NOW)).toHaveLength(0);
    expect(selectEligibleBanners([{ ...base, target_audience: 'guest' }], 'homepage_hero', viewer, NOW)).toHaveLength(0);
  });

  it('keeps a per-retailer banner away from every other shop (0115)', () => {
    const scoped = { ...base, target_retailer_ids: ['33333333-3333-3333-3333-333333333333'] } as StoredBanner;
    expect(selectEligibleBanners([scoped], 'homepage_hero', { ...viewer, retailerId: '44444444-4444-4444-4444-444444444444' }, NOW)).toHaveLength(0);
    expect(selectEligibleBanners([scoped], 'homepage_hero', { ...viewer, retailerId: '33333333-3333-3333-3333-333333333333' }, NOW)).toHaveLength(1);
  });

  it('honours device targeting', () => {
    expect(evaluateBannerEligibility({ ...base, target_devices: ['mobile'] }, 'homepage_hero', viewer, NOW).reason).toBe('device');
    expect(evaluateBannerEligibility({ ...base, target_devices: ['desktop'] }, 'homepage_hero', viewer, NOW).eligible).toBe(true);
  });
});

describe('analytics cannot be fabricated', () => {
  it('accepts only the two real event types a banner can produce', () => {
    const placements = ['homepage_hero'];
    const base = {
      bannerId: '11111111-2222-3333-4444-555555555555',
      placement: 'homepage_hero',
      surface: 'web' as const,
      deviceClass: 'desktop' as const,
      identity: 'retailer-1',
      salt: 'pepper',
      day: '2026-06-01',
    };
    expect(prepareBannerEvent({ ...base, eventType: 'impression' }, { placements }).ok).toBe(true);
    expect(prepareBannerEvent({ ...base, eventType: 'click' }, { placements }).ok).toBe(true);
    // An invented event type is refused — an impression or a click is the only
    // interaction a banner has, and neither carries a count.
    expect(prepareBannerEvent({ ...base, eventType: 'purchase' as never }, { placements }).ok).toBe(false);
    expect(prepareBannerEvent({ ...base, eventType: 'sale' as never }, { placements }).ok).toBe(false);
    expect(prepareBannerEvent({ ...base, eventType: 'impression', bannerId: 'not-a-uuid' }, { placements }).ok).toBe(false);
  });

  it('derives the day and the session hash on the server, from a secret', () => {
    // The client cannot choose the date bucket and cannot forge a session: the
    // hash needs a server-side salt, and without it the event is refused.
    const input = {
      bannerId: '11111111-2222-3333-4444-555555555555',
      eventType: 'impression' as const,
      placement: 'homepage_hero',
      surface: 'web' as const,
      deviceClass: 'desktop' as const,
      identity: 'retailer-1',
      salt: 'pepper',
      day: '2026-06-01',
    };
    expect(prepareBannerEvent({ ...input, salt: null }, { placements: ['homepage_hero'] })).toEqual({
      ok: false,
      reason: 'tracking_secret_missing',
    });
  });

  it('records events in a table no retailer can write', () => {
    // 0114 gives banner_events an admin-only SELECT policy and the API records
    // through the service role; there is no retailer INSERT grant in the schema.
    expect(MIGRATION_0114).toContain('create policy "banner_events_admin_read"');
    expect(MIGRATION_0114).not.toMatch(/banner_events[^;]*for insert[^;]*to (authenticated|anon)/);
  });
});

describe('uploads are validated server-side', () => {
  it('never trusts a client-supplied bucket, path or MIME type', () => {
    const route = readFileSync(join(ROOT, 'app/api/media/upload/route.ts'), 'utf8');
    expect(route).not.toMatch(/formData\.get\('bucket'\)/);
    expect(route).not.toMatch(/formData\.get\('path'\)/);
    expect(route).not.toMatch(/formData\.get\('mimeType'\)/);
  });

  it('restricts the banner bucket to raster images with a size ceiling', () => {
    const bucket = readFileSync(join(ROOT, 'supabase/migrations/0003_storage_buckets.sql'), 'utf8');
    const bannerRow = bucket.split('\n').find((line) => line.includes("('banners'")) ?? '';
    expect(bannerRow).toContain('image/png');
    expect(bannerRow).toContain('image/jpeg');
    expect(bannerRow).toContain('image/webp');
    expect(bannerRow).toContain('5242880');
    // SVG can carry script, so it is not accepted in the bucket banner artwork
    // and the brand-cover bucket both live in.
    expect(bannerRow).not.toContain('svg');
    expect(MIGRATION_0114).toMatch(/brand-covers[\s\S]{0,240}array\['image\/png', 'image\/jpeg', 'image\/webp'\]/);
  });
});
