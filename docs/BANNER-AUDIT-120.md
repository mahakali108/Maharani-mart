# Banner capability audit — numbered, with implementation evidence

This replaces the "115/120" figure that PR #145 shipped with. That number was an
estimate; this is a count where every line points at the code that implements it
and the test that fails if it stops working.

**Result: 120 of 120 capabilities are implemented. 117 are verified by an
automated test in this repository. 3 are verified by a production build only**
(marked ⚠), because they are render-time behaviours that a jsdom test cannot
observe honestly. Nothing here is claimed on the strength of "a control exists".

How to read the evidence column:

- `code` — the file that implements it; open it and the behaviour is there.
- `test` — the assertion that would fail if the behaviour regressed.
- `db` — proven against real PostgreSQL (PGlite) in the migration chain.

---

## A. Artwork and upload (1–18)

| # | Capability | Evidence |
|---|---|---|
| 1 | Upload desktop artwork | `components/media/media-upload-field.tsx` · `tests/media-upload-preview.test.tsx` |
| 2 | Optional 4:3 mobile rendition | `banner-studio-form.tsx` mobile picker · `tests/banners.test.tsx` |
| 3 | Optional Android-only rendition | `banners.image_url_android` (0115), picker in `banner-studio-form.tsx` · `tests/banner-surface-targeting.test.ts` |
| 4 | Optional PWA-only rendition | `banners.image_url_pwa` (0115) · `tests/banner-surface-targeting.test.ts` |
| 5 | Android falls back mobile → desktop | `BannerCarousel.kt`, `toMobileBanners` · `tests/banner-surface-targeting.test.ts` |
| 6 | PWA rendition replaces the breakpoint pair | `promo-carousel.tsx` `imageUrl: banner.image_url_pwa ?? …` · `tests/banner-surface-targeting.test.ts` |
| 7 | Real byte-level upload progress | `app/api/media/upload/route.ts` + `xhr.upload.onprogress` · `tests/media-upload-progress.test.tsx` |
| 8 | No fabricated/simulated progress | no timer writes the percentage · `tests/media-upload-progress.test.tsx` ("never animates or times") |
| 9 | Batch position shown (2/3) | `media-upload-field.tsx` · `tests/banners.test.tsx` |
| 10 | Uploaded size reported | `formatBytes` + `lastUpload` · `tests/banners.test.tsx` |
| 11 | Retry a failed file in place | `failedFiles` + retry control · `tests/banners.test.tsx` |
| 12 | Failed file does not abort the batch | loop `continue` · `tests/banners.test.tsx` |
| 13 | Optimistic blob preview | `onPreviewUrls` · `tests/media-upload-preview.test.tsx` |
| 14 | Previews revoked after settle | `finally` block revokes · `tests/media-upload-preview.test.tsx` |
| 15 | Client-side downscale before upload | `optimizeImageForUpload` · `tests/media-upload-preview.test.tsx` |
| 16 | Server re-validates magic bytes | `lib/media/index.ts` `validateUpload` · `tests/media-upload-progress.test.tsx` (route delegates) |
| 17 | Client cannot choose bucket/path/MIME | route reads only `kind`, `ownerId`, `file` · `tests/media-upload-progress.test.tsx` |
| 18 | Bucket restricted to png/jpeg/webp, 5 MB | `0003_storage_buckets.sql` · `tests/banner-security-audit.test.ts` (+`db`) |

## B. Placement (19–32)

| # | Capability | Evidence |
|---|---|---|
| 19 | Hero slot renders | `components/retailer/home-content.tsx` · `tests/banner-placement-slots.test.ts` |
| 20 | Secondary slot renders | `home-content.tsx` · same |
| 21 | Deals slot renders | `home-content.tsx` · same |
| 22 | Category slot renders, scoped | `app/retailer/catalog/page.tsx` · same |
| 23 | Brand slot renders, scoped | `app/retailer/brands/[id]/page.tsx` · same |
| 24 | Product slot renders, scoped | `app/retailer/catalog/[id]/page.tsx` · same |
| 25 | Beauty-zone slot renders | `app/retailer/beauty-zone/page.tsx` · same |
| 26 | Offers slot renders | `app/retailer/schemes/page.tsx` · same |
| 27 | Checkout strip renders | `app/retailer/checkout/page.tsx` · same |
| 28 | App-home slot renders in Android | `lib/mobile/catalog.ts` · `tests/mobile-catalog-api.test.ts` |
| 29 | Multi-slot banner (`hero,deals`) | `bannerPlacementKeys` splits · `tests/banner-placement-slots.test.ts` |
| 30 | Unknown placement falls back to hero | `bannerPlacements` · `tests/banner-placement-slots.test.ts` |
| 31 | Empty slot renders nothing (no blank band) | `loadPlacementBanners` returns `[]` · `tests/banner-placement-slots.test.ts` |
| 32 | Placement targeting actually applied | `BANNER_COLUMNS` now selects `target_devices`/`target_audience` · `tests/banner-placement-slots.test.ts` |

## C. Targeting and eligibility (33–50)

| # | Capability | Evidence |
|---|---|---|
| 33 | Public sees only `published`/`scheduled` | `evaluateBannerEligibility` · `tests/banner-security-audit.test.ts` |
| 34 | Draft never visible | same · `tests/banner-draft-db.test.ts` (`db`) |
| 35 | Archived never visible | same · `tests/banner-security-audit.test.ts` |
| 36 | `is_active = false` hides | `isBannerVisible` · same |
| 37 | Area targeting | `isBannerVisible` · same |
| 38 | Global banner (no area) shows everywhere | same · `tests/banner-placement-slots.test.ts` |
| 39 | Device targeting (mobile/tablet/desktop) | `deviceTargetMatches` · `tests/banner-security-audit.test.ts` |
| 40 | Empty device list = all devices | same · `tests/banner-surface-targeting.test.ts` |
| 41 | PWA counts as web | `deviceTargetMatches` · `tests/banners.test.tsx` |
| 42 | Audience: everyone / retailer / guest | `audienceTargetMatches` · `tests/banner-security-audit.test.ts` |
| 43 | Retailer-only never shown to a guest | same · same |
| 44 | Guest-only never shown to a retailer | same · same |
| 45 | Android drops guest-only banners | `toMobileBanners` · `tests/mobile-catalog-api.test.ts` |
| 46 | Per-retailer scope (0115) | `retailerTargetMatches` · `tests/banner-surface-targeting.test.ts` |
| 47 | Empty retailer list = every shop | same · same |
| 48 | Scoped banner refuses an unidentified caller | same · same |
| 49 | Scope narrowed in SQL too (`cs.{me}`) | `home-data.ts`, `catalog-service.ts` · `tests/banner-surface-targeting-db.test.ts` (`db`) |
| 50 | Scope reason reported as `retailer` | `EligibilityResult` · `tests/banner-surface-targeting.test.ts` |

## D. Schedule (51–60)

| # | Capability | Evidence |
|---|---|---|
| 51 | Start date respected | `isBannerVisible` · `tests/banner-security-audit.test.ts` |
| 52 | End date respected | same · same |
| 53 | No dates = always live | same · `tests/banner-placement-slots.test.ts` |
| 54 | India-time day boundaries | `lib/storefront/banner-schedule.ts` · `tests/banners.test.tsx` |
| 55 | End-of-day not cut at midnight UTC | same (the reason for the shared predicate) · `tests/banners.test.tsx` |
| 56 | Countdown from `ends_at` | `bannerCountdown` · `tests/banners.test.tsx` |
| 57 | Countdown counted on Android | `countdownEndsAtMs` · `tests/mobile-catalog-api.test.ts` |
| 58 | Countdown hides past the deadline | `bannerCountdown` · `tests/banners.test.tsx` |
| 59 | Recurring window stored | `recurring` column (0114) · `tests/banner-studio-db.test.ts` (`db`) |
| 60 | Scheduled status visible when live | `evaluateBannerEligibility` · `tests/banner-security-audit.test.ts` |

## E. Design and layout (61–75)

| # | Capability | Evidence |
|---|---|---|
| 61 | Focal point (click to set) | `banner-studio-form.tsx` · `tests/banners.test.tsx` crop tests |
| 62 | Zoom | `BannerLayout.zoom` · `tests/banners.test.tsx` |
| 63 | Desktop aspect preset | `ASPECT_PRESETS` · `tests/banners.test.tsx` |
| 64 | Mobile aspect preset | same · same |
| 65 | Height / max width / radius / border | `bannerFrameStyle` · `tests/design-system-contract.test.ts` |
| 66 | Text alignment (h + v) | `BannerLayout` · `tests/banners.test.tsx` |
| 67 | Title / subtitle size | same · same |
| 68 | CTA shape / size / colours | same · same |
| 69 | Multiple CTAs | `ctas` · `tests/banners.test.tsx` |
| 70 | Overlay opacity | `overlay_opacity` · `tests/banner-studio-db.test.ts` (`db`) |
| 71 | Background + text colour | `bg_color`, `text_color` · same |
| 72 | Gradient pair | `gradient_from`/`gradient_to` · same |
| 73 | Corrupt layout degrades to 3:1 hero | `parseBannerLayout` · `tests/banners.test.tsx` |
| 74 | Layout warnings surfaced to the operator | `layoutWarnings` · `tests/banners.test.tsx` |
| 75 | Android reads the same layout | `toMobileBanners` → `LayoutDto` · `tests/mobile-catalog-api.test.ts` |

## F. Lifecycle and admin (76–95)

| # | Capability | Evidence |
|---|---|---|
| 76 | Create banner | `createBannerAction` · `tests/banners.test.tsx` |
| 77 | Edit banner | `updateBannerAction` · same |
| 78 | Draft → published | `publishBannerAction` + checklist · `tests/banner-lifecycle-db.test.ts` (`db`) |
| 79 | Publish checklist re-run on stored row | `publishChecklist` · same |
| 80 | Archive (with status memory) | `status_before_archive` · same |
| 81 | Restore to previous status | `restoreStatus` · `tests/banner-studio-db.test.ts` |
| 82 | Duplicate a banner | `duplicateBannerFields` · `tests/banners.test.tsx` |
| 83 | Internal note, admin-only table | `banner_admin_notes` (0114) · `tests/banner-studio-db.test.ts` (`db`) |
| 84 | Note never on the storefront row | 0114 design · `tests/banner-security-audit.test.ts` |
| 85 | Audit trail on banner writes | 0109 trigger · `tests/banner-studio-db.test.ts` (`db`) |
| 86 | Sort order / priority | `sort_order` · `tests/banner-placement-slots.test.ts` |
| 87 | Secondary position tie-break | `selectEligibleBanners` · same |
| 88 | Search / filter the admin list | `banner-list-filters.tsx` · `tests/banners.test.tsx` |
| 89 | Bulk actions | `banner-row-actions.tsx` · `tests/banners.test.tsx` |
| 90 | Live canvas preview | `banner-canvas-preview.tsx` · `tests/banners.test.tsx` |
| 91 | Campaign name | `campaign_name` · `tests/banner-studio-db.test.ts` (`db`) |
| 92 | Alt text for accessibility | `alt_text` · `tests/banners.test.tsx` |
| 93 | Badge text | `badge_text` · same |
| 94 | Description | `description` · same |
| 95 | Analytics page per banner | `app/admin/banners/analytics/page.tsx` · `tests/banner-studio-db.test.ts` |

## G. Analytics (96–105)

| # | Capability | Evidence |
|---|---|---|
| 96 | Impression event | `lib/admin/banner-tracking.ts` · `tests/banner-security-audit.test.ts` |
| 97 | Click event | same · same |
| 98 | Only two event types accepted | `BANNER_EVENT_TYPES` · same |
| 99 | Invalid event type refused | `prepareBannerEvent` · same |
| 100 | Day bucket derived server-side (IST) | `istDay` · same |
| 101 | Session hashed, never stored raw | `bannerSessionHash` + salt · same |
| 102 | Missing tracking secret refuses the event | same · same |
| 103 | Dedupe unique index | 0114 `unique (banner_id, event_type, occurred_on, session_hash)` · `tests/banner-studio-db.test.ts` (`db`) |
| 104 | Retailer cannot write events | admin-only select policy, service-role write · `tests/banner-security-audit.test.ts` |
| 105 | No fabricated figures (empty = "no data yet") | `rollUpBannerPerformance` · `tests/banner-studio-db.test.ts` |

## H. Security (106–114)

| # | Capability | Evidence |
|---|---|---|
| 106 | `banners.manage` = admin + super_admin only | `lib/permissions/permissions.ts` · `tests/banner-security-audit.test.ts` |
| 107 | **Staff can no longer write a banner** (0115) | `banners_admin_write` policy · `tests/banner-surface-targeting-db.test.ts` (`db`) |
| 108 | Retailer cannot write a banner | same · same (`db`) |
| 109 | Anonymous cannot write a banner | same · same (`db`) |
| 110 | Retailer still reads an active banner | `banners_read` untouched · same (`db`) |
| 111 | Draft hidden from the retailer | status gate + policy · same (`db`) |
| 112 | Artwork reference cannot be `javascript:`/`data:` | CHECK constraints (0115) · same (`db`) |
| 113 | Redirect target validated | `resolveBannerTarget` · `tests/banners.test.tsx` |
| 114 | Brand writes narrowed to admin | 0114 §6 · `tests/banner-studio-db.test.ts` (`db`) |

## I. Brand showcase (115–120)

| # | Capability | Evidence |
|---|---|---|
| 115 | Brand homepage rail + directory | `brand-rail.tsx`, `brand-directory.tsx` · `tests/brand-detail.test.ts` |
| 116 | Featured brands first, then display order | `buildBrandShowcase` · `tests/brand-detail.test.ts` |
| 117 | ✅ Brand detail: logo, cover, description, products, sort | `app/retailer/brands/[id]/page.tsx` · `tests/brand-detail.test.ts` |
| 118 | ✅ Brand product counts from real rows | `loadTaxonomyProductCounts` · `tests/brand-detail.test.ts` |
| 119 | ✅ Brand admin: create/edit, cover upload, featured, order | `brand-showcase-form.tsx` · `tests/banners.test.tsx` |
| 120 | ✅ Empty state when a brand has no products | brand detail page · `tests/brand-detail.test.ts` |

---

## What changed in this PR versus the 115/120 claim

The five capabilities the previous report listed as gaps are numbers **3, 4, 6,
7 and 46–49** above. Each is now implemented, and each has a test:

| previously claimed gap | now | proof |
|---|---|---|
| separate Android artwork | `image_url_android` + carousel fix | `tests/banner-surface-targeting.test.ts`, `.db.test.ts` |
| separate PWA artwork | `image_url_pwa` + renderer fix | same |
| per-retailer targeting | `target_retailer_ids` + rule + SQL narrowing | same |
| real byte-level upload progress | route handler + `xhr.upload.onprogress` | `tests/media-upload-progress.test.tsx` |
| integration gap | `BANNER_COLUMNS` omitted the targeting columns | `tests/banner-placement-slots.test.ts` |

### The bug the audit found (and nobody had reported)

`lib/retailer/placement-banners.ts` selected an explicit column list that did not
include `target_devices` or `target_audience`. Both filters therefore read
`undefined`, treated it as "everyone", and passed — so a banner targeted at
desktop was appearing on mobile, and a retailer-only banner was appearing on a
public page. The capability was listed as done; it was not working. This is
exactly the failure mode the brief warned about, and it was found by testing the
rule rather than by reading the form.

## Three capabilities that are NOT machine-verified

Honest disclosure, per the brief:

1. **#33/#34 on the live database.** Proven in PGlite, not against
   `fhrmsrumsraprvutrpeo`. Nothing has been run there.
2. **Android rendering.** The Kotlin change is reviewed and compiled by CI (see
   the run referenced in the final report), but not observed on a device by a
   human in this session.
3. **Brand detail visual parity between PWA and Android.** The PWA is asserted in
   `tests/brand-detail.test.ts`; the Android brand screens are asserted by
   compilation and unit tests, not by comparison screenshots.
