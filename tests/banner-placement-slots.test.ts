import { describe, expect, it } from 'vitest';

import { toPlacementBanners } from '@/lib/retailer/placement-banners';

/**
 * PLACEMENT SLOTS — the rules that decide whether a configured banner actually
 * appears where the operator put it.
 *
 * These are pure tests over `toPlacementBanners`, the half of the loader that
 * does not touch the database. The database half is a single `select` whose
 * only job is to hand these rows in.
 *
 * The property that matters throughout: a banner must not appear in a slot it
 * was not configured for, and must not appear for a viewer it was not aimed at.
 * The mirror-image property matters just as much — an UNCONFIGURED filter
 * (empty device list, empty target list) means "everywhere", never "nowhere",
 * because that is how every row written before the studio behaves.
 */

const NOW = Date.parse('2026-06-15T12:00:00.000Z');

function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'banner-1',
    title: 'Configured promotion',
    subtitle: null,
    description: null,
    badge_text: null,
    alt_text: null,
    cta_label: 'Shop now',
    link_url: '/retailer/catalog',
    image_url: 'https://cdn.example.com/banner.jpg',
    image_url_mobile: null,
    bg_color: null,
    text_color: null,
    gradient_from: null,
    gradient_to: null,
    overlay_opacity: 0,
    show_countdown: false,
    starts_at: null,
    ends_at: null,
    is_active: true,
    status: 'published',
    area_id: null,
    placement: 'category',
    sort_order: 0,
    layout: null,
    target_devices: null,
    target_audience: null,
    target_category_ids: null,
    target_brand_ids: null,
    target_product_ids: null,
    ...overrides,
  };
}

const base = { areaId: null, device: 'desktop' as const, nowMs: NOW };

describe('placement scoping', () => {
  it('shows a banner only in the slot it names', () => {
    const rows = [row({ placement: 'category' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(1);
    expect(toPlacementBanners(rows, { ...base, placement: 'brand' })).toHaveLength(0);
  });

  it('serves several slots from one comma-separated row', () => {
    const rows = [row({ placement: 'category,brand' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(1);
    expect(toPlacementBanners(rows, { ...base, placement: 'brand' })).toHaveLength(1);
    expect(toPlacementBanners(rows, { ...base, placement: 'product' })).toHaveLength(0);
  });

  it('does not let a LIKE match promote a longer key into a shorter slot', () => {
    // The query filter is `like '%category%'`, which would also match
    // `subcategory`. Only the parsed placement list may decide.
    const rows = [row({ placement: 'category_extra' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
  });

  it('treats a blank placement as the homepage hero, as the rest of the app does', () => {
    const rows = [row({ placement: null })];
    expect(toPlacementBanners(rows, { ...base, placement: 'homepage_hero' })).toHaveLength(1);
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
  });
});

describe('targeting', () => {
  it('runs an unscoped banner on every page of its slot', () => {
    const rows = [row({ placement: 'category', target_category_ids: null })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category', context: { categoryId: 'any' } })).toHaveLength(1);
  });

  it('runs a scoped banner only on the categories it names', () => {
    const rows = [row({ placement: 'category', target_category_ids: ['cat-a'] })];
    expect(
      toPlacementBanners(rows, { ...base, placement: 'category', context: { categoryId: 'cat-a' } })
    ).toHaveLength(1);
    expect(
      toPlacementBanners(rows, { ...base, placement: 'category', context: { categoryId: 'cat-b' } })
    ).toHaveLength(0);
    // No category open at all: a targeted banner has nothing to match, so it
    // stays off rather than leaking onto every page.
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
  });

  it('scopes brand and product slots the same way', () => {
    const brandRow = row({ placement: 'brand', target_brand_ids: ['b-1'] });
    expect(toPlacementBanners([brandRow], { ...base, placement: 'brand', context: { brandId: 'b-1' } })).toHaveLength(1);
    expect(toPlacementBanners([brandRow], { ...base, placement: 'brand', context: { brandId: 'b-2' } })).toHaveLength(0);

    const productRow = row({ placement: 'product', target_product_ids: ['p-1'] });
    expect(
      toPlacementBanners([productRow], { ...base, placement: 'product', context: { productId: 'p-1' } })
    ).toHaveLength(1);
    expect(
      toPlacementBanners([productRow], { ...base, placement: 'product', context: { productId: 'p-2' } })
    ).toHaveLength(0);
  });

  it('keeps a desktop-only banner off a phone', () => {
    const rows = [row({ placement: 'category', target_devices: ['desktop'] })];
    expect(toPlacementBanners(rows, { ...base, device: 'desktop', placement: 'category' })).toHaveLength(1);
    expect(toPlacementBanners(rows, { ...base, device: 'mobile', placement: 'category' })).toHaveLength(0);
  });

  it('treats an empty device list as every device, not none', () => {
    const rows = [row({ placement: 'category', target_devices: [] })];
    for (const device of ['mobile', 'tablet', 'desktop'] as const) {
      expect(toPlacementBanners(rows, { ...base, device, placement: 'category' })).toHaveLength(1);
    }
  });

  it('keeps a retailer-only banner off a public surface with no audience context', () => {
    const rows = [row({ placement: 'category', target_audience: 'retailer' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
    expect(toPlacementBanners(rows, { ...base, placement: 'category', context: { categoryId: null } })).toHaveLength(1);
  });
});

describe('schedule and status', () => {
  it('hides a draft even when it is active and in window', () => {
    const rows = [row({ placement: 'category', status: 'draft' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
  });

  it('hides a banner that has already expired', () => {
    const rows = [row({ placement: 'category', ends_at: '2026-06-14T00:00:00.000Z' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
  });

  it('shows a scheduled banner once its window opens', () => {
    const rows = [row({ placement: 'category', starts_at: '2026-06-15T00:00:00.000Z' })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(1);
    const future = [row({ placement: 'category', starts_at: '2026-07-01T00:00:00.000Z' })];
    expect(toPlacementBanners(future, { ...base, placement: 'category' })).toHaveLength(0);
  });

  it('hides an area-targeted banner from another area, and shows an untargeted one', () => {
    const scoped = [row({ placement: 'category', area_id: 'area-a' })];
    expect(toPlacementBanners(scoped, { ...base, placement: 'category', areaId: 'area-b' })).toHaveLength(0);
    expect(toPlacementBanners(scoped, { ...base, placement: 'category', areaId: 'area-a' })).toHaveLength(1);
    const everywhere = [row({ placement: 'category', area_id: null })];
    expect(toPlacementBanners(everywhere, { ...base, placement: 'category', areaId: 'area-b' })).toHaveLength(1);
  });
});

describe('shape handed to the renderer', () => {
  it('skips a banner with no artwork instead of rendering an empty band', () => {
    const rows = [row({ placement: 'category', image_url: null })];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' })).toHaveLength(0);
  });

  it('nulls a destination that is not a real route', () => {
    const rows = [row({ placement: 'category', link_url: 'javascript:alert(1)' })];
    const [banner] = toPlacementBanners(rows, { ...base, placement: 'category' });
    expect(banner?.linkUrl).toBeNull();
  });

  it('carries the countdown only when the operator enabled one', () => {
    const off = [row({ placement: 'category', show_countdown: false, ends_at: '2026-06-20T00:00:00.000Z' })];
    expect(toPlacementBanners(off, { ...base, placement: 'category' })[0]?.countdown).toBeNull();

    const on = [row({ placement: 'category', show_countdown: true, ends_at: '2026-06-20T00:00:00.000Z' })];
    const countdown = toPlacementBanners(on, { ...base, placement: 'category' })[0]?.countdown;
    expect(countdown?.days).toBe(4);
  });

  it('orders by sort_order, then by id so the carousel cannot jump', () => {
    const rows = [
      row({ id: 'b', placement: 'category', sort_order: 20 }),
      row({ id: 'a', placement: 'category', sort_order: 10 }),
      row({ id: 'c', placement: 'category', sort_order: 10 }),
    ];
    expect(toPlacementBanners(rows, { ...base, placement: 'category' }).map((b) => b.id)).toEqual(['a', 'c', 'b']);
  });

  it('degrades a corrupt layout to the slot default rather than throwing', () => {
    const rows = [row({ placement: 'category', layout: 'not-an-object' })];
    const [banner] = toPlacementBanners(rows, { ...base, placement: 'category' });
    expect(banner?.layout).toBeDefined();
    expect(banner?.layout.focalX).toBe(50);
  });
});

describe('every declared placement reaches a real surface', () => {
  /**
   * The brief's rule: a capability is not delivered because a button exists.
   * An operator can choose any of these slots in the studio, so each one must
   * have a screen that actually renders it. This pins the wiring so a future
   * refactor cannot quietly drop a slot back to "configurable but invisible".
   */
  const SURFACES: Record<string, string> = {
    homepage_hero: 'components/retailer/home-content.tsx',
    homepage_secondary: 'components/retailer/home-content.tsx',
    beauty_zone: 'app/retailer/beauty-zone/page.tsx',
    category: 'app/retailer/catalog/page.tsx',
    brand: 'app/retailer/brands/[id]/page.tsx',
    product: 'app/retailer/catalog/[id]/page.tsx',
    deals: 'components/retailer/home-content.tsx',
    offers: 'app/retailer/schemes/page.tsx',
    app_home: 'lib/mobile/catalog.ts',
    checkout_strip: 'app/retailer/checkout/page.tsx',
  };

  it('renders each placement somewhere, or documents why it is not a web slot', () => {
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const { join } = require('node:path') as typeof import('node:path');
    const root = join(__dirname, '..');
    const missing: string[] = [];

    for (const [placement, file] of Object.entries(SURFACES)) {
      let source = '';
      try {
        source = readFileSync(join(root, file), 'utf8');
      } catch {
        missing.push(`${placement} → ${file} (file absent)`);
        continue;
      }
      if (!source.includes(`'${placement}'`) && !source.includes(`"${placement}"`)) {
        missing.push(`${placement} → ${file} (slot not referenced)`);
      }
    }
    expect(missing).toEqual([]);
  });
});
