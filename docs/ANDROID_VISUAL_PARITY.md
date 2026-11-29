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
