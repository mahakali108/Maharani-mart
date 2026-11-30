import { describe, expect, it } from 'vitest';
import { retailerTargetMatches, selectEligibleBanners, evaluateBannerEligibility } from '@/lib/storefront/banner-eligibility';
import { toMobileBanners } from '@/lib/mobile/catalog';
import { toPlacementBanners } from '@/lib/retailer/placement-banners';

const NOW = Date.parse('2026-06-01T10:00:00+05:30');
const AREA = '11111111-1111-1111-1111-111111111111';
const SHOP_A = '22222222-2222-2222-2222-222222222222';
const SHOP_B = '33333333-3333-3333-3333-333333333333';

const base = {
  id: 'b1', title: 'Diwali offer', image_url: '/banners/a.jpg', is_active: true,
  status: 'published', area_id: AREA, starts_at: '2026-01-01', ends_at: '2026-12-31',
  placement: 'homepage_hero', sort_order: 0,
};

describe('per-retailer scope: the eligibility rule', () => {
  it('admits everyone when the list is empty, absent or null', () => {
    for (const value of [[], undefined, null]) {
      const banner = { ...base, target_retailer_ids: value } as never;
      expect(retailerTargetMatches(banner, { isRetailer: true, areaId: AREA, device: 'desktop', surface: 'web' })).toBe(true);
      expect(retailerTargetMatches(banner, { isRetailer: true, areaId: AREA, device: 'desktop', surface: 'web', retailerId: SHOP_A })).toBe(true);
    }
  });

  it('admits only the listed shop', () => {
    const banner = { ...base, target_retailer_ids: [SHOP_A] } as never;
    const viewer = (retailerId: string | null) => ({ isRetailer: true, areaId: AREA, device: 'desktop' as const, surface: 'web' as const, retailerId });
    expect(retailerTargetMatches(banner, viewer(SHOP_A))).toBe(true);
    expect(retailerTargetMatches(banner, viewer(SHOP_B))).toBe(false);
  });

  it('refuses an unidentified caller rather than falling back to everyone', () => {
    const banner = { ...base, target_retailer_ids: [SHOP_A] } as never;
    for (const id of [null, undefined]) {
      const viewer = { isRetailer: true, areaId: AREA, device: 'desktop' as const, surface: 'web' as const, retailerId: id };
      expect(retailerTargetMatches(banner, viewer)).toBe(false);
    }
  });

  it('reports the reason as `retailer`, so an admin diagnostic cannot mistake it for a schedule miss', () => {
    const banner = { ...base, target_retailer_ids: [SHOP_A] } as never;
    const result = evaluateBannerEligibility(banner, 'homepage_hero', { isRetailer: true, areaId: AREA, device: 'desktop', surface: 'web', retailerId: SHOP_B }, NOW);
    expect(result).toEqual({ eligible: false, reason: 'retailer' });
  });

  it('filters a mixed list down to the shop that is asking', () => {
    const rows = [
      { ...base, id: 'everyone', target_retailer_ids: [] },
      { ...base, id: 'mine', target_retailer_ids: [SHOP_A] },
      { ...base, id: 'theirs', target_retailer_ids: [SHOP_B] },
    ] as never[];
    const ids = selectEligibleBanners(rows, 'homepage_hero', { isRetailer: true, areaId: AREA, device: 'desktop', surface: 'web', retailerId: SHOP_A }, NOW).map((b) => (b as unknown as { id: string }).id);
    expect(ids).toEqual(['everyone', 'mine']);
  });
});

describe('per-retailer scope: the Android/PWA payload', () => {
  const row = (extra: Record<string, unknown>) => ({ ...base, ...extra }) as never;

  it('passes an unscoped banner to any shop', () => {
    expect(toMobileBanners([row({})], AREA, NOW, null, SHOP_A)).toHaveLength(1);
    expect(toMobileBanners([row({ target_retailer_ids: [] })], AREA, NOW, null, SHOP_A)).toHaveLength(1);
  });

  it('scopes a banner to the shop it names', () => {
    expect(toMobileBanners([row({ target_retailer_ids: [SHOP_A] })], AREA, NOW, null, SHOP_A)).toHaveLength(1);
    expect(toMobileBanners([row({ target_retailer_ids: [SHOP_A] })], AREA, NOW, null, SHOP_B)).toHaveLength(0);
  });

  it('refuses a targeted banner when the caller is unidentified', () => {
    expect(toMobileBanners([row({ target_retailer_ids: [SHOP_A] })], AREA, NOW, null)).toHaveLength(0);
  });
});

describe('per-retailer scope: the placement loader', () => {
  const opts = { placement: 'category' as const, areaId: AREA, device: 'desktop' as const, nowMs: NOW, context: { categoryId: 'c1' } };

  it('never widens an unscoped banner', () => {
    expect(toPlacementBanners([{ ...base, placement: 'category' }], opts)).toHaveLength(1);
  });

  it('drops a banner scoped to another shop, and keeps one scoped to the viewer', () => {
    expect(toPlacementBanners([{ ...base, placement: 'category', target_retailer_ids: [SHOP_B] }], { ...opts, retailerId: SHOP_A })).toHaveLength(0);
    expect(toPlacementBanners([{ ...base, placement: 'category', target_retailer_ids: [SHOP_A] }], { ...opts, retailerId: SHOP_A })).toHaveLength(1);
  });

  it('drops a scoped banner when no retailer is supplied', () => {
    expect(toPlacementBanners([{ ...base, placement: 'category', target_retailer_ids: [SHOP_A] }], opts)).toHaveLength(0);
  });
});

describe('per-surface artwork', () => {
  it('gives the app the Android rendition, then the mobile one, then the desktop image', () => {
    const pick = (extra: Record<string, unknown>) => toMobileBanners([{ ...base, ...extra } as never], AREA, NOW)[0]?.imageUrlMobile;
    expect(pick({ image_url_android: '/android.jpg', image_url_mobile: '/mobile.jpg' })).toContain('android.jpg');
    expect(pick({ image_url_mobile: '/mobile.jpg' })).toContain('mobile.jpg');
    expect(pick({})).toBeNull();
  });

  it('gives the browser the PWA rendition, replacing the breakpoint pair', () => {
    const banner = toPlacementBanners(
      [{ ...base, placement: 'category', image_url_pwa: '/pwa.jpg', image_url_mobile: '/mobile.jpg' }],
      { placement: 'category', areaId: AREA, device: 'desktop', nowMs: NOW, context: { categoryId: 'c1' } }
    )[0]!;
    expect(banner.imageUrl).toContain('pwa.jpg');
    expect(banner.imageUrlMobile).toContain('pwa.jpg');
  });

  it('leaves a row without a rendition on the old breakpoint pair', () => {
    const banner = toPlacementBanners(
      [{ ...base, placement: 'category', image_url_mobile: '/mobile.jpg' }],
      { placement: 'category', areaId: AREA, device: 'desktop', nowMs: NOW, context: { categoryId: 'c1' } }
    )[0]!;
    expect(banner.imageUrl).toContain('a.jpg');
    expect(banner.imageUrlMobile).toContain('mobile.jpg');
  });
});
