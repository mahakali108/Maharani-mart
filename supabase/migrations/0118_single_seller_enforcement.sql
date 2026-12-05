-- ============================================================================
-- 0118: Single-seller enforcement — exactly one active seller, server-side
-- ============================================================================
--
-- WHAT THIS MIGRATION IS
--   The database half of the single-seller business model. Maha Bazar has
--   exactly one seller, Ajay General. Migration 0110 already removed the
--   *capability* to create a seller (signup path, invitation RPCs, portal RPCs,
--   write policies). This migration enforces the *cardinality* that 0110 could
--   not express: at most one seller row may be `active` at any moment.
--
--   Concretely, two independent guards plus one report:
--     1. a partial unique index that makes a second ACTIVE seller
--        unrepresentable — the unbypassable backstop, effective even for
--        service_role and inside SECURITY DEFINER functions;
--     2. a trigger that refuses to activate a second seller with a readable
--        error instead of a raw duplicate-key violation;
--     3. `public.single_seller_status()`, so an administrator or an audit can ask
--        the database what it actually enforces.
--
--   The creation paths are closed by 0110 (signup replacement, revoked invitation
--   RPCs, dropped insert policy). See the note above section 3 for why a blanket
--   "no insert" trigger was deliberately NOT added.
--
-- WHAT THIS MIGRATION IS NOT
--   * It deletes NOTHING. Historical seller rows, offers, ledgers and shipments
--     stay exactly as they are (the same preservation contract as 0110).
--   * It does not decide WHICH seller is the one. It cannot: the identity of the
--     seller is a business fact owned by the owner, not something a migration may
--     invent. Existing rows are left untouched. If production happens to contain
--     more than one `active` seller, the verification function reports it and the
--     index creation fails loudly rather than silently discarding a row — the
--     owner must then decide which single seller to keep and suspend the rest
--     through the admin UI, which is auditable.
--   * It does not touch retailers, orders, or any commerce table.
--
-- WHY A PARTIAL UNIQUE INDEX AND NOT A CHECK CONSTRAINT
--   "At most one row with status = 'active'" is a table-wide cardinality rule.
--   A CHECK constraint cannot see other rows; a unique index on a constant
--   expression restricted to the active subset can, and it is enforced for every
--   writer including service_role and SECURITY DEFINER functions.
--
-- SAFETY PROPERTIES
--   * Forward-only; no already-applied migration is edited.
--   * Idempotent: every object is guarded by to_regclass / to_regprocedure /
--     drop-if-exists / create-or-replace, so a re-run is a no-op.
--   * Rollback: supabase/rollbacks/0118_single_seller_enforcement.down.sql
--   * Depends on 0062 (public.sellers) and 0110 (marketplace retirement).
--
-- APPLY ORDER: after 0117.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT — refuse to half-apply against an unexpected schema
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.sellers') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0118 requires public.sellers (0062). Apply 0062 first.';
  end if;

  -- The status column is what the cardinality rule is expressed over. If a
  -- future migration renames it, this file must be revisited rather than
  -- silently doing nothing.
  if not exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'sellers'
       and column_name = 'status'
  ) then
    raise exception 'MIGRATION ORDER VIOLATION: public.sellers.status is missing; 0118 cannot express the single-seller rule.';
  end if;

  -- 0110 must already have closed the creation paths. Enforcing cardinality on
  -- top of a database that can still mint sellers would be a false sense of
  -- safety, so this is checked rather than assumed.
  if to_regprocedure('public.handle_new_user()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0118 requires 0110 (the retired signup path). Apply 0110 first.';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. THE CARDINALITY GUARANTEE
-- ---------------------------------------------------------------------------
-- At most one seller may be `active`. Encoded as a unique index over a constant
-- so every writer — application, admin RPC, or service_role — hits the same
-- wall. Rows that are pending / rejected / suspended are unconstrained: keeping
-- historical records is required, and a suspended historical seller is not a
-- second trading seller.
--
-- If this fails on a real database, that database has more than one active
-- seller and the model was violated before this migration arrived. Nothing is
-- repaired automatically: identify the extra rows and suspend them through the
-- admin UI, so the change is attributed and audited.
create unique index if not exists uq_sellers_single_active
  on public.sellers ((true))
  where status = 'active';

comment on index public.uq_sellers_single_active is
  'Single-seller rule: at most one row in public.sellers may have status = ''active''. Second active seller is unrepresentable.';

-- ---------------------------------------------------------------------------
-- 2. TRIGGERS — readable refusals instead of a raw unique violation
-- ---------------------------------------------------------------------------
-- A unique-index violation is correct but opaque ("duplicate key value violates
-- unique constraint"). An administrator who tries to activate a second seller
-- deserves to be told what the business rule is. These triggers raise first, so
-- the operator sees the reason; the index remains as the unbypassable backstop.
create or replace function public.enforce_single_active_seller()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_other_active integer;
begin
  -- Nothing to do unless this row is (becoming) the active seller.
  if new.status is distinct from 'active' then
    return new;
  end if;

  -- An unchanged already-active row is a no-op update (e.g. editing a phone
  -- number on the one active seller). Do not count it as its own competitor.
  if tg_op = 'UPDATE' and old.status = 'active' then
    return new;
  end if;

  select count(*) into v_other_active
    from public.sellers s
   where s.status = 'active'
     and s.id is distinct from new.id;

  if v_other_active > 0 then
    raise exception
      'SINGLE_SELLER_VIOLATION: this platform allows exactly one active seller. % seller(s) are already active; suspend the others before activating another.',
      v_other_active
      using errcode = 'check_violation',
            hint = 'Maha Bazar by Maharani operates a single-seller store. See migration 0118.';
  end if;

  return new;
end;
$$;

comment on function public.enforce_single_active_seller() is
  'Refuses to activate a second seller with a readable error. Backstop: index uq_sellers_single_active.';

drop trigger if exists trg_enforce_single_active_seller on public.sellers;
create trigger trg_enforce_single_active_seller
  before insert or update of status on public.sellers
  for each row execute function public.enforce_single_active_seller();

-- WHY THERE IS NO BLANKET "NO INSERT" TRIGGER
--   An earlier draft of this migration refused EVERY insert into public.sellers.
--   That was rejected: it does not express the business rule (the rule is one
--   *active* seller, not zero seller rows), it breaks historical data loads and
--   every existing fixture that needs a seller row to exercise an unrelated
--   invariant, and it would make a documented restore impossible. The creation
--   paths are already closed where they matter:
--     * 0110 replaced handle_new_user(), so no signup can mint a seller;
--     * 0110 revoked the seller-invitation RPCs;
--     * 0110 dropped the `sellers_admin_insert` policy, so no `authenticated`
--       session (including a Super Admin using the API) can insert a row at all.
--   What remains reachable is service_role, which is the owner's own
--   administrative key, and a second ACTIVE seller is refused by the index and
--   the trigger above. A `pending` or `suspended` row cannot trade.

-- ---------------------------------------------------------------------------
-- 3. ACTIVE-SELLER PREDICATES — make "there is exactly one" queryable
-- ---------------------------------------------------------------------------
-- A read-only projection an administrator or an audit script can call to confirm
-- what the database enforces, without granting anyone access to seller rows.
create or replace function public.single_seller_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  -- Admin-only. This is not customer information: a seller count would let any
  -- signed-in retailer probe the platform's internal structure, and the answer is
  -- an operational fact rather than something a buyer needs. The check is INSIDE
  -- the definer function (the 0078 rule), so EXECUTE being granted to
  -- `authenticated` does not by itself expose anything.
  if not public.is_admin_or_above() then
    raise exception 'Only an administrator can read the single-seller status.'
      using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'activeSellerCount', (
        select count(*) from public.sellers where status = 'active'
      ),
      'totalSellerRows', (
        select count(*) from public.sellers
      ),
      'singleActiveSellerEnforced',
        exists (
          select 1 from pg_indexes
           where schemaname = 'public'
             and indexname = 'uq_sellers_single_active'
        ),
      'activationGuardInstalled',
        exists (
          select 1 from pg_trigger
           where tgrelid = 'public.sellers'::regclass
             and tgname = 'trg_enforce_single_active_seller'
             and not tgisinternal
        ),
      -- Whether the API could mint a seller at all. This reports the 0110/0118
      -- posture honestly rather than claiming a trigger does something it does not:
      -- creation is blocked by a missing RLS insert policy, not by a trigger.
      'sellerCreationPolicyAbsent',
        not exists (
          select 1 from pg_policies
           where schemaname = 'public'
             and tablename = 'sellers'
             and cmd = 'INSERT'
        )
    )
  );
end;
$$;

comment on function public.single_seller_status() is
  'Admin-only report of the single-seller guarantees actually installed. No seller business data is exposed.';

revoke all on function public.single_seller_status() from public, anon;
grant execute on function public.single_seller_status() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. VERIFICATION — the migration fails rather than reporting success falsely
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_active integer;
begin
  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'uq_sellers_single_active'
  ) then
    raise exception '0118 VERIFY FAILED: uq_sellers_single_active was not created.';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.sellers'::regclass
       and tgname = 'trg_enforce_single_active_seller'
       and not tgisinternal
  ) then
    raise exception '0118 VERIFY FAILED: trg_enforce_single_active_seller was not created.';
  end if;

  select count(*) into v_active from public.sellers where status = 'active';
  if v_active > 1 then
    -- Unreachable in practice (the index would have failed to build), but stated
    -- explicitly so a future change to the index cannot quietly weaken the rule.
    raise exception '0118 VERIFY FAILED: % active sellers exist; the single-seller model is violated.', v_active;
  end if;

  raise notice '0118: single-seller enforcement installed (active sellers: %).', v_active;
end;
$verify$;

-- ============================================================================
-- END OF MIGRATION — no business data inserted, no row modified or deleted.
-- ============================================================================
