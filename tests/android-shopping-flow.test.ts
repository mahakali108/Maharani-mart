/**
 * The shopping-flow rules the brief calls non-negotiable, held in source.
 *
 * WHY STATIC CHECKS ON TOP OF THE RENDER TESTS
 * The Kotlin tests prove the sheet works and the card prints a price. They cannot
 * prove there is no *other* card somewhere that adds to the cart in one tap, or
 * that a future edit does not re-introduce the ellipsis that turned a price into
 * "₹1,494 / c…". Those are properties of the whole tree, so they are checked over
 * the whole tree.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const ANDROID = join(ROOT, 'android');
const SKIP = new Set(['build', '.gradle', '.kotlin', '.idea', 'wrapper']);

function kotlinSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) kotlinSources(path, out);
    else if (entry.endsWith('.kt')) out.push(path);
  }
  return out;
}

const PRODUCTION = kotlinSources(ANDROID)
  .filter((f) => !f.includes('/src/test/') && !f.includes('/src/androidTest/'))
  .map((f) => ({ path: f.slice(ROOT.length + 1), text: readFileSync(f, 'utf8') }));

const read = (relativePath: string) => readFileSync(join(ROOT, relativePath), 'utf8');

const SHELL = 'android/app/src/main/kotlin/com/maharanitraders/app/navigation/AuthenticatedShell.kt';
const CARD = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/components/ProductCard.kt';
const GRID = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/components/ProductGrid.kt';
const PRICE = 'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/PriceBlock.kt';
const HOME = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/RetailerHomeScreen.kt';
const FAVORITES = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/FavoritesScreen.kt';

describe('chrome and price facts stay observable', () => {
  it('attaches the discount tag it declares, and restores the header at the top', () => {
    // A tag constant that nothing passes to a modifier is invisible to UI tests
    // and to accessibility tooling: the discount label must carry it.
    expect(read(PRICE)).toContain('Modifier.testTag(PRICE_BLOCK_DISCOUNT_TAG)');

    // Unconsumed upward scroll = the list is at its top; the full header returns
    // even if the drag itself was shorter than the expansion threshold.
    expect(read(SHELL)).toMatch(/override fun onPostScroll\([\s\S]{0,400}headerState\.atTop\(\)/);
  });
});

describe('no screen shows machine text to a shopkeeper', () => {
  it('never prints the parenthesised plural', () => {
    // Comment lines are excluded: the doc that explains why "item(s)" is banned
    // has to be able to say the word, or the rule cannot be explained at all.
    const isCode = (line: string) => {
      const trimmed = line.trim();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*');
    };
    const offenders = PRODUCTION
      .filter((file) => file.text.split('\n').some((line) => isCode(line) && line.includes('item(s)')))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it('never prints a raw ISO timestamp', () => {
    // The API sends `2026-10-08T10:00:00Z`; a shop reads "8 Oct 2026, 10:00 UTC".
    const offenders = PRODUCTION
      .filter((file) => /\$\{[a-zA-Z.]*(placedAt|updatedAt|createdAt|deliveredAt)\}/.test(file.text))
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});

describe('a pack fact is never ellipsised, and a total is never called a case price', () => {
  const CARD = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/components/ProductCard.kt';
  const CHIP = 'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/StockBadge.kt';
  const PRICE = 'android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/PriceBlock.kt';

  it('lets the pack chips flow and wrap instead of squeezing into one row', () => {
    // The rendered 360dp card read "1 kg po…" and "12 pcs/…": the two facts shared
    // one Row with weight(1f, fill = false) and each chip ellipsised.
    expect(read(CARD)).toContain('FlowRow(');
    expect(read(CARD)).not.toMatch(/FactChip\([\s\S]{0,200}weight\(/);
    const chip = read(CHIP);
    expect(chip).not.toMatch(/style = MaterialTheme\.typography\.labelMedium,\s*maxLines = 1/);
  });

  it('states a case total with its size, never "per case"', () => {
    const priceBlock = read(PRICE);
    expect(priceBlock).toContain('for $caseSize pcs');
    expect(priceBlock).not.toContain('/ case of');
  });

  it('prints the cart rate per ONE of the unit', () => {
    const cart = read('android/feature/orders/src/main/kotlin/com/maharanitraders/feature/orders/ui/CartScreen.kt');
    expect(cart).toContain('unitWord(line.quantityUnit)');
    expect(cart).toContain('private fun unitWord(unit: String): String');
  });
});

describe('the cart states facts, not opinions', () => {
  const CART = 'android/feature/orders/src/main/kotlin/com/maharanitraders/feature/orders/ui/CartScreen.kt';

  it('prints the rate with the unit the server counted in', () => {
    const cart = read(CART);
    // A hardcoded "piece" is wrong for a case-counted pack and quietly misstates
    // the rate, so the row must use the payload's own unit.
    expect(cart).toContain('${line.quantityUnit}');
    expect(cart).not.toContain(' / piece"');
  });

  it('states the case size but never prices a case the server did not quote', () => {
    const cart = read(CART);
    expect(cart).toContain('Case of $perCase ${line.quantityUnit}');
    // No multiplication into a case figure: the cart payload has no case price.
    expect(cart).not.toMatch(/unitsPerCase[\s\S]{0,120}\*\s*line\.unitPricePaise/);
  });
});

describe('quantity selection before the cart', () => {
  it('the shared grid cannot add without a quantity', () => {
    const grid = read(GRID);
    // The direct-add parameter is gone: the only route a card has to the cart is
    // the selector callback.
    expect(grid).not.toContain('onQuickAddToCart');
    expect(grid).toContain('onSelectQuantity');
    // And the card it builds is handed the selector, never an add lambda.
    expect(grid).not.toMatch(/onAddToCart\s*=/);
  });

  it('every surface that shows cards passes a quantity selector', () => {
    for (const path of [HOME, FAVORITES]) {
      const source = read(path);
      expect(source, path).toContain('QuantitySelectorSheet(');
      expect(source, path).toContain('onSelectQuantity');
    }
    // The catalogue's own pane uses the same sheet (it always has).
    expect(read('android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/CatalogScreen.kt'))
      .toContain('QuantitySelectorSheet(');
  });

  it('no production composable calls a one-tap add on a card', () => {
    // The only place `onAddToCart` may still appear on a ProductCard call is the
    // card's own definition and the detail screen's sticky bar, which is a
    // different component with its own MOQ-aware flow.
    const offenders = PRODUCTION
      .filter((f) => !f.path.endsWith('ProductCard.kt'))
      .filter((f) => /ProductCard\([\s\S]{0,600}?onAddToCart\s*=/.test(f.text))
      .map((f) => f.path);
    expect(offenders).toEqual([]);
  });
});

describe('product-card money', () => {
  const price = read(PRICE);
  const card = read(CARD);

  it('never ellipsises the selling price', () => {
    // The exact regression: a Row that squeezed the price and answered with an
    // ellipsis. The block lays its figures out in a FlowRow so they wrap instead.
    expect(price).toContain('FlowRow(');
    // Slice the SELLING-PRICE Text specifically — not "everything before some
    // tag", which is how a guard ends up asserting on an empty string.
    const body = price.slice(price.indexOf('fun PriceBlock('));
    const selling = body.slice(
      body.indexOf('MoneyFormat.formatPaiseShort(unitPricePaise)'),
      body.indexOf('text = "/pc"'),
    );
    expect(selling.length).toBeGreaterThan(80);
    expect(selling).toContain('softWrap = false');
    expect(selling).not.toContain('TextOverflow.Ellipsis');
    expect(selling).not.toContain('weight(1f');
  });

  it('lets the case price keep its figure and its case size', () => {
    // Two lines and a wrap, not "₹1,494 / c…".
    // The LAST mention is the composable's usage; the first is the constant.
    const usage = price.lastIndexOf('PRICE_BLOCK_CASE_TAG');
    const caseLine = price.slice(usage - 700, usage);
    expect(caseLine).toContain('maxLines = 2');
    expect(caseLine).not.toContain('TextOverflow.Ellipsis');
  });

  it('prints the lowest slab only with its quantity condition', () => {
    // One string, two facts — the price and the minimum that unlocks it.
    const facts = read('android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/PriceFacts.kt');
    expect(facts).toContain('"Lowest ${MoneyFormat.formatPaiseShort(lowest.unitPricePaise)}/pc at "');
    expect(facts).toContain('${lowest.minQuantity}+ pcs');
  });

  it('computes the discount from the server MRP and the shown price, and nothing else', () => {
    const facts = read('android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/PriceFacts.kt');
    // ((MRP − selling) / MRP) × 100 with integer maths and half-up rounding.
    expect(facts).toContain('val percent = ((difference * 200) + mrpPaise) / (mrpPaise * 2)');
    // No MRP, no badge; a rise is not an offer.
    expect(facts).toContain('if (mrpPaise <= sellingPricePaise) return null');
    // The card asks only for a discount computed from its own two server figures.
    expect(card).toContain('discountLabel(pack.mrpPaise, pack.unitPricePaise)');
    expect(card).toMatch(/lowestRateLabel\(\s*tiers = pack\.tiers,/);
  });

  it('the discount badge uses the approved accent token, not a literal colour', () => {
    const badge = read('android/core/designsystem/src/main/kotlin/com/maharanitraders/core/designsystem/components/StockBadge.kt');
    const section = badge.slice(badge.indexOf('fun DiscountTag('));
    expect(section).toContain('tokens.accentGold');
    expect(section).not.toMatch(/Color\(0x/);
  });
});

describe('collapsing home header', () => {
  const shell = read(SHELL);

  it('keeps the big header in one branch and the sticky strip in another', () => {
    // The drawer/wordmark/actions row is inside `if (expanded)`; the brand label
    // and search field are outside it.
    const drawer = shell.indexOf('testTag = ShellTags.OPEN_DRAWER');
    const gate = shell.lastIndexOf('if (expanded) {', drawer);
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(drawer);

    const brandLabel = shell.indexOf('ShellTags.GREETING');
    const search = shell.indexOf('HomeScreenTags.SEARCH_FIELD');
    const compactBrand = shell.lastIndexOf('ShellTags.COMPACT_BRAND');
    // The brand label comes AFTER the gated block, so it is never gated by it.
    expect(brandLabel).toBeGreaterThan(drawer);
    expect(compactBrand).toBeGreaterThan(drawer);
    expect(search).toBeGreaterThan(drawer);
  });

  it('collapses on real scrolling only, and expands on the way back', () => {
    const state = shell.slice(shell.indexOf('class HeaderCollapseState'), shell.indexOf('@Composable\nprivate fun RoutedShell'));
    // Compose reports drag distance (finger space): negative is a finger moving
    // up, which scrolls the list forwards — that is the collapse.
    expect(state).toContain('if (deltaY < 0f)');
    expect(state).toContain('if (!compact && accumulated > collapseAfterPx) compact = true');
    // Scrolling up restores it immediately — no threshold to fight.
    expect(state).toMatch(/if \(accumulated <= 0f\) \{[\s\S]{0,120}compact = false/);
    // A restored position or "back to top" is not the shopper reading.
    expect(shell).toContain('if (source == NestedScrollSource.UserInput)');
  });

  it('restores the full header when the destination changes or the top is reached', () => {
    expect(shell).toContain('LaunchedEffect(currentRoute) { headerState.reset() }');
    expect(shell).toContain('fun atTop()');
  });
});

/**
 * The catalogue's collapsing header and the quantity sheet's direct entry.
 *
 * Both are interaction contracts rather than styles, so the Kotlin render tests
 * prove them by driving the UI. These guards hold the *structure* that makes those
 * tests possible — and that a later refactor can silently undo: a header that only
 * scrolls if it is drawn by the scrolling screen, a control strip that only stays
 * put if it is outside the scroller, and a quantity that can only be typed into if
 * the number is an input.
 */
describe('catalogue chrome and direct quantity entry', () => {
  const CATALOG = 'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/CatalogScreen.kt';
  const SHEET =
    'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/components/QuantitySelectorSheet.kt';
  const catalog = read(CATALOG);
  const sheet = read(SHEET);

  it('draws the catalogue brand header in the catalogue, not in the fixed app bar', () => {
    // A Scaffold top bar cannot scroll, so the catalogue owns its own header and
    // the shell renders nothing above it on those routes.
    expect(catalog).toContain('private fun CatalogBrandHeader(');
    expect(catalog).toContain('CatalogHeaderTags.BRAND_TITLE');
    const shellText = read(SHELL);
    expect(shellText).toContain('catalogRoute -> Unit');
    // The catalogue must take the status-bar inset itself once the shell stops
    // padding it, or the gradient starts below a bare strip.
    expect(catalog).toContain('windowInsetsPadding(');
    expect(catalog).toContain('WindowInsets.statusBars.only');
  });

  it('keeps the pane switch and the search field outside the scroller', () => {
    // In `CatalogContent` the brand header, then the control strip, then the pane
    // switcher: the strip is a fixed sibling of the panes, never an item inside
    // them, which is what makes it stay put while the grid moves.
    const start = catalog.indexOf('fun CatalogContent(');
    const body = catalog.slice(start, start + 6000);
    const brand = body.indexOf('CatalogBrandHeader(');
    const strip = body.indexOf('CatalogHeader(');
    const panes = body.indexOf('when (state.tab) {');
    expect(brand).toBeGreaterThan(-1);
    expect(strip).toBeGreaterThan(brand);
    expect(panes).toBeGreaterThan(strip);
    // The strip carries the identity the tests look for, and holds the field.
    expect(catalog).toContain('.testTag(CatalogHeaderTags.STICKY)');
    const headerStart = catalog.indexOf('private fun CatalogHeader(');
    const header = catalog.slice(headerStart, headerStart + 6000);
    expect(header).toContain('CatalogScreenTags.SEARCH_FIELD');
  });

  it('collapses the brand header only through the shared scroll state', () => {
    // One state machine serves both headers, so the two cannot disagree about
    // what a scroll means.
    const shellText = read(SHELL);
    expect(shellText).toContain('compact = headerState.compact');
    expect(shellText).toContain('brandCompact = catalogChrome.compact');
    expect(catalog).toContain('compact: Boolean');
    expect(catalog).toContain('AnimatedVisibility(');
  });

  it('makes the quantity a number the shopper types into', () => {
    expect(sheet).toContain('OutlinedTextField(');
    expect(sheet).toContain('KeyboardType.Number');
    expect(sheet).toContain('QuantitySelectorTags.FIELD');
    // The field drives the same state the stepper and the confirm use.
    expect(sheet).toMatch(/quantityText\s*=\s*digits/);
    expect(sheet).toContain('CartQuantityRules.validationMessage(pack, quantity)');
  });

  it('states what the chosen quantity costs, from the server slab', () => {
    expect(sheet).toContain('QuantitySelectorTags.TOTAL');
    expect(sheet).toContain('QuantitySelectorTags.SLAB_NOTE');
    // The rate is the row the quantity covers — never a local ladder.
    expect(sheet).toMatch(/val activeRow = offerRows\.firstOrNull \{ it\.covers\(quantity\) \}/);
    expect(sheet).toMatch(/val lineTotalPaise = activeRatePaise\?\.let \{ it \* quantity\.toLong\(\) \}/);
  });

  it('still refuses to add below the MOQ or with an empty field', () => {
    expect(sheet).toContain('enabled = orderable && !submitting');
    expect(sheet).toMatch(/quantity = if \(parsed == null\) 0 else/);
  });
});

/**
 * Product details must ask, not assume.
 *
 * The detail screen was the last place a shopper could not choose a quantity: its
 * bar sent `pack.moq` the instant it was tapped. These guards keep the sheet in
 * that path, and keep the sheet fed with the SERVER's pack facts rather than a
 * default.
 */
describe('product details quantity parity', () => {
  const DETAIL =
    'android/feature/catalog/src/main/kotlin/com/maharanitraders/feature/catalog/ui/ProductDetailScreen.kt';
  const detail = read(DETAIL);

  it('opens the shared sheet instead of adding the MOQ', () => {
    expect(detail).toContain('QuantitySelectorSheet(');
    // The old one-tap add is gone from both the bar and the buy-now path.
    expect(detail).not.toContain('onAddToCart(pack.packId, pack.moq)');
    expect(detail).not.toMatch(/buy\(pack\.packId, pack\.moq\)/);
    // The bar asks; it does not send.
    expect(detail).toMatch(/onAddToCart = \{ quantityRequest = QuantityRequest\(pack, buyNow = false\) \}/);
  });

  it('adds only the quantity the shopper confirmed', () => {
    expect(detail).toContain('onConfirm = { packId, quantity ->');
    expect(detail).toContain('onAddToCart(packId, quantity)');
  });

  it('feeds the sheet this pack\'s own rules and prices', () => {
    // Every figure is copied from the server's pack detail; nothing is defaulted.
    for (const field of ['moq = pack.moq', 'tiers = pack.tiers', 'mrpPaise = pack.mrpPaise', 'availability = pack.availability', 'unitsPerCase = pack.unitsPerCase']) {
      expect(detail).toContain(field);
    }
  });
});
