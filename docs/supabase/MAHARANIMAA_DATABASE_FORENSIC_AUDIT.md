# MAHARANIMAA — DATABASE FORENSIC AUDIT

**Project:** `maharanimaa` — ref `gbxhmffsbsfhdrfuwurx` · PostgreSQL 17 · ap-south-1
**Application:** Maha Bazar by Maharani · production `https://maharanitraders.vercel.app`
**Business posture being audited:** single seller, own inventory. Legal seller **AJAY GENERAL** (Ajay Kumar). Sole Owner / Super Admin **Ayush Kumar**.
**Audit dates:** 2026-12-11 (initial) and 2026-12-12 (verification pass)
**Method:** READ-ONLY catalogue queries (`pg_proc`, `pg_class`, `pg_indexes`, `information_schema.columns`, `aclexplode`, `has_function_privilege`) plus the repository's migration chain compared object by object.
**Production changes made by this audit: NONE.** No DDL, no DML, no grant, no config change, no Auth setting change, no account created, no invitation sent.

---

## 0. Bottom line

| Question | Answer |
| --- | --- |
| Is the live database the database this repository's migration chain describes? | **No.** It took a shorter, partly out-of-band path and carries objects that no repository migration produces (and lacks several the chain depends on). |
| Is the live store single-seller *in policy*? | **Yes** — 0118's `uq_sellers_single_active` index exists; at most one active seller is possible. |
| Is the live store single-seller *at every door*? | **No, not before 0132.** Two doors were open: the signup trigger still had a multi-seller branch, and the multi-seller split writer `create_order_atomic_v2` was executable by `PUBLIC`, `anon` and `authenticated`. |
| Can the historical window 0126 → 0131 be applied to the live database as written? | **No.** 0126 cannot run (missing `is_active_seller_member`), 0127's installer pattern-matches a body that does not exist there, and 0130 requires 0086 which was never applied. |
| Is the invitation flow functional? | **No, and it cannot be made functional by configuration.** It fails for two independent reasons (see §5). |
| Is checkout single-seller *by construction*? | **Yes, and better than expected** — the live `create_order_atomic` has no seller reference at all. 0132 adds an independent, key-level guard anyway, so the property does not rest on the body's shape. |

---

## 1. Evidence collected (2026-12-12, read-only)

```sql
-- object presence
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'is_active_seller_member')      as has_active_seller_member,   -- 0
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'seller_account_invites')       as has_seller_account_invites, -- 0
  (select count(*) from information_schema.columns
    where table_schema = 'public' and table_name = 'categories'
      and column_name = 'compliance_scope')                                    as has_compliance_scope,       -- 0
  (select count(*) from pg_indexes
    where schemaname = 'public' and indexname = 'uq_sellers_single_active')    as has_single_seller_index,    -- 1
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'create_account_invite')        as has_invite_rpc,             -- 1
  (select position('seller_account_invites' in prosrc) from pg_proc
    where proname = 'handle_new_user')                                         as hnu_reads_seller_invites,   -- 2441
  (select position('SELLER_OFFERS_RETIRED' in prosrc) from pg_proc
    where proname = 'create_order_atomic')                                     as v1_has_retired_token,       -- 0
  (select position('seller_offer' in prosrc) from pg_proc
    where proname = 'create_order_atomic')                                     as v1_mentions_seller_offer,   -- 0
  (select position('as r(pack_id uuid, quantity integer)' in prosrc) from pg_proc
    where proname = 'create_order_atomic')                                     as v1_pack_only_recordset,     -- 2320
  (select length(prosrc) from pg_proc where proname = 'create_order_atomic')   as v1_body_length,             -- 24659
  (select has_function_privilege('anon',
     'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)',
     'execute'))                                                               as anon_can_run_v2;            -- true
```

Privileges:

```sql
select array_to_string(proacl, ' | ') from pg_proc
 where proname = 'create_order_atomic' and pronargs = 16;
-- postgres=X/postgres | service_role=X/postgres        ← correct: server-only
```

---

## 2. What the live project actually has

| Layer | Live state | Verdict |
| --- | --- | --- |
| Single-seller cardinality | `uq_sellers_single_active` (0118) present | **Correct posture** |
| `create_order_atomic` (v1) | 24 659-byte `SECURITY DEFINER` body, `search_path = public, pg_temp`, EXECUTE **only** to `postgres` + `service_role`, first statement `if auth.role() is distinct from 'service_role' then raise ... 'Order creation is server-only.'`; **zero** references to `seller_offer`, `fulfilment_type`, `SELLER_OFFERS_RETIRED`; reads lines as `jsonb_to_recordset(p_order_items) as r(pack_id uuid, quantity integer)` | **Pack-only by construction** — but see §4 |
| `create_order_atomic_v2` | Exists (16 args), seller-offer branch present (`seller_offer_id` at offset 6944), EXECUTE held by `PUBLIC` / `anon` / `authenticated` | **Open multi-seller door** → closed by 0132 §5 |
| `handle_new_user()` | Reads `public.seller_account_invites` (offset 2441) — a table that **does not exist** | **Every signup raises 42501** → fixed by 0132 §2 |
| `categories.compliance_scope` | Absent; 0086 never applied | 0130 cannot run; 0086 addendum deferred (0132 §7) |
| `is_active_seller_member` | Absent | 0126 cannot run (and must not) |
| `account_invites` + invitation RPCs | Present (0129 applied) | Invitable, but the signup trigger refuses the insert → §5 |
| `profiles` / roles | 0128's `business_admin` and `chartered_accountant` enum labels present | Direct-creation path is possible once the trigger is fixed |
| `seller_account_invites` rows | 0 | Nothing to migrate; the *reference* is the defect, not the data |

---

## 3. Migration classification (the four reported failures)

| # | Reported failure | Classification | Action |
| --- | --- | --- | --- |
| **A** | 0126 `MIGRATION ORDER VIOLATION: 0126 requires public.is_active_seller_member(uuid) (0072)` | **SKIP — superseded, and it is the wrong direction.** 0126 *restores* the multi-seller marketplace the owner has deliberately closed. Its prerequisite (`is_active_seller_member`, 0072) was never applied to this project, and `seller_account_invites` (its table) does not exist. Applying 0126 would re-open the marketplace. | Do not apply. Document the skip permanently (this file + `MIGRATION_RECONCILIATION_PLAN.md`). Guarded by a postcondition: the live database must never gain `is_active_seller_member`. |
| **B** | 0127 `CHECKOUT GUARD FAILED: create_order_atomic carries no recognisable seller-line guard ... Restore the 0110 body` | **REPLACE with 0132 §4.** 0127's `position()`-based installer demands a construct (`SELLER_OFFERS_RETIRED` / `seller_offer_id is not null`) that the live body does not contain, because the live body is a *different function* from 0110's. The live body is already pack-only — strictly stronger than what 0127 was trying to install. | 0132 §4 installs an INDEPENDENT guard keyed on the raw JSON line keys (`seller_offer_id`, `seller_offer`, `offer_id`, `fulfilment_type`, `seller_id`) right after the server-only gate, anchored on a string verified to occur exactly once. Reservation, totals, GST, Coins, stock and the request-replay path are untouched. |
| **C** | 0130 `MIGRATION ORDER VIOLATION: 0130 requires 0086 (categories.compliance_scope)` | **DEFER.** 0130's draft workflow is built on 0086's compliance model, which this database never received. Applying 0086 retroactively would classify every category as `unapproved` and gate product publication on an evidence model the owner has not adopted — it would block ordinary catalogue work. The Business Admin draft workflow is not a launch blocker (the owner publishes directly). | 0132 §7 carries the exact, reversible prerequisite-only addendum, **commented out**, for a future separate approval. Ordinary ordering is never gated on compliance. |
| **D** | Auth invite → `The invitation was recorded but the Auth server did not issue a link (Database error saving new user)`; earlier `account_invite_email_unverified` 42501 | **TWO independent defects, both server-side.** (1) the trigger reads a table that does not exist (§2); (2) `invited_at` is tested as proof of an invitation, but GoTrue writes `invited_at` in a **later UPDATE** than the INSERT the trigger sees. Fixed by 0132 §2 + **0133**. | §5 below. |

---

## 4. Why "the live body is 0110's" was wrong — and why it matters

The repository's 0110 version of `create_order_atomic` raises `SELLER_OFFERS_RETIRED` on any line carrying `seller_offer_id`; 0127 wraps that with a comment marker and a `position()` installer. The live function has **neither**: it has no seller branch to retire because it never had one. It was installed from a different lineage.

The consequence for the repair is concrete:

* An installer that pattern-matches `seller_offer_id is not null` would **stop** on the live database (0127's actual failure).
* A guard written as `jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)` would be **silently useless** on the live body, because the live body projects each line onto `(pack_id uuid, quantity integer)` — extra keys are ignored, not refused.
* Therefore 0132's guard reads the raw JSON keys instead. It refuses the request before any line is validated, and it does not depend on which lineage the body came from.

This is verified by a behavioural test: a forged line `{pack_id, seller_offer_id, quantity}` is refused with `SELLER_OFFER_LINE_REFUSED`, while the same call without the seller key gets past the guard.

---

## 5. The invitation defect (Error D), in full

### 5.1 Cause 1 — a reference to a table that does not exist

`handle_new_user()` contains, at offset 2441:

```sql
if exists (select 1 from public.seller_account_invites i
            where i.email = lower(btrim(new.email)) and i.consumed_at is null) then
  raise exception 'seller_invite_required' using errcode = '42501';
end if;
```

`public.seller_account_invites` was created by 0126, which was never applied here. PostgreSQL resolves the relation when the branch is *reached*, so **every** signup with an email — invited, retailer, staff, admin — raised `42501 permission denied for table seller_account_invites`. GoTrue reports that as `Database error saving new user`. Reproduced in `tests/live-single-seller-reconciliation-0132-db.test.ts` (the divergence suite).

### 5.2 Cause 2 — `invited_at` cannot be the proof

From the Auth server's own source (`github.com/supabase/auth`, `internal/api/mail.go`, `InviteVerification` branch):

```go
createdUser = true
user, terr = a.signupNewUser(tx, inviteUser)   // ← the INSERT; the trigger fires here
...
user.InvitedAt = &now
terr = tx.UpdateOnly(user, "confirmation_token", "confirmation_sent_at", "invited_at")
```

So at INSERT time `email_confirmed_at` **and** `invited_at` are both NULL. `invite.go` additionally reuses an existing unconfirmed user (`isCreate = false`) instead of creating one. A public `/signup` produces the same row shape, and — crucially — the **Auth server is the database caller for both**, so `current_user` cannot discriminate either.

**Conclusion:** the only discriminator that survives is a secret the public cannot obtain.

### 5.3 The repair (0133)

* `account_invites` gains `invite_nonce_hash` (sha256 hex) and `auth_user_id`.
* The server action (`lib/accounts/actions.ts`) generates 32 random bytes, passes the **hash** to the RPC and the **raw nonce** to the Auth Admin API as `user_metadata.account_invite_nonce`. The nonce never touches the browser, a log, a URL or the audit trail; only the hash is stored.
* `handle_new_user()` consumes the invitation only when `sha256(supplied) = stored`, and clears the hash in the same statement (one-time).
* A nonce-less invitation (reserved before 0133, or via the original four-argument RPC) keeps the **strict 0129 rule** — it needs an already-confirmed or already-invited row. That keeps direct creation (`createUser({ email_confirm: true })`) working and **fails closed** for a fresh insert.
* Verified by `tests/invite-nonce-0133-db.test.ts` (14 tests), including the exact GoTrue call order, a wrong nonce, a missing nonce, an API-role caller, an expired invite, and a rollback that re-opens the defect.

### 5.4 A second, independent blocker found by the tests

`profiles.phone` is `UNIQUE NOT NULL`. Both separated accounts were created **without** a phone: direct creation writes an internal placeholder, and an invitation carries no phone field at all. A second privileged profile therefore raised `phone_already_registered` — the CA account could never be created.

0133 derives a deterministic, per-role, per-id placeholder for non-retailer/non-staff rows (`__privileged_<role>_<id>__`). `profiles.phone` stays `UNIQUE NOT NULL`; no constraint is weakened.

---

## 6. Data preservation

| Data class | Touched? | Evidence |
| --- | --- | --- |
| `orders`, `order_items` | **No** | 0132/0133 contain no DML on them; the guard only raises on *new* requests |
| `products`, `product_packs`, categories | **No** | no DDL, no DML |
| `inventory_stock`, `inventory_batches`, GRNs | **No** | no statement references them |
| `seller_offers` | **No** | counted and reported (`raise notice`) when non-empty; no row is deleted or rewritten |
| `account_invites` | additive columns; consumption is the normal lifecycle | nonce hash cleared on use; `consumed_at`/`consumed_by` unchanged in meaning |
| `super_admin_audit_logs` | **append-only inserts** | one row per invitation consumption, containing ids/address/role only |
| `staff_account_invites` naming the retired seller role | **expired, never deleted** | 0132 §3 sets `expires_at` to the past + writes one audit row |

---

## 7. What this audit did NOT do

* It did not apply any migration, SQL, grant or policy to the live project.
* It did not create, invite, deactivate or revoke any account.
* It did not change a Supabase setting, Auth configuration, secret or key.
* It did not run a write query of any kind against `gbxhmffsbsfhdrfuwurx`.
* **Production changes: NONE.**

Proceed with `PRODUCTION_EXECUTION_CHECKLIST.md`. The exact statements to run live are in `SAFE_PRODUCTION_SQL_REPAIR.md`.
