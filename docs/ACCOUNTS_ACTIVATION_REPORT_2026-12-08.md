# Activation report — Business Admin & Chartered Accountant separation

Date: 2026-12-08 · Branch `arena/b0a314f0-maharani-mart` · Commit `c09ae4f` ·
Pull request **#155** (open, **not merged**)

Nothing in this report changed production. No migration was applied, no
environment variable was changed, no account was created and no invitation was
issued.

---

## 1. Production deployment — verified state

| Item | Verified value |
|---|---|
| `main` at inspection (`fff8096`) | PR #154 merged |
| Production deployment | `dpl_Hd825JnELgPm3mq6F5oFEXcuraoz`, built from the **same** commit — no deploy drift |
| Production domain | Serves that deployment |
| This PR | Adds `/admin/accounts`, `/ca/reports`, `/api/ca/reports/*` and the 0128/0129 database surface; **not deployed** |

If this branch were deployed before its migrations, the two new pages would fail
at query time (their table/functions do not exist in production). Deploy and
migration apply must be a single approved window, **migrations first**.

## 2. Supabase migration history — verified state

Official project only: **Maharani-mart**, ref **`fhrmsrumsraprvutrpeo`** (PG 17.11).

* Recorded history ends at **`0122_gaya_delivery_pins`**.
* **Pending: 0123 → 0129 (7 migrations)** — including, for the first time here,
  0123, 0124, 0125 (not previously applied either).
* 0128 / 0129 are **not applied**: zero of their functions exist, `account_invites`
  does not exist.
* 0126 / 0127 objects **are** present (`single_seller_status`,
  `uq_sellers_single_active`, `trg_guard_profile_privileged_columns`) even though
  their versions are absent from history — i.e. changes exist outside the ledger.
  Absence from history is *pending*, not proof of absence; out-of-band drift is
  not excluded.
* Catalog: 138 public tables, **138 with RLS**, 520 policies.
* Application↔production static drift: **clean**, apart from the four objects
  0129 adds.
* Backups: Free plan, provider-managed daily backups. **Retention and restore
  procedure were not verified** — confirm a recovery point before applying.

Details: `docs/supabase/REMOTE_MIGRATION_STATUS_2026-12-08.md`.

## 3. Business Admin — implementation status

**Implemented (0128), tested, unapplied.** Role `business_admin`:

* route allowlist only (`/admin/dashboard`, `products`, `catalog`, `inventory`,
  `warehouses`, `orders`, `delivered`, `returns`, `retailers`, `collections`,
  `reports`, `compliance`, `support`, follow-ups/visits/notifications);
* Control Center, Accounts, Database Management, System Usage, Team, Pricing,
  Memberships, Wallets, Content, Branding, Storefront, App Distribution, Audit
  logs, Coupons, Targets, Commissions, Areas, Cleanup → redirect to
  `/unauthorized`;
* database-side: `is_staff_or_above()` yes, `is_admin_or_above()` no, so 0052's
  guard refuses price/cost/GST/HSN and pack-price edits, and product creation is
  refused; self role change raises; promoting others / deactivating the CA
  changes 0 rows (verified by reading the rows back);
* cannot invite accounts; cannot mint a Super Admin.

## 4. Chartered Accountant — invitation and read-only status

* Created only by a Super Admin invitation (`/admin/accounts`) with a real,
  owner-supplied address, 1–168 h expiry, single use, revocable.
* Holds exactly two read-only permissions; `/ca/reports` is its only surface.
* Reads sales register, HSN/tax summary (recorded codes and rates only,
  `rate_verified=false`), purchase register (recorded cost, no purchase-GST
  claim), credit/debit notes, and the GSTR-1/3B preparation pack.
* Every payload: `preparation_only=true`, `filed=false`, `gstn_integrated=false`,
  plus explicit missing inputs. No GSTIN, HSN, rate, invoice series, TCS amount
  or CGST/SGST split is invented.
* Database: `ca_readonly_deny` RESTRICTIVE policy blocks direct reads/writes;
  the report RPCs are SECURITY DEFINER with a shared guard, `anon` cannot execute
  them.
* Not enabled: no CA account exists.

## 5. Exact routes per role

| Role | Routes |
|---|---|
| `super_admin` (Ayush Kumar) | every `/admin/*`, incl. `/admin/accounts`, `/admin/control-center`, `/admin/database-management`, `/admin/system-usage`; plus `/ca/reports` for oversight |
| `business_admin` (AJAY GENERAL) | the 16-page operational allowlist above; no `/admin/accounts`, no `/ca/*`, no Control Center |
| `chartered_accountant` | `/ca/reports`, `/api/ca/reports/{sales-register,hsn-summary,purchase-register,credit-debit-notes,gst-preparation}` (CSV export). No `/admin/*`, no `/retailer/*`, no `/staff/*` |
| `admin` | existing admin pages minus database/system-usage/accounts; may read `/ca/reports`; cannot invite |
| `staff`, `salesman`, `retailer` | unchanged |
| `seller` | retired (0110 → briefly 0126 → 0127); no workspace, not assignable |

## 6. Tests and CI — exactly what ran

| Check | Command | Result |
|---|---|---|
| Full suite (on this commit) | `npx vitest run` | **291/291 files, 4256/4256 tests, exit 0** |
| CA authorization + negatives | `vitest tests/ca-authorization-db.test.ts` | **38/38** |
| Invitations / expiry / revocation / escalation | `vitest tests/accounts-invitations-db.test.ts` | **28/28** |
| Role + permission matrix | `vitest tests/account-roles-and-permissions.test.ts` | **87/87** |
| Migration idempotency + rollback | `vitest tests/account-migrations-rollback-db.test.ts` | **5/5** |
| RLS / catalog invariants | `vitest tests/migration-catalog-invariants.test.ts` | **14/14** |
| Migration rehearsal 0103→0129 + parity | `vitest tests/migration-rehearsal-0103-to-0117-db.test.ts tests/migration-validation-0103-to-0109-db.test.ts` | **5/5** |
| Typecheck | `npx tsc --noEmit` | **exit 0** |
| Lint | `npx eslint .` | **0 problems** |
| Production build | `npx next build` | **exit 0**, `/admin/accounts`, `/ca/reports`, `/api/ca/reports/[report]` present |
| Web/PWA route checks | covered by the suite (`pwa-install-standalone`, route tests) | pass |
| Android CI | no Android workflow run was triggered by this branch; nothing claimed | not run |

Repairs made so the suite is genuinely green (previously failing on `main`):
stale 0126-marketplace assertions in `phase3-business-rules`,
`policy-shell-links`, `pr126-migration-review-db`, `legal-registry`; migration
pins in `migration-validation`/`migration-rehearsal` (now 0129);
`page-guard-consistency` role-regex bug (`business_admin:` was being parsed as
`admin:`); `ASSIGNABLE_ROLES` no longer offering `seller`.

`content/site-pages.seed.json` was re-synced by its own generator to match the
current page sources (escaping + single-seller wording). Migration 0105 is
unchanged, nothing is published, and it remains a draft seed.

## 7. Remaining owner / CA decisions

1. **Verified GSTIN** and registered address for AJAY GENERAL.
2. **Invoice series** — must be owner/CA supplied; nothing is generated today
   (`getTaxInvoiceReadiness()` is permanently `false`).
3. **CA-confirmed HSN / category GST rates** — recorded rates are not a
   determination.
4. **Written Section 52 TCS determination** (applicability, rate, effective
   date, filing responsibility) — still PENDING.
5. **Place-of-supply split** (CGST/SGST vs IGST) rules for this business.
6. **May the Business Admin change retail prices?** Currently refused
   (admin-only). Say so explicitly if that should change.
7. **Which customer fields may the CA see?** Currently aggregate reports only; no
   customer list.
8. **Recovery point** confirmation before the migration window.

## 8. Are invitations safe to enable?

**Not yet — and they are not enabled.** The mechanism is safe by construction
(Super Admin only, invitation-only roles, one live invite per address, expiring,
single-use, revocable, audited, refuses unproven addresses). It becomes
*usable* only after:

1. 0123 → 0127 are applied (worth noting 0123–0125 have never been applied);
2. 0128 and 0129 are applied;
3. the existing Super Admin is confirmed able to sign in;
4. the owner supplies **real, verified email addresses** for Ajay Kumar and for
   the CA — no address in this change was invented, and the app has no default;
5. the invitation link is delivered over a channel the owner controls.

Until then, no account, invitation or credential exists.

## 9. What is explicitly *not* done

* No production migration, RLS change, environment variable or deployment.
* No user account, invitation, password or email address created.
* No GSTIN, HSN code, GST rate, invoice series, TCS rate or legal text invented
  or published; no GSTN filing or integration claimed.
* No multi-seller marketplace, no supplier-as-seller path.
* Nothing merged; `main` is untouched by this PR.
