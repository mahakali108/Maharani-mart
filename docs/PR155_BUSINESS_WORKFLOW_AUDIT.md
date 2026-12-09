# PR #155 — Business Workflow Audit (stock, purchases, concurrency, cancellation, refunds, low stock) + Android/PWA

Every workflow below exists in the branch and is covered by tests. None of it has run against a
production database that holds real rows, because production holds **0** products, **0** orders and
**0** accounts. This document separates "proven by test" from "assumed for production".

---

## 1. Stock

| Concern | Mechanism | Where | Test |
| --- | --- | --- | --- |
| Simple pack stock | `product_packs.stock` with `admin_product_pack_stock` / `admin_set_product_pack_stock` accessors | migrations 0054, 0103 | `tests/simplified-pack-stock-db.test.ts` |
| Batched stock (FEFO) | `inventory_batches`, GRN receipt, oldest-expiry-first consumption | 0017, 0041 | `tests/inventory-*.test.ts`, `tests/area-stock.test.ts` |
| Order deduction | `deduct_simple_pack_stock_for_order_item`, `consume_order_stock`, `restore_simple_order_stock`, `release_order_stock` | 0054, 0097 | `tests/mobile-checkout-atomic-db.test.ts` |
| Cancellation restore | `restore_simple_stock_on_cancel`, `restore_sub_order_stock` | 0089, 0097 | `tests/atomic-split-cancellation-db.test.ts`, `tests/sub-order-cancellation-safety.test.ts` |
| Immutability guards | `keep_order_stock_mode_immutable`, `guard_simple_stock_order_item_update`, `keep_simple_stock_order_warehouse_server_resolved` | 0054 | stock DB suites |
| Read-only-reset protection | `tests/reset-inventory-readonly.test.ts` | — | ✓ |

**Guarantee:** stock can only move through the RPCs; a direct `update` of an order line's stock mode or
warehouse is refused by trigger. Deduction and restore are inside the same transaction as the order
write, so a failed order cannot leave stock deducted.

## 2. Purchases (GRN)

* UI: `app/admin/inventory/grn`, `app/admin/inventory/batches`, `app/admin/inventory/transfers`.
* Data: `inventory_batches` created against a supplier receipt; a GRN is the only way a batch exists.
* Access: `inventory.manage` / `inventory.adjust` — Business Admin and staff hold it; the CA does not.
* Cost price written by a GRN is guarded by 0025/0052 (cost is admin-only), so a Business Admin cannot
  alter landed cost.
* Tests: `tests/inventory-*.test.ts`, `tests/admin-order-journey-db.test.ts`.

**Gap, honest:** there is no supplier *invoice* reconciliation and no three-way match (PO ↔ GRN ↔
invoice). Purchases are recorded as receipts, not as a payables ledger. That is a product decision, not
a defect this PR introduces.

## 3. Concurrency

| Property | How it is proven | Limit |
| --- | --- | --- |
| Duplicate-submit protection | `p_request_key` + `p_request_fingerprint`; a replayed key returns the same order (`replayed: true`) | proven by replay tests, not by two live connections |
| Stock cannot be double-deducted | deduction inside the same transaction as the order insert | proven structurally |
| Coupon revalidation | coupon discount recomputed and compared; mismatch → `COUPON_INVALID` (40001) | proven |
| Price drift at checkout | every line's unit price, GST and total revalidated against the live pack | proven |
| Refund replay | refund ledger keyed by intent; second attempt is a no-op (`refund_replay_and_child_share_guard`) | proven by replay |
| Ledger under load | **not tested** | PGlite is single-connection; `tests/phase-2d1-concurrency-contract.test.ts` asserts the contract, not a race |

**Therefore:** "concurrency-safe" here means the database contracts prevent the known races
(idempotency keys, in-transaction stock moves, revalidation). It does **not** mean a load test has been
run.

## 4. Cancellation

* Whole-order and sub-order (child) cancellation are atomic RPCs (0097), not multi-step UI actions.
* Cancellation restores stock, reverses coins, writes the refund ledger and records status history in
  one transaction.
* Refuses: cancelling a delivered order, cancelling twice, cancelling a child whose parent is already
  cancelled.
* Tests: `tests/atomic-split-cancellation-db.test.ts`, `tests/sub-order-cancellation-safety.test.ts`,
  `tests/atomic-cancellation-wiring.test.ts`, `tests/cancellation-coins.test.ts`.

## 5. Refunds

* Ledger integrity: 0088 `refund_ledger_integrity`, 0090 manual wallet reversal, 0091 seller child
  refund share, 0092 replay/child-share guard.
* Ledger and wallet must agree: `tests/refund-ledger-integrity-db.test.ts`,
  `tests/refund-ledger-real-postgres.pg.mjs` (real Postgres driver variant),
  `tests/coin-refund-balance-db.test.ts`, `tests/order-coin-movement-refunds.test.ts`.
* Refunds are **ledger entries**, not gateway calls: there is no payment gateway in this product. A
  refund records money owed/returned; actual bank movement is manual.

## 6. Low stock

* `app/admin/inventory/low-stock`, `lib/inventory/alerts.ts`, `lib/inventory/forecast-alerts.ts`,
  `app/admin/inventory/forecast` (AI demand forecast, 0019/0084).
* Threshold is per pack (`low_stock_threshold` on the pack), not a global constant.
* Alerts are read models: they never mutate stock.
* Tests: inventory suites + `tests/area-stock.test.ts`.

## 7. Business Admin product draft / approval

**There is no such workflow, and this PR does not invent one.** A Business Admin cannot create a
product at all (`products.create` not granted; INSERT requires the admin tier; 0052's column guard
refuses price/GST/HSN/SKU). So there is nothing to draft, nothing to submit and nothing to approve.

The absence is *safe* but *incomplete* relative to the intended role split. The design (a
`product_drafts` table + submit/approve RPCs + a Super Admin review queue, leaving `products.create`
admin-only) is recorded as **D-07** in `docs/PR155_OWNER_DECISION_REGISTER.md`. It needs owner approval
because it decides where pricing authority sits.

---

## 8. Android and PWA audit

| Item | State | Evidence |
| --- | --- | --- |
| PWA manifest | present | `app/manifest.ts` |
| Service worker | present, scope `/`, registered by `components/pwa/ServiceWorkerRegister.tsx`; the SW deliberately does **not** cache authenticated API responses | `public/sw.js` |
| Icons / splash | present under `public/icons`, `public/apple-touch-icon.png` | colour audit test passes ("keeps red branding out of PWA, Android launcher and splash raster assets") |
| Installability | routed manifest + HTTPS in production; **not** verified on a real device in this environment | — |
| Offline behaviour | SW caches the shell only; checkout while offline is not supported by design | `public/sw.js` |
| Native Android | Kotlin/Compose tree under `android/` — historical, **not** built, signed or released by CI (auto-triggers disabled 2026-10-25) | `.github/workflows/android-apk.yml` (manual dispatch only) |
| Android CI for this PR | **never ran.** The workflow is `workflow_dispatch` only. No claim of an Android build is made. | workflow file |
| App distribution board | `app/admin/app-distribution` + migration 0116 record release metadata | present |

**Conclusion:** the delivery channel is the **PWA**. Android is source-only and unverified; any
statement that "the Android app works" would be unsupported.

---

## 9. What a go-live smoke test must prove (not yet run)

1. Add a product with a pack, an HSN and a price (admin), then a BA attempts the same → refused.
2. Retailer signs up, adds to cart, places one order → stock decreases by exactly the ordered quantity.
3. Duplicate submit with the same request key → one order, `replayed: true`.
4. Cancel the order → stock restored, ledger entry written, wallet unchanged net.
5. GRN a purchase → batch created, cost visible to admin only.
6. Low-stock page flags the pack below threshold.
7. CA opens `/ca/reports`, exports a period → numbers match the orders, no customer identity.
8. Owner opens `/admin/accounts` → invitation form works with a real address (D-10), single use.

Each of these is covered by a test at the unit/database level; none has been executed against a
production database with real users.
