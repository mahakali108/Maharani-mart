# PRODUCTION EXECUTION CHECKLIST — `maharanimaa` (`gbxhmffsbsfhdrfuwurx`)

**Rule zero:** nothing in this checklist has been run. Production changes so far: **NONE**. Each step is an owner decision; a step is complete only when its output is recorded in the execution log.

**Roles:** *Owner* = Ayush Kumar (sole Super Admin). *Operator* = whoever runs the SQL editor, under the owner's direct instruction. The operator never invents a step and never widens a grant to get past an error.

---

## Step 0 — Pre-conditions (owner sign-off)

- [ ] Owner has read `MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md` and `MIGRATION_RECONCILIATION_PLAN.md`.
- [ ] Owner accepts 0126 is **skipped permanently** (multi-seller will not be restored).
- [ ] Owner accepts 0130 is **deferred** (no compliance model is created; ordinary ordering is never gated).
- [ ] Owner accepts the migration window is **0131 (if absent) → 0132 → 0133**, in that order.
- [ ] Owner has a maintenance note in place: checkout and signup are not exercised during the window.
- [ ] **No account is created, no invitation is sent or revoked** during this window.

---

## Step 1 — Prove you are on the right project

The wrong-project mutation is the one unrecoverable mistake. Verify **all three**:

```sql
select current_database()                                          as db,
       (select system_identifier::text from pg_control_system())    as cluster_id,
       current_setting('server_version')                            as pg_version,
       (select count(*) from public.sellers)                        as seller_rows,
       (select count(*) from public.orders)                         as order_rows,
       (select count(*) from public.profiles)                       as profile_rows;
```

- [ ] Supabase dashboard URL / SQL editor session names **`maharanimaa`** and the ref shown is **`gbxhmffsbsfhdrfuwurx`**.
- [ ] `pg_version` starts with **17**.
- [ ] `order_rows` and `profile_rows` match what the owner expects of the live shop (a non-zero `order_rows` is a positive signal: an empty database is the wrong project).
- [ ] **Vercel environment check:** open the production project → Settings → Environment Variables → confirm the Supabase URL the app uses contains `gbxhmffsbsfhdrfuwurx`.
  - The values are **not** to be copied into this document, a chat, a ticket or a screenshot. Report only *"matches"* or *"MISMATCH"*.
  - If **MISMATCH**: **STOP.** Do not run any step. The application is pointed at a different database, and mutating `gbxhmffsbsfhdrfuwurx` would change a database the shop does not use.
- [ ] Recorded in the log: `matches` / `MISMATCH`.

---

## Step 2 — Capture, fingerprint and store the original `create_order_atomic`

```sql
select md5(pg_get_functiondef(
  'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure
)) as body_md5;
```

- [ ] The **full body** (§2a of `SAFE_PRODUCTION_SQL_REPAIR.md`) is stored outside git, outside chat, outside tickets.
- [ ] `body_md5` is recorded in the execution log.
- [ ] The stored body restores to the same `body_md5` (test the restore path on a disposable copy, not here).

**Why this step is blocking:** the guard is inserted *inside* the body. Without a faithful capture there is no rollback for §3.

---

## Step 3 — Pre-flight snapshot

Run §1a–§1d of `SAFE_PRODUCTION_SQL_REPAIR.md`; record every number.

- [ ] `sellers_active` is 0 or 1.
- [ ] `reads_seller_invites` > 0 (this is the live defect; it confirms you are on the database the repair was written for).
- [ ] `has_0132_guard` = 0 and `has_0133_nonce` = 0.
- [ ] `anon_exec` on `create_order_atomic_v2` = **true** (the open door).
- [ ] `is_active_seller_member`, `seller_account_invites`, `categories.compliance_scope` all **absent**.
- [ ] Any deviation → **STOP** (see §11 of the repair doc).

---

## Step 4 — Backup before mutation

- [ ] Supabase → Database → Backups: a **physical/manual backup** exists for today, or take one now (Pro: "Create backup").
- [ ] Restore path rehearsed: owner knows how to trigger a restore and what it will lose (writes after the backup).
- [ ] A **logical** copy of the tables a bad migration could touch is exported (CSV or `pg_dump` with the owner's own credentials — never committed, never pasted here): `orders`, `order_items`, `profiles`, `products`, `product_packs`, `seller_offers`, `account_invites`.
- [ ] Recorded: backup id / timestamp.

---

## Step 5 — Apply the window

**5a — 0131, only if the index is missing**

```sql
select 1 from pg_indexes where schemaname='public' and indexname='uq_profiles_single_privileged_role';
```

- [ ] If **1 row**: skip 5a. If **0 rows**: apply `supabase/rollbacks`-paired `0131_single_privileged_account_role.sql`, then re-run the query and confirm 1 row.

**5b — 0132** (`supabase/migrations/0132_reconcile_live_single_seller_state.sql`)

Apply the file **whole**; it is one transaction when run in a single statement batch, and every section is guarded.

- [ ] §1 preflight passed (no `raise exception`).
- [ ] §1b: if `seller_offers` is non-empty, the `NOTICE` was printed and **no offer row was changed**.
- [ ] §2 signup restated (verify with §4's verify query).
- [ ] §3 staff invitations naming the retired seller role were **expired, not deleted** (check `expires_at` moved, row count unchanged).
- [ ] §4 guard installed — verify with §10a `guard_installed` and `body_still_pack_only`.
- [ ] §5 v2 closed — verify with §5's three `false` values.
- [ ] §6 no v1 grant was added (the ACL is still `postgres`, `service_role`) **unless** a deploy is happening in the same window (then follow §6).
- [ ] §8 postconditions did not raise.

**5c — 0133** (`supabase/migrations/0133_invite_nonce_signup_proof.sql`)

- [ ] Preflight passed (`seller_account_invites` reference is gone — this catches a skipped 5b).
- [ ] `invite_nonce_hash` / `auth_user_id` columns added.
- [ ] Both `create_account_invite` signatures present; neither anon-reachable.
- [ ] Postconditions did not raise.

---

## Step 6 — Post-conditions and data preservation

Run §10a and §10b of the repair doc.

- [ ] `guard_installed` = true, `body_still_pack_only` = true, `signup_fixed` = true, `invites_nonce_bound` = true, `v2_closed` = true.
- [ ] Every count in §10b equals its value from step 3. **Any** unexplained difference → rollback (§7).
- [ ] §9 isolation assertions all true.

---

## Step 7 — Behavioural verification (non-destructive)

- [ ] §10c forged seller line → `SELLER_OFFER_LINE_REFUSED`.
- [ ] Public signup smoke test on a **disposable** address: creates a normal `retailer` profile (`pending_approval`), no privileged role, then is deleted by the owner. This is the only reliable proof Cause 1 is gone.
- [ ] **Do not** run §10d (it creates an order) against production.
- [ ] Invitation smoke test is **held** until step 9 — sending one is an owner decision, not an operator action.

---

## Step 8 — Deploy the paired application change

- [ ] Deploy the branch that contains `lib/accounts/actions.ts` (nonce) + `lib/accounts/rules.ts` (`sha256Hex`).
- [ ] If the deploy changes the RPC caller role, apply §6 **in the same window** and only then deploy.
- [ ] Confirm the app health check and that `/login`, `/shop` and checkout load.
- [ ] **Rollback trigger:** if checkout fails after the deploy, restore the ACL/§2c body first; do not patch forward.

---

## Step 9 — Owner-only account actions (explicit approval required)

- [ ] Owner decides whether to send an invitation or use **direct creation** in `/admin/accounts`.
- [ ] The two pinned addresses are typed by the owner into the form; the password is chosen by the owner and never leaves the browser→server→Auth path.
- [ ] After creation: confirm `profiles.role` is `business_admin` / `chartered_accountant`, exactly one of each (`uq_profiles_single_privileged_role`).
- [ ] Confirm **no email** was sent on the direct path.
- [ ] Confirm the audit rows exist: `ADMIN_ACCOUNT_CREATED` (direct) or `ACCOUNT_INVITE_CREATED` + `ACCOUNT_INVITE_CONSUMED_BY_AUTH` (invite).

**No accounts are created by this work. This step exists only for the owner.**

---

## Step 10 — Close-out

- [ ] Execution log complete: timestamps, SQL section, output of every verification query, the §2b fingerprint, backup id.
- [ ] Rollback plan (`ROLLBACK_AND_RECOVERY_PLAN.md`) printed/available to whoever is on call.
- [ ] Owner notified that the window is closed and what changed.
- [ ] Repository docs updated if reality differed from the plan (they are the source of truth for the next window).

---

## Step 11 — Test evidence for this change set

| Suite | Count | Result |
| --- | --- | --- |
| `tests/live-single-seller-reconciliation-0132-db.test.ts` | 17 | **pass** |
| `tests/invite-nonce-0133-db.test.ts` | 14 | **pass** |
| `tests/accounts-invitations-db.test.ts` | 31 | **pass** |
| `tests/account-migrations-rollback-db.test.ts` | 5 | **pass** |
| `tests/migration-catalog-invariants.test.ts` | 14 | **pass** |
| `tests/migration-validation-0103-to-0109-db.test.ts` | 3 | **pass** |
| `tests/migration-rehearsal-0103-to-0117-db.test.ts` | 2 | **pass** |
| Full repository suite | see the final report | **recorded there, not claimed here** |
| `tsc --noEmit` | — | **0 errors** |
| `eslint .` | — | **0 errors** |

PGlite is PostgreSQL-in-WASM with a stubbed `auth` schema: it proves DDL, triggers, function bodies, privileges and raised errors. It does **not** prove PostgREST or hosted-Auth behaviour, and it cannot prove the live project matches the fixture — which is why steps 3 and 6 exist.
