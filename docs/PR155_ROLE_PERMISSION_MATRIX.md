# PR #155 — Role / Permission Matrix

Source of truth: `lib/permissions/permissions.ts` (application), migration `0128` (database tier),
migration `0129` (invitations + CA reports). This document is the human-readable version; the code wins
wherever they disagree.

Business identity, fixed by the owner and not negotiable in code:

| Thing | Who |
| --- | --- |
| Platform | **Maha Bazar** by Maharani |
| Super Admin (platform owner) | **Ayush Kumar** |
| Legal seller / invoice issuer | **AJAY GENERAL**, proprietor **Ajay Kumar** |
| Business model | single seller, own inventory, cosmetics + non-food FMCG only |

---

## 1. Roles

| Role | Exists in code | Exists in production DB | Invitation-only | Tier (DB) |
| --- | --- | --- | --- | --- |
| `super_admin` | yes | yes | bootstrap only (never grantable by UPDATE) | `is_admin_or_above` |
| `admin` | yes | yes | no | `is_admin_or_above` |
| `staff` | yes | yes | no | `is_staff_or_above` |
| `business_admin` | yes (0128) | **no — 0128 not applied** | **yes** | `is_staff_or_above`, **not** `is_admin_or_above` |
| `chartered_accountant` | yes (0128) | **no — 0128 not applied** | **yes** | neither tier; read-only RPCs + RESTRICTIVE deny |
| `salesman` | yes | yes | no | below staff |
| `retailer` | yes | yes | no | customer |
| `seller` | yes | yes | legacy | historical label only (marketplace retired) |

`business_admin` and `chartered_accountant` are **invitation-only**: `create_account_invite()` is
Super-Admin-only, and `handle_new_user()` refuses to honour an invite that is not pending, unexpired
and unused. No public sign-up can create either role.

---

## 2. Permission matrix (application)

`✔` = granted · `–` = not granted · `R` = read-only

| Permission | super_admin | admin | staff | business_admin | CA | salesman | retailer |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `products.view` | ✔ | ✔ | ✔ | ✔ | – | ✔ | ✔ |
| `products.view_cost` | ✔ | ✔ | – | **–** | – | – | – |
| `products.create` | ✔ | ✔ | – | **–** | – | – | – |
| `products.edit` | ✔ | ✔ | ✔ | ✔ (operational fields only) | – | – | – |
| `products.delete` | ✔ | ✔ | – | – | – | – | – |
| `products.draft` (0130) | ✔ | – | – | ✔ | – | – | – |
| `products.publish` (0130) | ✔ | – | – | **–** | – | – | – |
| `pricing.manage` | ✔ | ✔ | – | **–** | – | – | – |
| `master_data.manage` | ✔ | ✔ | ✔ | **–** | – | – | – |
| `inventory.view` | ✔ | ✔ | ✔ | ✔ | – | – | – |
| `inventory.manage` / `.adjust` | ✔ | ✔ | ✔ | ✔ | – | – | – |
| `orders.view.all` | ✔ | ✔ | ✔ | ✔ | – | – | – |
| `orders.create` | ✔ | ✔ | ✔ | ✔ | – | ✔ | ✔ |
| `orders.approve` / `.assign` / `.cancel` | ✔ | ✔ | ✔ | ✔ | – | – | – |
| `orders.dispatch` / `.deliver` | ✔ | ✔ | ✔ | ✔ | – | ✔ (deliver) | – |
| `orders.return.manage` / `returns.manage` | ✔ | ✔ | ✔ | ✔ | – | – | – |
| `deliveries.*` | ✔ | ✔ | ✔ | ✔ | – | ✔ (assigned) | – |
| `collections.record` | ✔ | ✔ | ✔ | ✔ | – | ✔ | – |
| `collections.verify` | ✔ | ✔ | – | – | – | – | – |
| `retailers.view` / `.edit` | ✔ | ✔ | ✔ | ✔ | – | ✔ (view) | – |
| `retailers.approve` / `.suspend` | ✔ | ✔ | – | – | – | – | – |
| `retailers.manage_wallet` | ✔ | ✔ | ✔ | ✔ | – | ✔ | – |
| `coins.manage` | ✔ | ✔ | – | **–** | – | – | – |
| `targets.manage` / `commissions.manage` | ✔ | ✔ | – | **–** | – | – | – |
| `notifications.broadcast` | ✔ | ✔ | – | ✔ | – | – | – |
| `reports.view.all` | ✔ | ✔ | – | ✔ | – | – | – |
| `finance.reports.view` / `.export` | ✔ | ✔ | – | – | **✔ (R)** | – | – |
| `banners.manage` / `content.manage` | ✔ | ✔ | – | **–** | – | – | – |
| `team.manage` | ✔ | ✔ | – | **–** | – | – | – |
| `accounts.invite` / `accounts.manage` | **✔ only** | – | – | – | – | – | – |
| `database.manage` / `system_usage.view` | ✔ | – | – | **–** | – | – | – |
| `cleanup.view` / `support.manage` | ✔ | ✔ | – | ✔ (support) | – | – | – |
| retailer scoped (`orders.view.own`, `reports.view.own`, `routes.manage.own`, `followups.manage.own`) | – | – | – | – | – | ✔ | ✔ |

---

## 3. Where each restriction is enforced (not just hidden)

| Restriction | UI | Server Action | RPC | RLS / trigger |
| --- | --- | --- | --- | --- |
| BA cannot see cost price | hidden | refused | `cost_price` revoked at column level (0025) | select may return NULL |
| BA cannot change price / GST rate / HSN / SKU | hidden | refused | — | `guard_admin_only_columns()` (0052) raises |
| BA cannot create products | no entry point | refused | — | INSERT requires admin tier |
| BA cannot publish a draft (0130) | no approval control is rendered without `products.publish` | `approveProductDraftAction` requires `products.publish` | `approve_product_draft` / `reject_product_draft` assert `is_super_admin()` | 4 RLS policies + write guard; status/reviewer/publication are RPC-only |
| BA cannot set price/GST/HSN/cost/SKU on a draft (0130) | the form has no such field | the action payload contains none | approval supplies them, not the author | `proposed_*` columns are recorded and never copied onto `products` |
| A draft cannot approve itself (0130) | — | — | — | `DRAFT_WORKFLOW_RPC_ONLY` from the guard trigger |
| BA cannot invite or manage accounts | no route access | refused | `create_account_invite` asserts `super_admin` | `account_invites` RLS: super_admin only |
| CA is read-only everywhere | CA sees only `/ca/reports` | every mutating action refused (no permission) | `assert_ca_report_access()` | RESTRICTIVE `ca_readonly_deny` policy |
| CA cannot mutate its own profile | — | refused | — | `ACCOUNT_SELF_CHANGE_REFUSED` |
| Nobody can grant `super_admin` by UPDATE | — | refused | — | `SUPER_ADMIN_GRANT_REFUSED` (0128) |
| Seller creation closed | no route | refused | — | no INSERT policy on `sellers`; partial unique index allows ≤ 1 active |
| Checkout is pack-only | cart never sends seller lines | n/a | `SELLER_OFFERS_RETIRED` inside `create_order_atomic` | — |

---

## 4. Business Admin — exactly what the proprietor can and cannot do

**Can:** view catalogue; edit operational product fields; view/manage/adjust stock; create, approve,
assign, cancel, dispatch and deliver orders; manage returns; run delivery routes; record collections;
view/edit retailers and manage their wallet; broadcast notifications; view business reports; handle
support.

**Cannot (all deliberate, all server-enforced):** create products; see cost price or margin; change
retail price, MRP, PTR, wholesale or case price; change GST rate or HSN; change SKU; manage taxonomy
or areas; manage coins, targets or commissions; manage banners or site content; invite or manage
accounts; see system usage or run database actions; grant `super_admin`; change its own role or
active flag.

**D-07 is closed and implemented (0130).** The proprietor can now *propose* a product without gaining any
pricing authority:

1. he writes a draft — name, category (Cosmetics/FMCG only), brand, unit, description, pack notes, images,
   and **proposals** for HSN and MRP;
2. he submits it; the row becomes read-only to him (`DRAFT_LOCKED`);
3. the Super Admin approves it with the SKU, base price, GST rate, HSN, cost and pack rows **he** supplies.
   That RPC is the only code path that inserts into `products` / `product_packs`, and it creates the
   product **inactive** because 0086 still requires an approved compliance review before activation;
4. or the Super Admin returns it with a note, and the author edits and resubmits.

He never sees a cost field, cannot change a price, GST rate, HSN, tax rate or SKU, and cannot publish.
`products.draft` is granted to him; `products.publish` is not. Tests: `tests/product-drafts-db.test.ts`
(35) and `tests/product-draft-actions.test.ts` (25).

---

## 5. Chartered Accountant — exact read surface

| Report RPC | Returns | Refuses |
| --- | --- | --- |
| `ca_report_meta(from, to)` | report catalogue + `preparation_only` flags | any non-CA caller |
| `ca_sales_register(from, to)` | invoice-level sales rows | customer name, phone, address, wallet |
| `ca_hsn_summary(from, to)` | HSN-wise taxable value / GST | cost price, margin |
| `ca_purchase_register(from, to)` | purchase/GRN rows | supplier bank details |
| `ca_credit_debit_notes(from, to)` | credit/debit notes | customer identity |
| `ca_gst_preparation_pack(from, to)` | combined preparation pack | anything filed or GSTN-signed |

Every payload carries `preparation_only: true`, `filed: false`, `gstn_integrated: false`; the UI prints
*"Preparation data only — not filed returns"*. `anon` EXECUTE is revoked on all of them. Details and
the per-column completeness audit are in `docs/PR155_CA_REPORT_COMPLETENESS.md`.

---

## 6. How this matrix is verified

* `tests/account-roles-and-permissions.test.ts` — permission sets per role.
* `tests/accounts-invitations-db.test.ts` — invitation lifecycle, single use, expiry, role assertions.
* `tests/account-migrations-rollback-db.test.ts` — 0128/0129 rollbacks remove only what they added.
* `tests/ca-authorization-db.test.ts` — CA read-only behaviour, `assert_ca_report_access`, report payloads.
* `tests/pr155-migration-repair-db.test.ts` — checkout is single-seller by construction.
* `tests/page-permission-guards.test.ts` — every protected page carries a guard.
* `tests/product-drafts-db.test.ts` — 0130: RLS visibility, the write guard, every wrong caller for the
  three RPCs, the inactive publish, the 0086 gate, the rollback.
* `tests/product-draft-actions.test.ts` — `products.draft` vs `products.publish` on every action, and the
  exact RPC payload.
* `tests/api-privilege-hardening.test.ts` / `tests/api-execute-revocation-flows.test.ts` — API-layer grants.

Live verification of the *database* tier cannot be done on production yet: 0128/0129 are not applied
there, so `business_admin` and `chartered_accountant` do not exist in the production enum today.
