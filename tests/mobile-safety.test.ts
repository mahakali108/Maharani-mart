/**
 * Static mobile-safety audit (executed via `vitest`).
 *
 * The app must be mobile-first and overflow-safe at 320–430px with no
 * page-level horizontal scrolling and no zoom. This sandbox has no browser
 * available (Playwright's CDN and distro packages are blocked), so these
 * guards verify the SOURCE-level invariants that make the layout safe, in
 * the same spirit as the existing retailer-ui-redesign source scans:
 *
 *  1. The root viewport locks zoom and enables viewport-fit (safe areas).
 *  2. Global CSS clips page-level horizontal overflow and kills double-tap.
 *  3. Inputs are 16px on phones (no WebView focus-zoom).
 *  4. New premium-upgrade components never hard-code widths beyond the
 *     smallest target viewport (320px).
 *  5. Sheets/dialogs and the compare table scroll INSIDE their containers.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (relative: string) => readFileSync(join(ROOT, relative), 'utf8');

const NEW_COMPONENTS = [
  'components/retailer/address-form.tsx',
  'components/retailer/address-edit-toggle.tsx',
  'components/retailer/checkout-address-context.tsx',
  'components/retailer/checkout-address-selector.tsx',
  'components/retailer/cart-save-controls.tsx',
  'components/retailer/saved-cart-list.tsx',
  'components/retailer/profile-edit-forms.tsx',
  'components/retailer/security-forms.tsx',
  'components/retailer/notification-prefs-form.tsx',
  'components/retailer/product-feedback.tsx',
  'components/retailer/bulk-order-panel.tsx',
  'components/retailer/catalog-grid.tsx',
  'components/retailer/quantity-sheet.tsx',
];

const NEW_PAGES = [
  'app/retailer/account/edit/page.tsx',
  'app/retailer/account/security/page.tsx',
  'app/retailer/account/addresses/page.tsx',
  'app/retailer/account/notification-preferences/page.tsx',
  'app/retailer/account/loading.tsx',
  'app/retailer/cart/saved/page.tsx',
  'app/retailer/reports/page.tsx',
  'app/retailer/categories/[id]/page.tsx',
  'app/retailer/brands/[id]/page.tsx',
  'app/retailer/coupons/page.tsx',
  'app/retailer/coupons/loading.tsx',
  'components/retailer/coupon-card.tsx',
  'components/retailer/coupon-apply-form.tsx',
  'components/retailer/coupon-page-skeleton.tsx',
];

/** Arbitrary Tailwind width values in px/rem that exceed a 320px phone. */
const WIDTH_TOKEN = /(?:w|min-w|max-w)-\[([0-9.]+)(px|rem)\]/g;

function violationsFor(source: string): string[] {
  const violations: string[] = [];
  for (const match of source.matchAll(WIDTH_TOKEN)) {
    const value = Number(match[1]);
    const unit = match[2];
    const px = unit === 'rem' ? value * 16 : value;
    // Anything wider than a 320px viewport (minus page padding) would push
    // the page sideways unless it sits in a contained scroll area.
    if (px > 300) violations.push(match[0]);
  }
  return violations;
}

describe('mobile safety of the premium upgrade surface', () => {
  it('root viewport preserves safe-area without disabling browser zoom', () => {
    const layout = read('app/layout.tsx');
    expect(layout).not.toContain('maximumScale: 1');
    expect(layout).not.toContain('userScalable: false');
    expect(layout).toContain("viewportFit: 'cover'");
    expect(layout).toContain('initialScale: 1');
  });

  it('global CSS clips page-level horizontal overflow and double-tap zoom', () => {
    const css = read('app/globals.css');
    expect(css).toContain('touch-action: manipulation');
    expect(css).toMatch(/overflow-x:\s*(hidden|clip)/);
    expect(css).toMatch(/font-size: 16px/); // no WebView focus-zoom on phones
    expect(css).toContain('safe-area-inset'); // components pad with insets
  });

  it('every new component/page stays inside the 320px viewport without overflow widths', () => {
    // Nothing in this set needs a contained-scroll exception any more: the
    // comparison table (the only entry that ever had one) was removed.
    const CONTAINED_SCROLL_ALLOWLIST = new Map<string, Set<string>>();
    for (const file of [...NEW_COMPONENTS, ...NEW_PAGES]) {
      const allow = CONTAINED_SCROLL_ALLOWLIST.get(file) ?? new Set<string>();
      const violations = violationsFor(read(file)).filter((token) => !allow.has(token));
      expect(violations, `${file} hard-codes oversized widths: ${violations.join(', ')}`).toEqual([]);
    }
  });

  it('dialogs and the quantity sheet never exceed the viewport; they scroll within', () => {
    const feedback = read('components/retailer/product-feedback.tsx');
    expect(feedback).toMatch(/max-h-\[85dvh\]/);
    expect(feedback).toContain('overflow-y-auto');
    expect(feedback).toContain('w-full max-w-md');

    // The quantity sheet replaced the comparison sheet as the modal that has to
    // fit a phone: it caps its height, scrolls its body and pads the safe area.
    const sheet = read('components/retailer/quantity-sheet.tsx');
    expect(sheet).toMatch(/max-h-\[92vh\]/);
    expect(sheet).toContain('overflow-y-auto');
    expect(sheet).toContain('safe-area-inset-bottom');
    expect(sheet).toContain('w-full');

    const bulk = read('components/retailer/bulk-order-panel.tsx');
    expect(bulk).not.toMatch(/overflow-x-auto/);
  });

  it('no storefront surface reserves space for a comparison tray any more', () => {
    // Compare was removed app-wide; the fixed strip it used to occupy must not
    // come back as dead padding either. A removed feature should give the space
    // back, not leave a reserved band.
    const grid = read('components/retailer/catalog-grid.tsx');
    expect(grid).not.toMatch(/compare/i);
    expect(grid).not.toContain('bottom-[calc(4.75rem+env(safe-area-inset-bottom))]');
  });

  it('the Android app is native Compose, not a WebView wrapper (wrapper retired)', () => {
    // The Capacitor remote-URL wrapper was retired: the Android deliverable is
    // the native Kotlin/Compose project under android/, so no WebView shell may
    // come back. These files are the ones that made up the wrapper.
    for (const retired of [
      'capacitor.config.ts',
      'www/index.html',
      'www/offline.html',
      'scripts/android-postsync.mjs',
      'scripts/android-resource-validation.mjs',
    ]) {
      expect(existsSync(join(ROOT, retired)), `${retired} must stay retired`).toBe(false);
    }

    const gradle = read('android/app/build.gradle.kts');
    expect(gradle).toContain('applicationId = "com.maharanitraders.app"');
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).not.toMatch(/android\.webkit|WebView|loadUrl\(/);
  });
});
