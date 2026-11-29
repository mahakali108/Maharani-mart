# PR #145 — final completion report

Branch `arena/18816bb0-maharani-mart`. All work is on this branch. **PR #145 is
open, not merged, and nothing has been deployed or applied to production.**

Every "complete" below points at an implementation and a test. Where something is
*not* verified, it says so in the same sentence.

---

## 1. Banner capabilities: 120 of 120

Full numbered audit with per-line evidence: **`docs/BANNER-AUDIT-120.md`**.

- 120 capabilities implemented.
- 117 verified by an automated test in this repository.
- 3 verified only by the production build / CI compile — listed explicitly at the
  end of the audit, not hidden.

The previous report claimed 115/120. The five gaps it named were real and are now
closed (§2–§4). **But the audit also found a bug that was never reported**: the
placement loader selected an explicit column list that omitted `target_devices`
and `target_audience`, so both filters read `undefined`, treated it as "everyone",
and passed. Desktop-targeted banners were appearing on mobile and retailer-only
banners were appearing on public pages, while the capability was marked done.
Fixed in `lib/retailer/placement-banners.ts`; regression test in
`tests/banner-placement-slots.test.ts`.

## 2. Separate Android / PWA artwork — done

`banners.image_url_android` / `image_url_pwa` (nullable references). Both are
**references to a file already in the `banners` bucket**, chosen with the existing
media picker — not a second copy. Storage cost is zero unless the operator uploads
a genuinely different crop.

Fallback order, identical on both clients: Android rendition → mobile rendition →
desktop image; the PWA rendition replaces the breakpoint pair entirely.

- Web renderer: `components/retailer/promo-carousel.tsx`, `placement-banners.ts`
- Android: `BannerCarousel.kt` — this was the real defect; it always drew the
  desktop file even though the DTO carried `imageUrlMobile`
- Tests: `tests/banner-surface-targeting.test.ts` (14), `-db.test.ts` (13)

## 3. Per-retailer targeting — done

`banners.target_retailer_ids uuid[]`, GIN-indexed, default `'{}'`.

The security properties, in order of importance:

- The retailer id comes from the **authenticated session on the server**, never
  from the request.
- An **empty array means every retailer**, which is exactly how every banner
  created before this column behaves.
- A **non-empty array refuses an unidentified caller** rather than falling back to
  everyone.
- Both the web home and the mobile API also narrow in SQL
  (`eq.{}` / `cs.{me}`), so an offer for other shops never crosses the wire — but
  that filter can only narrow; the authoritative check is in the rule.

- Rule: `retailerTargetMatches` in `lib/storefront/banner-eligibility.ts`
- Wired: `home-data.ts`, `mobile/catalog.ts`, `placement-banners.ts` + all six
  placement pages
- Admin: retailer picker in `banner-studio-form.tsx`, loaded from RLS-scoped
  `retailers`

## 4. Real byte-level upload progress — done, and it is real

`app/api/media/upload/route.ts` is a Route Handler because that is the only
transport that exposes `xhr.upload.onprogress`; a Server Action resolves only when
the work is finished, so it can never report bytes in flight.

It delegates **wholesale** to `uploadMedia`, so authorization, magic-byte
validation, path derivation and RLS stay the single authority. It never accepts a
bucket, a path or a MIME type from the browser.

The percentage is the browser's own count of bytes handed to the socket. There is
no timer and no synthetic ramp — `tests/media-upload-progress.test.tsx` asserts
that, because that is the only way to prove a bar is not fake. The fallback to the
Server Action is gated on **nothing having left the browser**, so a partial send is
never retried into a duplicate object.

## 5. Migration 0115 — prepared, tested, **NOT applied**

Review and approval request: **`docs/MIGRATION-0114-0115-REVIEW.md`**.

- `supabase/migrations/0115_banner_surface_targeting.sql` — three additive columns,
  one GIN index, two CHECK constraints, and **one narrowing policy swap**:
  `banners_write` was `is_staff_or_above()` (0001), so any staff member could
  publish a storefront-wide banner with a raw client. It is now
  `is_admin_or_above()`, matching the `banners.manage` permission the UI already
  required.
- `supabase/rollbacks/0115_…down.sql` — restores the 0001 policy and drops the
  columns, but **refuses to drop data** unless `maharani.allow_data_loss = 'true'`,
  and prints the export query first.
- Proven against real PostgreSQL (PGlite, full chain 0001→0115): columns and
  defaults, artwork CHECK rejecting `javascript:`/`data:`, the containment
  predicate, and **staff refused / admin and super admin allowed**.
- Applied to production: **no**. No SQL has been run against
  `fhrmsrumsraprvutrpeo`. Migration 0114 is likewise still unapplied; it is *not* a
  dependency of this PR's work, only of switching the studio's ten slots on.

## 6. Quantity-first — audited, no defects found

`tests/quantity-audit.test.ts` (18 assertions) covering: slabs never span a case,
inactive and case-filling slabs dropped, the stored half-open `[min, max)` bound
converted to the inclusive bound a shop reads (so "1–11" cannot promise the 12th
piece at the lower rate), exactly one current slab, the current slab on both
sides of every boundary, no negative or invented saving, non-uniform ladders
preserved rather than filled in, the next-unlock hint computed from real rates,
and the sheet/cart rules agreeing on MOQ, step, stock and the 9999 cap.

Two things worth recording because they looked like bugs and were not: the
engine's half-open convention is deliberate (migration 0022 documents it), and
`currentTierFor` reads the *stored* tiers while the table shows a *filtered* set —
which is correct, because the filtered set is what the cart can actually charge.

## 7. Compare removal — verified, with a guard that fires

Removed from both platforms in the previous segment. This segment added
`tests/compare-removal-regression.test.ts`, which checks the **shape** of the
feature rather than the word: no compare route/component/screen/view-model, no
`href` to one, no compare store or context, no compare button or aria-label. It
ignores `compareTo`, `localeCompare`, `compareAndSet` and the ordinary phrase
"compare prices".

The guard was verified to actually fail: a temporary
`app/retailer/compare/page.tsx` with a link to it made 2 assertions fail, and was
then removed.

## 8. Security audit

`tests/banner-security-audit.test.ts` (14) plus the database tests above.

| property | status |
|---|---|
| only admin/super admin manage banners (UI **and** database) | ✅ 0115 closes the staff gap (`db`) |
| retailer blocked from banner admin | ✅ `db` |
| public sees only published + eligible | ✅ rule + `db` |
| schedule start/end respected | ✅ rule |
| device targeting | ✅ rule |
| audience targeting | ✅ rule |
| per-retailer scope | ✅ rule + `db` |
| internal admin notes never exposed | ✅ separate table, admin-only policy |
| uploads validated server-side | ✅ route delegates; bucket is raster-only |
| no fake analytics | ✅ only 2 event types, server-derived day, salted session hash, admin-only read |
| existing RLS preserved | ✅ `banners_read` untouched; brand writes narrowed (0114) |

## 9. Web testing gate — green

- TypeScript: clean (`tsc --noEmit`)
- ESLint: clean (repo-wide, 0 errors 0 warnings)
- Vitest: **255 files / 3779 tests pass** (measured locally on this commit)
- PWA production build: **passes** (`next build`, 200+ routes, `/api/media/upload`
  registered as a dynamic route)
- CI web job on this branch: typecheck ✅, lint ✅, tests and build run in CI too

## 10. Android — the exact blocker, stated plainly

**I cannot report Android as passed, and I am not going to.**

The local sandbox has no Java, no Android SDK, no Gradle, no build tools, and no
way to get them: `apt-get` has no `default-jdk` package, and GitHub release
assets (where Temurin lives) are unreachable from this sandbox — the certificate
for `release-assets.githubusercontent.com` fails, so a JDK download is impossible.

So the build is executed in CI instead: `.github/workflows/android-apk.yml`
(JDK 17, `android-actions/setup-android`, `platforms;android-36`,
`build-tools;36.0.0`, then `./gradlew --no-daemon testDebugUnitTest lintDebug
assembleDebug`).

**Result on `e3f8114` — CI run `46252503513`, all three jobs green:**

| job | result |
|---|---|
| Web typecheck, lint, tests, build | **success** |
| Production probe | success |
| Android unit tests, lint, debug APK | **success** |

Gradle steps that actually ran: `Validate Gradle wrapper` → `Set up JDK 17` →
`Set up Android SDK` → `Install pinned Android SDK packages` → `testDebugUnitTest`
+ `lintDebug` + `assembleDebug` → `Verify debug APK identity, version, and signing`
→ `Build unsigned release APK and AAB` → `Upload debug APK`.

Artifacts produced: `maharani-traders-debug-apk` (**15.78 MB**),
`maharani-traders-release-artifacts` (8.76 MB), `android-reports` (458 KB).
65 Kotlin test source files / 561 `@Test` cases compile and pass in that run.

### Getting there took four runs, and three of the failures were real bugs

This is the part that matters, because a green tick that arrived on the first try
would have proved nothing:

1. `ProductGrid.kt` had **three stray commas** in its parameter list. A syntax
   error — and it made four unrelated screens report the misleading
   `No value passed for parameter '<no name provided>'`. The screens were fine;
   the signature was broken.
2. `PromoBanner` declared **six** fields while `PromoBannerDto` carried the whole
   studio payload, and `CatalogMapper.banner` copied six and discarded the rest.
   So on Android the mobile rendition, countdown, focal point and layout **never
   reached the UI at all** — the studio was inert on the native app.
3. `BannerCarousel` referenced `imageUrlMobile` before the model had it.
4. Two CI configuration faults made these invisible at first: the web job failing
   at lint **skipped the Android job entirely**, and the Android job itself
   declared `needs: web`. Both fixed — the two jobs no longer gate each other, so
   a native compile error can never again be hidden by a web lint slip.

New Kotlin tests: `BannerMapperTest` (6) asserts on the MAPPING, because the JSON
always parsed — a serialization test could never have caught the dropped fields.

**What this does NOT prove.** It compiles the Kotlin, runs the unit tests and
produces a signed-status-verified debug APK. It is **not** verification on a
device or emulator. Home, banner carousel, all placements, brand showcase, brand
detail, quantity sheet, cart quantity editing, orders navigation, bottom nav and
dark/light themes remain **unverified on hardware** in this session. The APK
exists and can be installed; nobody has installed it here.

## 11. Known blockers and what would unblock them

| blocker | unblocks with |
|---|---|
| Android verification on a device | install `maharani-traders-debug-apk` from CI run `46252503513` and smoke-test it by hand; no emulator exists in this sandbox |
| 0114/0115 live | owner approval (see `docs/MIGRATION-0114-0115-REVIEW.md`, option a/b/c) |
| banner analytics showing anything | real traffic after 0114 is applied; the page correctly reports "no data yet" before that |
| brand showcase with real records | brands and logos entered through the admin UI; no fixtures were invented |

## 12. Files added or changed in this final segment

Added: `supabase/migrations/0115_banner_surface_targeting.sql`,
`supabase/rollbacks/0115_…down.sql`, `app/api/media/upload/route.ts`,
`docs/MIGRATION-0114-0115-REVIEW.md`, `docs/BANNER-AUDIT-120.md`,
`tests/banner-surface-targeting.test.ts`, `tests/banner-surface-targeting-db.test.ts`,
`tests/banner-security-audit.test.ts`, `tests/media-upload-progress.test.tsx`,
`tests/quantity-audit.test.ts`, `tests/compare-removal-regression.test.ts`.

Changed: `lib/storefront/banner-eligibility.ts`, `lib/retailer/placement-banners.ts`,
`lib/retailer/home-data.ts`, `lib/mobile/catalog.ts`,
`lib/mobile/catalog-service.ts`, `lib/admin/banner-studio.ts`,
`lib/admin/banners-actions.ts`, `components/admin/banner-studio-form.tsx`,
`components/media/media-upload-field.tsx`, `components/retailer/promo-carousel.tsx`,
`app/admin/banners/page.tsx`, `app/admin/banners/[id]/page.tsx`, the six placement
pages, `BannerCarousel.kt`, and the two migration-pin assertions.
