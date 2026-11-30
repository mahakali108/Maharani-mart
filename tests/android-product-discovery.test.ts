/**
 * Product-detail discovery rails: the data rules, held still.
 *
 * WHY A STATIC TEST AND NOT ONLY THE RENDER TESTS
 * The Kotlin tests prove the rails render, sit in the right place and report the
 * right product id. They cannot prove the rails are fed by the catalogue rather
 * than by a nice-looking fixture: a `listOf(CatalogProduct(...))` inside the
 * ViewModel would pass every one of them and would ship fake prices to real
 * retailers. This file reads the sources and refuses the specific shortcuts the
 * brief forbids — invented products, invented prices, invented view history and a
 * second pricing surface beside the catalogue's own card.
 *
 * It is deliberately anchored on real API calls (`repository.loadProducts`,
 * `onOpenProduct(product.id)`) rather than on prose, because a comment that
 * mentions a rule is not the rule being followed.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const read = (relativePath: string) => readFileSync(join(ROOT, relativePath), 'utf8');

const VM = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ProductDetailViewModel.kt';
const RAILS = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/ProductDiscovery.kt';
const SCREEN = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/ProductDetailScreen.kt';
const SHELL = 'android/app/src/main/kotlin/com/maharanitraders/app/navigation/AuthenticatedShell.kt';
const MAPPER = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/CatalogMapper.kt';

describe('product-detail discovery rails', () => {
  const vm = read(VM);
  const rails = read(RAILS);
  const screen = read(SCREEN);

  it('asks the real catalogue endpoint for every rail, three concurrent reads', () => {
    // Three list reads off `repository.loadProducts`; no other source is allowed
    // to feed these rails.
    expect(vm.match(/repository\.loadProducts\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    // The three reads are launched before any of them is awaited, so they overlap.
    const firstAwait = vm.indexOf('await()');
    const lastLaunch = vm.lastIndexOf('async {');
    expect(lastLaunch).toBeGreaterThan(-1);
    expect(firstAwait).toBeGreaterThan(lastLaunch);
  });

  it('derives each rail from the opened product, never from a literal list', () => {
    // The queries must be built from the product the server returned.
    expect(vm).toContain('detail.categoryId');
    expect(vm).toContain('detail.brandId');
    // No product is constructed in the ViewModel: a fabricated row would carry a
    // fabricated price.
    expect(vm).not.toMatch(/CatalogProduct\s*\(/);
    // And no rail is filled with a literal list of ids.
    expect(vm).not.toMatch(/similar\s*=\s*listOf\(/);
    expect(vm).not.toMatch(/fromBrand\s*=\s*listOf\(/);
  });

  it('matches the brief on which lists are requested', () => {
    // Similar products: same category. More from this brand: same brand.
    expect(vm).toMatch(/CatalogQuery\(categoryId = /);
    expect(vm).toMatch(/CatalogQuery\(brandId = /);
    // "You may also like" is a second, server-ordered view of the same aisle —
    // the only relevance signal the dataset actually supports.
    expect(vm).toContain('CatalogSort.DISCOUNT');
  });

  it('excludes the opened product from its own rails, including recent history', () => {
    expect(vm).toMatch(/mutableSetOf\(detail\.id\)/);
    expect(vm).toMatch(/filter \{\s*it\.id != detail\.id\s*\}/);
  });

  it('loads the rails once per product instead of on every refresh', () => {
    expect(vm).toMatch(/if \(current\.loaded\) return/);
  });

  it('sits directly below the gallery and above the purchase information', () => {
    // Source order is the layout order here: both blocks are children of the same
    // Column, so a rail placed after the details block would be a real regression.
    const gallery = screen.indexOf('ProductGallery(');
    const discovery = screen.indexOf('ProductDiscoveryRails(');
    const details = screen.indexOf('testTag(ProductDetailTags.DETAILS)');
    expect(gallery).toBeGreaterThan(-1);
    expect(discovery).toBeGreaterThan(gallery);
    expect(details).toBeGreaterThan(discovery);
  });

  it('reuses the catalogue card instead of a second pricing surface', () => {
    expect(rails).toContain('ProductCard(');
    // No price is computed or formatted in this file: the card already owns both.
    expect(rails).not.toMatch(/Paise\s*=/);
    expect(rails).not.toMatch(/formatPaise|formatMoney|toString\(\)\s*\.\s*let/);
  });

  it('gives a recently viewed card no price it cannot prove', () => {
    // The local history stores no price, so the card must not print one; it opens
    // the product for the live figure instead.
    expect(rails).toContain("Open for today's price");
    expect(rails).not.toMatch(/PriceBlock\(/);
  });

  it('taps through to the recommendation’s own product id, not the open one', () => {
    expect(rails).toMatch(/onClick = \{ onOpenProduct\(product\.id\) \}/);
    // The shell pushes a NEW destination so the recommendation gets its own
    // ViewModel — this is what keeps pack/quantity state from being shared.
    const shell = read(SHELL);
    expect(shell).toMatch(/onOpenProduct = \{ recommendedId ->\s*\n\s*navController\.navigate\(MaharaniRoutes\.productDetail\(recommendedId\)\)/);
  });

  it('hides every empty rail rather than drawing a header', () => {
    // Two guards: the container bails out entirely, and each rail returns before
    // its SectionHeader when it has no rows.
    expect(rails).toMatch(/if \(discovery\.isEmpty && !discovery\.loading/);
    expect(rails).toMatch(/if \(products\.isEmpty\(\)\) return/);
    expect(rails).toMatch(/if \(products\.isEmpty\(\)\) return\n\n  Column\(/);
  });

  it('carries the brand id the server already sends, so the brand rail is possible', () => {
    expect(read(MAPPER)).toContain('brandId = dto.brandId.orNullIfBlank()');
  });
});
