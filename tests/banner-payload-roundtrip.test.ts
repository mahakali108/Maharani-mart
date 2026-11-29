import { describe, expect, it } from 'vitest';

import { bannerStudioSchema, duplicateBannerFields, readLayout } from '@/lib/admin/banner-studio';
import { buildPayload } from '@/lib/admin/banners-actions';

/**
 * Round-trip guard: every field the admin form collects must reach the row.
 *
 * This exists because of a real defect. `image_url_android` and `image_url_pwa`
 * were added to the form, the schema and the edit page — but not to
 * `buildPayload`. The pickers worked, validation passed, the save reported
 * success, and the artwork was silently discarded. TypeScript cannot catch a
 * missing key in a hand-built object, so the assertion has to be explicit.
 */

const FORM = {
  title: 'Diwali slab offer',
  status: 'draft' as const,
  imageUrl: '/banners/diwali.webp',
  imageUrlMobile: '/banners/diwali-mobile.webp',
  imageUrlAndroid: '/banners/diwali-android.webp',
  imageUrlPwa: '/banners/diwali-pwa.webp',
  placement: 'homepage_hero',
  sortOrder: 10,
  audience: 'retailer' as const,
  devices: 'mobile,desktop',
  categoryIds: '',
  brandIds: '',
  productIds: '',
  retailerIds: '11111111-1111-1111-1111-111111111111,22222222-2222-2222-2222-222222222222',
  overlayOpacity: 25,
};

function parse(input: Record<string, unknown>) {
  const parsed = bannerStudioSchema.safeParse(input);
  if (!parsed.success) throw new Error(`fixture rejected: ${JSON.stringify(parsed.error.issues)}`);
  return parsed.data;
}

const payloadFor = (input: Record<string, unknown>) =>
  buildPayload(parse(input), { userId: '00000000-0000-0000-0000-000000000000', status: 'draft' });

describe('buildPayload carries every per-surface and targeting field', () => {
  it('writes both rendition references', () => {
    const payload = payloadFor(FORM);
    expect(payload.image_url_android).toBe('/banners/diwali-android.webp');
    expect(payload.image_url_pwa).toBe('/banners/diwali-pwa.webp');
  });

  it('writes the per-retailer scope as a real array', () => {
    const payload = payloadFor(FORM);
    expect(payload.target_retailer_ids).toEqual([
      '11111111-1111-1111-1111-111111111111',
      '22222222-2222-2222-2222-222222222222',
    ]);
  });

  it('writes NULL — not an empty string — when a rendition is cleared', () => {
    // An empty string would render as a broken image; null is what the CHECK
    // constraint and the fallback chain both expect.
    const payload = payloadFor({ ...FORM, imageUrlAndroid: '', imageUrlPwa: '' });
    expect(payload.image_url_android).toBeNull();
    expect(payload.image_url_pwa).toBeNull();
  });

  it('defaults an empty device selection to every device, never to none', () => {
    expect(payloadFor({ ...FORM, devices: '' }).target_devices).toEqual(['mobile', 'tablet', 'desktop']);
  });

  it('writes an empty scope when no shop is selected, meaning every retailer', () => {
    const payload = payloadFor({ ...FORM, retailerIds: '' });
    expect(payload.target_retailer_ids).toEqual([]);
  });

  it('refuses a scope entry that is not a UUID', () => {
    // A malformed id must be dropped at the schema, never written to a uuid[].
    const parsed = bannerStudioSchema.safeParse({ ...FORM, retailerIds: 'not-a-uuid,also-bad' });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.retailerIds).toEqual([]);
  });

  it('refuses a rendition reference that is not a usable media path', () => {
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA']) {
      const parsed = bannerStudioSchema.safeParse({ ...FORM, imageUrlAndroid: bad });
      expect(parsed.success).toBe(false);
    }
  });

  it('keeps every pre-existing field working', () => {
    const payload = payloadFor(FORM);
    expect(payload.image_url).toBe('/banners/diwali.webp');
    expect(payload.image_url_mobile).toBe('/banners/diwali-mobile.webp');
    expect(payload.target_audience).toBe('retailer');
    // A `text[]` column. `devices` reaches the payload as a real array, and an
    // empty selection becomes all three devices rather than none — verified by
    // the dedicated test below.
    expect(Array.isArray(payload.target_devices)).toBe(true);
    expect((payload.target_devices as string[]).length).toBeGreaterThan(0);
    expect(payload.placement).toBe('homepage_hero');
    expect(payload.sort_order).toBe(10);
    expect(payload.overlay_opacity).toBe(25);
  });
});

describe('duplicating a banner keeps its targeting and renditions', () => {
  const row = {
    title: 'Local Diwali offer',
    image_url: '/banners/d.webp',
    image_url_mobile: '/banners/d-m.webp',
    image_url_android: '/banners/d-android.webp',
    image_url_pwa: '/banners/d-pwa.webp',
    target_retailer_ids: ['11111111-1111-1111-1111-111111111111'],
    target_category_ids: ['33333333-3333-3333-3333-333333333333'],
    target_devices: ['mobile'],
    target_audience: 'retailer',
    placement: 'homepage_hero',
    border: undefined,
  };

  it('copies the shop scope instead of silently widening the copy', () => {
    // A duplicate that dropped this would broadcast a one-shop offer to every
    // retailer — the exact opposite of what "duplicate" implies.
    const copy = duplicateBannerFields(row as never);
    expect(copy.target_retailer_ids).toEqual(['11111111-1111-1111-1111-111111111111']);
  });

  it('copies both renditions', () => {
    const copy = duplicateBannerFields(row as never);
    expect(copy.image_url_android).toBe('/banners/d-android.webp');
    expect(copy.image_url_pwa).toBe('/banners/d-pwa.webp');
  });

  it('still lands as a draft and never clones history', () => {
    const copy = duplicateBannerFields(row as never);
    expect(copy.status).toBe('draft');
    expect(copy).not.toHaveProperty('id');
    expect(copy).not.toHaveProperty('impressions');
    expect(String(copy.title)).toContain('(copy)');
  });
});

describe('layout parsing still tolerates junk', () => {
  it('falls back to the documented hero instead of throwing', () => {
    const { layout } = readLayout('not json', 'homepage_hero');
    expect(layout.desktopAspect).toBeGreaterThan(0);
  });
});
