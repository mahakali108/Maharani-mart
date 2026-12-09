-- ============================================================================
-- 0127: Single-seller own-inventory — reverse 0126, re-establish Ajay General
-- ============================================================================
--
-- WHAT THIS MIGRATION IS
--   The database half of the single-seller own-inventory business model.
--   Maha Bazar by Maharani is a single-seller store: AJAY GENERAL
--   (proprietorship), trading as Maharani Traders, buys, owns and stocks the
--   goods and is the only seller and invoice issuer for every order. There are
--   no independent sellers, no seller dashboard, no seller offers and no
--   marketplace.
--
--   This migration REVERSES 0126 (restore multi-seller marketplace) and
--   re-establishes the single-seller posture that 0110 + 0118 established:
--
--     1. Re-installs the cardinality guarantee: at most one `active` seller
--        row in public.sellers (partial unique index + trigger + status
--        projection), exactly as 0118 did.
--     2. Re-closes the seller signup path: handle_new_user() admits only
--        'retailer' accounts; the nonce-bound seller invitation branch is
--        removed, exactly as 0110 did.
--     3. Re-closes staff invites: staff_account_invites.role accepts only
--        'staff' / 'salesman', not 'seller'.
--     4. Re-revokes every seller-portal and marketplace RPC from API roles.
--     5. Re-removes every seller write RLS policy; administrative read is kept
--        so historical seller records stay auditable.
--     6. Re-installs the pack-only guard on create_order_atomic: any line
--        carrying a seller_offer_id is refused. Checkout is own-stock packs
--        only.
--     7. Re-states create_order_atomic_v2 so it cannot be misrouted to accept
--        third-party seller lines.
--
--   No seller, offer, order, sub-order, payment, audit or historical record is
--   deleted, inserted or modified. The identity of the single seller is a
--   business fact: this migration does NOT create a seller row, does NOT
--   decide which existing seller (if any) is AJAY GENERAL, and does NOT
--   activate or suspend anything. If production has zero active sellers, the
--   cardinality index permits exactly one to be activated later by the owner.
--   If production has more than one active seller, index creation fails loudly
--   and the owner must suspend the extras through the admin UI first.
--
-- WHAT THIS MIGRATION IS NOT
--   * It does not run on production. It is a source file only; execution is a
--     separate, owner-approved change window.
--   * It does not prove the production schema state. The remote migration
--     history was last confirmed through 0074 (docs/supabase/
--     SUPABASE_REMOTE_MIGRATION_STATUS.md, 2026-10-30); migrations 0075–0126
--   are not confirmed applied to production. This file therefore guards every
--   object reference with existence checks and fails preflight on missing
--   prerequisites instead of silently doing nothing.
--   * It does not create, rotate or expose any credential, key or secret.
--
-- SAFETY PROPERTIES
--   * Forward-only; no already-applied migration is edited.
--   * Idempotent: every object is guarded by IF NOT EXISTS / DROP IF EXISTS /
--     CREATE OR REPLACE / existence checks, so a re-run is a no-op.
--   * Reversible: supabase/rollbacks/0127_single_seller_own_inventory.down.sql
--     restores the 0126 multi-seller posture.
--   * Depends on 0062 (public.sellers), 0056 (create_order_atomic),
--     0110 (marketplace retirement posture that 0126 reversed).
--
-- APPLY ORDER: after 0126.

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT — refuse to half-apply against an unexpected schema
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.sellers') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0127 requires public.sellers (0062). Apply 0062 first.';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'sellers' and column_name = 'status'
  ) then
    raise exception 'MIGRATION ORDER VIOLATION: public.sellers.status is missing; 0127 cannot express the single-seller rule.';
  end if;

  if to_regprocedure('public.handle_new_user()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0127 requires public.handle_new_user().';
  end if;

  if to_regprocedure('public.create_order_atomic(uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric, uuid, text, numeric, bigint, jsonb, boolean)') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0127 requires public.create_order_atomic (0056).';
  end if;

  -- is_admin_or_above() is used by single_seller_status() and by the admin
  -- RLS policies restated below.
  if to_regprocedure('public.is_admin_or_above()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0127 requires public.is_admin_or_above().';
  end if;
end;
$preflight$;


-- ---------------------------------------------------------------------------
-- 1. CARDINALITY GUARANTEE — at most one active seller (re-instates 0118)
-- ---------------------------------------------------------------------------
-- Re-instated after 0126 dropped it. Every writer hits the same wall: a
-- partial unique index over a constant, so service_role and SECURITY DEFINER
-- functions cannot bypass it. Pending / rejected / suspended rows are
-- unconstrained: historical records are preserved, and a suspended historical
-- seller is not a second trading seller.
--
-- If this fails on the target database, that database has more than one active
-- seller and the single-seller model was violated before this migration
-- arrived. Nothing is repaired automatically: the owner suspends the extra
-- rows through the admin UI (audited), then re-applies.

create unique index if not exists uq_sellers_single_active
  on public.sellers ((true))
  where status = 'active';

comment on index public.uq_sellers_single_active is
  'Single-seller rule: at most one row in public.sellers may have status = ''active''. Second active seller is unrepresentable. Re-instated by 0127 after 0126 dropped it.';


-- ---------------------------------------------------------------------------
-- 2. TRIGGER — readable refusal instead of a raw unique violation
-- ---------------------------------------------------------------------------
create or replace function public.enforce_single_active_seller()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_other_active integer;
begin
  if new.status is distinct from 'active' then
    return new;
  end if;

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
            hint = 'Maha Bazar by Maharani operates a single-seller own-inventory store. Ajay General is the only seller. See migration 0127.';
  end if;

  return new;
end;
$$;

comment on function public.enforce_single_active_seller() is
  'Refuses to activate a second seller with a readable error. Backstop: index uq_sellers_single_active. Re-instated by 0127.';

drop trigger if exists trg_enforce_single_active_seller on public.sellers;
create trigger trg_enforce_single_active_seller
  before insert or update of status on public.sellers
  for each row execute function public.enforce_single_active_seller();


-- ---------------------------------------------------------------------------
-- 3. ACTIVE-SELLER STATUS PROJECTION (re-instates 0118, replaces 0126's
--    marketplace_seller_status)
-- ---------------------------------------------------------------------------
drop function if exists public.marketplace_seller_status();

create or replace function public.single_seller_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin_or_above() then
    raise exception 'Only an administrator can read the single-seller status.'
      using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'activeSellerCount',
        (select count(*) from public.sellers where status = 'active'),
      'totalSellerRows',
        (select count(*) from public.sellers),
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
      'sellerCreationPolicyAbsent',
        not exists (
          select 1 from pg_policies
           where schemaname = 'public'
             and tablename = 'sellers'
             and cmd = 'INSERT'
        ),
      'marketplaceRestored',
        false
    )
  );
end;
$$;

comment on function public.single_seller_status() is
  'Admin-only report of the single-seller guarantees actually installed. No seller business data is exposed. Re-instated by 0127.';

revoke all on function public.single_seller_status() from public, anon;
grant execute on function public.single_seller_status() to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 4. SIGNUP PATH — retailer-only, seller invitation branch removed
--    (re-instates 0110, reverses 0126 section 2)
-- ---------------------------------------------------------------------------
do $signup$
begin
  if to_regprocedure('public.handle_new_user()') is not null then
    execute $fn$
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_role public.user_role := 'retailer';
  v_staff_role public.user_role;
  v_signup_kind text := lower(btrim(coalesce(new.raw_user_meta_data->>'account_type', 'retailer')));
  v_area_text text := nullif(btrim(coalesce(new.raw_user_meta_data->>'area_id', '')), '');
  v_area_id uuid;
begin
  if new.email is not null then
    delete from public.staff_account_invites
     where email = lower(btrim(new.email)) and expires_at > now()
    returning role into v_staff_role;

    if v_staff_role is null then
      -- A leftover seller invitation must never be consumed: a stale
      -- invitation can never mint a seller login. Raise before any insert so
      -- the whole signup rolls back and no partial profile remains.
      if exists (
        select 1 from public.seller_account_invites i
         where i.email = lower(btrim(new.email))
           and i.consumed_at is null
      ) then
        raise exception 'seller_invite_required' using errcode = '42501';
      end if;
    end if;
  end if;

  -- The retired seller role can never be assigned through signup.
  if v_staff_role = 'seller' then
    raise exception 'seller_invite_required' using errcode = '42501';
  end if;

  if v_staff_role is not null then
    v_role := v_staff_role;
  elsif v_signup_kind <> 'retailer' then
    raise exception 'seller_invite_required' using errcode = '42501';
  end if;

  begin
    insert into public.profiles (id, role, full_name, phone)
    values (
      new.id, v_role,
      btrim(coalesce(new.raw_user_meta_data->>'full_name', '')),
      btrim(coalesce(new.raw_user_meta_data->>'phone', ''))
    );
  exception when unique_violation then
    raise exception 'phone_already_registered';
  end;

  if v_role = 'retailer' then
    if v_area_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select a.id into v_area_id from public.areas a
       where a.id = v_area_text::uuid and a.is_active;
    end if;
    if v_area_id is null then raise exception 'invalid_area'; end if;
    insert into public.retailers (id, shop_name, area_id, address, status)
    values (new.id, coalesce(new.raw_user_meta_data->>'shop_name', ''),
            v_area_id, new.raw_user_meta_data->>'address', 'pending_approval');
  end if;
  return new;
end;
$$;
    $fn$;
  end if;
end;
$signup$;

-- The trigger function must not be reachable over PostgREST (0078 H3 rule).
do $signup_grant$
begin
  if to_regprocedure('public.handle_new_user()') is not null then
    revoke all on function public.handle_new_user() from public, anon, authenticated;
  end if;
end;
$signup_grant$;

-- Narrow the staff-invite role check back to internal roles only (0070 widened
-- it to include 'seller'; 0126 re-widened it. This closes it again.)
do $invites$
begin
  if to_regclass('public.staff_account_invites') is not null then
    alter table public.staff_account_invites drop constraint if exists staff_account_invites_role_check;
    alter table public.staff_account_invites
      add constraint staff_account_invites_role_check check (role in ('staff', 'salesman'));
  end if;
end;
$invites$;


-- ---------------------------------------------------------------------------
-- 5. SELLER PORTAL + MARKETPLACE RPC GRANTS — revoke from API roles
--    (re-instates 0110 sections 2-3, reverses 0126 section 3)
-- ---------------------------------------------------------------------------
do $revoke_portal$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'public.seller_set_offer_stock(uuid, integer)',
    'public.seller_replace_offer_tiers(uuid, jsonb)',
    'public.seller_update_sub_order(uuid, text, text, text)',
    'public.seller_update_own_profile(text, text, text, text, text, text, text)',
    'public.seller_order_headers()',
    'public.seller_offer_gate_status(uuid)',
    'public.reserve_seller_invite(text, text, text, text, text, text, text)',
    'public.attach_existing_seller_invite(uuid)',
    'public.claim_seller_invite_attempt(uuid)'
  ] loop
    begin
      execute format('revoke all on function %s from public, anon, authenticated', v_sig);
    exception
      when undefined_function then
        raise notice '0127: % is not installed on this database — skipped.', v_sig;
      when undefined_object then
        raise notice '0127: % is not installed on this database — skipped.', v_sig;
    end;
  end loop;
end;
$revoke_portal$;

do $revoke_marketplace$
declare
  v_sig text;
begin
  foreach v_sig in array array[
    'public.marketplace_offer_quotes(uuid[])',
    'public.marketplace_offers_for_product(uuid)',
    'public.marketplace_offer_tiers(uuid[])',
    'public.effective_seller_offer_unit_price_paise(uuid, integer)',
    'public.current_offer_floor_paise(uuid)',
    'public.third_party_offers_enabled()',
    'public.record_marketplace_launch_approval(boolean, text, text, text)'
  ] loop
    begin
      execute format('revoke all on function %s from public, anon, authenticated', v_sig);
    exception
      when undefined_function then
        raise notice '0127: % is not installed on this database — skipped.', v_sig;
      when undefined_object then
        raise notice '0127: % is not installed on this database — skipped.', v_sig;
    end;
  end loop;
end;
$revoke_marketplace$;

-- seller_agreement_is_current stays service_role-only (0098 contract).
do $seller_agreement$
begin
  if to_regprocedure('public.seller_agreement_is_current(uuid)') is not null then
    begin
      execute 'revoke all on function public.seller_agreement_is_current(uuid) from public, anon, authenticated';
      execute 'grant execute on function public.seller_agreement_is_current(uuid) to service_role';
    exception
      when undefined_function then null;
    end;
  end if;
end;
$seller_agreement$;


-- ---------------------------------------------------------------------------
-- 6. SELLER-WRITE RLS POLICIES — remove write surface, keep admin read
--    (re-instates 0110 section 5, reverses 0126 section 4)
-- ---------------------------------------------------------------------------
do $policies$
begin
  -- seller_offers: seller insert/update removed; admin update kept (moderation
  -- audit trail for pre-existing offers); trading select made admin-only.
  if to_regclass('public.seller_offers') is not null then
    drop policy if exists "seller_offers_seller_insert" on public.seller_offers;
    drop policy if exists "seller_offers_seller_update" on public.seller_offers;
    drop policy if exists "seller_offers_admin_update" on public.seller_offers;
    execute $pol$
      create policy "seller_offers_admin_update" on public.seller_offers
        for update to authenticated
        using (public.is_admin_or_above())
        with check (public.is_admin_or_above())
    $pol$;
    drop policy if exists "seller_offers_trading_select" on public.seller_offers;
    execute $pol$
      create policy "seller_offers_trading_select" on public.seller_offers
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  -- seller_offer_tiers, price history, price floors: admin read only.
  if to_regclass('public.seller_offer_tiers') is not null then
    drop policy if exists "seller_offer_tiers_select" on public.seller_offer_tiers;
    execute $pol$
      create policy "seller_offer_tiers_select" on public.seller_offer_tiers
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  if to_regclass('public.seller_offer_price_history') is not null then
    drop policy if exists "seller_offer_price_history_read" on public.seller_offer_price_history;
    execute $pol$
      create policy "seller_offer_price_history_read" on public.seller_offer_price_history
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  if to_regclass('public.offer_price_floors') is not null then
    drop policy if exists "offer_price_floors_admin_select" on public.offer_price_floors;
    execute $pol$
      create policy "offer_price_floors_admin_select" on public.offer_price_floors
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  -- seller_shipments / seller_ledger: admin read only.
  if to_regclass('public.seller_shipments') is not null then
    drop policy if exists "seller_shipments_select" on public.seller_shipments;
    execute $pol$
      create policy "seller_shipments_select" on public.seller_shipments
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  if to_regclass('public.seller_ledger') is not null then
    drop policy if exists "seller_ledger_read" on public.seller_ledger;
    execute $pol$
      create policy "seller_ledger_read" on public.seller_ledger
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  -- seller_members: admin read + insert/delete kept (administrative control
  -- over historical records); seller self-service removed.
  if to_regclass('public.seller_members') is not null then
    drop policy if exists "seller_members_select" on public.seller_members;
    execute $pol$
      create policy "seller_members_select" on public.seller_members
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
    drop policy if exists "seller_members_admin_insert" on public.seller_members;
    execute $pol$
      create policy "seller_members_admin_insert" on public.seller_members
        for insert to authenticated with check (public.is_admin_or_above())
    $pol$;
    drop policy if exists "seller_members_admin_delete" on public.seller_members;
    execute $pol$
      create policy "seller_members_admin_delete" on public.seller_members
        for delete to authenticated using (public.is_admin_or_above())
    $pol$;
  end if;

  -- order_items: seller branch removed.
  if to_regclass('public.order_items') is not null then
    drop policy if exists "order_items_seller_select" on public.order_items;
  end if;

  -- sellers: admin read only; no insert, no delete.
  if to_regclass('public.sellers') is not null then
    drop policy if exists "sellers_select" on public.sellers;
    execute $pol$
      create policy "sellers_select" on public.sellers
        for select to authenticated using (public.is_admin_or_above())
    $pol$;
    drop policy if exists "sellers_admin_insert" on public.sellers;
    drop policy if exists "sellers_admin_delete" on public.sellers;
  end if;

  -- seller_account_invites: super-admin select only; no insert/update/delete.
  if to_regclass('public.seller_account_invites') is not null then
    revoke insert, update, delete on table public.seller_account_invites from authenticated;
    grant select on table public.seller_account_invites to authenticated;
    drop policy if exists "seller_invites_super_admin_read" on public.seller_account_invites;
    execute $pol$
      create policy "seller_invites_super_admin_read" on public.seller_account_invites
        for select to authenticated using (public.current_user_role() = 'super_admin')
    $pol$;
    drop policy if exists "seller_invites_super_admin_insert" on public.seller_account_invites;
    drop policy if exists "seller_invites_super_admin_update" on public.seller_account_invites;
    drop policy if exists "seller_invites_super_admin_mark_sent" on public.seller_account_invites;
  end if;
end;
$policies$;


-- ---------------------------------------------------------------------------
-- 7. CHECKOUT IS PACK-ONLY BY DEFINITION — re-install pack-only guard on
--    create_order_atomic (re-instates 0110 section 11, reverses 0126 section 5)
-- ---------------------------------------------------------------------------
-- 0126 replaced 0110's pack-only guard with a multi-seller routing guard.
-- This puts the pack-only guard back: any line carrying a seller_offer_id is
-- refused. v1 prices every line from product_packs and deducts product_packs
-- stock; it has no per-offer price, seller MOQ, seller stock or floor
-- revalidation, so accepting a seller line here would misbill and misstock.
-- Multi-seller lines (if any ever existed historically) must go through
-- create_order_atomic_v2 — which this migration also neutralises in section 8.
do $checkout_pack_only$
declare
  -- to_regprocedure(text) is the safe resolver. A direct ::regprocedure cast
  -- raises "function does not exist" instead of returning null, so the
  -- prerequisite check below could never run on a database that lacks the RPC.
  v_signature regprocedure := to_regprocedure(
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
  v_definition text;
  v_block text;
  -- The guard is located by SCANNING for its code head. Three things are wrong
  -- with the alternatives, and each one is a bug this file already had:
  --   * a comment marker is absent from production's body, so marker matching
  --     made the repair a silent no-op;
  --   * `position(old_guard_text in body)` fails for the same reason;
  --   * a `.*?end if;` regex is unsafe: if it runs past the guard it deletes the
  --     rest of the function.
  -- The head below is the code every variant shares (0110's guard, the unmarked
  -- production body, 0126's routing guard, this migration's own guard).
  v_head text := 'if exists (' || chr(10)
    || '    select 1' || chr(10)
    || '      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)' || chr(10)
    || '     where r.seller_offer_id is not null' || chr(10)
    || '  ) then';
  v_start integer;
  v_end integer;
  v_old_length integer;
  v_guard text := $guard$
  -- ---- PACK-ONLY GUARD (0127) ------------------------------------------------
  -- Independent sellers were removed: there is no legitimate reason for a
  -- checkout request to reference a seller offer at all. This RPC still carries
  -- the seller columns for HISTORICAL compatibility -- old rows keep their
  -- `seller_offer_id`, and the seller branches below must keep compiling -- but
  -- a NEW order may no longer use them. Refusing here is what makes checkout
  -- pack-only *by definition* rather than by the application happening not to
  -- send the field: a stale cart, a replay, or a hand-written RPC call all hit
  -- this.
  --
  -- The matching historical branches are untouched, so replaying an OLD order
  -- request (same request_key) still resolves through the replay path above
  -- this guard and is unaffected.
  if exists (
    select 1
      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
     where r.seller_offer_id is not null
  ) then
    raise exception 'SELLER_OFFERS_RETIRED: the marketplace was discontinued; orders may only contain own-stock pack lines.' using errcode = '42501';
  end if;
$guard$;
begin
  if v_signature is null then
    -- Not a skip: without v1 there is no checkout writer to guard, so the
    -- single-seller invariant cannot be claimed.
    raise exception '0127 CHECKOUT GUARD FAILED: public.create_order_atomic is not installed, so checkout cannot be made pack-only. Apply 0065 and 0110 first.';
  end if;

  v_definition := pg_get_functiondef(v_signature);

  if position('SELLER_OFFERS_RETIRED' in v_definition) > 0 then
    raise notice '0127: create_order_atomic already refuses seller lines — no change.';
    return;
  end if;

  v_start := strpos(v_definition, v_head);
  if v_start > 0 then
    -- The first "end if;" after the head terminates the guard block, so the
    -- scan cannot run past it and delete the rest of the body.
    v_end := strpos(substring(v_definition from v_start), 'end if;');
    if v_end = 0 then
      raise exception '0127 CHECKOUT GUARD FAILED: the seller-line guard is not terminated by "end if;". Refusing to rewrite a body it cannot delimit.';
    end if;
    -- v_end is the 1-based offset of the terminator, which is 7 characters
    -- ('end if;'), so the block length is (v_end - 1) + 7.
    v_block := substring(v_definition from v_start for v_end + 6);
  end if;

  if v_start = 0 then
    raise exception '0127 CHECKOUT GUARD FAILED: create_order_atomic carries no recognisable seller-line guard (expected the "if exists (select 1 from jsonb_to_recordset(p_order_items) ... seller_offer_id is not null)" construct), so the pack-only rule cannot be installed. Restore the 0110 body, then re-apply.';
  end if;

  v_old_length := length(v_definition);
  v_definition := replace(v_definition, v_block, v_guard);

  -- A guard swap changes a few hundred characters. Anything larger means the scan
  -- ran past the guard, so refuse to execute a damaged function.
  if abs(length(v_definition) - v_old_length) > 1500 then
    raise exception '0127 CHECKOUT GUARD FAILED: the guard replacement changed the body by % characters, which is not a guard swap. Refusing to execute a damaged function.', abs(length(v_definition) - v_old_length);
  end if;

  if position('SELLER_OFFERS_RETIRED' in v_definition) = 0 then
    raise exception '0127 CHECKOUT GUARD FAILED: the pack-only rule is not present in the rewritten create_order_atomic.';
  end if;
  if position('SELLER_LINE_REQUIRES_SPLIT_WRITER' in v_definition) > 0 then
    raise exception '0127 CHECKOUT GUARD FAILED: the multi-seller routing rule is still present in create_order_atomic after the rewrite.';
  end if;

  execute v_definition;
  raise notice '0127: pack-only guard installed on create_order_atomic.';
end;
$checkout_pack_only$;


-- ---------------------------------------------------------------------------
-- 8. create_order_atomic_v2 — neutralise against seller lines
--    (surgical guard insert; full body preserved verbatim)
-- ---------------------------------------------------------------------------
-- 0126 re-stated v2 with optional Coins and per-seller eligibility. Under the
-- single-seller model there are no third-party sellers, so v2 must not be able
-- to create a seller line. Instead of replacing the entire body (which we do
-- not have verbatim in this file), we surgically insert a pack-only guard at
-- the top of the existing body. Coins remain optional per 0125; a zero-coin
-- checkout proceeds normally. If v2 does not exist (database predates 0065),
-- this is a no-op.
do $checkout_v2$
declare
  v_signature regprocedure := to_regprocedure(
    'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
  v_definition text;
  v_block text;
  -- The guard is located by SCANNING for its code head. Three things are wrong
  -- with the alternatives, and each one is a bug this file already had:
  --   * a comment marker is absent from production's body, so marker matching
  --     made the repair a silent no-op;
  --   * `position(old_guard_text in body)` fails for the same reason;
  --   * a `.*?end if;` regex is unsafe: if it runs past the guard it deletes the
  --     rest of the function (that is exactly how a 24 KB body became a 4 KB
  --     stub during this repair).
  -- The head below is the code every variant shares (0110's guard, the unmarked
  -- production body, 0126's routing guard, this migration's own guard).
  v_head text := 'if exists (' || chr(10)
    || '    select 1' || chr(10)
    || '      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)' || chr(10)
    || '     where r.seller_offer_id is not null' || chr(10)
    || '  ) then';
  v_start integer;
  v_end integer;
  v_old_length integer;
  v_guard text := $guard$
  -- ---- PACK-ONLY GUARD (0127 on v2) ------------------------------------------
  -- Under the single-seller own-inventory model there are no third-party
  -- sellers, so no checkout request may reference a seller offer.
  if exists (
    select 1
      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
     where r.seller_offer_id is not null
  ) then
    raise exception 'SELLER_OFFERS_RETIRED: the marketplace was discontinued; orders may only contain own-stock pack lines.' using errcode = '42501';
  end if;
$guard$;
begin
  if v_signature is null then
    -- v2 exists only once 0065 has run; a genuinely absent function is a no-op,
    -- neither a silent skip nor a failure.
    raise notice '0127: create_order_atomic_v2 not installed — nothing to neutralise.';
    return;
  end if;

  v_definition := pg_get_functiondef(v_signature);

  if position('SELLER_OFFERS_RETIRED' in v_definition) > 0 then
    raise notice '0127: create_order_atomic_v2 already refuses seller lines — no change.';
    return;
  end if;

  v_start := strpos(v_definition, v_head);
  if v_start > 0 then
    -- The first "end if;" after the head terminates the guard block, so the
    -- scan cannot run past it and delete the rest of the body.
    v_end := strpos(substring(v_definition from v_start), 'end if;');
    if v_end = 0 then
      raise exception '0127 CHECKOUT GUARD FAILED: the seller-line guard is not terminated by "end if;". Refusing to rewrite a body it cannot delimit.';
    end if;
    -- v_end is the 1-based offset of the terminator, which is 7 characters
    -- ('end if;'), so the block length is (v_end - 1) + 7.
    v_block := substring(v_definition from v_start for v_end + 6);
  end if;

  if v_start > 0 then
    -- Strategy A: a guard block already exists (0126's routing guard, or any
    -- variant with the same head) -> swap it in place.
    v_old_length := length(v_definition);
    v_definition := replace(v_definition, v_block, v_guard);
    if abs(length(v_definition) - v_old_length) > 1500 then
      raise exception '0127 CHECKOUT GUARD FAILED: the guard replacement on create_order_atomic_v2 changed the body by % characters, which is not a guard swap.', abs(length(v_definition) - v_old_length);
    end if;
  elsif position('begin' || chr(10) || '  if auth.role()' in v_definition) > 0 then
    -- Strategy B: no guard at all -> insert one at the top of the body, anchored
    -- on v2's unique entry-validation sequence.
    v_definition := replace(
      v_definition,
      'begin' || chr(10) || '  if auth.role()',
      'begin' || chr(10) || v_guard || chr(10) || '  if auth.role()'
    );
  else
    -- Strategy C (fail closed): the body cannot be patched with certainty. Do
    -- not pretend it is guarded — remove the API's ability to execute it. The
    -- application only ever calls v1 (lib/orders/create-order.ts), so this breaks
    -- no live path; it only closes a misroute into the split writer.
    execute format('revoke execute on function %s from public, anon, authenticated', v_signature);
    raise notice '0127: create_order_atomic_v2 body not patchable — EXECUTE revoked from public/anon/authenticated (fail-closed). v1 remains the only API-reachable checkout writer.';
    return;
  end if;

  if position('SELLER_OFFERS_RETIRED' in v_definition) = 0 then
    raise exception '0127 CHECKOUT GUARD FAILED: create_order_atomic_v2 was rewritten without the pack-only rule.';
  end if;

  execute v_definition;
  raise notice '0127: pack-only guard installed on create_order_atomic_v2.';
end;
$checkout_v2$;


-- ---------------------------------------------------------------------------
-- 9. VERIFICATION — the migration fails rather than reporting success falsely
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_active integer;
  v_index boolean;
  v_trigger boolean;
begin
  select exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'uq_sellers_single_active'
  ) into v_index;

  select exists (
    select 1 from pg_trigger
     where tgrelid = 'public.sellers'::regclass
       and tgname = 'trg_enforce_single_active_seller'
       and not tgisinternal
  ) into v_trigger;

  if not v_index then
    raise exception '0127 VERIFY FAILED: uq_sellers_single_active was not created.';
  end if;

  if not v_trigger then
    raise exception '0127 VERIFY FAILED: trg_enforce_single_active_seller was not created.';
  end if;

  select count(*) into v_active from public.sellers where status = 'active';
  if v_active > 1 then
    raise exception '0127 VERIFY FAILED: % active sellers exist; the single-seller own-inventory model is violated. Suspend the extras through the admin UI, then re-apply.', v_active;
  end if;

  raise notice '0127: single-seller own-inventory installed (active sellers: %).', v_active;
end;
$verify$;

-- ---------------------------------------------------------------------------
-- 9b. VERIFICATION — checkout is single-seller by construction
-- ---------------------------------------------------------------------------
-- Section 9 checks the seller-side objects. This block checks the two checkout
-- writers separately, because "0127 ran" and "checkout is pack-only" are not the
-- same claim: the original bug ran clean and left checkout unguarded.
do $verify_checkout$
declare
  v_v1 regprocedure := to_regprocedure(
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
  v_v2 regprocedure := to_regprocedure(
    'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
  v_v1_guarded boolean;
  v_v2_guarded boolean;
  v_v2_api_reachable boolean;
begin
  if v_v1 is null then
    raise exception '0127 VERIFY FAILED: create_order_atomic is missing.';
  end if;

  v_v1_guarded := position('SELLER_OFFERS_RETIRED' in pg_get_functiondef(v_v1)) > 0;
  if not v_v1_guarded then
    raise exception '0127 VERIFY FAILED: create_order_atomic does not refuse seller lines, so checkout is not pack-only.';
  end if;

  if v_v2 is not null then
    v_v2_guarded := position('SELLER_OFFERS_RETIRED' in pg_get_functiondef(v_v2)) > 0;
    v_v2_api_reachable := has_function_privilege('authenticated', v_v2, 'execute');
    if not v_v2_guarded and v_v2_api_reachable then
      raise exception '0127 VERIFY FAILED: create_order_atomic_v2 neither refuses seller lines nor has its EXECUTE revoked, so a split-writer call could still create a multi-seller order.';
    end if;
    raise notice '0127: create_order_atomic_v2 — guarded: %, api-reachable: %.', v_v2_guarded, v_v2_api_reachable;
  end if;

  raise notice '0127: checkout is single-seller by construction (v1 refuses every seller line).';
end;
$verify_checkout$;

-- ============================================================================
-- END OF MIGRATION — no business data inserted, no row modified or deleted.
-- ============================================================================
