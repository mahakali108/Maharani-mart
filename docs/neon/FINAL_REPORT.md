# Final report — Supabase Auth + Neon PostgreSQL migration

Branch `arena/78257db7-mahrani-mart` · base commit `c32f26205ca67eada01066cde99bd9f9aeee6f51`
Date 2026-12-19 · Prepared by the engineering agent, for the repository owner.

> **Overall status: PARTIAL · production readiness: NOT READY.**
> The Neon foundation is implemented and tested locally. The application has not
> been cut over, no production database was touched, and no Neon or Supabase
> project was contacted. Nothing was pushed, no PR was created, nothing was
> deployed, no account or role was created or changed.

## 1. Starting commit and working state

* Starting commit: `c32f26205ca67eada01066cde99bd9f9aeee6f51` (`main`, merge of PR #157).
* Working tree at start: **clean** (`git status --porcelain` empty). No user work
  was stashed, discarded or overwritten.
* No destructive git operation was performed; the branch was not renamed.

## 2. Files added / changed (58 paths in phase 1; phase-2 additions in §4b)

**Database schema — `neon/`**
`migrations/0001_foundation.sql`, `0002_identity_accounts.sql`, `0003_catalog.sql`,
`0004_inventory_supply.sql`, `0005_commerce.sql`, `0006_invoice_register.sql`,
`0007_settings_audit.sql`, `0008_migration_support.sql`; eight matching
`rollbacks/*.down.sql`; `data-migration/plan.json` (147 Supabase relations classified).

**Server data layer — `lib/db/`**
`types.ts`, `config.ts`, `errors.ts`, `client.ts`, `health.ts`, `pagination.ts`,
`sql.ts`, and repositories `products.ts`, `inventory.ts`, `orders.ts`, `payments.ts`,
`invoices.ts`, `settings.ts`, `audit.ts`, `identity.ts`.

**Authorization — `lib/auth/`**
`business-access.ts` (pure role/permission matrix), `business-identity.ts`
(server-only verify → read role from Neon → authorize).

**Tooling — `scripts/neon/`**
`schema.mjs` (checksummed, ordered, dry-run, rollback), `data.mjs` (resumable,
idempotent, checkpointed copy), `verify.mjs` (reconciliation), `inventory.mjs`
(generates the data inventory), `lib.mjs` (pure, tested helpers), `secret-scan.mjs`.

**Tests — `tests/`**
`helpers/neon-harness.ts` (real PostgreSQL 16 via PGlite) plus
`neon-schema-db`, `neon-repositories-db`, `neon-authorization`, `neon-config`,
`neon-migration-utility`, `neon-sql-safety`, `neon-health` (102 tests).

**Docs and configuration**
`docs/neon/{NEON_ARCHITECTURE,MIGRATION_GUIDE,ENVIRONMENT,MEDIA_PLAN,SECURITY_REPORT,SUPABASE_DATA_INVENTORY,TESTING_REPORT,BACKUP_RESTORE,PROGRESS,PORTED_PATHS,FINAL_REPORT}.md`,
`.env.local.example`, `README.md`, `package.json` (5 `db:*` scripts),
`package-lock.json` / `pnpm-lock.yaml` (`@neondatabase/serverless`).

~8 950 lines of new SQL, TypeScript, tooling, tests and documentation.

## 3. Architecture implemented

```
Supabase  → authentication + identity ONLY (GoTrue; auth.users.id is the anchor)
Neon      → ALL business data (schemas: business, identity)
Vercel    → hosting + server-side execution (no secret in browser code)
```

Enforced, not merely documented:

* `lib/db/client.ts` is `server-only`; a `NEXT_PUBLIC_*DATABASE/NEON/SECRET*`
  variable is a startup error;
* the only identity object in Neon is a projection (`identity.accounts`) keyed by
  the Supabase UUID — no password/hash/token/session column exists (schema test);
* business authorization reads the role from Neon after Supabase verifies the
  token; a `role` in a request body is ignored (test);
* the sole Super Admin is protected by a unique index; `seller` can only exist
  deactivated; no code path can create a second owner.

## 4. Status by area

| Area | Status | Evidence / limitation |
| --- | --- | --- |
| Codebase audit (tables, RLS, functions, routes) | **COMPLETE** | 129 migrations parsed; 147 relations extracted **from an executed migration chain**, not from names; inventory generated |
| Supabase identity-only | **PARTIAL** | New schema/repositories are identity-only; the existing application still stores business data in Supabase (no cutover) |
| Neon integration | **PARTIAL** | Data layer, transactions, pooling, timeouts, health check implemented and type-checked; never connected to a real Neon branch |
| Business schema | **PARTIAL** | 33 business tables + the `profiles` identity projection are copy-enabled = **33 of 110 business tables** (checkout/inventory/invoice core + pricing, transfers, inventory settings, notifications); 77 business tables have no Neon target yet |
| Data-migration utility | **COMPLETE (code) / NOT RUN** | Dry-run, checkpoints, idempotent upserts, secret refusal, reconciliation. No production data read |
| Reconciliation/verification | **COMPLETE (code) / NOT RUN** | 9 integrity checks + row counts + totals; exit-code driven |
| Authentication | **PRESERVED** | Supabase untouched; verification helper added but not end-to-end tested |
| Authorization | **COMPLETE (matrix + repo enforcement)** | Super Admin / Business Admin / CA / staff / salesman / retailer limits tested; four write paths wired (`inventory.adjust`, GRN create/confirm/cancel) and six inventory page reads authorized server-side; **not wired into every existing page** |
| Rate limiting | **COMPLETE (code) / PARTIAL (coverage)** | Database-atomic limiter (`business.consume_rate_limit`) applied to stock adjustment (30/actor/hour) and GRN create (60) / confirm (120); payment/invoice/order paths still unguarded |
| Media | **NOT STARTED (plan only)** | `MEDIA_PLAN.md`; URLs unchanged, nothing moved, nothing made public |
| CI | **UNCHANGED** | Existing workflow still runs typecheck/lint/tests/build; new `db:*` scripts are operator-run |
| GitHub | **UNTOUCHED** | No push, no PR, no merge, no release |


## 4b. Phase 2 — pricing, inventory operations, rate limiting, first cutover point

Scope: continue the port with real code, not a plan. Everything below was written,
type-checked, linted and executed against real PostgreSQL 16 (PGlite). **No Neon or
Supabase project was contacted, and no production SQL was executed.**

### New migrations (forward + rollback, applied in the PGlite harness)

| File | Contents | Why |
| --- | --- | --- |
| `neon/migrations/0009_pricing.sql` (+ down) | `business.schemes`, `business.price_lists`, `business.product_tier_prices`, enums `price_scope`/`transfer_status` | Pricing configuration with CHECK + partial-unique brakes instead of RLS |
| `neon/migrations/0010_inventory_operations.sql` (+ down) | `business.inventory_settings` (single row), `business.stock_transfers`, `business.stock_transfer_items`, `business.next_transfer_number()`, views `inventory_product_totals` / `inventory_expiry_report` | The two reporting **views** are rebuilt as queries, not copied tables; transfers get a sequence number and integrity CHECKs |
| `neon/migrations/0011_rate_limit.sql` (+ down) | `business.rate_limit_windows`, `business.consume_rate_limit()`, `business.prune_rate_limit_windows()` | One atomic upsert per hit; per-instance counters are not a limit on Vercel |

Data plan updated: `neon/data-migration/plan.json` now has **32 copy-enabled
relations — 31 business tables plus the `profiles` identity projection** (copy order
27–32: `inventory_settings`, `schemes`, `price_lists`, `product_tier_prices`,
`stock_transfers`, `stock_transfer_items`).
All six targets are executed by the migration chain, which
`tests/neon-migration-utility.test.ts` now verifies by **discovering** migration
files instead of a hard-coded list of eight.

### New code

| File | Purpose |
| --- | --- |
| `lib/db/repositories/pricing.ts` | Effective-price resolution mirroring `get_effective_price()` (retailer → scheme → area → base → null), price-list CRUD, tier prices, schemes |
| `lib/db/repositories/inventory-reports.ts` | Product totals, expiry buckets (driven by `inventory_settings`), keyset-paginated ledger, settings read/update |
| `lib/db/repositories/transfers.ts` | Transfer create/complete/cancel; batch locks in a fixed order, one transaction, ledger on both sides |
| `lib/db/repositories/warehouses.ts` | Neon twin of `lib/warehouse/resolver.ts` (0 / 1 / 2+ active rules, submitted-id verification) |
| `lib/db/repositories/rate-limit.ts` | `rateLimitKey()` (hashed bucket), `consumeRateLimit()`, `enforceRateLimit()` — fail-closed |
| `lib/business/inventory-operations.ts` | Server boundary: authorize → rate limit → one transaction (balance + ledger + audit) |
| `lib/business/action-errors.ts` | Maps internal errors to public text; never leaks a driver message |
| `lib/business/backend.ts` | `BUSINESS_DATA_BACKEND` switch (`supabase` default, `neon` opt-in, anything else throws) |
| `lib/admin/inventory-actions.ts` (edited) | **First cutover point**: `createStockAdjustmentAction` routes through Neon only when the flag says so; the Supabase RPC path is unchanged otherwise |

### New tests

| File | Cases | Proves |
| --- | --- | --- |
| `tests/neon-pricing-inventory-ops.test.ts` | 28 | Price priority and validity windows, unique/negative rejections, totals arithmetic, `%` search escaping, offset paging, expiry re-bucketing after a settings change, keyset ledger paging, transfer completion / double-completion / full rollback / line mismatch / cancellation, limiter allow-deny-prune, authorization refusals for CA/staff/salesman/retailer and suspended accounts, rollback when the write fails, limiter exhaustion |
| `tests/neon-backend-switch.test.ts` | 8 | Switch defaults to Supabase, refuses unknown values, no `NEXT_PUBLIC_` reachable, public error text carries no driver detail, warehouse 0/1/2+ rules on Neon |

`tests/neon-sql-safety.test.ts` was **not** weakened: the new repositories use
static SQL with nullable predicates (`($1::uuid is null or col = $1)`) instead of
building WHERE fragments, and the query-text allowlist is unchanged.

## 4c. Explicit remaining-reference list (this is the honest scoreboard)

Regenerated by `node scripts/neon/audit.mjs` (never hand-edited) into
`docs/neon/REMAINING_SUPABASE_REFERENCES.md`. **The application has NOT been
migrated**: 908 business-data references across 76 tables (242 files) are still
served by Supabase, and 72 `rpc()` calls still execute Supabase SQL functions. The
number barely moves because each ported page keeps its Supabase branch until the
Neon path is verified on a real branch.

| Domain | References still on Supabase | Tables |
| --- | --- | --- |
| catalogue | 266 | 15 |
| customers | 232 | 16 |
| orders | 155 | 9 |
| operations | 103 | 15 |
| inventory | 65 | 11 |
| pricing | 37 | 4 |
| other | 19 | 1 |
| settings | 18 | 3 |
| finance | 14 | 2 |

Phase 3 closed the one known cross-backend read: `notifyLowStockIfNeeded()`
(`lib/inventory/alerts.ts`) no longer touches Supabase when the backend is Neon —
it reads `products`, `inventory_stock` and `inventory_settings` from Neon
repositories, picks recipients from `identity.accounts`, and writes through
`business.notifications` with a per-recipient dedupe key. The legacy Supabase
branch is still present for the default deployment.

Why phase 2 did not reduce this number: the new Neon code adds no Supabase calls,
and the one wired write path keeps its Supabase branch (`BUSINESS_DATA_BACKEND`
defaults to `supabase`). The count falls only when a ported path's Supabase branch
is DELETED, which happens per path after its Neon equivalent is verified on a real
branch. Deleting those branches now would break the default deployment.

Ported to Neon (repository + migration) but not yet cut over: products,
categories, brands, areas, warehouses, suppliers, product packs/images,
retailers + addresses + credit, inventory stock/batches/movements, GRNs,
orders/items/history/allocations, payment collections, platform settings, audit
logs, schemes, price lists, tier prices, inventory settings, transfers.

Not ported at all (no Neon table): banners, retailer carts, support tickets,
notifications, loyalty, AI logs and the remaining operations/finance tables —
listed one by one in `SUPABASE_DATA_INVENTORY.md` with `copyEnabled: false`.

## 4d. Phase 3 — inventory reads, GRN, alerts, and the first ported page set

Scope: continue the port with real code. Everything below was written, type-checked,
linted and executed against real PostgreSQL 16 (PGlite). **No Neon or Supabase
project was contacted, and no production SQL was executed.**

### Migrations

| File | What it adds |
| --- | --- |
| `0012_notifications.sql` (+ rollback) | `business.notifications`, `business.notification_logs`, their enums, dedupe unique index, unread partial index |
| `0013_grn_numbering.sql` (+ rollback) | `business.grn_number_seq`, `business.next_grn_number()` → `GRN-YYYYMMDD-NNNNN`, `grns_number_unique` |

### Repositories and boundaries

| File | What changed |
| --- | --- |
| `lib/db/repositories/grns.ts` (new) | Draft create (validated), list with keyset + per-page line counts, line read, **confirm** (row lock on the header, idempotent, batch merge only on the same expiry DAY, one `grn_receipt` ledger path through `adjustStock`), draft-only cancel |
| `lib/db/repositories/notifications.ts` (new) | Recipient lookup, dedupe-protected insert, unread/read counts |
| `lib/db/repositories/inventory-reports.ts` | `countStockWarehouses`, `movementsForReference` |
| `lib/db/repositories/products.ts` | `listActiveProductOptions` (bounded) |
| `lib/db/repositories/identity.ts` | `listActiveAccountIdsByRole` |
| `lib/db/repositories/transfers.ts` | `listTransferDetails`, `listBatchOptions` |
| `lib/business/grn-operations.ts` (new) | GRN create/confirm/cancel: authorize → rate limit → one transaction |
| `lib/inventory/alerts.ts` | Rewritten around one pure `buildAlerts()`; Neon branch writes notifications, legacy branch kept |
| `lib/inventory/loaders.ts` | Page read models: dashboard, expiry, transfers, movements, GRN list, GRN detail — each branches on `BUSINESS_DATA_BACKEND` with **no fallback** |
| `lib/admin/grn-actions.ts` | Three actions branch to the Neon boundary |

### Pages actually switched to Neon

`app/admin/inventory/page.tsx`, `expiry`, `transfers`, `movements`, `grn`,
`grn/[id]`, `batches`, `low-stock` — see `PORTED_PATHS.md` for what each loader
queries.

### Tests added

`tests/neon-notifications-alerts.test.ts` (10 tests) and thirteen new cases in
`tests/neon-pricing-inventory-ops.test.ts` (28 → 41): GRN numbering/confirm/merge/
validation, the GRN server boundary, and the four page read models (batch paging,
expiry windows, escaped search, low-stock buckets, 30-day fast movers).

### What phase 3 did NOT do

Inventory reports page and its CSV export, transfer create/complete/cancel actions,
inventory settings action, batch-loss action. (The low-stock page IS ported; its
Supabase branch keeps the admin-gated `rpc('admin_top_products')` and the test now
asserts that call in the loader.) No catalogue, supplier,
retailer, checkout, order, payment or invoice page is wired. Still no real Neon
branch, no live auth, no deployment.

## 5. Tests executed — exact results

| Command | Result |
| --- | --- |
| `npx tsc --noEmit` | 0 errors (phase 2, after all new code) |
| `npx eslint .` | 0 errors, 0 warnings (phase 3 re-run, after fixing one unused import) |
| `npx vitest run` | **315 files / 4619 tests passed**, 0 failed (549.9 s) — final run |
| `npx vitest run tests/neon-` | **10 files / 161 tests passed** — final run |
| `npx next build` | compiled successfully in 22.0 s, 120 static pages, exit 0 — final run |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 7 advisories, dev-only vitest/tinypool toolchain |
| `node scripts/neon/secret-scan.mjs` | clean (phase 2 re-run) |
| `node scripts/neon/audit.mjs --check` | exit 1 — 908 business-data Supabase references remain (expected, not a regression) |
| CLI guards without env vars | exit 1, naming the missing variable only |

Not tested: real Neon connection, live Supabase auth, true multi-connection
concurrency, live data copy, storage, Android Gradle suite, Vercel deployment.

## 6. Security findings (full detail in `SECURITY_REPORT.md`)

Implemented: server-only credentials, SSRF/injection-safe SQL construction,
parameterised queries, IDOR scoping on every customer read, role source of truth in
the database, append-only audit/stock ledgers, error and log redaction, bounded
queries, transaction timeouts, fail-closed invoice compliance gates, secret scan.

Open: application cutover incomplete (S1), rate limiting wired to four write paths only (S2),
no dual-control payment verification (S3), dev-only dependency advisories (S4), no
independent security review (S5), backup/restore not evidenced (S6), least-privilege
DB role documented but not applied (S7), owner URL used in the template (S8).

## 7. Unresolved issues / blockers

1. **Application wiring** — pages, server actions, admin and mobile APIs still read
   Supabase (908 references, 242 files). Four write paths and eight inventory page
   reads can be switched (`PORTED_PATHS.md`); none has been exercised through a
   running Next.js server or a real Neon branch. This is the largest remaining task
   and the reason the status is PARTIAL, not COMPLETE.
2. **77 business tables have no Neon counterpart** (site content, banners, coupons,
   loyalty, support, delivery/returns, AI forecasting, staff targets, and the
   retired marketplace tables that should stay retired).
3. **Real-environment verification** — a Neon development branch and a Supabase
   project are required for connection, auth and copy verification. Not available
   here, and deliberately not requested in chat.
4. **RLS parity** — Supabase RLS still protects the code paths that remain on
   Supabase. Neon has no RLS by design (no browser access); the equivalent control
   is server-side authorization plus a least-privilege role, which is documented
   but must be applied in the Neon console.
5. **Media migration** — plan only.
6. **Cron/AI retention jobs** still Supabase-backed.
7. **Backup/restore evidence** — console action; `BACKUP_RESTORE.md` records the
   drill that must be performed.

## 8. Exact next steps (in priority order)

1. **Finish the inventory workspace.** Batches page, low-stock page (keep
   `rpc('admin_top_products')`, asserted by `tests/security-phase0-app.test.ts`),
   reports page + CSV export, transfer create/complete/cancel actions, inventory
   settings action, batch-loss action. Repositories for all of these exist except
   the export query; each port is loader → cutover branch → test.
2. **Catalogue + pricing screens.** `app/admin/products`, `app/admin/categories`,
   `lib/admin/pricing-actions.ts`, `lib/admin/tier-pricing-actions.ts` map onto
   `products.ts` and `pricing.ts`; the effective-price preview should call
   `resolveEffectivePrice()` and stop using the `get_effective_price` RPC.
3. **Suppliers and purchase orders.** `suppliers`/`grns` repositories exist and GRN
   posting is transactional; supplier CRUD is the missing half of procurement.
4. **Extend the limiter** (`consumeRateLimit`) to payment, invoice, order and portal
   mutations — the primitive, its SQL and its tests already exist.
5. **Retailer, checkout and order paths.** Checkout must keep its idempotency key,
   deterministic lock ordering and oversell refusal; every customer read stays
   scoped by the resolved account id (IDOR tests already in place).
6. **Payments and invoices.** Repositories are tested; the routes and the
   readiness gate still run on Supabase.
7. Create the `maha_app` least-privilege role; verify DDL is refused from it.
8. On a **Neon development branch** (owner-provided), run:
   `schema.mjs --apply` (now 13 files), `data.mjs --apply --tables=products,categories,product_packs`,
   then `verify.mjs --record`; record the report. Then run the ported paths against
   it with `BUSINESS_DATA_BACKEND=neon` and compare results with Supabase.
9. Enable Neon PITR/backup retention and run one restore drill.
10. Only then plan a production cutover window (guide § 7) — with the owner's
   explicit authorization, a read-only Supabase window, and a rollback branch.

9. Only then plan a production cutover window (guide § 7) — with the owner's
   explicit authorization, a read-only Supabase window, and a rollback branch.

## 9. Explicitly NOT done

No production SQL. No Supabase data modified. No Neon project created or
configured. No Vercel environment variable changed. No deployment. No user
account created, invited or activated. No live role changed. No media moved. No
push, no PR, no merge. No claim of production readiness, security certification,
GST filing or GSTN integration.

## 10. Final verification run (this branch, before the pull request)

| Command | Exit | Result |
| --- | --- | --- |
| `npx tsc --noEmit` | 0 | no type errors |
| `npx eslint .` | 0 | 0 errors, 0 warnings |
| `npx vitest run` | 0 | **315 files / 4619 tests**, 0 failed (549.9 s) |
| `npx vitest run tests/neon-` | 0 | **10 files / 161 tests**, 0 failed |
| `npx next build` | 0 | compiled in 22.0 s, 120 static pages |
| `npm audit --omit=dev` | 0 | 0 vulnerabilities |
| `node scripts/neon/secret-scan.mjs` | 0 | clean |
| `node scripts/neon/audit.mjs --check` | **1** | 908 business-data Supabase references remain — the honest, expected status |
| `node scripts/neon/inventory.mjs` | 0 | 147 relations, 34 copy-enabled |

Still NOT TESTED, unchanged by this branch: a real Neon branch, live Supabase auth,
multi-connection concurrency, the data copy against real data, storage/media,
Android Gradle, Vercel deployment. This branch was never deployed and no production
database, environment variable, account, role or media object was touched.
