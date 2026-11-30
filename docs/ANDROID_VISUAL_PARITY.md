# Android visual parity — Maha Bazar premium redesign

Scope: the **native Kotlin + Jetpack Compose** app in `android/`. Not the PWA.

Status of this document: it records what changed in this pass, what was already
in place before it, and what is still not done. Every "done" below points at a
file that exists. Nothing here is a claim of device acceptance.

---

## 1. What this pass actually changed

The app had already been through a redesign phase (`docs/NATIVE_UI_REDESIGN.md`),
so most of the requested sections — hero carousel, Beauty Zone, quick actions,
Coins, circular categories, brand rail, deals, product rails — were already
implemented. The gap was the **chrome**: the surfaces that make an app read as a
premium product rather than a stock Material app. Four things were wrong, and all
four were structural, not cosmetic:

| # | Before | After | Why it mattered |
|---|---|---|---|
| 1 | The brand magenta was a literal `Color(0xFFE6008D)` in **7 places** — the theme file and six screens. | One generated token: `magenta.500` in `design/tokens.json` → `MaharaniPalette.Magenta500` + `--color-brand-magenta`. Zero literals outside the generated palette. | Seven copies drift. The web `--color-brand-magenta` and the app could hold different pinks and no test would notice. |
| 2 | The home header was a **flat two-stop `verticalGradient` on a square `Surface`**. | The three-stop identity ramp (magenta → royal purple → deep purple) on a **rounded, elevated** header carrying the wordmark and tagline, with translucent icon discs. | The square coloured rectangle on top is exactly what made the redesigned screens still look stock. |
| 3 | The bottom bar was **M3 `NavigationBar`** with a tonal indicator. | `MahaBazarBottomBar`: a lifted, rounded bar with the identity gradient on the selected tab and equal-width tabs. | The bar is on screen on every tab; a stock bar keeps the whole app looking stock. |
| 4 | The wordmark was a hardcoded `"Maharani Traders"` string in the header. | `MahaBazarWordmark` reading `MaharaniText.current.shortName` / `.tagline`. | The Hindi locale now reads `महा बाज़ार` / `स्मार्ट खरीदारी। बेहतर ज़िंदगी।` without a second composable. |
| 5 | Header type sat on `#E6008D` at **4.42:1** (white) and ~**3.25:1** (86% white). | The header gradient starts at the approved `magenta.600` `#C40078` — **5.80:1** and **4.50:1** — and the muted header colour moved from 0.88 to 0.92 alpha. | The 16sp wordmark is not "large text", so 4.42:1 fails AA. The difference is invisible; passing or failing AA is not. |

Files:

- `design/tokens.json` — new `magenta` family (11 stops, mirroring the approved
  `berry` ramp in `design/marketing-tokens.json`) and the `brand.magenta` alias.
  Registry is now **128 palette values / 13 families / 40 aliases**, and the
  generated web CSS + Compose palette are in sync (contract test).
- `android/core/designsystem/theme/ExtraColors.kt` — `appBarStart` and
  `brandMagenta` now read the token.
- `android/core/designsystem/components/MahaBazarChrome.kt` — **new**: the
  identity gradients, `MahaBazarWordmark`, `HeaderIconButton`, `MahaBazarBottomBar`,
  `MahaBazarBottomBarItem`.
- `android/app/.../navigation/AuthenticatedShell.kt` — header and bottom bar
  rewired; every test tag and every `Role.Tab` semantic preserved.
- Six screens de-hardcoded: `BrandSplash`, `WelcomeScreen`, `LoginScreen`,
  `BeautyZoneScreen`, `RetailerHomeScreen`, `ExtraColors`.

Business logic untouched: no Supabase query, DTO, mapper, price, MOQ, cart,
checkout, permission or navigation route changed. This pass edits colour sources
and chrome only.

---

## 2. Screen-by-screen status

**Verified by a rendered test** = a Robolectric test composes, measures and lays
the screen out on the JVM. **Restyled** = shares the chrome/token changes above.
**Unchanged** = deliberately not touched in this pass.

| Screen | New header/chrome | Status |
|---|---|---|
| Home | Yes | **Rendered + restyled.** `RetailerRenderedLayoutTest` (360/393/412dp), `VisualParityScreenshotTest` |
| Bottom navigation (all tabs) | Yes | **Rendered + restyled.** Every tab selected and asserted in `RetailerRenderedLayoutTest` |
| Login | Gradient present, tokenised | **Rendered** (`LoginScreen`; magenta now the token) |
| Registration | No | Unchanged this pass |
| Category listing | No | **Rendered** (`CatalogContent`, 3 widths) |
| Product listing | No | **Rendered** (`CatalogContent`, 3 widths) |
| Product detail | No | **Rendered + discovery rails.** `ProductDiscoveryRenderTest` (placement, 360/393/412dp, tap targets), `ProductDiscoveryTest` (10 tests) |
| Quantity selection sheet | No | **Rendered** (existing sheet tests) |
| Cart | No | **Rendered** (existing cart tests) |
| Checkout | No | **Planned** — no rendered test in this pass |
| Order history | No | **Rendered** (`OrderHistoryContent`) |
| Retailer dashboard | No | **Planned** — not touched |
| Brand directory / brand details | No | **Rendered** (`CatalogTab.BRANDS`) |
| Beauty Zone | Tokenised gradient only | **Rendered** |

### Still on the old design

- **Checkout** and the **retailer dashboard** have no chrome of their own beyond
  the shared app bar; their bodies are unchanged in this pass.
- Registration, Forgot-password and Password-reset screens were not touched.
- The home **hero carousel, Beauty Zone spotlight, quick-action grid, Coins tile**
  and **product cards** already existed and were not re-skinned; they inherit the
  token change but were not otherwise redesigned.

### Product detail: the discovery rails (this pass)

Four rails now sit **directly under the gallery and above the title, price, slab
ladder and specifications** — the Flipkart order, where "what else is like this"
is reachable before the purchase detail rather than after it.

| Rail | Where the rows come from |
|---|---|
| Similar products | `GET /products?categoryId=<this product's category>` (server ranking) |
| More from this brand | `GET /products?brandId=<this product's brand>` |
| You may also like | `GET /products?categoryId=<same>&sort=discount` — a second server ordering of the same aisle |
| Recently viewed | `LocalHistoryStore` (device-local ids and display strings only — no price is stored) |

Rules that are enforced rather than intended:

- **Real data only.** Every catalogue rail is a `repository.loadProducts(...)`
  call. There is no literal product, price, discount or image anywhere in the
  rail code; `tests/android-product-discovery.test.ts` fails if one appears.
- **The opened product never recommends itself**, and a row already shown in an
  earlier rail is not repeated further down the page.
- **The brand rail is possible because `brandId` now survives the mapper.** The
  server had always sent it (`ProductDetailDto.brandId`); `CatalogMapper.detail()`
  dropped it, so the app could name a brand but not ask for its other products.
- **Three concurrent reads, once per opened product.** Re-entering the screen or
  refreshing the product does not re-issue them (`discovery.loaded` guard).
- **Empty rails draw nothing** — no header, no placeholder card. A failure is
  stated once in small type and never blocks the product or the sticky bar.
- **"View all" is only offered where the catalogue request can reproduce the
  rail**, so the full list is that rail continued. The discount-ordered rail has
  no action, because `CatalogRequest` cannot carry that ordering.
- **A tap pushes a new detail destination**, giving the recommendation its own
  ViewModel and back-stack entry: its pack, quantity and price state cannot mix
  with the product it was recommended from, and Back returns to that product.

Recently-viewed cards deliberately show **no price**: the local history keeps
identity only, so a card that printed one would be quoting money the server has
not confirmed. They read "Open for today's price" and open the product.

---

## 3. Evidence

### Rendered screenshots

`VisualParityScreenshotTest` rasterises the **real** `AuthenticatedShell` at
393×852dp through Robolectric's native graphics path and writes PNGs to
`android/app/build/visual-evidence/`. CI uploads them as the
`android-visual-evidence` artifact on every run.

These are **not device screenshots**. They are the Android graphics stack
rendering the actual composables on the JVM: real layout, real text metrics for
the bundled font, no OEM substitution, no notch, no real insets. They show what
the layout produces; they cannot show touch behaviour or a physical screen.

**How the raster is taken.** Compose's own `captureToImage()` never completes
here: on API 26+ it goes through PixelCopy, whose callback does not land under
this Robolectric/Compose pair, so it waits 2000 ms and throws
`ComposeTimeoutException` — with hardware pixel-copy mode enabled and with the
frame clock paused. The test therefore draws the activity's real decor view into
a software canvas with `View.draw(Canvas)`. Two further traps were found the same
way and are recorded in the test: the home ticker's infinite animation and the
live frame clock both prevent Compose from ever being idle.

A uniform-colour check rejects a blank render, so an empty PNG cannot be filed as
evidence. The test is strict — if rasterisation breaks, the run goes red rather
than shipping an empty folder.

**Result of the last run:** `android-visual-evidence` = **578,318 bytes**,
produced by run
[`46281045708`](https://github.com/mahakali108/Maharani-mart/actions/runs/46281045708)
on commit `b45772f`. It previously held two PNGs (486,308 B) and now carries a
third, captured by `ProductDiscoveryRenderTest`: `03-product-detail-discovery.png`,
the product detail with all four rails. The home PNGs are `01-home-header` and
`02-home-categories-brands`.
The images were **not opened by the agent that produced them** — artifact
downloads fail in that environment — so their content is proved by size, by the
non-uniform-pixel guard, and by the semantics assertions above them. Comparing
them against the approved reference is a human step.

### Tests added or extended

| Check | What it proves |
|---|---|
| `VisualParityScreenshotTest` | The redesigned header and bar compose and lay out; wordmark + tagline + search + bottom bar exist; PNG written |
| `tests/android-visual-parity.test.ts` (17) | No brand magenta literal outside the generated palette; one identity ramp; wordmark/tagline from the string table; the shell uses the new chrome; M3 `NavigationBar` cannot return; tags and `Role.Tab` semantics survive; design-system symbols are imported where used; header contrast ≥ 4.5:1 computed from the tokens; screenshots are produced and uploaded |
| `tests/android-project-integrity.test.ts` | Every new Kotlin import resolves to a declared symbol (this caught two wrong packages during this pass) |
| `ProductDiscoveryTest` (Kotlin, 10) | The three rails ask for the right queries (category / brand / discount); the opened product and cross-rail duplicates are excluded; no brand rail without a brand id; rails load once; a failed rail leaves the product intact; the brand id survives the mapper |
| `ProductDiscoveryRenderTest` (Kotlin, 12) | Rails lay out **between** the gallery and the details block (asserted geometrically); all four rails render; a tap reports the recommendation's own id; empty and loading states; sticky bar reachable with every rail present; first card fits inside 360 and 412dp windows; the PNG is written and is not blank |
| `tests/android-product-discovery.test.ts` (11) | The rails are fed by `repository.loadProducts`, not by literals; no `CatalogProduct(...)`/price formatting in the rail code; opened-product exclusion; once-only load; placement in source order; a tap goes to `productDetail(recommendedId)`; empty rails return before their header |
| `tests/design-system-contract.test.ts` | 128/13/40 registry counts, every hex present in CSS **and** Compose, 40 aliases, WCAG pairs |

### Not verified

- **No device or emulator run.** Nothing has been installed on hardware.
- Responsiveness is asserted by measuring laid-out nodes at 360/393/412dp, not on
  a physical screen.
- Compose UI tests run on the JVM under Robolectric; they are not
  `androidTest` instrumentation tests.

---

## 4. What is still required for acceptance

1. Run the CI job and pull the `android-visual-evidence` artifact.
2. Compare the PNGs against the approved references, screen by screen. No
   "before" images exist: the previous chrome was replaced in this branch, and
   the before state is the diff plus §1 rather than a picture.
3. Install the debug APK on a phone and walk the checklist in
   `docs/FINAL-REPORT-pr145.md` §5.

### Still on the old design, after the discovery work

The product-detail rails are done and tested; the wider brief is **not**. These
screens still carry their pre-redesign bodies and must not be reported as
finished:

- Registration, Forgot password, Password reset (auth is functionally complete,
  visually unstyled beyond the shared tokens).
- Checkout.
- Retailer dashboard (order summary cards, recent orders, shortcuts).
- Brand showcase cards/covers/directory polish.
- Home hero carousel, banner presentation, product-card restyle as a system
  (the cards still render the token palette, unchanged in shape).
4. Sign off on the remaining screens in §2 before calling the redesign complete.

---

## 5. Parts 2–6 of the master brief: what changed, and how each claim is proven

This section was written after the parts below went green in CI. Every claim has
a test or a build behind it; nothing here is a plan.

### 5.1 The collapsing header (Part 2)

| Requirement | Where | Proven by |
|---|---|---|
| Hamburger, wordmark, tagline, notification, cart with live count, profile, `maharani` label and search sit in the gradient header at rest | `RetailerHomeTopBar`, `MahaBazarChrome` | `HeaderCollapseRenderTest` (7), `VisualParityScreenshotTest` |
| Scrolling down leaves **only** the `maharani` label and the search field | `HeaderCollapseState.onScroll` | `HeaderCollapseRenderTest`: after a downward drag the compact strip is displayed and the full header's menu/notification/profile are gone |
| Scrolling back up restores the full header | same | `HeaderCollapseRenderTest`: after a drag back, `shell_open_drawer`, `shell_notifications`, `shell_open_account` are displayed again |
| Reaching the top restores the header even after a fling | `onPostScroll` → `atTop()` | The unconsumed-upward-scroll rule; assertion above plus the guard in `tests/android-shopping-flow.test.ts` |
| The list keeps scrolling under the sticky strip, no overlap | header is an `animateContentSize` child of the shell's `topBar`, not an overlay | `RetailerRenderedLayoutTest` (content bounds vs bar bounds at 360/393/412dp) |

**The sign convention matters and is now documented in the code.** Compose hands
nested scroll a *finger-space* delta — negative when the finger moves up and the
list scrolls forward. The first implementation read it as a scroll offset, so the
bar never collapsed; the rendered test caught it. Do not "fix" the `< 0f` branch
back.

### 5.2 Product cards (Part 3)

- `PriceBlock` lays the money row out as a `FlowRow`: the selling price is
  `maxLines = 1, softWrap = false` and never ellipsised, so `₹1,494 / c…` cannot
  come back; the unit, the struck MRP, the badge and the lowest-rate line wrap
  instead. The case line wraps to two lines.
- The lowest rate is printed **with the quantity that unlocks it**
  (`24+ pcs: ₹105/pc`). `PriceFactsTest` (14 JUnit tests) holds the rules: a rate
  is only "lowest" when its slab requires more than the MOQ *and* is strictly
  cheaper than the shown price; a discount is only printed when MRP and selling
  price both exist, is null at or below zero, and is capped at 90%.
- `ProductCardPriceRenderTest` (9) renders the real card at 360dp and asserts the
  complete strings, the struck MRP, the discount badge, the lowest-rate copy, and
  — with `useUnmergedTree` — the tags themselves.

### 5.3 Quantity before cart (Part 4)

One-tap add was removed **at the API level**: `ProductGrid` no longer has an
`onQuickAddToCart` parameter, so no card anywhere can add without a sheet. Home,
Browse Products, the listing, favourites, Beauty Zone, PDP rails, Similar, More
from this Brand and You May Also Like all route through `onSelectQuantity` →
`QuantitySelectorSheet`, whose ADD button sends exactly the quantity on screen
(`confirmedQuantity`). `QuantitySheetRenderTest` (7) covers default = MOQ,
clamping at MOQ, slab recalculation, the stock cap and the disabled-while-submitting
state. `tests/android-shopping-flow.test.ts` (14) holds the tree-wide rule that no
other card reintroduces a direct add.

### 5.4 Chrome across every other screen (Part 1)

The home header was branded; every other screen still sat on M3's flat `primary`
fill — the mixed-Material look the brief calls out. `MahaBazarAppBarSurface` now
paints the identity ramp for **both** non-home app bar branches, with a
transparent container and white content:

- detail screens (product, order, invoice, delivery),
- everything else: cart, checkout, order history, catalogue, brands, account,
  notifications, addresses, saved carts.

`AppBarChromeRenderTest` (2) reads pixels rather than source: the bar must ramp
left to right (magenta end first, deep purple last) and white must clear
**4.5:1** at every sample on it. `tests/android-visual-parity.test.ts` blocks a
return to `containerColor = MaterialTheme.colorScheme.primary`.

### 5.5 Cart and checkout lines (Part 6, partially)

`CartLineFactsRenderTest` (4) renders the real cart and asserts brand, product,
pack, the per-unit rate **with the line's own unit**, MOQ, the step, the case
size, GST and the line amount. It also asserts that no saving, case price or
slab claim appears: a cart line carries none of those from the server, so printing
one would be invention.

Two hardcoded `"/ piece"` strings were found this way — one in the cart row, one
in the checkout summary — and both now use the payload's `quantityUnit`. A
case-counted packing quoted per piece is the wrong number on the screen where the
shopper is still checking the arithmetic.

**Still missing from Part 6** (and deliberately not faked):

- **Per-line discount / saving in the cart.** The cart payload has no MRP or
  discount field per line; only the quote has a `discountTotalPaise`. Showing a
  per-line saving requires the server to return it — see §6.
- **Slab hint in the cart.** Same reason: no tiers in the cart payload.
- **Cart/checkout body styling beyond the app bar.** The bodies are unchanged in
  this pass; they inherit the palette through the theme but have not been
  re-composed as cards with a sticky payable bar.

### 5.6 Evidence from the runs that closed this section

| Run | Commit | Result |
|---|---|---|
| [`46297118406`](https://github.com/mahakali108/Maharani-mart/actions/runs/46297118406) | `e2e1d1c` | **green**: unit tests, `lintDebug`, `assembleDebug`, web, production probe |
| [`46298068229`](https://github.com/mahakali108/Maharani-mart/actions/runs/46298068229) | `ff9cf9d` | **green** with `AppBarChromeRenderTest` included |

Artifacts at `e2e1d1c`: `maharani-traders-debug-apk` **15,828,464 B**,
`android-visual-evidence` **1,508,286 B**, `android-reports` **471,203 B**.
Screenshots are `01`–`03` (home, categories/brands, PDP rails) plus `04`–`13`
(home expanded, home collapsed, card price, login, register, cart, checkout,
orders, brands, app-bar gradient).

**Not verified, and not claimed:** the PNGs were never opened — artifact download
fails in the agent environment — so they are evidence that the layouts render,
not evidence that they match an approved reference. No device or emulator run has
happened.

---

## 6. Backend work this brief needs that only the server can provide

None of these have been applied. They are requests for approval, not changes:

1. **Per-line savings in the cart payload.** `mrp_paise` and a computed
   `discount_paise` per line, or the tier the line was priced at, so the cart can
   show "you save" without the app deriving it.
2. **Applicable tiers in the cart payload**, so the row can say
   "buy 24+ for ₹105/pc" next to the quantity stepper instead of sending the
   shopper back to the product page.
3. **A case price** (per pack, server-computed) if the business actually prices
   cases differently from 12× the piece rate. Until then the app states the case
   size and prints no case figure, because printing `unit × case` would assert a
   rate checkout is not obliged to honour.

Migrations `0114`/`0115` already written in this branch remain **unapplied** and
await explicit approval.

---

## 7. Completion pass: what the screenshots changed

The previous section could only say "the layouts render". This pass could finally say
what they look like, because the CI job now commits its captures into
`docs/evidence/android/` (GitHub redirects artifact and log downloads to blob storage,
so the review environment cannot fetch them any other way). **28 images** are in that
folder — 13 single-screen captures plus five screens at 360, 393 and 412dp — and each
one below was opened and read.

### Defects the images exposed, and what was done

| Seen in | Defect | Fix |
|---|---|---|
| `07-login` | the tagline printed **twice** in one header (wordmark + subtitle) | login passes no subtitle; the wordmark already carries it |
| `05-home-collapsed`, `06-card-price` | pack facts ellipsised to **"1 kg po…" / "12 pcs/…"** — the exact class of truncation the brief forbids | the two chips now share a `FlowRow` and wrap; `FactChip` no longer sets `maxLines = 1` + ellipsis |
| `06-card-price` | the case row read **"₹17,928 / case of 12"** over a figure derived from the rate — a case *price* the server never published | the row states a total with its piece count ("₹17,928 for 12 pcs"); the genuine published case price appears in the cart, where the server sends it |
| `09-cart` | **"₹125.00 / pieces"** | `unitWord()` singularises the server's unit for a per-one rate |
| `09-cart` | no MRP, no discount, no slab, no case price — the cart payload carried none of them | the payload now carries all four (`lib/mobile/cart-price-facts.ts`), each a value the engine used or null; the row prints "MRP ₹1,500.00", "17% OFF", "₹14,400.00 per case" and "24+ pcs: ₹1,180.00/pc" |
| `11-orders` | **"Placed (UTC): 2026-10-08T10:00:00Z"** and **"1 item(s)"** | `humanTimestamp()` → "8 Oct 2026, 10:00 UTC"; `countLabel()` → "1 item" |
| `12-brands` | **"1 brands published"** | singular/plural, including the irregular `category/categories` |
| `10-checkout` | there was no checkout image at all: the file was a byte-identical copy of the cart | it captures `QuoteTotals` with a server quote and is named for what it shows |

### What is NOT claimed

- **No device, emulator or Play-installed build.** Nothing has run on hardware.
- The screenshots are JVM renders (see `docs/evidence/android/README.md`), not camera
  captures of a phone.
- **No reference-image comparison.** The brief mentions supplied reference
  screenshots; none are present in this repository, so "matches the reference" is not
  claimed. What is claimed is that each screen was inspected against the design rules
  in §1 of this document (palette, contrast, no Material-default bodies, no truncated
  money or pack facts).
- **Retailer dashboard/account and the checkout body** still have no rendered evidence.
- The cart's checkout CTA sits below the fold on a 393dp screen; the cart was not
  re-composed into a sticky payable bar, so a shopper scrolls to pay. This is a known
  limitation, not a fixed defect.

### CI at the time of writing

| Run | Commit | Result |
|---|---|---|
| [`46341907697`](https://github.com/mahakali108/Maharani-mart/actions/runs/46341907697) | `a3b3ed2` | green — unit tests, lint, APK, web, production probe |
| [`46343170534`](https://github.com/mahakali108/Maharani-mart/actions/runs/46343170534) | `2704cfc` | green — same, with the three-width capture fix |

Artifacts on the last run: `maharani-traders-debug-apk` **15,845,641 B**,
`android-visual-evidence` **4,146,984 B** (28 PNGs), `android-reports` **476,329 B**.

---

## 8. Collapsing catalogue header and direct quantity entry

Both changes are interactions, not styling, so the evidence is the interaction
being driven: the four PNGs per width (`w{360,393,412}-catalog-top`,
`-catalog-scrolled`, `-quantity-sheet`, `-quantity-12`) are captured *inside* the
tests that also assert what they show.

### The catalogue header

The brand block used to be the shell's Scaffold `topBar`, which cannot scroll — so
"the header scrolls away and the tabs stay" was impossible while it lived there. It
now lives in the catalogue: gradient, `Maharani Traders`, the pane's name, and the
drawer / bell / account discs, with the status-bar inset applied inside the gradient
so the colour reaches the top of the display. The shell yields the app bar and the
inset for the three catalogue routes (`catalogRoute -> Unit`, `WindowInsets(0)`) and
hands the collapse flag down.

The flag is `headerState.compact`, the same state that already collapses the home
header: one scroll means one thing in the app. `HeaderCollapseStateTest` now drives
that machine directly — seven cases including "reversing the drag restores it" and
"a fling back to the top restores it".

What stays pinned is the strip that was always meant to be pinned: the pane switch
and the search field, composed *above* the panes rather than inside them, so the grid
moves and they do not. It takes a shadow once the brand block is gone, because cards
sliding under a white bar with no edge read as a rendering bug.

**Known limitation:** the tests run in a window with no status-bar inset, so the thin
gradient strip that survives above the tabs on a real phone is not visible in the
captures. The inset is applied in code (`windowInsetsPadding(WindowInsets.statusBars…)`)
and the shell's zero-inset override is what makes it correct — neither has been seen
on hardware.

### The quantity sheet

The number is now an `OutlinedTextField` with `KeyboardType.Number`, between the minus
and plus buttons that remain for fine adjustment. Typing `12`:

- moves the per-piece rate to the row that covers 12 (₹118, caption `at 12+ pcs`),
- moves `CURRENT` in the ladder to `12–22 pcs`,
- recomputes the total as rate × quantity (₹1,416.00) and names the condition,
- and sends **12** to the cart, not the MOQ it opened at.

Validation is unchanged in strength and clearer in intent: below MOQ, above the
documented maximum, out of stock, no price, or an emptied field all block the button
and print the reason. Non-digits are dropped rather than parsed (`1a2b` → 12).
The cart endpoint still revalidates price and stock when the add lands.

The sheet's body is now `QuantitySelectorContent`, separate from the
`ModalBottomSheet` around it, because a dialog draws into its own window and no
decorView capture can see it. That is why the sheet can now be photographed at all.

**Not done:** the product-detail screen still adds at the pack's minimum quantity
rather than opening this sheet; the shared selector is used by the catalogue cards,
the home rails and favourites. That gap is real and is not claimed as covered.

---

## 9. Product details: the last place that assumed a quantity

The detail screen's bar sent `pack.moq` the instant it was tapped — the one screen
in the app where a shopkeeper could not say how many pieces they wanted. **Buy now**
did the same. Both now open the shelf sheet the catalogue cards open.

The bridge is an adapter, not a second pricing path:
`ProductDetail.asSelectorProduct(pack)` copies the server's pack detail — unit rate,
MRP, tiers, case price, availability, MOQ, units per case — into the model the
shared sheet already prices. A pack sold in whole cases of 24 opens at 24; a pack
with one slab shows one row. Nothing is derived, nothing is defaulted.

The button no longer promises a number (`Add to cart`, not `Add 6 pieces to cart`)
and the ordering note says where the choice happens. Only the confirmed quantity
reaches `onAddToCart`; the cart endpoint still revalidates stock and price.

### What the tests prove (`ProductDetailQuantityTest`, 9 cases)

| Case | Claim |
|---|---|
| the add action opens the sheet instead of adding | tapping adds nothing |
| typing twelve sends twelve | 12 reaches the cart, not the MOQ |
| the sheet prices the typed quantity | ₹118 slab, ₹1,416.00 total |
| below MOQ cannot be added | button disabled, server MOQ printed |
| an out-of-stock pack cannot be added from the bar | bar disabled, nothing in flight |
| the sheet uses THIS pack's MOQ | a case-of-24 pack opens at 24 |
| buy now asks for the quantity too | 12 bought, 0 added |
| a back press dismisses the sheet | product still on screen, nothing added |
| the sticky bar stays put while the details scroll | bar visible before and after |

### Insets — what was actually verified

`ProductDetailQuantityEvidenceTest` dispatches a **36dp system-bar inset** onto the
window the way the framework does
(`ViewCompat.dispatchApplyWindowInsets(decorView, …)`) and asserts the catalogue's
brand title moves down by that inset (≥ 68px at xhdpi). The capture
`w393-catalog-status-insets.png` shows the result: the gradient runs to the top edge
of the window, the title starts below it, and the pinned tabs and search field follow
it down. That is an inset dispatched in a JVM test, **not** a phone.

### Evidence (committed by CI, all inspected)

`w{360,393,412}-product-detail.png`, `-product-detail-sheet.png`,
`-product-detail-quantity-12.png`, `-cart-after-quantity-12.png`, plus
`w393-catalog-status-insets.png`. The sheet captures are taken from the sheet's **own
dialog window** — a `ModalBottomSheet` draws outside the activity, so a decorView
capture of the activity would photograph the product behind the sheet and call it the
sheet.

### Not claimed

- No hardware, no emulator session: the inset is dispatched in software.
- The cart image is the cart screen fed the line the confirmation produces; this test
  has no server, so it proves the rendering, not the round trip.
- The gallery in the PDP captures is empty (the fixture has no images), so the hero
  shows its monogram placeholder.
