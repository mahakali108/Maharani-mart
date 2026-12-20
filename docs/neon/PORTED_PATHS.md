# Ported paths — what actually runs on Neon today

This file lists every application path that has a Neon implementation, what it
uses, and how it is tested. `BUSINESS_DATA_BACKEND` decides which branch runs:

| Value | Effect |
| --- | --- |
| unset / `supabase` | exactly the pre-migration behaviour |
| `neon` | the paths below read/write Neon; everything else stays on Supabase |
| anything else | throws at first use — no silent choice |

Nothing in this file is a claim that the path has been exercised against a real
Neon branch; that is listed as **NOT TESTED** in `TESTING_REPORT.md`.

## Writes

| Path | Server boundary | Repository | Authorization | Rate limit | Tests |
| --- | --- | --- | --- | --- | --- |
| Admin stock adjustment (`createStockAdjustmentAction`) | `lib/business/inventory-operations.ts` → `adjustStockForActor` | `repositories/inventory.ts` | `inventory.write` from `identity.accounts` | 30 / actor / hour | `tests/neon-pricing-inventory-ops.test.ts` — applies balance + ledger + audit in one transaction; refusal for CA/staff/salesman/retailer/suspended; rollback on failure; limiter exhaustion |
| GRN create (`createGrnAction`) | `lib/business/grn-operations.ts` → `createGrnForActor` | `repositories/grns.ts` | `inventory.write` | 60 / actor / hour | same file — refusals before any write; header + lines in one transaction |
| GRN confirm (`confirmGrnAction`) | `→ confirmGrnForActor` | `grns.ts` → `adjustStock` | `inventory.write` | 120 / actor / hour | same file — books batches, balance, `grn_receipt` ledger; second confirm is `already_confirmed` and adds no stock |
| GRN cancel (`cancelGrnAction`) | `→ cancelGrnForActor` | `grns.ts` | `inventory.write` | — | same file — draft only; a cancelled GRN cannot be confirmed |
| Low-stock alerts (after any stock decrease) | `lib/inventory/alerts.ts` | `notifications.ts`, `inventory-reports.ts`, `identity.ts` | recipients restricted to active `super_admin`/`admin` | per-product cooldown | `tests/neon-notifications-alerts.test.ts` — one alert per active admin, dedupe on retry, silent when `reorder_level` is 0, never throws |

## Reads (page loaders)

Every loader lives in `lib/inventory/loaders.ts`, starts with
`requireBusinessPermission('inventory.read')` on the Neon path, and returns the
SAME shape the page already rendered — so the port changes the source, not the
markup.

| Page | Loader | Neon queries | Notes |
| --- | --- | --- | --- |
| `app/admin/inventory/page.tsx` | `loadInventoryDashboardData` | product totals view, expiry view, last 10 movements, last 5 GRNs, active product options, warehouse resolution, warehouses-with-stock | totals/valuation/status computed in SQL |
| `app/admin/inventory/expiry` | `loadExpiryPageData` | expiry view, settings row, active warehouses | buckets follow `inventory_settings`, not a hard-coded window |
| `app/admin/inventory/transfers` | `loadTransfersPageData` | transfers + lines, warehouses, batch options | two bounded queries instead of a row-multiplying join |
| `app/admin/inventory/movements` | `loadMovementBatch`, `loadWarehouseOptions` | `stock_movements` joined to products/warehouses/batches/`identity.accounts` | keyset on `seq` (bigint identity), filter values always bound |
| `app/admin/inventory/grn` | `loadGrnBatch` | `grns` + warehouses + grouped line counts for the page only | keyset on `(created_at, id)` |
| `app/admin/inventory/grn/[id]` | `loadGrnDetail` | GRN, its lines, its `grn_receipt` ledger rows | returns `null` only for a genuinely missing GRN; a failed read propagates |
| `app/admin/inventory/batches` | `loadBatchList`, `loadWarehouseOptions` | `inventory_batches` + products + warehouses, offset paging | product search is part of the SQL, so a page is always a full page (the Supabase version filtered after the window and could shrink pages); `current_quantity > 0` only; nullable expiry survives paging |
| `app/admin/inventory/low-stock` | `loadLowStockPageData` | `inventory_product_totals` (low/out), 30-day top products, product names | same `stock_status` definition the alerting job uses; never-stocked catalogue items excluded; the Supabase branch keeps the admin-gated `admin_top_products()` RPC |

Deliberate consequence: the Supabase queries that used to live in those six pages
now live in one file. They are still counted by `audit.mjs` (the metric counts
CALLS, not pages), so the number only falls when a branch is deleted after the
Neon path has been verified on a real branch.

## Not ported yet (next in line)

Inventory: `reports` page + export route, transfer create/complete/cancel actions,
inventory settings action, batch-loss action.
Beyond inventory: catalogue pages/actions, suppliers, retailers, checkout,
order queue, payments, invoices, reports, settings console, audit console, AI tools,
mobile API services.
