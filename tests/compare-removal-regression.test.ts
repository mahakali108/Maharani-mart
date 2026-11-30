import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Compare was removed from both platforms. This is the guard that keeps it out.
 *
 * A grep for the word alone is useless — `compareTo`, `localeCompare`,
 * `compareAndSet` and the phrase "compare prices" are ordinary code and ordinary
 * copy. So the check is on the SHAPE of the feature:
 *
 *   - a route or component that exists to compare products;
 *   - a link/href that sends a shopper to one;
 *   - a cart/compare store or context;
 *   - a Kotlin screen, view model or nav destination for it.
 *
 * If any of those comes back, this test fails and says which file.
 */

const ROOT = join(__dirname, '..');

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next' || entry === 'build' || entry === '.git') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const sourceFiles = ['app', 'components', 'lib', 'android']
  .flatMap((dir) => walk(join(ROOT, dir)))
  .filter((file) => /\.(tsx?|kt)$/.test(file));

describe('compare is gone from the web app', () => {
  it('has no compare route, page or component', () => {
    const offenders = sourceFiles.filter((file) => /(^|[/\\])(compare|product-compare|compare-grid|compare-bar|compare-drawer)[^/\\]*\.(tsx?|kt)$/i.test(file));
    expect(offenders).toEqual([]);
  });

  it('has no link that navigates to a compare page', () => {
    const offenders = sourceFiles.filter((file) => /href=["'{`][^"'`]*\/compare\b/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('has no compare basket, store or context', () => {
    const pattern = /\b(useCompare|CompareProvider|compareStore|compareBasket|addToCompare|toggleCompare|removeFromCompare)\b/;
    const offenders = sourceFiles.filter((file) => pattern.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('has no compare button or aria label a shopper could reach', () => {
    const pattern = /(aria-label=["'][^"']*compare|>\s*Compare\s*<)/i;
    const offenders = sourceFiles.filter((file) => pattern.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('compare is gone from the Android app', () => {
  it('has no compare screen, view model or nav destination', () => {
    const pattern = /\b(CompareScreen|CompareViewModel|CompareOverlay|ProductCompare|compareDestination|navigation\.compare)\b/;
    const offenders = sourceFiles.filter((file) => file.endsWith('.kt') && pattern.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('has no compare route in the navigation graph', () => {
    const pattern = /route\s*=\s*"[^"]*compare/i;
    const offenders = sourceFiles.filter((file) => file.endsWith('.kt') && pattern.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
