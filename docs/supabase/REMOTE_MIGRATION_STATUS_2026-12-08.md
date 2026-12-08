# Official Supabase remote status and 0123–0129 object reconciliation — 2026-12-08

Project: **Maharani-mart**, ref **`fhrmsrumsraprvutrpeo`**, region `ap-south-1`,
PostgreSQL **17.11**, status `ACTIVE_HEALTHY`, created 2026-08-05.
Read method: SELECT-only queries through the Supabase connector's
`execute_query`, plus `list_migrations`. No write, DDL, migration, grant, policy
or configuration change was made. Plan tier is **not exposed** by the API used,
so "Free plan" remains an owner-confirmed fact, not something verified here.

Git evidence: branch `arena/b0a314f0-maharani-mart`, HEAD at inspection
**`8179deec9b14ee9247f48526346f1a3bf0bdb363`**, base `main`
`fff8096e72139963bf02f5e379254ae3d56f2d74`.

---

## 1. Migration ledger

| Measure | Value |
|---|---|
| Last recorded version | **`0122` — `0122_gaya_delivery_pins`** (internal id `20261205083119`) |
| Versions recorded after 0122 | **none** |
| `0123`–`0129` | **absent from history (7 pending)** |
| Version format | mixed: four-digit (`0105`, `0109`, `0110`, `0112`, `0114`, `0115`, `0116`) and timestamps (`20261115155706` = 0103, `20261205081555` = 0104, …). Compare by **name**, never by "highest version string" |

An absent version is *pending*, not proof the objects are absent — and, as
section 3 shows, the reverse is also true here: objects exist whose version was
never recorded.

## 2. Catalogue baseline

| Check | Value |
|---|---|
| `public` tables | 138 |
| … with RLS enabled | **138 / 138** |
| Policies on `public` | 520 |
| `user_role` labels | `super_admin, admin, staff, salesman, retailer, seller` — **6, so 0128 is not applied** |
| `account_invites` | absent |
| `ca_readonly_deny` policies | **0** |
| `auth.users` / `profiles` rows | **0 / 0** |
| `sellers` / `seller_members` / `seller_account_invites` rows | 0 / 0 / 0 |
| `platform_settings` row `business_profile` | 0 |

## 3. Object-by-object reconciliation, 0123 → 0129

Legend: **PRESENT** = found in `pg_proc`/`pg_policies`/`pg_trigger`/`pg_indexes`
by exact name (or by body marker where noted); **ABSENT** = not found.

### 0123 — business-identity evidence guard

| Declared object | Remote |
|---|---|
| `prevent_unverifiable_business_profile_approval()` | **ABSENT** |
| `trg_prevent_unverifiable_business_profile_approval` on `platform_settings` | **ABSENT** (0 rows in `pg_trigger`) |

Verdict: **not applied.** Consequence: nothing stops a `platform_settings`
write of `business_profile` with `verificationStatus='verified'` today, though
the table currently holds no such row.

### 0124 — corrected GST/TCS policy draft (data only)

| Declared change | Remote |
|---|---|
| `site_page_sections` heading `'Tax treatment is pending confirmation'` | **ABSENT** (0) |
| old heading `'GST'` on `gst-pricing-invoice` (draft) | **PRESENT** (1) |

Verdict: **not applied.** The corrected draft wording is not in place; the page
is still a draft and unpublished either way.

### 0125 — Coins optional on checkout (function body)

| Marker | `create_order_atomic` | `create_order_atomic_v2` |
|---|---|---|
| Pre-0125 block (`v_order_total_paise := round(p_grand_total * 100)::bigint;`, `COIN_BALANCE_CHANGED…`) | **PRESENT** | **PRESENT** |
| Post-0125 marker `v_coins_used_paise := 0;` | **ABSENT** | **ABSENT** |

Verdict: **not applied, and applicable** — both bodies still contain the exact
text 0125 looks for, so the replacement will match.

### 0126 — restore the multi-seller marketplace

| Declared object | Remote |
|---|---|
| `marketplace_seller_status()` | **ABSENT** |
| `seller_offers_seller_insert`, `seller_offers_seller_update` | **ABSENT** |
| `seller_invites_super_admin_insert`, `…_mark_sent`, `…_update` | **ABSENT** |
| `sellers_admin_insert` | **ABSENT** |
| Routing guard in `create_order_atomic` (`SELLER_LINE_REQUIRES_SPLIT_WRITER`) | **ABSENT** |
| `create_order_atomic_v2` **exists** (from 0065), with **no** seller guard | present, unguarded |
| `handle_new_user()` — multi-seller signup branch | **PRESENT** (`seller_account_invites` + `staff_account_invites` referenced) |

Verdict: **its RLS/function half is not applied** (so 0126 did not run), **yet
the multi-seller `handle_new_user()` is the live signup trigger.** That is the
out-of-band artefact in this migration pair.

### 0127 — return to a single seller, own inventory

| Declared object | Remote |
|---|---|
| `enforce_single_active_seller()` | **PRESENT** |
| `trg_enforce_single_active_seller` | **PRESENT** (1) |
| `uq_sellers_single_active` (partial unique index) | **PRESENT** (1) |
| `single_seller_status()` | **PRESENT** |
| Its 12 RLS policies (`sellers_select`, `seller_offers_admin_update`, `seller_members_admin_delete/insert/select`, `seller_offers_trading_select`, `seller_offer_tiers_select`, `seller_offer_price_history_read`, `seller_ledger_read`, `seller_shipments_select`, `seller_invites_super_admin_read`, `offer_price_floors_admin_select`) | **all 12 PRESENT**; none of 0126's write policies remain |
| `handle_new_user()` — retailer-only version | **ABSENT** (the 0126 branch is installed) |
| Pack-only guard marker `PACK-ONLY GUARD (0127)` / raise `SELLER_OFFERS_RETIRED` in v1 | marker **ABSENT**; the raise text **PRESENT** (the rule is enforced, installed by an earlier migration) |
| Same for `create_order_atomic_v2` | **ABSENT** (no guard at all) |

Verdict: **partially applied out-of-band.** The cardinality + RLS half is live;
the signup and checkout halves are not. The database is therefore
"single-seller in policy, multi-seller-capable in signup and split checkout".

### 0128 — Business Admin / Chartered Accountant roles

| Declared object | Remote |
|---|---|
| enum labels `business_admin`, `chartered_accountant` | **ABSENT** (6 labels) |
| `is_business_admin()`, `is_chartered_accountant()` | **ABSENT** |
| `is_staff_or_above()` containing `business_admin` | **ABSENT** (body has no `business_admin`) |
| `guard_profile_privileged_columns()` with `ACCOUNT_SELF_CHANGE_REFUSED` | **ABSENT** |
| `ca_readonly_deny` policies | **0** |

Verdict: **not applied.**

### 0129 — invitations and CA reporting

| Declared object | Remote |
|---|---|
| `account_invites` table | **ABSENT** |
| `uq_account_invites_pending_email`, `idx_account_invites_role_status` | **ABSENT** (0) |
| `create_account_invite()`, `revoke_account_invite()`, `super_admin_account_overview()` | **ABSENT** |
| `assert_ca_report_access()`, `ca_report_meta()`, `ca_sales_register()`, `ca_hsn_summary()`, `ca_purchase_register()`, `ca_credit_debit_notes()`, `ca_gst_preparation_pack()` | **ABSENT** (all 7) |
| `guard_account_invite_mutation()`, `trg_guard_account_invite_mutation`, `trg_audit_account_invites` | **ABSENT** |
| `account_invites_super_admin_read` policy | **ABSENT** |

Verdict: **not applied.** Nothing of 0128/0129 exists, so no Business Admin or
CA account can exist and no invitation can be issued.

## 4. Migration risks for the owner's window

1. **`0127`'s checkout section silently no-ops after `0126` in the same run.**
   0127 locates 0126's guard by exact text, but 0126's installed comment reads
   `MULTI-SELLER ROUTING GUARD (0126) ---…` while 0127 looks for
   `MULTI-SELLER ROUTING GUARD (0126, to be removed) ---…`. The strings differ
   by 1 character, so `position(v_replacement in v_definition)` never matches
   and 0127 falls through to `raise notice '… neither guard found … leaving
   unchanged.'` (a **notice**, not an error). Reproduced locally on a 0122
   baseline: after applying 0123→0129, `create_order_atomic` still carried the
   0126 routing guard and `create_order_atomic_v2` was never neutralised.
   *This is a defect in merged migration 0127, independent of production.*
2. **On this database 0126 will skip as well**, because 0126 looks for the
   `PACK-ONLY GUARD (0110)` comment block and the live `create_order_atomic`
   body does not contain it (the raise text is there, the comment is not). So
   the window would leave: v1 refusing seller lines via the older raise, v2 with
   **no** guard.
3. **`handle_new_user()` would stay on the 0126 multi-seller branch** until 0127
   properly replaces it (0127 does replace it unconditionally — that part is not
   marker-matched — so this one *is* corrected by the window).
4. **0126 re-opens market policy state inside the window.** 0126 drops the
   single-seller index/trigger/status and installs multi-seller write policies;
   0127 removes them again. If the window stops between them (or 0127 errors),
   the store is left in a multi-seller-capable posture. Migrations must run as
   one uninterrupted sequence.
5. **No verified recovery point.** The connector exposes no backup/restore API
   and the plan tier is not returned; nothing here proves a restorable backup
   exists. Treat recovery as **unverified** until the owner confirms it in the
   dashboard.
6. **Ordering is mandatory**: 0123 → 0124 → 0125 → 0126 → 0127 → 0128 → 0129.
   0125 must run before 0126/0127 (both pattern-match the checkout body), and
   0124 must run before anything publishes the GST draft.

## 5. Super Admin recovery status

| Item | Remote |
|---|---|
| `super_admin_bootstrap_allowlist` | **PRESENT**, **0 rows** |
| `super_admin_bootstrap_events` | **PRESENT**, 0 rows |
| `bootstrap_super_admin(uuid)` | **PRESENT**; `authenticated` has **no** EXECUTE (0) |
| Profiles with `role='super_admin'` | **0** |
| `auth.users` | **0** |

The bootstrap path exists and is correctly locked to the database owner, but it
**cannot run yet**: the allowlist is empty, so the owner must first insert their
one authorised row (real name/address only, supplied by them) through the SQL
editor, then call `bootstrap_super_admin(<auth user id>)`. Until that happens
there is no Super Admin, and no invitation can be issued.

## 6. Cannot be established from this inspection

* Whether 0123–0129 would apply **cleanly on this database** — only a local
  rehearsal from a 0122 baseline was run (result in section 4, item 1).
* Whether any object was changed outside a migration beyond the ones compared
  here (the comparison is by name/marker, not by full definition hash).
* Backup retention, restore procedure, or plan tier.
* Any legal, GST, GSTIN, HSN, invoice-series or TCS position.
