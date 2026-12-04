# Launch status — 3 December 2026

Branch `arena/c496ab3f-maharani-mart`, head `ba90af77ef34637f43b20b7e3d7d000db0570945`.

This document states what has been **proven**, what is **prepared but not
executed**, and what is **blocked on an external party**. Nothing here claims a
production change that did not happen.

---

## 1. Repository work

| Item | Status |
|---|---|
| PR [#148](https://github.com/mahakali108/Maharani-mart/pull/148) | OPEN, mergeable, CI **green** at `ba90af7` |
| PR [#147](https://github.com/mahakali108/Maharani-mart/pull/147) | OPEN, mergeable, CI green at `1dcd3a1` |
| Merge order | **#148 → #147** (#147 touches files #148 introduces) |
| PR #146 (`arena/1f8a5c02-…`) | OPEN, CI **failing** — see §8 |

Local gate at `ba90af7`: **273 test files / 3,932 tests passing**, `eslint` clean,
`tsc --noEmit` clean, `next build` clean. CI job "Web checks (typecheck, lint,
tests, build)" run [47324726036](https://github.com/mahakali108/Maharani-mart/actions/runs/47324726036) succeeded end to end.

## 2. Wholesale pricing error — root cause and resolution

Production error: `Could not find the table 'public.wholesale_pricing_rules' in
the schema cache`.

- **Cause:** production is still at the `0103` baseline. The table is created by
  `0109_phase3_business_control.sql` (line 432), which was never applied. It is
  not empty, not missing a grant, and not hidden by RLS.
- **Not a fix:** reloading the PostgREST schema cache. There is no table to
  discover.
- **Repository side: resolved.** The read path
  (`lib/admin/wholesale-pricing-query.ts`) and the write path
  (`lib/admin/wholesale-pricing-actions.ts`) are correct and covered by tests;
  the missing object is purely a migration-ledger gap.
- **Production side: blocked** — see §7.

## 3. Migration chain and verified application status

`supabase/migrations/` holds 113 files. Nothing above `0103` has been applied to
the official project.

Verified on a disposable PostgreSQL instance by
`tests/migration-rehearsal-0103-to-0117-db.test.ts` (2 tests, passing):

| Proven | Detail |
|---|---|
| Fault reproduced first | `to_regclass('public.wholesale_pricing_rules')` is NULL on the 0103 baseline |
| Chain repairs it | After `0104 → 0117` every object the failing pages and both PRs need exists |
| Seed present | `wholesale_pricing_rules` has its singleton row (`id = 1`) |
| Re-runnable | A second pass of `0116` + `0117` neither duplicates the singleton nor corrupts state |
| No silent skips | The test fails if any migration above `0103` is missing from the rehearsed list |
| Least privilege | `0117` grants `super_admin_database_usage` to `service_role` only |

**Exact order for the approved window** (one file at a time, verify after each —
never batch):

```
0104_site_content_management
0105_seed_site_content
0106_first_super_admin_bootstrap
0107_restore_cost_price_column_lockdown
0108_publishing_integrity
0109_phase3_business_control
0110_retire_seller_supplier_marketplace
0111_storefront_branding
0112_maha_bazar_storefront_experience
0114_banner_studio_brand_showcase
0115_banner_surface_targeting
0116_app_distribution
0117_super_admin_system_usage
```

Runbook: `docs/release/PRODUCTION_MIGRATION_RUNBOOK_0116_0117.md`.

### Rollback coverage

Every migration above `0103` now has a down script **except `0107`**, which
intentionally has none — it is a pure column-privilege lockdown, and restoring
cost-price exposure to `authenticated` would be the unsafe direction.

`0114` was the only real gap and this branch closes it:

- `supabase/rollbacks/0114_banner_studio_brand_showcase.down.sql` — guarded by
  `maharani.allow_data_loss`, drops `quantity_offer_labels`, `banner_admin_notes`,
  `banner_events`, four indexes, and all 0114 columns. Column coverage was
  cross-checked against every `add column if not exists` in 0114.
- `tests/rollback-0114-db.test.ts` (2 tests, passing) proves it drops exactly what
  0114 added, keeps the base tables, and **refuses to discard real banner
  history** without explicit opt-in.

## 4. Business details — publication status

Owner supplied and confirmed. Encoded in
`supabase/publication/publish_business_identity_owner_confirmed.sql`:

| Field | Value |
|---|---|
| Legal seller / invoice issuer | Ajay General (proprietorship) |
| Brand | Maharani Traders |
| App / store name | Maha Bazar by Maharani |
| GSTIN | `10EGBPK4328A1Z8` (state code 10 = Bihar) |
| PAN | `EGBPK4328A` |
| Registered address | PLOT NO 231 BELAGANJ (GAYA JI ) BIHAR |
| Support phone | +91 8987023959 |
| Support email | maakalienterprisesb2b@gmail.com |
| Grievance officer | Ayush sahu |
| Grievance email | ayushsahu8987@gmail.com |
| Grievance address | ANDER BAZAR BELAGANJ (GAYA JI) |

**Status: PREPARED, NOT PUBLISHED.** The script has not been executed anywhere.
It is deliberately not a migration so `supabase db push` can never run it
automatically. It requires `0104`/`0105` to be applied first, a real super-admin
actor id, a verified backup, and an approved window.

Two things it deliberately refuses to do:

1. It never sets `verificationStatus = 'verified'` for the GSTIN. Portal
   verification is an external act; the value stays `pending_verification`, so
   the ordering readiness gate keeps refusing orders.
2. It never sets `isConfigured = true` on its own authority — a guard derives it
   from real populated fields.

Schema and Zod were verified before publication: `businessProfileSchema`,
`contactGrievanceSchema` and `orderingReadinessConfigSchema` in
`lib/admin/business-settings/types.ts` gate both the write and the read path, and
`tests/business-identity-publication-db.test.ts` covers them. Publishing to the
legacy project `gbxhmffsbfhdrfuwurx` is forbidden and never targeted.

## 5. Compliance checklist — actual statuses

From `docs/release/LEGAL_TAX_READINESS.md`. No item is marked complete without
evidence.

| # | Requirement | Status |
|---|---|---|
| 1.1 | GSTIN supplied exactly as on certificate | **Supplied by owner**; portal verification **not done** |
| 1.2 | Legal name + registered address for invoice | Supplied by owner |
| 1.3 | Invoice series + FY prefix | **Open** — owner |
| 1.4 | HSN codes and rates for cosmetics / non-food FMCG | **Open** — CA-signed list required; none invented in code |
| 1.5 | Invoice issuer = proprietorship for all own-stock sales | Stated in policies; **needs one-line owner confirmation** |
| 1.6 | Do not publish GSTIN before CA confirms display | Honoured — nothing published |
| 2.1 | Grievance officer details current and monitored | Details supplied; **monitoring unverified** |
| 2.2 | 48 h / one month become commitments or stay targets | **Open** — owner |
| 2.3 | Mailbox can receive and retain complaints | **Unverified** |
| 2.4 | Which e-commerce / consumer-protection duties apply | **Open** — CA/advocate |
| 3.1–3.7 | Data flows, retention, consent, processors, DP request route | **Open** — owner + CA; policy text still carries three "require verification" sentences |
| 4.1–4.5 | Commission, TCS/TDS, liability, invoicing | **Open** — CA/advocate |
| 5.1–5.2 | Marketplace operation, s.52 TCS / s.194-O TDS | Marketplace **retired** by `0110`; TCS/TDS **not applicable to own-stock**, but not CA-confirmed |

Two concrete leak checks on the repository, both clean:

- **Own-stock only:** `0110_retire_seller_supplier_marketplace.sql` retires the
  marketplace; the public policy text now says the third-party marketplace "has
  been discontinued" and the seller/invoice issuer is the AJAY GENERAL
  proprietorship.
- **No food:** the prohibited-items page bans food and drink explicitly, the
  policies state food is excluded from current scope, and the only `food`
  occurrences in code are the `food_blocked` compliance option and those
  prohibition texts. No food product is sellable.

## 6. Product creation and publication, and the COD order flow

Proven end to end on disposable data by
`tests/full-journey-product-to-order-db.test.ts` (2 tests, ~5.8 s) with **nothing
bypassed**:

1. Admin creates a draft product.
2. Classification, label evidence, review, approval, activation.
3. Publication → the retailer sees it in the catalog.
4. Quantity and cart GST math: 3 pcs @ ₹100 → GST ₹45.76, subtotal ₹254.24.
5. Address + serviceable PIN check.
6. COD order placed through `create_order_atomic` → **₹300 total**.
7. Super Admin sees it as `pending`; transition to `confirmed` becomes visible to
   the retailer; stock decrements 10 → 7.
8. Replay returns the **same order id**, `replayed: true`, stock stays 7, one
   order row, and **zero `payment_collections` rows** — i.e. the order is
   genuinely unpaid COD and was not marked paid.

The second test proves the negative: an unpublished draft is invisible to
retailers, is not sale-eligible, and cannot be ordered.

**What this is not:** it is not a live production order. Production has no
applied schema above `0103` and the ordering gate is closed, so no real order can
be placed on the live site yet.

## 7. Blocking external dependencies

**Production remains unreachable from this environment.** The Supabase connector
is enabled and healthy, but `list_projects` returns only `xjjfddmusjwimqrgrbbi`
("mahakalitraders's Project", ACTIVE_HEALTHY) and `mhbfkjneceqtrfkhbwpj`
("Mahaai", INACTIVE). The official project `fhrmsrumsraprvutrpeo` is **not in
that organization** — every access attempt returns HTTP 403. There is no
`VERCEL_TOKEN`, no `SUPABASE_*` / `DATABASE_URL`, and no `psql` / `pg_dump`
client binary. Re-authenticating the connector will not grant project-level
access to a project in a different organization.

Consequently these cannot be done by the agent and need the owner:

1. **Grant project access** to `fhrmsrumsraprvutrpeo` (or run the runbook
   themselves in an approved window).
2. **Verified restorable backup** of the official project before any migration.
   This has **not** been rehearsed — it cannot be, with no reachable backup.
3. **Isolated staging project** for the end-to-end rehearsal including a real
   checkout and a real product publication.
4. **GSTIN verification** against the GST portal, then flipping
   `verificationStatus` in Super Admin.
5. **CA review** — HSN/rates, TCS/TDS applicability, invoice series (§5).
6. **Legal review** — liability, indemnity, retention, consent (§5).
7. **Owner + security sign-off** and a freeze window for the apply.

## 8. Android / PWA

| Check | Result |
|---|---|
| PWA manifest | Served by `app/manifest.ts` at `/manifest.webmanifest` — standalone display, `id: '/'`, scope `/`, theme `#7900B8`, 192/512 + maskable icons |
| Icons present | `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png` |
| Service worker | `public/sw.js`, deliberately caches no authenticated HTML or user data |
| Tests | 11 files / **170 tests passing** across `pwa*`, `android-*`, `service-worker-register` |
| Signed APK | **None built.** PR #146 is the signing/recovery work and is unmerged with a failing CI job `Unit and integration tests` on its own branch (`arena/1f8a5c02-maharani-mart`), which this session cannot push to. Failure is an assertion on workflow YAML content, not app code. |
| Device install / store acceptance | **Not verified** — needs a signed build first |

## 9. Summary of what is genuinely blocked vs. done

**Done and provable:** full product→order journey incl. truthful COD, migration
rehearsal 0103→0117, complete rollback coverage, business-identity publication
script ready and schema-verified, compliance status audited honestly, PWA
verified, 273/3,932 tests green, CI green.

**Blocked on the owner / external parties:** production project access, backup,
staging project, GSTIN portal verification, CA review, legal review, signing key
and store submission, approved migration window.
