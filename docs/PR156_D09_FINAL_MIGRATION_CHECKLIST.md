# PR #156 — D-09 FINAL MIGRATION CHECKLIST (0123 → 0131)

**Status: PREPARED, NOT EXECUTED. No date selected. No production write of any
kind has been made.** This checklist is the consolidated, engineering-verified
record for the migration window. It supersedes no owner decision: D-08
(recovery point) remains **NOT VERIFIED**, and execution requires the owner's
separate written authorisation in §7.

Verified against: branch `arena/1d9a57d1-maharani-mart`, PR #156 code HEAD
`a92b18dfe59080ef03630ba720877943d19fe32e` (this checklist is a docs-only
follow-up commit on the same PR — no code changes), and read-only production
inspection of `fhrmsrumsraprvutrpeo` on 2026-12-11 (ledger max
`20261205083119`, 118 rows, 138 tables, 138 RLS-enabled, 520 policies, 6
`user_role` labels, `auth.users` = 0, `profiles` = 0). Vercel production
serves `b6da6ad` (PR #155 merge); the PR #156 preview serves `a92b18d`.

Background: `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` (D-08 procedure,
preflight rationale, rehearsal-vs-production table).

---

## 1. Exact migration order — one uninterrupted sequence

Apply **strictly in this order** in a single session. Every dependency below is
enforced by an in-file `MIGRATION ORDER VIOLATION` preflight where one exists.

| # | Filename | Purpose (one line) |
|---|---|---|
| 1 | `0123_require_business_identity_evidence.sql` | Trigger guard: refuses `business_profile` `verificationStatus='verified'` without an evidence-backed review. |
| 2 | `0124_correct_tax_policy_draft.sql` | Corrects the GST/TCS **draft** policy wording on unedited draft sections only. |
| 3 | `0125_optional_coins_redemption.sql` | Rewrites `create_order_atomic` (0056) so `p_expected_coins_used_paise = 0` opts out of coins; adds `orders.coins_used_paise`. |
| 4 | `0126_restore_multi_seller_marketplace.sql` | Re-opens the multi-seller marketplace (owner decision 6 Dec 2026) — reversed by 0127 in the same window. |
| 5 | `0127_single_seller_own_inventory.sql` | Reverses 0126; restores the single-seller AJAY GENERAL own-inventory posture (the final business model). |
| 6 | `0128_business_admin_and_ca_roles.sql` | Adds enum labels `business_admin` / `chartered_accountant`, helpers, profile column guard, `ca_readonly_deny` RESTRICTIVE policies. |
| 7 | `0129_account_invitations_and_ca_reporting.sql` | `account_invites` + invite RPCs + `super_admin_account_overview()` + CA report functions + audit triggers + invitation-consuming signup. |
| 8 | `0130_product_drafts.sql` | Business Admin product-draft workflow (D-07): drafts table, RLS, INVOKER-rights write guard, submit/approve/publish RPCs. |
| 9 | `0131_single_privileged_account_role.sql` | Duplicate-role protection for direct Super Admin account creation: partial unique index — at most one `business_admin` and one `chartered_accountant` profile. Additive index only. |

### Dependency graph (from the files' own preflights)

```
0056 (create_order_atomic) ──► 0125 ──► 0126 ──► 0127
0062 (sellers) ─────────────────────────► 0126, 0127
0105 (site content seed) ──► 0124
0001 (profiles, user_role) ──► 0128 ──► 0129 ──► 0130
0001 (profiles, user_role) ──► 0128 ────────────► 0131
0086 (categories.compliance_scope) ──────────────► 0130
```

**0125 must precede 0126/0127** (both pattern-match the checkout body that 0125
rewrites). **0126 and 0127 must run in the same session** (0127 reverses 0126).
**0128 before 0129 before 0130** (hard preflights). **0128 before 0131**
(hard preflight — the two role labels must exist).

### Per-migration detail

#### 0123 — business-identity evidence guard
- **Objects:** function `prevent_unverifiable_business_profile_approval()`
  (SECURITY DEFINER, pinned `search_path`); trigger
  `trg_prevent_unverifiable_business_profile_approval` on `platform_settings`
  (`drop trigger if exists` + `create trigger`).
- **Dependencies:** `platform_settings` exists. No explicit preflight.
- **Idempotent:** YES (`create or replace` + `drop … if exists`).
- **Rollback:** `rollbacks/0123_….down.sql` (7 lines — drops trigger +
  function). Safe: additive guard only.
- **Production data:** NOT touched (existing rows rewritten: none).
- **Post-verify:** trigger present; writing
  `verificationStatus='verified'` without evidence raises
  `BUSINESS_PROFILE_EVIDENCE_REQUIRED`.

#### 0124 — corrected GST/TCS policy draft
- **Objects:** data update (wrapped `begin; … commit;`) on **draft**
  `site_page_sections` rows whose text exactly matches the known old wording.
- **Dependencies:** 0105 seed content.
- **Idempotent:** YES (second run matches no old text → no-op).
- **Rollback:** `rollbacks/0124_….down.sql` restores the previous draft text.
- **Production data:** **YES — the only migration in the set that rewrites
  existing rows.** Only unedited, known draft-section text; never a published
  snapshot; never a tax field, order or approval. Customised sections are left
  untouched by design.
- **Post-verify:** draft sections contain the corrected wording; published
  pages unchanged.

#### 0125 — optional coins redemption
- **Objects:** `alter table orders add column if not exists coins_used_paise
  bigint`; full rewrite of `create_order_atomic` via `pg_get_functiondef` +
  exact-text `replace` + `execute`.
- **Dependencies:** 0056 signature must match **exactly** or the migration
  raises and stops.
- **Idempotent:** **NO — deliberately fails closed on re-run.** If the original
  text is not found it raises `0125: create_order_atomic source changed;
  refusing unsafe optional-Coins rewrite`. Apply exactly once; the ledger
  prevents `db push` from re-applying.
- **Rollback:** `rollbacks/0125_….down.sql` restores the 0110 behaviour and
  drops the column — **code rollback only; must not run without reviewing all
  checkout surfaces** (its own header says so).
- **Production data:** adds one nullable column (no backfill, no row change);
  changes checkout function behaviour for future calls.
- **Post-verify:** `orders.coins_used_paise` exists; a zero-coin order call
  does not touch the wallet ledger.

#### 0126 — restore multi-seller marketplace (transitional)
- **Objects:** drops `uq_sellers_single_active` + `enforce_single_active_seller`
  trigger; reinstates seller/marketplace RLS write policies; reopens the
  `handle_new_user()` seller branch; restores EXECUTE grants on marketplace
  RPCs; installs the seller-line routing guard inside `create_order_atomic`
  (construct-matched, with `VERIFY` block at the end).
- **Dependencies:** 0062 `sellers`, 0056 checkout RPC, after 0125.
- **Idempotent:** YES — header-declared, notices on re-own guard, and
  `tests/pr155-migration-repair-db.test.ts` proves the 0126+0127 pair re-run is
  stable (0126 re-opens, 0127 closes again).
- **Rollback:** file exists but **MUST NOT be used on a live database**
  (`docs/PR155_PRODUCTION_READINESS.md` §4): recovery is from the D-08 dump.
- **Production data:** no row deleted, no table dropped — policies, grants,
  triggers and one function body only. Briefly re-opens write policies that
  0127 removes minutes later in the same session.
- **Post-verify (mid-window):** routing guard present in
  `create_order_atomic`; cardinality index/trigger gone.

#### 0127 — single-seller own-inventory (the final posture)
- **Objects:** reinstalls `uq_sellers_single_active` + trigger + status
  projection; `handle_new_user()` retailer-only; `staff_account_invites.role`
  check (staff/salesman only); revokes marketplace RPC grants from API roles;
  removes seller write policies (admin read kept); pack-only guard on
  `create_order_atomic` (v1) and restated v2 body.
- **Dependencies:** 0062, 0056, **after 0126** (it reverses it).
- **Idempotent:** YES — existence checks / `CREATE OR REPLACE`; rehearsed:
  "second 0127 run is a byte-identical no-op" (PG17 rehearsal, check E).
- **Rollback:** file exists but **must not be used on a live database** — it
  restores the multi-seller posture, which is not the business model. Recovery
  is from the dump.
- **Production data:** no row deleted; historical seller records stay readable.
- **Post-verify:** exactly-one-active-seller index/trigger present; no API
  role can execute marketplace RPCs; checkout refuses `seller_offer_id` lines.

#### 0128 — Business Admin / Chartered Accountant roles
- **Objects:** `alter type user_role add value if not exists` ×2;
  `is_business_admin()`, `is_chartered_accountant()`, `is_staff_or_above()`
  (replaced), `guard_profile_privileged_columns()` (replaced with
  `ACCOUNT_SELF_CHANGE_REFUSED`); `ca_readonly_deny` RESTRICTIVE policies
  created table-by-table in a `do` block (`drop policy if exists` + create);
  structural verification block at the end.
- **Dependencies:** `profiles` + `user_role` enum (0001) — preflight enforced.
- **Idempotent:** YES (`if not exists`, `create or replace`, `drop policy if
  exists`).
- **Rollback:** `rollbacks/0128_….down.sql` drops the deny policies and
  restores 0052 helpers — **it explicitly CANNOT remove the enum labels**
  (PostgreSQL cannot drop enum values while rows may reference them). Once any
  profile holds `business_admin`/`chartered_accountant`, rollback is unsafe:
  restore from dump instead.
- **Production data:** no row rewritten; guard affects future profile updates
  only. Enum gains two labels (additive; `array_length` 6 → 8).
- **Post-verify:** `enum_range(null::public.user_role)` includes both labels;
  `ca_readonly_deny` policy count = 129; `is_business_admin()` resolves.

#### 0129 — account invitations + CA reporting + account overview
- **Objects:**
  - table `account_invites` (+ `uq_account_invites_pending_email`,
    `idx_account_invites_role_status`) with `account_invites_super_admin_read`
    policy (`drop policy if exists` + create);
  - SECURITY DEFINER RPCs `create_account_invite`, `revoke_account_invite`
    (Super Admin only, role allowlist of exactly the two separated roles,
    72 h default / 168 h max, single-use, revocable);
  - **`public.super_admin_account_overview()` — ZERO-argument signature
    (§1a below)**;
  - CA report functions (`assert_ca_report_access`, `ca_report_meta`,
    `ca_sales_register`, `ca_hsn_summary`, `ca_purchase_register`,
    `ca_credit_debit_notes`, `ca_gst_preparation_pack`) — SECURITY DEFINER,
    `preparation_only=true` / `filed=false` / `gstn_integrated=false`;
  - triggers `trg_guard_account_invite_mutation` (API-role mutation guard) and
    `trg_audit_account_invites` (append-only audit);
  - `handle_new_user()` replacement: consumes a live invitation for an
    Auth-confirmed address; refuses unverified hijack/squat
    (`account_invite_email_unverified`) and revoked/expired addresses
    (`account_invite_inactive`) outright;
  - grants: invite/overview RPCs `EXECUTE` to `authenticated` only (`revoke
    … from public, anon` first); `handle_new_user` → `service_role` only.
- **Dependencies:** 0128 roles, `handle_new_user()` — preflights enforced.
- **Idempotent:** YES (13 × `create or replace`, `if not exists`, `drop policy
  if exists`).
- **Rollback:** `rollbacks/0129_….down.sql` removes the invitation surface
  only (rehearsed, PG17 check H) — **it destroys any issued invitations**;
  never use it once a real invitation exists; recover from dump.
- **Production data:** no existing row touched; no account, profile,
  invitation row or email is created by the migration itself.
- **Post-verify:** see §5.

#### 0130 — Business Admin product drafts (D-07)
- **Objects:** table `product_drafts` (RLS: author + Super Admin);
  INVOKER-rights `trg_guard_product_draft_writes` (must stay invoker or it
  disables itself); submit / approve / publish RPCs; approve is the only path
  writing `products`/`product_packs`, and the published product is created
  `is_active=false` — 0086 compliance activation still required.
- **Dependencies:** 0128 helpers + 0086 `categories.compliance_scope` —
  preflights enforced ("Apply 0123–0129 in order first").
- **Idempotent:** YES (`drop … if exists` + create); rehearsed: re-applies
  cleanly after its own rollback (PG17 check K).
- **Rollback:** `rollbacks/0130_….down.sql` (rehearsed on PG 17) removes the
  draft workflow only; packs/products untouched.
- **Production data:** new table only; no existing row changed.
- **Post-verify:** anon cannot SELECT or approve drafts; `approve_product_draft`
  not executable by `anon`.

#### 0131 — single-instance privileged roles (direct account creation)
- **Objects:** partial unique index `uq_profiles_single_privileged_role` on
  `profiles(role) where role in ('business_admin','chartered_accountant')` —
  at most one Business Admin and one Chartered Accountant, enforced by the
  database so a race cannot create a second privileged account.
- **Dependencies:** 0128 (role labels) — in-file `MIGRATION ORDER VIOLATION`
  preflight.
- **Idempotent:** YES (`create unique index if not exists`); rehearsed with the
  full chain on PG 17 and re-applied in `tests/migration-0131-privileged-profiles-db.test.ts`.
- **Rollback:** `rollbacks/0131_….down.sql` drops only the index — no data,
  no columns, `profiles.phone` UNIQUE untouched.
- **Production data:** index build on an empty `profiles` table (0 rows) —
  instantaneous, no rewrite of existing rows.
- **Post-verify:** `uq_profiles_single_privileged_role` present in
  `pg_indexes`; `profiles_phone_key` still present.

### 1a. `public.super_admin_account_overview()` — contract (0129)

| Attribute | Value — verified in file and by executed tests |
|---|---|
| Signature | `public.super_admin_account_overview()` — **zero arguments** (no overload exists; calling it with a parameter raises `does not exist`) |
| Return | `table (user_id uuid, email text, role public.user_role, is_active boolean, created_at timestamptz, last_sign_in_at timestamptz)` — six columns, none credential-shaped |
| Security | `security definer`, `stable`, `set search_path = public, pg_temp` |
| First statement | `auth.role() <> 'authenticated'` OR `current_user_role() <> 'super_admin'` → `raise … 42501 'Super Admin authorization required.'` |
| Grants | `revoke all … from public, anon`; `grant execute … to authenticated` — **never PUBLIC, never anon** (executed assertion) |
| Data source | `public.profiles ⨝ auth.users`; `last_sign_in_at` from `auth.users` only |
| Tests | `tests/accounts-overview-contract.test.ts` (18), `tests/accounts-invitations-db.test.ts` (31 incl. anon refusal, zero-arg signature, ACL, last-sign-in) |

---

## 2. Preflight (must all pass immediately before the window)

1. `select max(version), count(*) from supabase_migrations.schema_migrations;`
   → `20261205083119`, `118` (no drift since 2026-12-11).
2. `select count(*) from pg_tables where schemaname='public';` → `138`;
   `select count(*) from pg_policies where schemaname='public';` → `520`;
   `select array_length(enum_range(null::public.user_role),1);` → `6`.
3. `select count(*) from auth.users;` and `… from public.profiles;` → both
   `0` (any non-zero means real users exist → comms plan + longer estimate,
   re-baseline before proceeding).
4. **A verified D-08 dump exists** (SHA-256 recorded, isolated restore
   passed). **Today: NOT VERIFIED — this is a hard stop condition (§4).**
5. PR #156 merged to `main` and its CI green on the merge SHA; Vercel
   production is the previous known-good build (code and migrations must not
   land in the same unverified step — deploy code first, migrate second, per
   owner's sequencing decision).
6. Code commit recorded in the ticket: current production deploy is
   `b6da6ad` (PR #155 merge) — record whatever `main` is at window time.
7. Nobody runs `supabase db push` by hand outside the window; CI does not
   deploy migrations.
8. **File integrity — the exact bytes reviewed are the exact bytes applied:**

   ```bash
   sha256sum supabase/migrations/012[3-9]*.sql supabase/migrations/0130*.sql
   ```

   must print exactly this table (rows 0123–0130 recorded 2026-12-11 at PR #156
   head `5635269`; row 0131 added 2026-12-12 with the direct-account-creation
   work); any mismatch means the working tree is not the reviewed code —
   stop and re-review:

   | File | SHA-256 |
   |---|---|
   | `0123_require_business_identity_evidence.sql` | `5ddc7c98f88e8a33cb5a0d353766f61512cd5cf8fb01cf59cd73665f53111283` |
   | `0124_correct_tax_policy_draft.sql` | `bba91e5f4b28f4999dab92ba94839a493dff4955bb36c2ba2025c354d7b36cad` |
   | `0125_optional_coins_redemption.sql` | `3c2d8a661b587cfa4b36da77d160e0b57972a5fde07e69455b10dc4f2f02868d` |
   | `0126_restore_multi_seller_marketplace.sql` | `e97a52e715c17d8a46c17484ef5cb4a63554d5ff32323d35527b5bacb9cbae6f` |
   | `0127_single_seller_own_inventory.sql` | `afd0961d79e322d3a0bf96dcfdf042614002da3c83a331864eea6a5b26baec2b` |
   | `0128_business_admin_and_ca_roles.sql` | `a4ce4049794a98af2bdc19c9f001efa22c7e648c8c9cbda8d44192c27d855f79` |
   | `0129_account_invitations_and_ca_reporting.sql` | `969698ac93b09082f668c1eeb44da981a5b9d87f072322dbf534dfa7fcc65bfe` |
   | `0130_product_drafts.sql` | `3659695f9c7ee1f43cd2071dcb28007561ef706f5ac40afd38e79dc18ab83c99` |
   | `0131_single_privileged_account_role.sql` | `fc1ca5ccddc37e9dbe33785aeef5499f96449b5e0f24a74bf7e9cc8ec94055cc` |

   PostgreSQL 17 compatibility is proven by the rehearsed full-chain replay
   (`scripts/pr155-pg17-rehearsal.mjs`, 21/21 on PG 17.5, schema fingerprint
   `0f2b7220a90a93ab579697bd3b46e2f7`).
9. Owner authorisation for BOTH the date and the execution (§7) in writing.

## 3. Expected downtime

| Step | Action | Duration |
|---|---|---|
| 1 | Dump + verify (before the window) | 5–15 min |
| 2 | Announce; freeze admin writes (maintenance banner) | ~1 min |
| 3 | `supabase db push --include-all` (0123 → 0131) | 2–6 min DDL (`alter type add value` and new tables take brief ACCESS EXCLUSIVE locks) |
| 4 | Post-checks (§5) | 2–3 min |
| 5 | Unfreeze; announce | ~1 min |

**Estimated user-visible downtime: 6–12 minutes**; worst case ~20 minutes if a
lock queue forms — see stop conditions.

## 4. Stop conditions (abort immediately; do not fix forward in production)

- Any migration raises an error → stop. (0125 and 0126/0127 fail loudly by
  design when their preconditions are wrong — that is the system working.)
- `MIGRATION ORDER VIOLATION` from 0126/0127/0128/0129/0130/0131 → an earlier
  migration did not apply; stop.
- A lock wait exceeds 5 minutes, or `pg_stat_activity` shows the push blocking
  live queries.
- Any post-check mismatch (§5), including table/policy counts or missing
  helpers.
- Anything unexpected about `auth.users` / `profiles` counts.
- **No verified dump exists (D-08 still NOT VERIFIED) → do not start (§2.4).**

## 5. Post-migration verification commands (read-only)

```sql
-- ledger
select max(version), count(*) from supabase_migrations.schema_migrations;
--   expect: 0131 row present; 118 + 9 = 127 rows

-- 0128 roles
select enum_range(null::public.user_role);
--   expect 8 labels incl. business_admin, chartered_accountant
select to_regprocedure('public.is_business_admin()');
select count(*) from pg_policies where policyname = 'ca_readonly_deny';
--   expect 129

-- 0129 invitation surface
select to_regclass('public.account_invites');                 -- not null
select count(*) from public.account_invites;                  -- 0 (none sent)
select pg_get_function_identity_arguments(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname='public' and p.proname='super_admin_account_overview';
--   expect: empty string (zero arguments)
select p.proacl from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname='public' and p.proname='super_admin_account_overview';
--   expect: authenticated=X/… ; NO leading '=X/…' (PUBLIC), NO anon=…

-- 0129 CA reports
select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname='public' and p.proname like 'ca_%';           -- 7 functions

-- 0130 drafts
select to_regclass('public.product_drafts');                   -- not null
select has_function_privilege('anon',
  'public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)',
  'execute');                                                  -- false

-- 0131 duplicate-role protection
select indexname from pg_indexes
 where schemaname='public' and tablename='profiles'
   and indexname in ('uq_profiles_single_privileged_role', 'profiles_phone_key');
--   expect BOTH rows present

-- data unchanged
select count(*) from auth.users;                               -- 0
select count(*) from public.profiles;                          -- 0
select count(*) from pg_tables where schemaname='public';      -- 140 (138 + account_invites + product_drafts)
```

Then, in the app (as Super Admin, after the bootstrap in §8): `/admin/accounts`
shows the overview (no `not_deployed` panel), `/admin/products/drafts` loads,
`/ca/reports` loads for the CA account once invited.

## 6. Recovery procedure

1. **Forward path:** fix the failing migration in the repository, re-rehearse
   on PG 17 (`node scripts/pr155-pg17-rehearsal.mjs`), re-run the window from
   the top — the chain is idempotent except 0125 (§1), which is ledger-guarded.
2. **Rollback path (only if the window must be undone before any account or
   invitation exists):** 0131 → 0130 → 0129 → 0128 rollbacks are rehearsed;
   0126/0127
   rollbacks **must not be used on live data**; 0125's rollback is a reviewed
   code change, not a reflex.
3. **Real recovery:** restore the D-08 dump per
   `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` §2 into an isolated
   PostgreSQL 17, verify with `scripts/pr155-restore-rehearsal.sh`, then
   promote. This is the only path once any profile holds a new role label.

## 7. Required owner approvals — deliberately blank

| Field | Value |
|---|---|
| D-08 verified dump (SHA-256 + isolated restore) | **NOT VERIFIED — deferred by owner** |
| Window date (owner) | **— not provided —** |
| Window start time incl. timezone (owner) | **— not provided —** |
| Duration acknowledged (6–12 min, worst case 20) | **— not acknowledged —** |
| Execution authorised in writing (separate from the date) | **— not given —** |
| Who executes | **— owner or a person the owner names; never an automated agent —** |
| PR #156 merged (code half) | **— open, unmerged —** |

Two different decisions: *when* the window is, and *whether* to execute it.
This document records neither.

## 8. What happens AFTER the window (owner sequence, not executed here)

1. Bootstrap the sole Super Admin (Ayush Kumar) via `0106`'s owner-only path —
   allowlist row in SQL, then `bootstrap_super_admin(<id>)`. **No second Super
   Admin, ever (D-11).**
2. Verify `/admin/accounts` overview loads (PR #156 deployed).
3. Issue the two invitations only after D-10 mailbox ownership is confirmed:
   `Maharaniownerb2b@gmail.com` (Business Admin) and
   `maharanicab2b@gmail.com` (Chartered Accountant) — 72 h, revocable,
   one-time, no password shown.
4. CA signs in → `/ca/reports` read-only, `preparation_only=true`,
   `filed=false`, `gstn_integrated=false`.
