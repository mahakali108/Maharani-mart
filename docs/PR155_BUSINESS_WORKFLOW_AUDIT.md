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

## 7. Business Admin product draft / approval — **built (D-07 closed)**

The owner approved D-07 and it is implemented (migration `0130_product_drafts.sql`, the actions in
`lib/products/draft-actions.ts`, the page `/admin/products/drafts`).

**The workflow, as it actually behaves:**

| Step | Who | What the database does |
| --- | --- | --- |
| Write a draft | Business Admin (or the Super Admin) | `product_drafts` row; `status` forced to `draft`; author forced to the session user; proposals for HSN/MRP recorded as *text only* |
| Edit it | the author | only while `draft` / `rejected`; content columns only — status, reviewer, timestamps and `published_product_id` raise `DRAFT_WORKFLOW_RPC_ONLY` |
| Submit | the author | `submit_product_draft()`; refuses an empty category (`DRAFT_INCOMPLETE`) and a food-blocked category (`CATALOG_CATEGORY_BLOCKED`) |
| Approve & publish | Super Admin only | `approve_product_draft()` writes `products` + `product_packs` with **the owner's** SKU, base price, GST rate, HSN, cost and pack rows; the product is created **inactive** |
| Return with a note | Super Admin only | `reject_product_draft()`; the author may edit and resubmit |

**What it deliberately does not do:** the Business Admin never sees a cost field, cannot write a price,
GST rate, HSN, tax rate or SKU, cannot publish, and cannot approve. `products.create` stays admin-only;
0052's column guard is untouched. Publishing does not make a product sellable — migration 0086 still
requires an approved, unexpired Cosmetics/FMCG compliance review before `is_active` may become true.

Evidence: `tests/product-drafts-db.test.ts` (35), `tests/product-draft-actions.test.ts` (25) and phase K of
`scripts/pr155-pg17-rehearsal.mjs` (PostgreSQL 17).

---

## 8. PWA and Android audit

### 8.1 PWA — verified against a real production build (this session)

`npx next build` was run, then `next start` was served and every PWA asset was fetched over HTTP:

| Check | Result |
| --- | --- |
| `GET /manifest.webmanifest` | **200**, `Content-Type: application/manifest+json` |
| Manifest identity | `id: "/"`, `start_url: "/"`, `scope: "/"`, `display: "standalone"` |
| Manifest branding | `name: "Maha Bazar by Maharani"`, `short_name: "Maha Bazar"`, `theme_color: #7900B8`, `background_color: #FFF0F8` (approved palette) |
| Icons | `icon-192.png` (192×192, any), `icon-512.png` (512×512, any), `icon-maskable-512.png` (512×512, maskable), plus a 192 maskable entry; **PNG dimensions read from the files match the declared sizes** |
| Apple touch icon | `apple-touch-icon.png` 180×180, served 200 |
| Shortcuts | 2 manifest shortcuts present |
| `GET /sw.js` | **200**, `application/javascript`, 6 649 bytes, `node --check` clean |
| Service-worker scope | registered for `/` by `components/pwa/ServiceWorkerRegister.tsx` |
| SW caching policy | navigations are network-first; `/api/*` and Supabase origins are **network-only** (never cached); only the offline shell is cached — authenticated HTML and user data are not stored |
| `GET /` | 200 |
| Without Supabase env vars | the app serves its deliberate "Setup required" page (503) instead of pretending to work — verified, and it is why the manifest check was re-run with test env values |

**Not verified:** installation on a real Android Chrome or iOS Safari device, offline behaviour on a real
network drop, and Lighthouse scoring. Those need a device/browser, which this environment does not have.

### 8.2 Android — dispatched for real this time

| Item | Result |
| --- | --- |
| Workflow | `.github/workflows/android-apk.yml` — `workflow_dispatch` only (auto-triggers disabled 2026-10-25 to stop spending Free-tier minutes) |
| Dispatch | `gh workflow run android-apk.yml --ref arena/b0a314f0-maharani-mart` → **run #412 accepted and started** (2026-12-09T17:23:40Z) |
| Jobs | "Android unit tests, lint, and debug APK", "Web typecheck, lint, tests, and build", "Production probe" (skipped by design) |
| Latest dispatch (this round) | **run 48588911109 on `538a65f` — SUCCESS** (2026-12-10T16:08:18Z → 16:16:11Z), both jobs green, same artefacts |
| Result (previous round) | **SUCCESS** — run #412, both jobs green: Android unit tests/lint/debug APK (9m35s) and the workflow's own Web typecheck/lint/tests/build job (7m51s); 2026-12-09T17:23:40Z → 17:33:19Z, head `133c01c` |
| APK artefact | `maharani-traders-debug-apk`, **15,956,024 bytes (15.2 MB)**, debug-signed with Gradle's throwaway key; plus `android-visual-evidence` (7,325,605 B), `android-reports` (439,774 B) and `android-build-diagnostics` (2,453 B). Artefacts are **not downloaded, not signed for release and not distributed** by this PR. |

**What the green run does and does not mean.** It proves the native Kotlin/Compose tree compiles, its unit
tests and lint pass, and a debug APK is produced — on the same commit as the web build. It does **not**
prove release signing, Play-store readiness, device installation, or parity with the PWA. The Kotlin tree
is still **not** the delivery channel: the PWA is. No APK is distributed by this PR.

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
