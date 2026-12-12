# MIGRATION RECONCILIATION PLAN

**Target:** `maharanimaa` — ref `gbxhmffsbsfhdrfuwurx`
**Goal:** take the live project from *single-seller in policy, multi-seller-capable at two doors* to *single-seller everywhere*, without replaying history and without touching business data.
**Production changes so far: NONE.** Everything below is a plan plus SQL that lives in this repository, unapplied.

---

## 1. The three candidate strategies, and why only one is safe

| Strategy | What it means | Verdict |
| --- | --- | --- |
| **A. Replay 0126 → 0131** | Run the historical window in order. | **Rejected.** 0126 re-opens the marketplace and cannot even run (no `is_active_seller_member`, no `seller_account_invites`). 0127 then depends on 0126. 0130 depends on 0086. Three of six stop on prerequisites, and the one that succeeds (0126) does the opposite of what the owner asked for. |
| **B. Rebuild from 0001** | Drop and recreate from the chain. | **Rejected outright.** Destroys customers, products, stock, purchases, orders, invoices and audit records. Forbidden by the owner's safety rules. |
| **C. Forward-reconcile** | Add one idempotent migration (**0132**) that states the objects the live database is missing and only the ones the repair needs; then **0133** for the invitation defect. | **Chosen.** Additive, guarded, reversible, and it does not pretend 0126–0131 were applied. |

---

## 2. Per-migration decision record

### 0126 — `MIGRATION ORDER VIOLATION: ... requires public.is_active_seller_member (0072)`

* **Decision: SKIP. Permanently.**
* Reason: its purpose is to *restore* the multi-seller marketplace (`is_active_seller_member`, `seller_account_invites`, marketplace policies, a nonce-bound seller signup branch). The owner's requirement is the opposite.
* The dependency failure is the database telling the truth: the object it builds on was never introduced here.
* **Guard:** `SAFE_PRODUCTION_SQL_REPAIR.md` §9 asserts `is_active_seller_member` is still absent after the window. If it ever appears, something has re-opened the marketplace and the reconciliation is void.

### 0127 — `CHECKOUT GUARD FAILED: create_order_atomic carries no recognisable seller-line guard`

* **Decision: REPLACED by 0132 §4.**
* Reason: 0127 repairs 0110's body. The live body is not 0110's — verified: 24 659 bytes, zero occurrences of `seller_offer` / `fulfilment_type` / `SELLER_OFFERS_RETIRED`, and it reads lines as `(pack_id uuid, quantity integer)`.
* 0127's installer searches for a construct that will never be there, so it stops. That is correct behaviour for an installer, and the reason it must not be "fixed" by loosening the pattern.
* 0127's second half (retailer-only signup) *is* needed and is reproduced — corrected — in 0132 §2 (see §3 below).
* **What 0132 does instead:** installs an independent guard keyed on the raw JSON line keys, anchored on `raise exception 'Order creation is server-only.' using errcode = '42501';` (verified to occur exactly once in the live body). Reservation, stock, totals, GST, Coins and the request-replay path are untouched.

### 0128 — roles

* **Decision: already present.** `business_admin` and `chartered_accountant` exist in the live `user_role` enum. No action.

### 0129 — invitations + CA reporting

* **Decision: already present, but defective by assumption** (see §3). Its tables, RPCs and report functions are correct and stay; only `handle_new_user()` is restated.

### 0130 — `MIGRATION ORDER VIOLATION: 0130 requires 0086 (categories.compliance_scope)`

* **Decision: DEFER.**
* Reason: 0130's draft workflow builds on 0086's compliance model. 0086 was never applied here. Applying 0086 now would set every existing category's `compliance_scope` to `unapproved` and gate product publication on a review/evidence workflow the owner has not adopted — that would **block ordinary catalogue work**, which the owner forbade.
* The Business Admin draft workflow is not a launch blocker: the owner publishes directly.
* **What 0132 does:** §7 carries the exact addendum (columns + constraint + trigger) **commented out**, so a future, separately approved change has a reviewed starting point. 0132 itself never reads or writes compliance state, and never gates ordering on it.

### 0131 — duplicate-role protection

* **Decision: apply with the window** (it is a single partial unique index, safe at any time). Direct account creation depends on it.

### 0132 — the reconciliation (new)

Sections, each guarded:

| § | What it does | Stop conditions |
| --- | --- | --- |
| 1 | Preflight: `sellers`, `seller_offers`, `orders`, `order_items`, `uq_sellers_single_active`, `handle_new_user()`, `account_invites` | raises naming the missing object |
| 1b | Cardinality: >1 active seller | raises (0118 makes this near-impossible) |
| 1b | `seller_offers` non-empty | `raise notice` only — offers are **reported**, never deleted, credited or re-routed |
| 2 | `handle_new_user()` restated retailer-only, keeping the 0129 invitation lifecycle and the area/phone/retailer rules | — |
| 3 | Staff invitations naming the retired seller role are **expired**, never deleted, + one audit row | — |
| 4 | Pack-only guard installed inside `create_order_atomic` | the body must be recognisably single-seller, the anchor unique, growth bounded, marker absent |
| 5 | `create_order_atomic_v2` EXECUTE revoked from `PUBLIC`/`anon`/`authenticated` | — |
| 6 | `create_order_atomic` EXECUTE is **not** granted (paired with the deploy) | — |
| 7 | 0086 addendum, commented out | — |
| 8 | Postconditions: guard present, body still pack-only, v2 unreachable, signup retailer-only, invitation branch intact | raises |

### 0133 — invitation nonce proof (new)

* Adds `account_invites.invite_nonce_hash`, `auth_user_id`; a 5-argument `create_account_invite` overload (4-argument one preserved); a nonce-checking `handle_new_user()`; per-role placeholder phones.
* **Why it is separate from 0132:** 0132 fixes the live project's *divergence*; 0133 fixes a *design assumption* (0129's `invited_at` proof) that is wrong on every database, including a correctly-migrated one.

---

## 3. The `invited_at` correction in detail

| | 0129 as written | 0132 §2 | 0133 |
| --- | --- | --- | --- |
| Invitation proof | `email_confirmed_at` **or** `invited_at` | same | **sha256(supplied nonce) = stored hash**, one-time; a nonce-less invite needs an already-confirmed/invited row |
| Works for GoTrue's admin invite? | **No** — `invited_at` is written after the INSERT | No | **Yes** |
| Refuses a stranger's signup of an invited address? | Yes — but by refusing *everything* | Yes | Yes — the stranger has no nonce |
| Roles read from `user_metadata`? | Never | Never | Never |

---

## 4. Application-side changes that pair with the SQL

| Change | File | Why it must be in the same window |
| --- | --- | --- |
| Nonce generation + `p_nonce_hash` + `generateLink({ options: { data } })` | `lib/accounts/actions.ts` | without it, new invitations are nonce-less and follow the legacy path |
| `sha256Hex()` | `lib/accounts/rules.ts` | pure, WebCrypto, no server-only import (the module is also imported by client components) |
| **Checkout grant** | deploy + `GRANT EXECUTE … TO service_role` | the application calls `create_order_atomic`; the live project grants it only to `postgres`/`service_role` today, so the grant is already correct for the current deploy. Re-verify after the deploy that the role the app authenticates as is `service_role`. |

---

## 5. What was explicitly NOT changed

* No table, column, row or sequence of business data was dropped, truncated, reset or rewritten.
* No RLS policy was disabled; no trigger, constraint or authorization check was removed to make an error go away.
* No multi-seller behaviour was restored, even where a migration asked for it.
* No account was created; no invitation was sent or revoked.
* No secret, key, password or OTP is present in any file in this change.

---

## 6. Status

| Item | State |
| --- | --- |
| 0132 authored, idempotent, guarded, postconditioned | **done** (repository, unapplied) |
| 0132 rollback | **done** |
| 0133 authored + rollback | **done** |
| Tests: 0132 live-shape rehearsal | **17 / 17 pass** |
| Tests: 0133 GoTrue call order + defences + rollback | **14 / 14 pass** |
| Existing invitation suite still green | **31 / 31 pass** |
| Full repository suite | see `PRODUCTION_EXECUTION_CHECKLIST.md` §11 / final report |
| Applied to production | **NO — awaiting explicit owner authorization** |
