# Rendered Android screens (CI evidence for PR #145)

These PNGs are produced by the JVM test suite on every CI run and committed here by
the workflow itself, because GitHub redirects artifact **and** log downloads to
`*.blob.core.windows.net`, which the review environment cannot reach. The artifact
`android-visual-evidence` still exists on each run for anyone who can fetch it; this
folder is the copy that can actually be opened.

## What they are — and are not

They are **not device screenshots**. Robolectric's native graphics path composes,
measures and lays out the real composables and draws the activity's decor view into a
software canvas. That means: real layout, real text metrics for the bundled font, real
insets of the configured qualifier. It does **not** mean: an OEM font substitution, a
notch, a real status bar, touch behaviour, or a physical screen. Nothing in this PR has
been installed on hardware.

Every capture also asserts that the raster is not a single flat colour, so a blank or
broken render fails the build instead of being filed as evidence.

## Naming

| File | What it shows | Produced by |
|---|---|---|
| `01-home-header.png`, `02-home-categories-brands.png` | the shell at rest (393dp) | `VisualParityScreenshotTest` |
| `03-product-detail-discovery.png` | PDP with the four discovery rails | `ProductDiscoveryRenderTest` |
| `04-home-header-expanded.png` | home, full gradient header | `HeaderCollapseRenderTest` |
| `05-home-header-collapsed.png` | home after a downward drag: only `maharani` + search | `HeaderCollapseRenderTest` |
| `06-product-card-price.png` | one card at 360dp: complete price, MRP, 20 % badge, lowest slab | `ProductCardPriceRenderTest` |
| `07-login.png`, `08-register.png` | auth screens in the gradient/hero frame | `ShoppingScreensScreenshotTest` |
| `09-cart.png` | cart with a priced line | `ShoppingScreensScreenshotTest` |
| `10-checkout-totals.png` | `QuoteTotals` fed a server quote (the checkout body is Hilt-bound and cannot be composed headlessly) | `ShoppingScreensScreenshotTest` |
| `11-orders.png` | order history | `ShoppingScreensScreenshotTest` |
| `12-brands.png` | brand directory | `ShoppingScreensScreenshotTest` |
| `13-app-bar-gradient.png` | the app bar surface alone | `AppBarChromeRenderTest` |
| `w360-*`, `w393-*`, `w412-*` | sign-in, registration, forgot password, cart, checkout totals at each width | `ResponsiveEvidenceTest` |
| `w{360,393,412}-catalog-top.png` | catalogue at the top: full brand header, pinned tabs and search | `CatalogCollapseRenderTest` |
| `w{360,393,412}-catalog-scrolled.png` | catalogue scrolled: brand header gone, tabs and search unchanged | `CatalogCollapseRenderTest` |
| `w{360,393,412}-quantity-sheet.png` | quantity sheet untouched, at the MOQ (6) | `CatalogCollapseRenderTest` |
| `w{360,393,412}-quantity-12.png` | the same sheet after typing `12`: rate, slab, condition and total all moved | `CatalogCollapseRenderTest` |
| `w{360,393,412}-product-detail.png` | product details before any purchase action | `ProductDetailQuantityEvidenceTest` |
| `w{360,393,412}-product-detail-sheet.png` | the quantity sheet opened from the detail bar — captured from the sheet's own dialog window | `ProductDetailQuantityEvidenceTest` |
| `w{360,393,412}-product-detail-quantity-12.png` | that sheet after typing `12` | `ProductDetailQuantityEvidenceTest` |
| `w{360,393,412}-cart-after-quantity-12.png` | the cart holding the confirmed line: 12 pcs at ₹118.00, ₹1,416.00 | `ProductDetailQuantityEvidenceTest` |
| `w393-catalog-status-insets.png` | the catalogue with a 36dp system-bar inset dispatched onto the window | `ProductDetailQuantityEvidenceTest` |

## Known gaps in this evidence

- **Retailer dashboard / account screen**: no capture yet. The dashboard is the home
  screen (captured above); `AccountScreen` is carded but has no rendered evidence.
- **Checkout body**: not captured, for the reason in the table.
- **Status bar**: the ordinary captures have no inset, so the gradient strip above the
  pinned tabs is absent there. `w393-catalog-status-insets.png` is the one image with a
  real inset, dispatched in software.
- **Product imagery**: the fixtures use no images, so cards show the monogram tile.
  Layout and every price fact are real; the artwork is not.
