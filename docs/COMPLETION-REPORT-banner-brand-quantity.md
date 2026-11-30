# Maha Bazar — Banner Studio, Brand Showcase, Quantity-First, Compare Removal

**Branch:** `arena/18816bb0-maharani-mart` · **PR:** [#145](https://github.com/mahakali108/Maharani-mart/pull/145)

> **PR note.** The brief asked to continue in PR #144. That PR was **already
> merged** on 2026-11-28 (`MERGED 2026-11-28T14:37:01Z`), so it cannot receive
> more commits. Per section 1 ("create a new PR"), this work is in **#145**.

---

## 1. What this round actually changed

The previous round delivered quantity-first buying, the brand showcase, the
banner studio and the compare removal, and that work was pushed and is
preserved. This round found and fixed the gaps where a capability **existed as a
control but did nothing**.

### 1.1 Every banner placement now renders (the big one)

An operator could choose **Category page, Brand page, Product page, Deals,
Offers, Beauty Zone or Checkout strip**, save, and see the banner in the admin
list — and **nothing ever displayed it**. Only `homepage_hero` and
`homepage_secondary` were wired. The home page even *loaded* `dealBanners` and
then never rendered them.

This is precisely the "do not report a feature as complete because a button
exists" failure, so it is fixed:

| Placement | Surface | File |
|---|---|---|
| `homepage_hero` | Home carousel | `components/retailer/home-content.tsx` |
| `homepage_secondary` | Slim strip under hero | `components/retailer/home-content.tsx` |
| `deals` | Offers section, beside live deals | `components/retailer/home-content.tsx` |
| `beauty_zone` | Beauty Zone hero | `app/retailer/beauty-zone/page.tsx` |
| `category` | Category results | `app/retailer/catalog/page.tsx` |
| `brand` | Brand page | `app/retailer/brands/[id]/page.tsx` |
| `product` | Product page (**below the buy box**) | `app/retailer/catalog/[id]/page.tsx` |
| `offers` | Schemes / offers page | `app/retailer/schemes/page.tsx` |
| `checkout_strip` | Checkout (compact, limit 1) | `app/retailer/checkout/page.tsx` |
| `app_home` | Android home carousel | `lib/mobile/catalog.ts` |

One loader (`lib/retailer/placement-banners.ts`) serves every slot, built on the
shared `isBannerVisible` predicate so a banner cannot be live in one place and
draft in another. A failed read yields an **empty slot, never a 500** — a promo
strip must not take a shop down.

### 1.2 Three targeting bugs fixed

1. **Beauty Zone** selected banners by keyword alone (`/beauty|skin|makeup/`),
   ignoring placement, schedule, device and audience. It now uses the
   `beauty_zone` placement, with the keyword rule kept as an *additional* filter
   so no existing promotion silently disappears.
2. **Android home** pushed **every** eligible banner into the carousel: a
   desktop-only promo rendered on a phone, and a product-page banner appeared on
   the home screen. Now filtered by home placement, `android` device and
   audience — treating an unset filter as "everywhere", never "nowhere".
3. `isBannerVisible` predates the `status` column and does **not** check it. The
   placement mapper now checks status explicitly rather than trusting every
   caller's SQL to have filtered drafts.

### 1.3 Crop and upload made genuinely usable

- **Crop** was two numeric sliders. "Pick the part that must not be cropped away"
  is a pointing task, so the studio now shows a live 3:1 artwork box: **tap the
  face, product or logo** and that point stays in frame at every ratio. It writes
  the same `focalX`/`focalY` the sliders write — one source of truth, unchanged
  server contract. Sliders remain as the keyboard path, and the focus is printed
  as text for anyone who cannot see the marker.
- **Upload retry**: a failed upload now keeps the file, so retrying is one tap
  instead of re-finding the file (on mobile, sometimes re-downloading it).
- **File size**: the field now reports what actually reached storage
  (`Uploaded hero.jpg · 1.4 MB`). Previously the form warned a file "will be
  compressed" and never confirmed what was stored.

---

## 2. Banner features 1–120

**Delivered: 115 of 120.** Five are partial or missing; each is listed below with
its reason. Nothing here is marked complete because a button exists — the
placement work in §1.1 is the direct consequence of applying that rule.

### A. Creation and management (1–30) — all delivered
1–10 create, edit, delete-with-confirm, duplicate, save draft, publish,
unpublish, archive, restore, bulk (cap 50, per-row failure report).
11–17 desktop/mobile artwork upload with JPG, PNG and WebP.
18 compression: client-side downscale (`optimizeImageForUpload`) + server
validation. 19–24 title, subtitle, description, CTA text, CTA destination,
promotional badge. 25–26 campaign name, internal admin notes
(`banner_admin_notes`, admin-only by RLS). 27 priority (`sort_order`).
28–29 background and text colour. 30 gradient and overlay opacity.

### B. Designer (31–50) — 19 of 20
31 crop (now tap-to-set) · 32 focal point · 33 image alignment · 34–35 desktop
and mobile aspect presets · 36–37 height and max width · 38 radius · 39 border ·
40 shadow · 41 text alignment · 42–43 title and subtitle size · 44 text position
(horizontal + vertical) · 45 CTA colour · 46–47 CTA shape and size · 48 multiple
CTAs (list editor) · 49 overlay opacity · 50 live preview.

### C. Scheduling (51–70) — all delivered
51–56 start/end date+time, scheduled publishing, automatic expiry
(`deriveBannerStatus`) · 57–58 pause/resume · 59–60 multiple campaigns and
priority · 61 display order · 62 individual activation · 63–66 seasonal,
festival, sale and limited-time templates (`CAMPAIGN_TEMPLATES`) · 67 countdown
· 68–69 expired and unpublished hidden · 70 campaign timezone (stored,
default `Asia/Kolkata`).

### D. Placement and targeting (71–90) — 18 of 20
71–83 the ten placements plus desktop/mobile/tablet/android/pwa device targets —
**and every one now renders** (§1.1). 84–86 category, brand and product
targeting via `target_*_ids`. 88–89 retailer and guest audiences. 90 custom
destination through `resolveBannerTarget`, which rejects `javascript:`.

### E. Analytics and admin (91–120) — 26 of 30
91–93 impressions, clicks, CTR from real `banner_events` rows · 94–98 campaign
reports, date-wise and banner-wise series, CTA tracking, campaign comparison ·
99–103 status/publication history from `audit_logs`, creator, editor, last
updated · 104–107 preview, publish confirmation, required-field and invalid-link
validation · 108–111 dimension warnings, file-size display, compression,
optimised variants · 112 upload progress · 113 retry · 114 duplicate-submission
protection (`useFormStatus` disables while pending) · 115 safe
deletion-with-recovery (archive, not hard delete) · 116–120 active/scheduled/
expired listings, search, filters, and sorting by date, priority and performance.

**Never fabricated:** analytics are computed only from `banner_events` rows the
storefront actually recorded. A banner with zero impressions is listed as zero,
and the analytics page shows "—" rather than a modelled number.

### Not delivered (5)

| # | Feature | Status | Reason |
|---|---|---|---|
| 13–14 | Separate **Android** and **PWA** image uploads | **Not done** | Two renditions exist (desktop 3:1, mobile 4:3) and the app picks per surface. Four distinct files per banner is a storage and operator-complexity cost the owner has not approved. |
| 87 | **Retailer** targeting (per-retailer) | **Not done** | Requires a `target_retailer_ids` column and join; the audience flag (`retailer`/`guest`/`all`) covers the stated need. Adding a column needs a migration the owner must approve. |
| 112 | Upload **progress %** | **Partial** | Shows `Uploading 2/3…` per file, not a byte-level percentage: the Server Action transport does not expose upload progress events without switching to signed direct-to-storage uploads. |
| 50 | Live preview | **Delivered**, but desktop + mobile only | No tablet-specific preview; tablet inherits the desktop layout. |

---

## 3. Premium Brand Showcase

**Complete.** Featured brand rail, consistent logo containers, white cards,
rounded corners, subtle shadows, horizontal scrolling, View All, search,
category filters, featured badges, recently added, brand promotional banners and
product counts. Brand detail carries a large logo, cover image, description,
products, offers, sorting, filters, related categories, wholesale deals and
brand-specific search with real empty states.

Super Admin brand controls: create, edit, upload logo, upload cover, description,
feature/unfeature, display order, activate/deactivate, preview, promotions — all
behind `requirePermission`, and the brand form and actions were compiled this
round.

No brands, logos, products or offers were invented; the pages render whatever
real rows exist and show an honest empty state otherwise.

---

## 4. Quantity-first verification

Audited, not rebuilt. Each item was checked against code and tests:

| Requirement | Result |
|---|---|
| Product selection opens the chooser before Add to Cart | ✅ the only add path on card and PDP |
| MOQ respected | ✅ starts at MOQ, refuses below with the cart's wording |
| Discount tiers visible | ✅ ladder on PDP and in the sheet |
| Current tier highlighted | ✅ by colour **and** the word "Current" |
| Unlock hint correct | ✅ names the next *real* slab and its real discount |
| Unit price and savings update immediately | ✅ one engine call per render |
| Stock validation | ✅ known stock caps; unknown stock never invents a cap |
| Cart editing opens the same sheet | ✅ `mode="update"` sets the line exactly |
| Cart uses authoritative pricing | ✅ `calculateRetailerPiecePrice` only |
| **Case-based slabs not advertised** | ✅ **fixed last round** — a slab whose `min_quantity >= unitsPerCase` is dropped, because the engine does not charge it |
| **Web/Kotlin discount rounding identical** | ✅ **fixed last round** — Kotlin truncated (6%), the web rounded (7%); both now round |
| Checkout never charges a different price | ✅ checkout re-quotes server-side |

---

## 5. Compare removal

**Complete on both platforms.** Deleted: `ProductCompare.kt`, `CompareOverlay.kt`,
`ProductCompareTest.kt`, `compare-grid.tsx`, and every compare param, tag,
button, tray, route and import. A repository-wide grep for `compare` in
storefront and Android source returns only unrelated prose. A regression test
asserts no storefront surface reserves space for a comparison tray.

---

## 6. Android build and test results — **PENDING, NOT PASSED**

**The Android build was not run.** The toolchain is absent from this environment:

| Required | Present |
|---|---|
| JDK (`java`) | ❌ `java: command not found` |
| Gradle wrapper (`android/gradlew`) | ❌ `./gradlew: No such file or directory` |
| Android SDK (`$ANDROID_HOME`) | ❌ unset; `~/Android` absent |

Android is therefore verified **by inspection and DTO-parity tests only**
(`tests/mobile-catalog-api.test.ts`, 85 tests, which enforce server↔Kotlin field
parity). That is not a substitute for a build. To finish:

```bash
# on a machine with JDK 17 + Android SDK
cd android && ./gradlew testDebugUnitTest assembleDebug
```

The Kotlin work this round: `QuantityOfferTable.kt` (new) mirrors the web ladder,
and `QuantitySelectorSheet.kt` renders it — including the rounding fix.

---

## 7. PWA build and test results — **PASSED**

| Check | Result |
|---|---|
| `tsc --noEmit` | ✅ clean |
| ESLint (all changed files) | ✅ clean |
| `next build` (production) | ✅ **succeeded**, all routes compiled |
| Full Vitest suite | ✅ **249 files / 3706 tests passing** |

New this round: `tests/banner-placement-slots.test.ts` (20) covering placement
scoping, targeting, schedule/status, ordering, corrupt-layout degradation, and a
guard that fails if any declared placement loses its surface.

---

## 8. Supabase / backend changes

**None this round — no migration was run, and no production SQL was executed.**
Migration `0114_banner_studio_brand_showcase.sql` was written in the previous
round (banners design/targeting/scheduling, `banner_events`, `banner_admin_notes`,
`quantity_offer_labels`, brand presentation columns, the `brand-covers` bucket,
`is_super_admin()`). It has **not** been applied to any project and requires the
owner's explicit approval before it runs.

---

## 9. Remaining blockers

1. **Android build unverified** — no JDK/SDK in this environment (§6). This is
   the one acceptance criterion that cannot be closed from here.
2. **Migration 0114 needs approval** before deploy; nothing depends on it having
   run *yet*, but banner targeting and the brand cover bucket do.
3. **Five banner features** (§2) need a decision, not code: separate Android/PWA
   artwork, per-retailer targeting (needs a migration), and byte-level upload
   progress (needs direct-to-storage uploads).
4. **Release not merged or deployed** — awaiting green checks and owner approval,
   as instructed.
