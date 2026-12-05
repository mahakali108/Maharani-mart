# PR #148 — pre-merge review (3 December 2026)

**Verdict: NOT READY TO MERGE AS-IS — two defects found and fixed on this branch;
one further gap recorded as a launch blocker. Merging is the owner's call.**

| | |
|---|---|
| PR | [#148](https://github.com/mahakali108/Maharani-mart/pull/148) |
| Branch | `arena/c496ab3f-maharani-mart` |
| Reviewed head | `bdaf8fc005aed7c03c62ea0d25282572f5eee826` (CI green) |
| Scope reviewed | 115 files vs `main`, 15 migrations above the 0103 baseline |

Nothing was merged, deployed, or applied to any database. Production was not
modified and is still unreachable from this environment (§8).

---

## Headline finding

**The code did not match the business model in one respect, and my previous
report overstated the payment position.** Two customer-facing surfaces told
customers to pay money to someone other than Ajay General, and the published
Coins policy described an application that no longer exists. Both are now fixed
with regression tests. Details in §4 and §6.

---

## 1. Ajay General is the only active seller — VERIFIED

| Layer | Mechanism | Evidence |
|---|---|---|
| Signup | `handle_new_user()` refuses any seller account | 0110, asserted in `single-seller-enforcement-db.test.ts` |
| Invitations | Seller invitation RPCs revoked from every API role | 0110 |
| Row creation | No `INSERT` policy on `sellers` | asserted: `pg_policies` has no INSERT on `sellers` |
| Cardinality | Partial unique index: at most one `status = 'active'` | 0118, proven with the guard trigger disabled |
| Refusal | `SINGLE_SELLER_VIOLATION` with a readable message | 0118, asserted on the message |
| Report | `single_seller_status()` — admin-only, counts only | 0118; refuses a non-admin caller |

The index is the unbypassable backstop: a test disables the guard trigger and
confirms a second active seller is still refused by `uq_sellers_single_active`
alone. No historical row is deleted or altered.

## 2. Customers can submit orders — VERIFIED

`tests/full-journey-product-to-order-db.test.ts` passes: draft product →
classification → label evidence → review → approval → activation → retailer
visibility → quantity/cart GST math → PIN serviceability → COD order through
`create_order_atomic` → stock 10→7 → idempotent replay returns the same order id
with `replayed: true`, one order row, and **zero `payment_collections` rows**.

A second test proves the negative: an unpublished draft is invisible,
not sale-eligible and cannot be ordered.

## 3. Orders reach the admin dashboard — VERIFIED, with a caveat

- `/admin/orders` is seller-agnostic (no seller filter), so every order is
  visible to an authorised administrator.
- Row-level security confirmed by direct test:
  - owning retailer sees the order: **1**
  - another retailer sees: **0**
  - admin sees: **1**
  - staff sees: **0**
  - `anon` sees: **0**

**Caveat (not a defect):** "Ajay General's dashboard" is the platform admin
dashboard, not a separate seller account. The platform deliberately has no
seller login — `0110` revokes every seller portal RPC and deactivates seller
profiles. Ajay General must be represented by admin-role accounts
(`super_admin` / `admin`), because retailer and seller roles cannot see orders
they do not own. This should be an explicit launch decision.

## 4. Maha Bazar never collects, holds or settles payments — DEFECTS FOUND, FIXED

What is genuinely true:

- **No payment gateway.** Verified by dependency scan and by absence of any
  gateway module; asserted in `single-seller-model.test.ts`.
- **No platform-held customer funds.** Checkout is Cash on Delivery; the order
  RPC creates no payment record.
- **No seller settlement.** No commission, no payout, no platform float. The
  `sellers` payout tables exist only as historical records.

**Defect 1 — the published Coins policy was false.**
A previous change of mine stated that Coins "are not topped up with cash" and
that "the only payment made anywhere is the payment you make to the seller on
delivery". Both are contradicted by the application:

- `verifyCollectionAction` (`lib/admin/collections-actions.ts:75`) writes a
  `PAYMENT_CREDIT` to `retailer_wallet_ledger` when a field collection is verified.
- `recordPaymentAction` (`lib/admin/wallet-actions.ts:167`) does the same for an
  admin-recorded payment.
- The admin UI labels the action **"Add coins (record a top-up)"**
  (`app/admin/wallets/[id]/page.tsx:243`).

So a shop *can* pay money on account and receive Coins. **Fixed:** the policy now
states that a payment recorded against the shop is credited to the Coins
balance, while keeping the parts that are true — Coins are not money, are not a
deposit, are never cashed out, and there is no gateway. A test now fails if the
false claim returns, and a second test fails if Coins are ever described as money
or stored value.

**Defect 2 — the customer ledger told customers to pay a "distributor".**
`app/retailer/account/ledger/page.tsx:229` said: *"Contact your distributor for
payment methods: Cash, bank transfer, UPI or cheque. Payments recorded by the
distributor appear here as coins added."* There is no distributor, and the
customer must pay the seller. **Fixed:** it now says the customer pays the seller
directly, that there is no gateway on the site, and that a payment received
against the account appears as coins with its method and date. A test asserts the
old sentence cannot return.

**What remains true and is not a defect:** a B2B on-account collections ledger is
a legitimate business mechanism — it is money a customer owes the seller, settled
directly, recorded so the shop's balance is auditable. It becomes a problem only
if it were described as the platform collecting payment, which is what the two
fixes above correct. The admin UI still calls it a "top-up"; that label should be
tightened before launch (§7).

## 5. COD is collected by the seller, not the platform — PARTIAL

**Verified:** the delivery completion RPC (`complete_delivery_atomic`, 0099)
contains **no payment or amount parameter at all**. Cash changes hands at the door
and is recorded nowhere in software, so the system can never assert that the
platform received it. The amount to collect is computed from the order and any
delivery shortfall, and the order stays unpaid until something explicitly records
otherwise.

**The gap, and it is real:** there is no per-order record that the COD cash was
actually received by the seller. `order_deliveries` has no amount column, and
`payment_collections.order_id` is nullable but nothing in the sales-executive
collection form links a collection to an order. Consequence:

- The business model is satisfied (the platform never touches the money).
- The **seller cannot reconcile** cash-on-delivery per order inside the product.

This is recorded as a launch decision in §7 rather than silently "fixed", because
adding a COD receipt ledger is a schema change with accounting consequences and
is outside a review's mandate.

## 6. The direct-payment arrangement is disclosed — GAP FOUND, FIXED

**Before this review:** the checkout screen said *"Coins + cash on delivery"* and
*"any remaining amount is collected on delivery"* and **never named the seller**.
Nothing at the point of ordering told the customer that the payment goes to Ajay
General and not to Maha Bazar. Requirement 6 was not met.

**Fixed:** `DIRECT_PAYMENT_DISCLOSURE` in `lib/orders/customer-status.ts` is now
rendered in the checkout payment panel and on the order detail page. It states
that the customer pays the seller directly, names Ajay General, denies any
gateway, wallet or stored value, and covers both routes (on delivery, or paid to
the seller and recorded against the account) without claiming delivery is the only
route. Tests assert it is actually rendered on both screens, not merely defined.

**Verified:** the checkout price is computed server-side; there is no browser
path that changes what is billed.

## 7. Order acceptance, rejection, cancellation, delivery — VERIFIED

Proven against the live schema, not the state machine module alone:

| Transition attempted | Result |
|---|---|
| `pending → delivered` | **BLOCKED** — `INVALID_ORDER_STATUS_TRANSITION` |
| `pending → confirmed` (accept) | **allowed** |
| `confirmed → processing` | **allowed** |
| `processing → cancelled` (direct write) | **BLOCKED** — `CANCEL_GUARD`: cancellation only through `cancel_order_coins_atomic` |
| `processing → confirmed` (backwards) | **BLOCKED** |

- **Rejection** is modelled as `pending → cancelled` with a recorded reason
  (`cancelled_reason`), because the enum has no `rejected` value. Worth noting in
  the admin UI wording so an operator does not look for a "reject" button.
- **Cancellation** cannot skip the refund path: the direct-write guard forces the
  atomic RPC that returns Coins, stock and coupon in one transaction.
- **Delivery** runs only through `complete_delivery_atomic`, which requires
  `service_role` at the door plus an actor who is `super_admin`, `admin`, `staff`
  or `salesman`; a non-assigned actor is refused unless they are admin or above.
- **Admin actions** exist and are permission-gated: `approveOrderAction`,
  `cancelOrderAction`, `updateOrderStatusAction` (all check
  `canTransitionOrderStatus` before writing).

## 8. Why the production ordering gate is blocked — exact answer

`isOrderingReady()` (`lib/compliance/ordering-readiness.ts:96`) is the single
gate, and `create_order.ts:318` calls it before parsing anything. It returns
`false` unless **all** of the following hold. Each is a separate, independent
reason the gate is shut today:

1. **No `ordering_launch_readiness` record exists at all.** The key is written
   only by the audited Super Admin writer `record_ordering_launch_readiness`
   (0085). No migration seeds it. Absent ⇒ `false`.
2. **`business_profile.verificationStatus !== 'verified'`.** The owner-confirmed
   publication script deliberately writes `pending_verification`, because GSTIN
   portal verification has not been performed.
3. **Seven readiness categories must each be individually `approved`**, each with
   a real approval reference of 3–200 characters that is not a placeholder:
   `businessIdentity`, `publicContacts`, `legalPolicies`, `gstInvoice`,
   `marketplaceTaxTcsSettlement`, `deliveryCodCancellationsRefunds`,
   `privacyReadiness`.
4. **A future expiry must be set.** The record carries an explicit
   `approvalValidityPolicy.validUntil`; once it passes, ordering shuts again.
5. **`contact_grievance.isConfigured` must be true** — the script derives this
   from real populated fields rather than asserting it.

**What legitimate verification is required to open it** (all owner-side, none
bypassable from code):

- Verify GSTIN `10EGBPK4328A1Z8` against the GST portal, then set
  `verificationStatus = 'verified'` in Super Admin. A test asserts the gate reads
  the stored status, so it cannot be short-circuited in code.
- Obtain the CA/legal confirmations behind each of the seven categories, with a
  reference for each — the database rejects placeholder references.
- Record the approval set through the Super Admin writer, which stamps the actor
  and time and writes its audit row in the same transaction.
- Set a real `validUntil`.

**Minor inconsistency (not a blocker):** the seventh category is still named
`marketplaceTaxTcsSettlement`. The marketplace is retired, and TCS under s.52
CGST / TDS under s.194-O arise on *third-party* sales, so this category should be
confirmed to mean "no marketplace tax obligation applies". Renaming it is a
migration touching 0085 and the schema; it was not done here, and the GST page
already records the question for the CA.

## 9. GSTIN and legal readiness checks were not bypassed — VERIFIED

- No code path writes `verificationStatus = 'verified'`. The value appears only in
  the schema enum, the readiness reader, and read-only admin display.
- Order creation consults the gate before any other work, and callers cannot pass
  a readiness input — the parameter exists only for server tests.
- The owner-confirmed publication script explicitly keeps
  `pending_verification` and has not been executed against any project.

## 10. Shivani Kumari is not published — VERIFIED

- The name occurs in exactly two places, both inside `lib/platform-identity.ts`
  (a comment and the `proposedName` field). It appears in no content, page,
  migration or test fixture.
- `operator.status` is the literal `'proposed_pending_consent'` and
  `publishable` is the literal `false`, so the render branch is unreachable
  without a reviewed code change.
- `founderIsLegalOperator` is the literal `false`: being the founder does not
  create operating authority, and a minor cannot contract in their own name.
- The public contact page publishes an honest "not yet published" statement that
  still names the seller.
- Four legal questions remain recorded for a reviewer, not answered in code.

---

## Test results

| Check | Result |
|---|---|
| Full suite | **275 files / 3,976 tests passing** |
| Type check | clean (`tsc --noEmit`) |
| Lint | clean (`eslint .`) |
| Production build | clean (`next build`) |
| CI on reviewed head `bdaf8fc` | green (typecheck, lint, tests, build) |
| New regression tests this review | 7 (in `single-seller-model.test.ts`, 27 total) |

---

## Launch blockers and decisions (not fixed here, by design)

1. **Seller attribution for cash-on-delivery.** No per-order record that the
   seller received the COD cash (§5). Needs an owner decision on whether to add a
   COD receipt ledger before launch.
2. **Admin identity for Ajay General.** Decide which named individuals hold
   `admin` accounts on the seller's behalf (§3).
3. **"Distributor" wording elsewhere.** `help`, `login`, `email-otp-form` and
   `credit-summary` still say "contact your distributor". These are support
   strings, not payment instructions, but they imply an intermediary that does
   not exist.
4. **"Top-up" labelling** in the admin Coins UI should describe an on-account
   payment received, not a top-up (§4).
5. **`marketplaceTaxTcsSettlement`** category naming (§8).
6. **No "reject" verb** in the order UI; rejection is `pending → cancelled` (§7).
7. **Production remains unreachable.** The Supabase connector still lists only
   `xjjfddmusjwimqrgrbbi` and `mhbfkjneceqtrfkhbwpj`; the official project
   `fhrmsrumsraprvutrpeo` returns HTTP 403 and is not in the connected
   organisation. No production verification is claimed anywhere in this report.
