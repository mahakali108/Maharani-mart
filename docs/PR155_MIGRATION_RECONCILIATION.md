# PR #155 — Migration Reconciliation (0123 → 0130)

Production project `fhrmsrumsraprvutrpeo`, PostgreSQL **17.11**, read-only inspection on 2026-12-08.
Ledger (`supabase_migrations.schema_migrations`) ends at **`0122_gaya_delivery_pins`**. Migrations
**0123–0130 are not in the ledger**, yet several of their objects exist in the database — applied
out-of-band, or applied and never recorded. This document reconciles, object by object, *what the
files say* against *what the database has*.

> **Nothing in this document has been applied to production.** It is a reconciliation and a plan.

---

## 1. How the database actually diverges from the ledger

| Migration | In ledger | Objects present in production | Reconciliation verdict |
| --- | --- | --- | --- |
| `0123_require_business_identity_evidence` | no | guard function + trigger **absent** | not applied |
| `0124_correct_tax_policy_draft` | no | section heading absent | not applied |
| `0125_optional_coins_redemption` | no | objects absent, but **applicable** (coins columns already exist from 0053) | not applied — safe to apply |
| `0126_restore_multi_seller_marketplace` | no | RLS/functions absent **but its multi-seller `handle_new_user()` is live** | partially applied out-of-band — **this is the root of S-1** |
| `0127_single_seller_own_inventory` | no | trigger, `uq_sellers_single_active`, `single_seller_status`, 12 policies present; **retailer-only `handle_new_user()` and the checkout guard absent** | **half applied**, silently |
| `0128_business_admin_and_ca_roles` | no | `is_staff_or_above` lacks `business_admin`; no `ACCOUNT_SELF_CHANGE_REFUSED`; `ca_readonly` policies = 0; enum has 6 labels | not applied |
| `0129_account_invitations_and_ca_reporting` | no | no `account_invites`, no invite RPCs, no `assert_ca_report_access`, no `ca_*` reports | not applied |
| `0130_product_drafts` | no | no `product_drafts`, no workflow RPCs (D-07 approved and built in this round) | not applied — additive, safe to apply |

**Consequence:** the live database is a state that *no commit ever produced* — 0127's seller-side half
without its checkout half. A fresh database built from the files behaves differently from production.
That is the defect this reconciliation fixes: after this PR, the files produce the same end state on
both, and refuse to produce a half state.

---

## 2. The defect, precisely

Both migrations used *comment markers* as their locator:

* `0126` searched the live `create_order_atomic` body for
  `-- ---- PACK-ONLY GUARD (0110) ----...` and `return`ed with a notice if absent.
* `0127` searched for `-- ---- MULTI-SELLER ROUTING GUARD (0126` (i.e. 0126's output) and `return`ed
  with a notice if absent.

Production's `create_order_atomic` carries 0110's guard **without** that comment (the deployed body
was hand-edited or redeployed from a variant). So:

1. 0126 matched nothing → `raise notice` → `return` → the retired pack-only rule stayed in place.
2. 0127 then looked for 0126's routing text → not present → nothing to replace → its `else` branch
   printed *"neither guard found … leaving unchanged"* → `return`.
3. 0127's final verification checked only `uq_sellers_single_active`, the trigger and active-seller
   count — never the checkout RPCs. **It declared success.**

Net effect of a full 0123→0130 run on that database: everything else applies, checkout keeps whatever
guard it happened to have, and the operator is told the migration succeeded. This was reproduced on a
PGlite baseline at `0122` before the fix.

---

## 3. The repair (commits `92046d7` on this branch)

Both migrations now:

1. **Resolve the signature safely** — `to_regprocedure('public.create_order_atomic(uuid,…)')`, never a
   `::regprocedure` cast (which raises instead of returning null on a database that predates the RPC).
2. **Fail loudly when the RPC is absent.** A missing checkout writer is not a no-op: 0126 and 0127
   both `raise exception` with the prerequisite (`0065`/`0110`) named.
3. **Match the guard construct, not a comment:**
   ```
   if exists (
     select 1
       from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
      where r.seller_offer_id is not null
   ) then
     raise exception '…' using errcode = '42501';
   end if;
   ```
   This block is identical in 0110's guard, in the unmarked production variant, in 0126's routing
   guard and in 0127's own guard, so comment drift can no longer make the repair a no-op.
4. **Refuse to continue when no such block exists** — `raise exception '0126 FAILED: … no recognisable
   seller-line guard'` / `'0127 CHECKOUT GUARD FAILED: …'`. No silent skip, no "leaving unchanged".
5. **Verify their own post-condition** after the rewrite (new rule present, old rule gone), and only
   then `execute` the new definition.
6. **Neutralise `create_order_atomic_v2` three ways**, in order: replace an existing guard → insert one
   at the top of the body → **revoke EXECUTE from `public, anon, authenticated`** (fail-closed). The
   application only ever calls v1, so the revoke breaks no live path.
7. **End with a checkout-specific verification** (`9b`) that raises unless v1 refuses seller lines and
   v2 is either guarded or not API-reachable.

Idempotency: re-running the pair is stable (0126 re-opens the routing rule, 0127 closes it again);
re-running **0127 alone** is a byte-identical no-op, which the test asserts.

---

## 4. Rehearsal evidence (this branch)

`tests/pr155-migration-repair-db.test.ts` — 8/8 passing, PGlite:

| Case | Assertion | Result |
| --- | --- | --- |
| Production-shaped body (0110 guard, marker stripped) | 0126 still replaces the guard; v1 ends with `SELLER_OFFERS_RETIRED`, no `SELLER_LINE_REQUIRES_SPLIT_WRITER` | pass |
| …and `create_order_atomic_v2` on that database | guarded, or `has_function_privilege('authenticated', v2, 'execute') = false` | pass |
| Real call carrying a `seller_offer_id` | v1 raises `SELLER_OFFERS_RETIRED`; v2 raises the same | pass |
| Re-running the pair | end state stable; second 0127 run is a byte-identical no-op | pass |
| Body with **no** guard at all | 0126 raises `0126 FAILED: … no recognisable seller-line guard` | pass |
| Body with **no** guard at all | 0127 raises `0127 CHECKOUT GUARD FAILED` | pass |
| Full 0123→0130 chain | checkout single-seller by construction; application has exactly one writer | pass |
| Application source | exactly one `rpc('create_order_atomic'…)` writer, no v2 call | pass |

**Honest limit, now partly closed:** the Vitest harness is PostgreSQL 16 lineage, but the whole chain has
additionally been replayed on **PostgreSQL 17.5** with 18/18 checks — clean install (125/125 files),
production-shaped partial state, guard-less body, missing RPC, idempotency, 0129 rollback isolation and a
schema-rebuild fingerprint. See `docs/PR155_PG17_REHEARSAL.md`. Production is 17.11: still one patch level
ahead of the rehearsal, and still a rehearsal.

---

## 5. Rollback position

| Migration | Rollback file | Can it be applied to production? |
| --- | --- | --- |
| 0123 | `supabase/rollbacks/0123_*.down.sql` | yes (nothing is applied) |
| 0124 | present | yes |
| 0125 | present | yes |
| 0126 | present | **no — do not use.** 0126 itself re-opens multi-seller policy state; rolling back to 0125 on a live database would leave the marketplace half-open. |
| 0127 | present | **no — unsafe.** Production's current state *is* roughly 0127 minus its checkout half; a rollback would drop `uq_sellers_single_active` and the trigger, i.e. remove the only cardinality guarantee, without restoring anything. |
| 0128 | present, tested (`tests/account-migrations-rollback-db.test.ts`) | yes |
| 0129 | present, same suite | yes — but it drops `account_invites`, so any issued invite would be destroyed. |
| 0130 | present; rehearsed on PG 17 (`scripts/pr155-pg17-rehearsal.mjs` phase K) and PGlite (`tests/product-drafts-db.test.ts`) | yes — it drops `product_drafts` only. Any approved draft's published product stays in the catalogue (it was created inactive). |

**Therefore the plan is forward-only.** There is no verified recovery point today (see
`docs/PR155_SUPER_ADMIN_RECOVERY.md`); a restore-point must be taken *before* the window, and the
0126/0127 pair must run as one uninterrupted transaction-window with the API quiesced.

---

## 6. The apply window (proposed, not executed)

1. Take and **verify** a recovery point (D-08).
2. Quiesce writes (Vercel: keep the app up but disable checkout, or accept the 0126→0127 gap only if
   no order can be created in it).
3. Apply `0123 → 0130` in order, in one session, stopping on the first exception. The full sequence,
   downtime estimate, stop conditions and post-checks are in
   `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` §3.
4. Immediately verify with the queries in §7.
5. Re-open writes, then commit the ledger rows (`insert into supabase_migrations.schema_migrations`
   is **not** part of this PR; it is part of the apply procedure).

---

## 7. Post-apply verification queries

```sql
-- ledger
select version from supabase_migrations.schema_migrations order by version desc limit 9;

-- checkout is single-seller by construction
select position('SELLER_OFFERS_RETIRED' in prosrc) > 0 as v1_guard,
       (select position('SELLER_OFFERS_RETIRED' in prosrc) > 0
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' and p.proname = 'create_order_atomic_v2') as v2_guard
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'create_order_atomic';

-- roles
select enum_range(null::public.user_role);                 -- must include business_admin, chartered_accountant
select position('business_admin' in prosrc) > 0 from pg_proc where proname = 'is_staff_or_above';

-- invitation + CA surface
select to_regclass('public.account_invites') is not null,
       to_regprocedure('public.assert_ca_report_access()') is not null,
       (select count(*) from pg_policies where policyname like '%ca_readonly%');

-- single-seller cardinality
select indexname from pg_indexes where indexname = 'uq_sellers_single_active';
select tgname from pg_trigger where tgrelid = 'public.sellers'::regclass and not tgisinternal;

-- data must be untouched
select count(*) from auth.users;  -- 0 before and after
```

Expected values are in `docs/PR155_MIGRATION_RECONCILIATION.md` §1 (today's state) and
`docs/PR155_PRODUCTION_READINESS.md` (the target state).

---

## 8. What this PR does **not** do

* It does not apply, schedule or authorise the window.
* It does not edit the ledger.
* It does not delete, rename or renumber any migration.
* It does not touch 0123/0124/0125, which are out of scope for the repair (they do not operate on the
  checkout RPCs).
* It does not claim the production state equals the tested state — it documents the difference and the
  plan that removes it.
