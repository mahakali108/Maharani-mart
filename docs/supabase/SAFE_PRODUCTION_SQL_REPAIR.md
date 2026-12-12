# SAFE PRODUCTION SQL REPAIR — `maharanimaa` (`gbxhmffsbsfhdrfuwurx`)

**This file contains NO secrets.** No service-role key, JWT, database password, OTP or personal credential appears anywhere below, and none may be added.
**Every statement here is unapplied.** Production changes so far: **NONE**.

Sections §2, §6 and §7 are cited by `supabase/migrations/0132_reconcile_live_single_seller_state.sql`; §2, §6 and §7 are therefore written as the operative text, not as commentary.

---

## §0. How to run any of this

1. Open the Supabase SQL editor on the **correct project** — verify the ref in the URL is `gbxhmffsbsfhdrfuwurx` (see `PRODUCTION_EXECUTION_CHECKLIST.md` step 1).
2. Paste **one** section at a time. Sections are not a single transaction; each is self-guarded.
3. Copy the output of every `select` into the execution log.
4. If any `raise exception` fires, **stop**. Nothing after it in that section ran, and the section is written so a partial section is safe.
5. The migration files are the source of truth. If this document and the file ever disagree, the file wins and this document is stale.

---

## §1. Pre-flight snapshot (read-only)

Run and record. This is the "before" picture you compare against at §10.

```sql
-- 1a. posture and counts
select
  (select count(*) from public.sellers)                                   as sellers_total,
  (select count(*) from public.sellers where status = 'active')           as sellers_active,
  (select count(*) from public.seller_offers)                             as seller_offers_total,
  (select count(*) from public.orders)                                     as orders_total,
  (select count(*) from public.order_items)                                as order_items_total,
  (select count(*) from public.products)                                   as products_total,
  (select count(*) from public.product_packs)                              as packs_total,
  (select count(*) from public.profiles)                                   as profiles_total,
  (select count(*) from public.account_invites)                            as invites_total,
  (select count(*) from public.super_admin_audit_logs)                     as sa_audit_total;

-- 1b. the objects this repair touches, as they are NOW
select p.proname, length(p.prosrc) as body_length,
       position('seller_account_invites' in p.prosrc)                  as reads_seller_invites,
       position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in p.prosrc)     as has_0132_guard,
       position('account_invite_nonce_hash' in p.prosrc)                as has_0133_nonce,
       position('as r(pack_id uuid, quantity integer)' in p.prosrc)     as pack_only_recordset
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('handle_new_user','create_order_atomic');

-- 1c. privileges
select proname,
       has_function_privilege('anon',          oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', oid, 'execute') as authn_exec,
       has_function_privilege('service_role',  oid, 'execute') as service_exec,
       array_to_string(proacl, ' | ')                          as acl
  from pg_proc
 where proname in ('create_order_atomic','create_order_atomic_v2')
   and pronargs = 16;

-- 1d. isolation: these must be ABSENT, and must stay absent
select
  to_regprocedure('public.is_active_seller_member(uuid)')      as active_seller_member,
  to_regclass('public.seller_account_invites')                  as seller_account_invites,
  (select count(*) from information_schema.columns
    where table_schema='public' and table_name='categories'
      and column_name='compliance_scope')                       as compliance_scope_columns;
```

**Expected today:** `sellers_active` 0 or 1; `reads_seller_invites` > 0 (the defect); `has_0132_guard` 0; `has_0133_nonce` 0; `anon_exec` **true** on `_v2`; the three isolation objects **absent**.

---

## §2. THE CAPTURED ORIGINAL BODY — the only real rollback for `create_order_atomic`

> Cited by `0132` (header, and §8's rollback notes). **Read this before applying §3.**

`create_order_atomic` is a runtime-owned function. `pg_get_functiondef()` is the ONLY faithful copy of it, and `0133`/`0132` change it by *rewriting that text*. There is no `git` version of the live body: the repository's 0110 body is a **different function** (see `MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md` §4).

**Capture it, verbatim, before running any migration:**

```sql
-- §2a. capture (run FIRST, every time, and store the output OUTSIDE this repo)
select pg_get_functiondef(
  'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure
) as original_body;
```

Store the result in the owner's own secret-free-but-restricted storage (not in git, not in a chat, not in a ticket). Verify the captured text before relying on it:

```sql
-- §2b. fingerprint the capture so a later restore can be proven identical
select md5(pg_get_functiondef(
         'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure
       )) as body_md5;   -- record this value in the execution log
```

**Restoring:**

```sql
-- §2c. restore the captured body VERBATIM (paste §2a's output here in full)
--       then re-assert the fingerprint equals §2b's value:
select md5(pg_get_functiondef(
         'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure
       )) = '<§2b value>' as restored_identically;
```

Rollback limits, stated plainly:

* The guard lives **inside** the body. There is no `DROP GUARD`; only §2c removes it.
* Restoring the body does **not** re-open seller ordering — it restores whatever the live body did, which is pack-only by construction.
* A rollback never touches a row: the guard only refuses **new** requests.

---

## §3. Install the single-seller guard (0132 §4)

Run the migration, not a hand-written variant:

```
supabase/migrations/0132_reconcile_live_single_seller_state.sql  — section 4
```

Preconditions the file itself enforces (do not bypass them):

| Check | Behaviour if it fails |
| --- | --- |
| `public.create_order_atomic` exists (16 args) | `raise exception` — apply 0056/0065 lineage first |
| the body is **recognisably single-seller**: either it references no seller offer at all (the live shape), or it references them **and refuses them** (`SELLER_OFFERS_RETIRED` / `seller_offer_id is not null`) | `raise exception '... is a MULTI-SELLER writer'` — stop and re-audit |
| the anchor `raise exception 'Order creation is server-only.' using errcode = '42501';` occurs **exactly once** | `raise exception` — the body cannot be delimited; do not patch blind |
| the 0132 marker is absent | if present: no-op (idempotent re-run) |
| growth after insertion < 2000 characters | `raise exception` — the rewrite is not a guard insert |

What it inserts (behaviour, not text):

* a refusal that fires when **any** line object in `p_order_items` carries one of `seller_offer_id`, `seller_offer`, `offer_id`, `fulfilment_type`, `seller_id`;
* placed immediately after the server-only gate and **before** the request-replay lookup is bypassed… i.e. it is evaluated on the new-request path only;
* error: `SELLER_OFFER_LINE_REFUSED` (SQLSTATE 42501);
* it reads the raw JSON keys, so it cannot be bypassed by adding a key the body's recordset projection ignores.

**Not changed by §3:** reservation, stock deduction, GST, Coins, coupon logic, totals, the replay path, the return value.

---

## §4. Signup — retailer-only, invitation-aware (0132 §2)

```
supabase/migrations/0132_reconcile_live_single_seller_state.sql  — section 2
```

* removes the `seller_account_invites` read (Cause 1 of Error D);
* keeps the 0129 invitation branch, the staff/salesman branch, `phone_already_registered`, `invalid_area`, the retailer row and the `seller_invite_required` refusal for `account_type <> 'retailer'`;
* keeps `revoke all … from public, anon, authenticated` + `grant execute … to service_role` (0078 H3 rule).

Verify:

```sql
select position('seller_account_invites' in prosrc) = 0 as seller_invites_read_removed,
       position('account_invites' in prosrc) > 0         as invitation_branch_kept,
       position('v_signup_kind <> ''retailer''' in prosrc) > 0 as retailer_only_kept
  from pg_proc where proname = 'handle_new_user';
```

---

## §5. Retire the multi-seller writer from the API (0132 §5)

```sql
revoke execute on function public.create_order_atomic_v2(
  uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean
) from public, anon, authenticated;
```

Verify (must be `false`, `false`, `false`):

```sql
select has_function_privilege('anon','public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)','execute') as anon,
       has_function_privilege('authenticated','public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)','execute') as authn,
       exists (select 1 from pg_proc p, aclexplode(p.proacl) a
                where p.oid = 'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure
                  and a.grantee = 0 and a.privilege_type = 'EXECUTE')                                        as public_holder;
```

---

## §6. Grant `create_order_atomic` to the application — PAIRED WITH THE DEPLOY

> Cited by `0132` (§6 of the file). This is the only step that can take checkout **down** if done out of order.

The live ACL today is `postgres=X/postgres | service_role=X/postgres`. The application calls the RPC with the **service-role key** from server code only, so **no change is required for the current deploy**. The grant exists as a decision point for a future deploy that stops using the service role for this call.

| Situation | Action |
| --- | --- |
| The app authenticates the RPC as `service_role` (current) | **Do nothing.** §5 is sufficient. |
| A future deploy calls it as `authenticated` | Run the grant **in the same change window as the deploy**, never before |
| Any deploy that stops calling v1 | Revoke and remove the function only after the deploy is verified |

```sql
-- ONLY if, and in the same window as, the application deploy changes the caller:
grant execute on function public.create_order_atomic(
  uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean
) to service_role;   -- or `authenticated`, and only when the app really does that
```

**Stop condition:** if checkout was working before this section and stops after it, the grant went to the wrong role. Compare `auth.role()` expectations in the RPC's first statement with the role the app actually presents, then restore the previous ACL (`postgres`, `service_role`) — never widen to `PUBLIC`.

---

## §7. The 0086 compliance addendum — DEFERRED, not applied

> Cited by `0132` (§7 of the file, where it is **commented out**).

0130 cannot apply without 0086. 0086 would classify every existing category `unapproved` and gate product publication on an evidence workflow the owner has not adopted. That would block ordinary catalogue work, which the owner forbade.

If — and only if — the owner separately approves the compliance model, the prerequisite-only part is:

```sql
-- NOT TO BE RUN as part of this repair.
alter table public.categories
  add column if not exists compliance_scope text not null default 'unapproved',
  add column if not exists compliance_scope_reason text,
  add column if not exists compliance_scope_reviewed_by uuid references public.profiles(id),
  add column if not exists compliance_scope_reviewed_at timestamptz;

alter table public.categories
  drop constraint if exists categories_compliance_scope_check;
alter table public.categories
  add constraint categories_compliance_scope_check
  check (compliance_scope in ('cosmetics','fmcg','food_blocked','unapproved'));
```

**Ordinary ordering must never depend on any of this.** The checkout guard in §3 does not read compliance state, and no 0132 statement does.

---

## §8. Invitations (0133) — nonce-bound proof

Apply `supabase/migrations/0133_invite_nonce_signup_proof.sql` in full, then verify:

```sql
-- 8a. columns exist, nullable, no data rewritten
select column_name, is_nullable, data_type
  from information_schema.columns
 where table_schema='public' and table_name='account_invites'
   and column_name in ('invite_nonce_hash','auth_user_id');

-- 8b. the trigger checks the nonce
select position('account_invite_nonce_hash' in prosrc) > 0 as nonce_bound,
       position('account_invite_email_unverified' in prosrc) > 0 as still_refuses_unproven
  from pg_proc where proname='handle_new_user';

-- 8c. both RPC signatures exist; neither is anon-reachable
select oid::regprocedure as signature,
       has_function_privilege('anon', oid, 'execute')          as anon,
       has_function_privilege('authenticated', oid, 'execute') as authn,
       has_function_privilege('service_role', oid, 'execute')  as service
  from pg_proc
 where proname in ('create_account_invite','account_invite_reserve')
 order by 1;
```

**Legacy invitations.** Any live invitation with `invite_nonce_hash IS NULL` can only be consumed by an **already-confirmed** auth row (direct creation), not by a fresh invite insert. The remedy is to **revoke and re-invite**, not to loosen the rule:

```sql
-- 8d. list them (read-only) before deciding
select id, email, role, expires_at, created_at
  from public.account_invites
 where invite_nonce_hash is null and consumed_at is null and revoked_at is null
 order by created_at desc;
```

---

## §9. Isolation assertions — the marketplace must NOT come back

```sql
select
  to_regprocedure('public.is_active_seller_member(uuid)')  is null as no_active_seller_member,   -- expect true
  to_regclass('public.seller_account_invites')              is null as no_seller_account_invites, -- expect true
  (select count(*) from public.sellers where status='active') <= 1 as at_most_one_active_seller;   -- expect true
```

If `no_active_seller_member` is **false**, 0126 has been applied somewhere and the single-seller guarantee has been re-opened. Stop and re-audit.

---

## §10. Post-repair verification pack

```sql
-- 10a. invariants
select
  (select position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in prosrc) > 0 from pg_proc where proname='create_order_atomic')   as guard_installed,
  (select position('as r(pack_id uuid, quantity integer)'  in prosrc) > 0 from pg_proc where proname='create_order_atomic')   as body_still_pack_only,
  (select position('seller_account_invites' in prosrc) = 0 from pg_proc where proname='handle_new_user')                      as signup_fixed,
  (select position('account_invite_nonce_hash' in prosrc) > 0 from pg_proc where proname='handle_new_user')                    as invites_nonce_bound,
  (select has_function_privilege('anon','public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)','execute') = false) as v2_closed;

-- 10b. data preservation: compare with §1a and record every number
select
  (select count(*) from public.orders)              as orders_total,
  (select count(*) from public.order_items)         as order_items_total,
  (select count(*) from public.products)            as products_total,
  (select count(*) from public.product_packs)       as packs_total,
  (select count(*) from public.profiles)            as profiles_total,
  (select count(*) from public.seller_offers)       as seller_offers_total,
  (select count(*) from public.account_invites)     as invites_total;

-- 10c. behavioural negative: a forged seller line must be refused
--      (run from the server with the service-role key, never from a browser)
--      expect: SELLER_OFFER_LINE_REFUSED
select public.create_order_atomic(
  p_retailer_id := gen_random_uuid(), p_collected_by := null,
  p_request_key := gen_random_uuid(), p_request_fingerprint := repeat('0',64),
  p_notes := null, p_shipping_address := null,
  p_subtotal := 1, p_gst_total := 0, p_discount_total := 0, p_grand_total := 1,
  p_coupon_id := null, p_coupon_code := null, p_coupon_discount := 0,
  p_expected_coins_used_paise := 0,
  p_order_items := '[{"pack_id":"00000000-0000-0000-0000-000000000001","seller_offer_id":"00000000-0000-0000-0000-000000000002","quantity":1}]'::jsonb,
  p_clear_cart_after_order := false);

-- 10d. behavioural positive: an ordinary single-pack order still works
--      (use a REAL retailer id and a REAL sellable pack; this creates an order —
--       run it only against a disposable copy, never production)
```

---

## §11. Stop conditions — abort the whole window if any is true

1. The project ref in the SQL editor is not `gbxhmffsbsfhdrfuwurx`.
2. §1d shows `is_active_seller_member` or `seller_account_invites` present.
3. More than one seller has `status = 'active'`.
4. `create_order_atomic` is missing, is not `SECURITY DEFINER`, or does **not** carry the server-only gate.
5. The §2b fingerprint is not recorded before §3 is run.
6. §3's precondition calls the body a MULTI-SELLER writer.
7. The anchor is missing or not unique.
8. Any postcondition query returns a value other than the expected one.
9. Any §10b count differs from §1a in a way you cannot explain.
10. Anyone asks you to "just grant it anyway", to disable a trigger/policy/constraint to get past an error, or to widen a grant to `PUBLIC`/`anon`.
