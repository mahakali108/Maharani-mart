# Migration progress — Supabase Auth + Neon business data

Branch `arena/78257db7-maharani-mart` · base `c32f26205ca67eada01066cde99bd9f9aeee6f51`
Owner of this file: the engineering agent. It is updated as work proceeds and is
the single place to answer "what is left?".

Status vocabulary (never upgraded without evidence): **COMPLETE**, **PARTIAL**,
**BLOCKED**, **NOT TESTED**, **NOT READY**.

## Headline

| Metric | Value | How it was measured |
| --- | --- | --- |
| Supabase relations classified | 147 | executed migration chain → `neon/data-migration/plan.json` |
| Business relations (`B`) | 110 | same |
| Business tables with a Neon counterpart | 33 (+ the `profiles` identity projection = 34 copy-enabled) | `node scripts/neon/inventory.mjs` |
| Business tables with no Neon counterpart | 77 | 110 − 33 |
| Supabase business-data references in app code | 909 across 244 files | `node scripts/neon/audit.mjs` (`--check` exits 1 while > 0) |
| `rpc()` calls still executed on Supabase | 72 | same |
| Neon migrations | 13 forward + 13 rollback | `neon/migrations`, `neon/rollbacks` |
| Neon test files / tests | 10 / 157 | `npx vitest run tests/neon-` |

**Nothing is claimed as migrated.** The application still reads its business data
from Supabase unless `BUSINESS_DATA_BACKEND=neon`, and even then only the paths in
`PORTED_PATHS.md` use Neon.

## Phase status

| Phase | Area | Status | Evidence / remaining work |
| --- | --- | --- | --- |
| A | Repository + schema audit | **COMPLETE** | 129 Supabase migrations executed, 147 relations classified, audit script + generated reports |
| B | Neon schema + migration tooling | **PARTIAL** | 13 migrations, checksummed runner, dry-run copy, reconciliation, secret scan. Remaining: 77 tables |
| C | Inventory, pricing, stock, transfers, GRN | **PARTIAL — substantial** | Repositories for stock/transfers/GRN/reports/settings/pricing/notifications; pages ported: dashboard, expiry, transfers, movements ledger, GRN list, GRN detail, batches, low-stock; actions ported: stock adjustment, GRN create/confirm/cancel; alerts ported. Remaining: inventory reports page + export, transfer actions, inventory settings action, batch-loss action |
| D | Product catalogue + categories | **PARTIAL** | Neon `products`/`categories`/`brands`/packs/images repositories exist; no admin/catalogue page is wired yet |
| E | Suppliers + procurement | **NOT STARTED** | `business.suppliers`/`grns` exist and GRN posting works; supplier CRUD + purchase orders are absent |
| F | Retailers + customer data | **PARTIAL (schema only)** | Tables + repositories for retailers/addresses/credit exist; no page wired |
| G | Orders + checkout | **PARTIAL (repositories only)** | `orders.ts` tested (idempotency, oversell, ledger); checkout still Supabase |
| H | Payments + invoices | **PARTIAL (repositories only)** | `payments.ts`, `invoices.ts` tested; no route wired |
| I | Reports, settings, audit | **PARTIAL** | `settings.ts`, `audit.ts` repositories; admin console still Supabase |
| J | Full application wiring | **PARTIAL** | See `PORTED_PATHS.md`; 909 references remain |
| K | Security, rate limiting, performance | **PARTIAL** | Limiter used by stock adjustment + GRN create/confirm; payment/invoice/order/portal paths still unguarded |
| L | Data migration + reconciliation tooling | **COMPLETE (code) / NOT RUN** | Never executed against a real database |
| M | Media/storage audit | **PARTIAL** | `MEDIA_PLAN.md`; no code change, nothing moved |
| N | Full regression | **PARTIAL** | Commands + results in `TESTING_REPORT.md`; real-Neon and live-auth runs are NOT TESTED |
| O | Final readiness audit | **PARTIAL** | This file + `FINAL_REPORT.md` |

## Completed in this session (beyond phase 2)

* `0012_notifications.sql` + rollback — `business.notifications`, `business.notification_logs`, enums, partial indexes.
* `0013_grn_numbering.sql` + rollback — sequence-backed `business.next_grn_number()` (`GRN-YYYYMMDD-NNNNN`).
* Repositories: `notifications.ts`, `grns.ts`; helpers added to `identity.ts`, `inventory-reports.ts`, `products.ts`, `transfers.ts`.
* `lib/inventory/alerts.ts` — rewritten around one pure rule (`buildAlerts`) with a Neon path and the legacy Supabase path.
* `lib/inventory/loaders.ts` — page-level read models (dashboard, expiry, transfers, movements, GRN list, GRN detail) with server-side authorization on the Neon path.
* Pages switched to loaders: `app/admin/inventory/page.tsx`, `.../expiry`, `.../transfers`, `.../movements`, `.../grn`, `.../grn/[id]`.
* `lib/business/grn-operations.ts` + `lib/admin/grn-actions.ts` — GRN create/confirm/cancel behind the cutover flag with authorization and rate limiting.
* Batches page (`listBatchInventory`) and low-stock page (`lowStockTotals`, `topProducts30d`, `productSummaries`) ported; both push filtering into SQL.
* Tests: `tests/neon-notifications-alerts.test.ts` (10), GRN/transfer read-model tests (+9 in the inventory suite).

## Outstanding blockers (external)

1. **No Neon branch and no Supabase project** are available in this workspace, so
   nothing has been executed against a real service. Every Neon test runs on
   PGlite (real PostgreSQL 16 in WASM, one connection).
2. **Production authorization** is required for: connecting to either database,
   running the copy, changing Vercel env vars, pushing/opening a PR, deploying.

## Next internal task (safe, no credentials needed)

Port the inventory reports page + its CSV export, then the transfer actions
(create/complete/cancel) and the inventory settings action, then the catalogue pages
(`app/admin/products`, `app/admin/categories`) using
`lib/db/repositories/products.ts`. Each port: loader or repository call → cutover
branch → test → `db:audit` re-run.
