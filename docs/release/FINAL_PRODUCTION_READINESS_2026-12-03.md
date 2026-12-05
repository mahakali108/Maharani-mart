# Maha Bazar — final production order readiness: defects, fixes, remaining blockers

- **PR:** #148 — https://github.com/mahakali108/Maharani-mart/pull/148
- **Branch:** `arena/c496ab3f-maharani-mart` (base `6ab7409` → `main`)
- **Head commit:** `8b422ee` (previous review round: `f270fae`)
- **CI:** run `47373409923` — typecheck, lint, integration tests, production build all green
- **Suite:** 277 files / 4016 tests passing
- **Merged / deployed / migrations applied:** **no**
- Prepared: 2026-12-03

---

## 1. Defects found

### D1 — The platform could still collect customer money, and that money funded discounts (CRITICAL)

Three live write paths let money become Coins:

| Path | Where | Effect |
|---|---|---|
| `recordCollectionAction` | salesman, field collection | inserts a `payment_collections` row |
| `verifyCollectionAction` | admin, finance verify | writes `PAYMENT_CREDIT` (`collection:<id>`) |
| `recordPaymentAction` | admin, "🪙 Add coins (record a top-up)" | writes `PAYMENT_CREDIT` immediately |

**Why it mattered, mechanically:** a coin balance is `funding_paise − outstanding_paise`
and `outstanding = opening + debits − credits`. A `PAYMENT_CREDIT` reduces `outstanding`,
which **restores spendable Coins**. Recording "₹5,000 cash received" therefore handed the
customer ₹5,000 of fresh Coins that the platform then honoured as a discount on the next
order. The platform was funding a discount with cash it says it never touches. This is not a
wording problem and could not be fixed by wording.

**Additionally** `payment_terms_days` (Net-15/Net-30) described when *the platform* is owed
money — a receivable that cannot exist in this model.

### D2 — The launch gate could not express reality (HIGH)

`isOrderingReady()` knew only `approved` / `pending`. The dashboard could not distinguish
"owner has not sent it", "a CA must sign it", "a lawyer must sign it" and "it does not apply" —
so the owner could never see who had to act next. A single global `validUntil` also let one
stale area ride on a fresh global date.

### D3 — No way to record that the seller was paid (MEDIUM)

The delivery-completion RPC correctly takes no amount, so nothing recorded money — but that
left cash-on-delivery unreconcilable per order, with no admin surface for "Ajay General
confirmed receipt". The tempting shortcut (reuse `payment_collections`, which has an
`order_id`) would have re-created D1.

### D4 — Copy that still described the retired model (MEDIUM)

"Manual top-up", "Payment received", "Coin top-ups", "Add coins (record a top-up)", and an
admin wallet page whose intro said balances were "funded by you". Each described Coins as
something bought with money.

### D5 — The order-confirmation screen had no payment disclosure (MEDIUM)

The disclosure existed at checkout and on order details, but a customer landing on
`?placed=1` — the acknowledgment moment — was not told they pay the seller.

---

## 2. Defects fixed

### Fix for D1 — `supabase/migrations/0120_wallet_payment_channels.sql`

- `payment_collections`: an explicit **restrictive** insert policy `with check (false)` for
  every role; the orphaned `payment_collections_salesman_insert` policy is **dropped** (a dead
  policy that still reads "salesman may insert" invites a future re-grant).
- Updates narrowed to a **rejection-only** transition (`payment_collections_reject_only_update`),
  plus a trigger `forbid_collection_verification` that raises `COLLECTIONS_CLOSED` if a row is
  ever moved to `verified` or linked to a ledger entry.
- `retailer_wallet_ledger`: restrictive policies plus trigger `forbid_payment_credit_entries`
  raising `COINS_ARE_PROMOTIONAL`. The trigger is what makes this an invariant — a
  `SECURITY DEFINER` RPC bypasses RLS, and the DB test proves `service_role` is refused too.
- `retailer_credit_accounts`: `forbid_payment_terms_writes` refuses setting terms; clearing a
  stale value is still allowed so a legacy schedule can be removed.
- **No historical row is deleted or rewritten.** History is evidence; the migration closes
  writes only. `ORDER_DEBIT`, `ORDER_REVERSAL`, `REFUND_CREDIT`, `MANUAL_CREDIT`,
  `MANUAL_DEBIT` and `ADJUSTMENT` are untouched, so the Coins lifecycle still works.

Application side: all three writers are now **refusing stubs** with honest messages, and the
three forms (`wallet-payment-form`, `wallet-terms-form`, `record-collection-form`) are
**deleted** — an unrendered form file is a capability waiting to be re-imported. The admin and
salesman collection pages are read-only history; the admin queue keeps **rejection only**.

### Fix for D2 — six readiness states

`owner_action_required`, `ca_review_required`, `legal_review_required`, `not_applicable`,
`expired`, `approved` — in `lib/admin/business-settings/types.ts`. Rules enforced:

- only `approved` (own future `validUntil`) and `not_applicable` (reason ≥ 10 chars) allow ordering;
- an approval cannot outlive the validity policy;
- blocking states must say what is outstanding (`detail`, ≥ 5 chars);
- one blocked area keeps the whole gate shut;
- the dashboard computes its verdict with the **same function** checkout uses, so a green
  screen can never contradict a refused order.

### Fix for D3 — `migrations/0121` + `lib/admin/order-payment-confirmation.ts`

`order_payment_confirmations`: one row per order (unique `order_id`), `confirmed_by` = the
**admin who recorded it** (not a recipient), `status` always `seller_confirmed`,
`amount_confirmed_paise` capped at the order total by trigger, append-only (no UPDATE/DELETE
policy **and** a statement-level trigger that raises `PAYMENT_ATTESTATION_IMMUTABLE` — RLS alone
would have made a failed edit look like a successful save). Holds no balance, grants no credit,
never touches `retailer_wallet_ledger` or `payment_collections`. Rendered on the admin order page
in a **separate** card from fulfilment, and the customer notification says the **seller**
confirmed — not that Maha Bazar received anything.

### Fix for D4/D5

Copy corrected across the wallet list/detail, adjustment form, notification preferences,
statement labels and navigation ("Coins (promotional)", "Collections (legacy)"). The
`coins-loyalty` policy no longer says a payment is credited to Coins — the opposite is now
stated — regenerated into `content/site-pages.seed.json` and `0105_seed_site_content.sql`. The
full direct-payment disclosure now also renders in the `?placed=1` confirmation banner.

---

## 3. Exact files and migrations changed

**New migrations (authored, NOT applied):**
- `supabase/migrations/0120_wallet_payment_channels.sql` (+ `rollbacks/0120_…down.sql`)
- `supabase/migrations/0121_order_payment_confirmation.sql` (+ `rollbacks/0121_…down.sql`)

Next free number is **0122**. `0118` and `0119` were not duplicated or renumbered; **no
duplicate migration number exists in the repository** (verified).

**Code:** `lib/admin/wallet-actions.ts`, `lib/admin/collections-actions.ts`,
`lib/admin/order-payment-confirmation.ts` (new), `lib/salesman/collection-actions.ts`,
`lib/compliance/ordering-readiness.ts`, `lib/admin/business-settings/{types,actions}.ts`,
`lib/legal/content.ts`, `app/admin/{collections,wallets,wallets/[id],compliance,orders/[id]}`,
`app/salesman/collections`, `app/retailer/orders/[id]`, `app/{retailer,api/mobile/v1}/reports/statement`,
`components/admin/{collection-review,payment-confirmation-panel,wallet-adjustment-form}`,
`components/layout/{admin,salesman}-shell`, `components/retailer/notification-prefs-form`,
generated `content/site-pages.seed.json` + `supabase/migrations/0105_seed_site_content.sql`.

**Deleted:** `components/admin/wallet-payment-form.tsx`,
`components/admin/wallet-terms-form.tsx`, `components/salesman/record-collection-form.tsx`.

**Tests:** two new DB suites (`wallet-payment-channels-0120-db`, `order-payment-confirmation-0121-db`,
32 tests executed against real PostgreSQL via PGlite) and updated
`payment-collections`, `wallet-ledger`, `credit-terms`, `deliveries-workflow`,
`single-seller-model`, `ordering-readiness`, `business-settings-authorization`,
`server-action-surface`, and both migration-chain tests (pins now 121, 0120/0121 added to the
launch chain).

**No test was weakened.** Money-era assertions were *inverted* — the absence is now the
requirement — and each rewritten assertion carries the reason in a comment.

---

## 4. Full test results

```
pnpm typecheck   → clean
pnpm lint        → clean (0 errors, 0 warnings)
pnpm vitest run  → 277 files / 4016 tests passing
pnpm build       → production build succeeded
CI               → run 47373409923, all jobs green
```

---

## 5. Requirement-by-requirement

| # | Requirement | State |
|---|---|---|
| 1 | Payment/Coins contradiction fixed | **Done** — 0120 + stubs + deleted forms |
| 2 | Admin order management | **Done** — accept/reject, status, packed/dispatched/delivered, cancellations, returns, support/complaints queue, payment confirmation recorded separately |
| 3 | COD = seller collects | **Done** — 0121 attestation, disclosure at checkout/confirmation/details |
| 4 | GSTIN evidence | **Recorded as owner-transcribed, `api_verified: false`** — see §6 |
| 5 | Operator (Shivani Kumari) | **Proposed only, not recorded** — see §7 |
| 6 | Six-state readiness | **Done** — states, per-area expiry, dashboard, record document |
| 7 | Legal pages/disclosures | **Done** — consistent "Maha Bazar collects no payments / pay Ajay General" |
| 8 | Scope cosmetics + non-food FMCG | **Enforced** (unchanged); food disabled; no fake data |
| 9 | Security/regression testing | **Done** — no test weakened; new real-PostgreSQL policy tests |
| 10 | Release safety | **Honoured** — same PR, no duplicate migrations, order + rollback verified, nothing applied |
| 11 | This report | — |

**Ajay General is the only seller.** 0118 (single active seller constraint + trigger) remains
authored and unapplied; no seller registration path, no seller portal, no seller login.

**Maha Bazar collects no money.** After 0120 this is a database invariant, not a promise:
collections cannot be inserted, `PAYMENT_CREDIT` cannot be written by any role, the delivery
RPC takes no amount, and no gateway, wallet or settlement table exists.

**Payment status is separate from order status.** The order lifecycle never asserts that money
moved; a delivered order with no confirmation row honestly reads "not confirmed by the seller".

---

## 6. GST evidence status

| Field | Value |
|---|---|
| GSTIN | `10EGBPK4328A1Z8` |
| Legal name / trade name | AJAY KUMAR / AJAY GENERAL |
| Constitution | Proprietorship |
| Status / type | Active / Regular |
| Registered | 06/03/2025 |
| Address | Plot No. 231, Ander Bazar, Belaganj, Gaya, Bihar – 804403 |
| Nature | Wholesale and retail |
| **Evidence source** | owner-supplied GST portal screenshot, **transcribed by the owner** |
| **Independently API-verified** | **No — `api_verified: false`** |
| Verification date | 2026-12-03 (date the owner's transcription was supplied) |

**The screenshots are not in this repository.** Two independent searches found no GST portal
image or PDF, so nothing here was inspected. `verificationStatus` correctly remains
`pending_verification`. Ajay General's GST identity is kept separate from the platform's and is
never written into the platform operator's GST field.

Separately: whether **Maha Bazar itself** has any GST registration or obligation is **unresolved**
and folded into the CA question below — on this model the platform makes no supply of goods.

---

## 7. Shivani Kumari — appointment status

**Proposed legal operator; nothing recorded.** She is named in no code, setting or published
page. Her role may be recorded only after (a) her written consent and (b) a legally valid
appointment instrument. She must not be described as a director, a registered proprietor, or the
owner of Ajay General. Ayush Kumar remains founder/creator; Ajay General remains independent.

Documents still required: written consent; a valid appointment instrument for the chosen entity
type; proof of age/identity; confirmation of which entity she operates; a lawyer's validity
opinion. **No signature, appointment reference or registration number has been invented.**

---

## 8. Exact remaining requirements before ordering can be activated

1. **Owner** — upload the GST portal screenshots (or accept transcribed evidence formally) and
   record `evidenceSource`; decide whether to accept them without portal API verification.
2. **Owner / legal** — sign Shivani Kumari's consent and appointment; publish the platform
   operator's legal description; re-review every policy page against it.
3. **CA** — HSN classification and GST rate per category; confirm the §52 TCS / §194-O TDS
   position; confirm whether Maha Bazar needs its own GST registration.
4. **Legal** — review the operator structure and the customer-facing policy set.
5. **Owner** — publish the COD areas, return-cost bearer and refund timeline the seller will
   honour.
6. **Owner** — confirm the contact mailboxes and numbers are monitored, and that the named
   grievance officer has consented.
7. **Super Admin** — only then write a readiness record in which every applicable area is
   `approved` inside its window.

---

## 9. Can ordering be safely activated?

**No.** Six of seven readiness areas are blocked and the seventh is a CA question. The gate is
currently closed for two independent reasons: no readiness record exists, and the protected
`business_profile` is still `pending_verification`.

**No production activation has been performed or claimed.** Nothing was merged, deployed, or
migrated.

---

## 10. Blocked externally — cannot be completed by this system

- GST portal API verification (and the screenshots themselves are absent).
- CA review: HSN/GST rates, §52 TCS, §194-O TDS, platform GST registration.
- Legal review of the operator structure and policy set.
- Shivani Kumari's consent and appointment documents.
- Production database access: project `fhrmsrumsraprvutrpeo` returns 403 and is not in the
  connected organisation — **production verification is not claimed**.

`docs/release/ORDERING_READINESS_RECORD_2026-12-03.md` holds the full per-category
classification and the exact record structure the writer requires.
