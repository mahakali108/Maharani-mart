# Single-seller business model — implementation record (3 December 2026)

> **HISTORICAL — SUPERSEDED ON 6 DECEMBER 2026.** The owner reversed this model.
> Migration `0126_restore_multi_seller_marketplace.sql` drops
> `uq_sellers_single_active` and the `trg_enforce_single_active_seller` trigger,
> restores the nonce-bound multi-seller signup path, restores the seller write
> policies and `order_items_seller_select`, and makes `seller` a supported,
> routable role again (workspace `/seller/*`, administration `/admin/sellers`).
> Read this document as a record of a phase that has ENDED, not as current
> behaviour: `marketplace_seller_status()` now reports `singleActiveSellerEnforced
> = false`, and `RETIRED_ROLES` is empty. What the reversal deliberately did NOT
> revive is listed in `docs/release/STAGED_LAUNCH_DECISION_2026-12-06.md` §4.

Branch `arena/c496ab3f-maharani-mart`.

This document records what the codebase now enforces, what it deliberately does
**not** claim, and what still needs a professional opinion. It exists so that the
next reader does not have to re-derive the decisions from the diff.

---

## 1. The model as implemented

| Role | Who | What it does |
|---|---|---|
| Platform | Maha Bazar by Maharani | Website, catalogue, shopping interface, order-request facility. Owns no stock, sells nothing directly, collects no payment, charges no commission |
| Seller (the only one) | **Ajay General** (proprietorship), trading as Maharani Traders | Owns and sells the goods; responsible for stock, accuracy, acceptance, packing, delivery, refunds and seller obligations |
| Platform operator | **Not published** | Founder is recorded as Ayush Kumar. Proposed operator Shivani Kumari has **not** consented and no legal arrangement exists |

The separation is encoded in two modules that must not be merged:

- `lib/brand.ts` — the seller's identity. Sole source of the legal name.
- `lib/platform-identity.ts` — the platform's identity, role disclosures, and the
  operator's unpublished state.

`tests/single-seller-model.test.ts` fails if the two are conflated.

## 2. Single-seller enforcement

| Layer | Mechanism | Where |
|---|---|---|
| Signup | `handle_new_user()` refuses any seller account; seller invitations cannot be consumed | 0110 |
| Invitation RPCs | `revoke all` from every API role | 0110 |
| Row creation | No `INSERT` policy on `sellers`, so no `authenticated` session can insert | 0110 |
| **Cardinality** | Partial unique index: at most one row with `status = 'active'` | **0118** |
| Readable refusal | Trigger raises `SINGLE_SELLER_VIOLATION` before the index does | **0118** |
| Report | `single_seller_status()` — admin-only, counts and booleans only | **0118** |

A blanket "no INSERT into `sellers`" trigger was drafted and then **removed**. It
did not express the business rule (one *active* seller, not zero seller rows), and
it broke historical data loads and every existing suite that needs a seller row
for an unrelated invariant. The index is the unbypassable backstop; the creation
paths were already closed by 0110.

## 3. Payment: what is actually true

- **No payment gateway** is integrated. Verified by dependency scan.
- Checkout is **Cash on Delivery**. The only balance applied is Coins, which are a
  promotional credit for refunds and adjustments — **not money, not topped up with
  cash, not withdrawable**.
- `payment_collections` records money a *field executive collected from a retailer
  on account* — a B2B collections ledger (0044). It is **not** a customer→platform
  checkout. It should be labelled that way in the admin UI (see §7, open items).

The order flow proves the truthful default: a COD order creates **zero**
`payment_collections` rows, and no code path marks an order paid without a
recorded confirmation.

`lib/orders/customer-status.ts` now owns the customer-facing vocabulary:

```
pending → Pending · confirmed → Accepted · processing → Processing
packed → Packed · dispatched → Out for Delivery · delivered → Delivered
cancelled → Cancelled · returned → Returned
```

Two things the model asks for are **deliberately not order statuses**:

- **"Return Requested"** is a row in `return_requests` (0009), not a value in
  `orders.status`. An order stays `delivered` while a per-item return is open.
  Presenting it as an order status would misreport the order, so
  `describeOrderWithReturn()` combines the two instead.
- **"Payment Failed / Not Confirmed"** is not an order state. Payment status is a
  separate axis with its own vocabulary.

## 4. Legal pages — status

| Document | Change | Publishable |
|---|---|---|
| `marketplace-disclaimer` | Rewritten: one seller, platform role, payment made directly to the seller | Yes (v1.1) |
| `seller-agreement` | Rewritten as an explanation of why no seller programme exists | Yes (v1.1) |
| `coins-loyalty` | States Coins are not money; no wallet, no gateway | Yes |
| `damaged-goods` | Multi-seller sentence corrected to single seller | Yes |
| `gst-pricing-invoice` | Single-seller invoicing; TCS/TDS flagged for the CA | Yes |
| Terms, Privacy, Returns, Shipping, Grievance, Business disclosure, Prohibited products, Product safety, IP, Suspension, Cookies, Retailer terms | Unchanged | As before |

**Nothing is deployed.** Publication is a separate owner act
(`supabase/publication/README.md`). The 0119 migration records the revised
version numbers so the application and the database agree on what "current"
means; it is an approval of nothing.

The platform-role disclosure is rendered from code, not editable content, on the
contact page and the contact-and-legal-information page
(`components/legal/platform-role-disclosure.tsx`).

## 5. Compliance — what must be confirmed professionally

**Not verified by this work, and not claimed anywhere in the code:**

1. **GSTIN** `10EGBPK4328A1Z8` — supplied by the owner, **not** verified against
   the GST portal. `verificationStatus` stays `pending_verification`, so the
   ordering gate refuses new orders.
2. **HSN codes and GST rates** for every product — needs a CA-signed list. None
   is invented in the seed.
3. **TCS (s.52 CGST) / TDS (s.194-O)** — these arise on *third-party marketplace*
   sales. This platform has no third-party sales, so neither should apply. That
   conclusion is the CA's to confirm, **not** the application's, and it is
   recorded as an open decision rather than an answer.
4. **Whether the platform side has any GST obligation** at all — the owner must
   not assume GST is unnecessary merely because the platform collects no payment.
5. **Legal Metrology (Packaged Commodities) Rules 2011** and **Cosmetics Rules
   2020** label particulars — the seller's duty; the checklists exist in
   `docs/release/LEGAL_TAX_READINESS.md`.
6. **E-commerce / consumer-protection applicability to the platform operator** —
   depends on who the operator is, which is unresolved (§6).

## 6. The operator question — left open on purpose

The owner named a *proposed* operator. That is not an appointment, and the code
treats it as such: `PLATFORM_IDENTITY.operator.status` is the literal
`'proposed_pending_consent'`, `publishable` is the literal `false`, and
`founderIsLegalOperator` is the literal `false`. No value can be passed in to
change any of those without a reviewed code change.

The published text is an honest "not yet published" statement that still tells
the reader who *does* sell.

`OPERATOR_LEGAL_REVIEW_ITEMS` records what a reviewer must settle:

- A proprietorship is a natural person trading under a name — confirm whether it
  can lawfully be "operated by" another adult while remaining the seller and
  invoice issuer, and what instrument records that.
- Confirm the contractual-capacity position for a founder recorded as a minor,
  and the correct adult structure for the platform side.
- Confirm which duties attach to the operator once named.
- Confirm no GST/TCS/TDS obligation arises merely from hosting a catalogue.

## 7. Open items (not defects — decisions nobody has made yet)

- Region-specific status wording ("Out for Delivery") is in place for the web UI;
  several older components still use their own labels. Consolidating them is a
  follow-up rather than a change made blind in this pass.
- `payment_collections` remains in the admin UI under its existing name. It is a
  B2B on-account ledger, and the label should say so before launch.
- Return-request window and refund method for COD orders are still owner
  decisions, already listed on the returns page.
- Coins expiry and loyalty-point redeemability are still owner decisions.

## 8. Migrations created, **not applied**

| File | Purpose | Rollback |
|---|---|---|
| `0118_single_seller_enforcement.sql` | One active seller; readable refusal; admin report | `0118_…down.sql` (guarded by `allow_model_change`) |
| `0119_revised_document_versions.sql` | Republish the two reworded documents as 1.1 | `0119_…down.sql` (guarded) |

Neither has been run against any database. `docs/release/PRODUCTION_MIGRATION_RUNBOOK_0116_0117.md`
now lists them at the end of the approved apply order.

## 9. Verification

- Full suite: **275 files / 3,969 tests passing**.
- `eslint` clean, `tsc --noEmit` clean, `next build` clean.
- New suites: `tests/single-seller-model.test.ts` (20), `tests/single-seller-enforcement-db.test.ts` (15).
- The 0103→0119 chain is rehearsed end to end, including that a second pass is a no-op.
