# Launch decision record — staged ordering from 6 December 2026

**PR:** #152 was already merged, so this work tracked in **PR #153** (branch `arena/5c51aa4d-maharani-mart`). Kept open and unmerged.
**Owner authorization:** 6 December 2026 — start eligible customer ordering now; complete remaining India compliance work within 15 days.
**Companion register:** [`docs/compliance/INDIA_COMPLIANCE_15_DAY_PLAN_2026-12-06.md`](INDIA_COMPLIANCE_15_DAY_PLAN_2026-12-06.md)

Nothing in this PR deploys to production. It changes the repository so the owner can activate ordering after reviewing the exact activation steps in §7.

---

## 1. What ordering is enabled

**Enabled in the application (branch only until deployed):** a normal catalogue order, charged at the recorded price, from a customer with any coin balance including zero.

The order writer (`lib/orders/create-order.ts`) now applies two *specific* gates instead of one platform-wide one:

| Gate | What it refuses | Where |
| --- | --- | --- |
| Seller-wide | An order when `business_profile.verificationStatus ≠ 'verified'` or when any required grievance field in `contact_grievance` is empty | `evaluateOrderGate()` — runs first, before any quote/stock/coin/payment work |
| Per-product | **Only the items** whose category is unclassified/food, or whose compliance review is missing/expired/rejected — via the database's own `product_is_sale_eligible()` | `findIneligibleOrderProducts()` — runs after the quote resolves the real product list |

What was removed from the gate: the seven-area `ordering_launch_readiness` record (business identity, public contacts, legal policies, GST/invoice, TCS/settlement, delivery/COD/refunds, privacy). Its absence used to block every order even when the seller was verified, the category was classified and the product was approved. That is exactly the blanket block the owner told us to stop applying. **The record, its RPC and its audit history are retained** — nothing historical is deleted.

The database remains the final authority: 0086's publication and order-item triggers independently refuse an ineligible product.

**Not enabled:** any platform-collected payment (no gateway exists; `/api/webhooks` is a shared-secret stub that explicitly does not claim an integration), GST tax invoice issuance (still fail-closed), and any TCS deduction or filing (still undetermined).

## 2. What products can be added

Fixed defect: **“The selected category could not be verified for compliance.”**

Root cause was two problems, not one:
1. `lib/compliance/catalog-compliance.ts` returned that single string for four unrelated causes (missing row, read failure, unclassified scope, inactive category) and never named the field.
2. **The repository had no UI at all to set `categories.compliance_scope`.** Migration 0086 requires a Super Admin to classify a category (with a reason) before it can hold products — so in practice every category stayed `unapproved` and product creation always failed.

What now happens:
- A correctly classified, active Cosmetics or FMCG category accepts product creation.
- A missing classification names the exact field: `categories.compliance_scope` is `unapproved` and `categories.compliance_scope_reason` is empty.
- A Super Admin classifies the category on `/admin/catalog/categories/[id]` → “Compliance classification” (scope + required reason), writes only `compliance_scope` / `compliance_scope_reason`, and the 0086 trigger still enforces Super Admin + reason.
- Food (`food_blocked`) is refused outright. Nothing infers a scope from a name. No HSN, GST rate or approval is invented.
- GST rate input now accepts only the current statutory slabs (0 / 0.25 / 3 / 5 / 18 / 40). The abolished 12% and 28% slabs are no longer selectable for new or edited products; historical stored values are untouched.

## 3. Does zero-coin ordering work

**Yes.** For an ordinary order with `useCoins = false`, `p_expected_coins_used_paise` is 0 and the RPC takes the branch that initialises `v_coins_used_paise := 0` **without** calling `get_retailer_available_credit_paise` or `check_and_debit_retailer_wallet`. Both call sites sit after the `if p_expected_coins_used_paise > 0` guard. So a zero balance is never read, never required, and never a reason to refuse.

Also confirmed:
- `useCoins` defaults to `false` in the order service, the quote engine, the web checkout form and the mobile payload schema (`z.boolean().default(false)`), and the wallet read in `quote-order.ts` is inside the opt-in branch.
- No `membership` / coin-balance precondition exists in any checkout, order-service or mobile path.
- Web and mobile both reach `createOrderForRetailer` with the same parsed flag; the mobile route maps `ordering_not_enabled` and `product_not_eligible` to its existing `conflict` code so older clients are unaffected.

New regression suite `tests/zero-coin-ordering.test.ts` (13 cases) covers: zero balance arithmetic and clamping, the opt-in defaults on every surface, web/mobile parity of the flag, and the database RPC skipping both wallet calls when the expected coin amount is 0.

## 4. Which sellers are eligible

> **Superseded in part on 6 December 2026.** The owner reversed the single-seller
> restriction. Migration `0126_restore_multi_seller_marketplace.sql` reverses
> 0110 and 0118: several sellers may trade, each one only through its own
> verified record. The paragraph below records what was true before that
> reversal, and the eligibility rule it ends with is still the rule — it now
> applies per seller rather than to the one seller.

- **Ajay General (AJAY KUMAR), proprietorship trading as Maharani Traders** — historically the only seller. Its production `business_profile` was verified read-only on 6 Dec 2026 as `verificationStatus: verified` with GSTIN and PAN present.
- ~~No third-party seller can be created: 0110 removed the onboarding paths, 0118 permits at most one active seller.~~ **Reversed by 0126.** A seller account is created only by a Super Admin invitation bound to a one-use nonce — there is still no public seller sign-up route — and `sellers.manage` is asset-record management, not verification: a seller row can be set `active` only when its own `seller_compliance_reviews` row is approved and unexpired.
- Eligibility is *per database*, not per claim: a seller becomes orderable when its own `business_profile` is verified and its grievance contacts are complete, and each of its products when `product_is_sale_eligible()` holds for that product. Nothing inherits approval from another seller, and nothing transfers one seller's verification, tax approval or stock to another.
- The marketplace remains closed until the owner and CA launch gate (owner reference + CA reference, both non-placeholder) is recorded; 0126 leaves that gate closed.

## 5. What still blocks specific transactions

| Blocked transaction | Reason | Owner action to unblock |
| --- | --- | --- |
| Any order | Seller identity unverified **or** incomplete grievance contacts | Complete `/admin/content/business` (C04, C15) |
| An order containing a specific product | That product's category unclassified/food, or its review missing/expired/rejected | Classify the category (`/admin/catalog/categories/[id]`) and approve the product (`/admin/products/[id]`) |
| GST tax invoice | Issuer particulars, invoice series and HSN-wise rates not CA-verified; the guard returns `ready:false` by design | CA-signed template + numbering + HSN→rate schedule (C10–C12), then enable in a reviewed change |
| Online payment | **No payment gateway exists.** `/api/webhooks` verifies a shared secret and acknowledges; it does not represent a working gateway | Build and verify a gateway + webhook reconciliation before proposing it |
| Marketplace TCS / GSTR-8 | Undetermined. The platform does not collect consideration (0120/0121), so s.52 arguably does not apply — **but that is a CA determination, not a code decision**. The `1%` setting is configuration only and is stale against the 0.5% rate | Written CA determination against the actual flow (C13) |
| Trading after 1 Jan 2027 | Consumer Protection (E-Commerce) Amendment Rules 2026 not yet reflected in disclosures; new Rule 5(6) consent position missing | Complete C16 by 18 Dec 2026 |
| DPDP obligations | Rules 2025 phase 3 commences **13 May 2027**; the current IT Act s.43A / SPDI regime still applies | Plan C18 by 31 Mar 2027 |

## 6. Tests and evidence

Run on this branch, 6 December 2026:

| Check | Result |
| --- | --- |
| `npm run typecheck` | **passed** |
| `npm run lint` | **passed** (0 errors, 0 warnings) |
| Full `vitest run` | **4078 passed across 286 files, 0 failed** (local, 6 Dec 2026) |
| `npm run build` | passed |
| GitHub Actions "Web checks (typecheck, lint, tests, build)" | **pass**, run [47643627925](https://github.com/mahakali108/Maharani-mart/actions/runs/47643627925) |
| Vercel preview build for this head | **pass** |
| `tests/zero-coin-ordering.test.ts` | 13 passed |
| `tests/category-classification-gate.test.ts` | 13 passed |
| `tests/order-launch-readiness.test.ts` | 4 passed |
| `tests/ordering-readiness.test.ts` | 21 passed |
| `tests/catalog-validation.test.ts` | 25 passed |
| `tests/compliance-dashboard-access.test.ts` | 5 passed |
| Android (`gradlew`) | **NOT RUN** — no JDK in this environment, and the workflow is `workflow_dispatch` only. Do not treat Android parity as verified |
| Live/staging E2E (checkout, payment, invoice, zero-coin) | **NOT RUN** — no production write was authorized or performed |
| Production read-only inspection | Supabase project list, migration ledger and settings were read; no write, migration or deployment |

## 7. Production activation steps that require explicit owner approval

Ordered, minimal, and each one reversible. **None performed.**

1. **Confirm which Supabase project is production.** `maharanitraders.vercel.app` builds from `main@7c8cf82`; the Vercel integration stores its Supabase values as sensitive secrets that cannot be read back. `gbxhmffsbshrfuwurx` has 103 products / 12 retailers / 5 orders but **no `categories.compliance_scope` column and no per-product compliance tables** (0086 onward unapplied). `fhrmsrumsraprvutrpeo` has migrations through 0122 but **zero** products/sellers/retailers. Neither is proven to be live production. Activation cannot be described accurately until this is resolved.
2. **Apply the missing migrations** to the confirmed database (0086 onward for `gbx…`) — a schema migration, separately authorized, rehearsed on a restorable copy, with rollback files present.
3. **Classify every live category** as Cosmetics or FMCG with a reason (C20), or as `food_blocked`/`unapproved` where that is the truth.
4. **Approve product compliance reviews** only where the pack/label evidence actually exists (C07, C08). This publishes products; it does not create approvals.
5. **Verify `/admin/content/business`** in production: `verificationStatus = verified` and all six grievance fields present (C04, C15). The gate reads these at order time.
6. **Deploy this branch's code** (no schema change is required by the JS change itself; the gate only narrows reads).
7. **Run one controlled staging order** with a zero-coin test retailer and confirm: order created, `coins_used_paise = 0`, `coins_balance_after_paise` null, no ledger row, no invoice issued.
8. **Only then** consider a production test order, and treat invoice issuance and any platform-collected payment as separate future activations.

Do **not** read this record as an activation. It is the evidence and the exact remaining steps.

## 8. SMTP credential

**Not rotated — unresolved, and this session cannot rotate it.** The exposed credential lived in a mail-provider SMTP (app-password) configuration, not in this repository (no `.env` other than `.env.local.example` has ever been committed; `git log -S smtp` finds no credential). Rotating it requires the authorized mail provider's console, which is not available to this session. `docs/COMPLIANCE_EVIDENCE_REGISTER.md` row ER-26 and `docs/OWNER_ACTION_REQUIRED.md` item 12 carry the exact operator runbook. **Treat the credential as compromised.** Do not paste it into chat, a ticket, shell history, `.env`, Vercel or a commit. No credential value is recorded anywhere in this PR.
