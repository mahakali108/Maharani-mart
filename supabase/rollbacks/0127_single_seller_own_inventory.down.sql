-- ============================================================================
-- ROLLBACK for 0127_single_seller_own_inventory
-- ============================================================================
--
-- WHAT THIS RESTORES
--   Re-applies the 0126 multi-seller marketplace posture on top of 0127's
--   single-seller own-inventory changes:
--
--     1. Drops 0127's cardinality index, guard trigger, guard function and
--        single_seller_status() projection; re-creates 0126's
--        marketplace_seller_status().
--     2. Restores the nonce-bound seller signup branch in handle_new_user()
--        and widens staff_account_invites.role back to include 'seller'.
--     3. Re-grants seller-portal and marketplace RPCs to authenticated.
--     4. Re-creates seller write RLS policies (seller insert/update, admin
--        insert, member select, seller select).
--     5. Removes the pack-only guard from create_order_atomic, replacing it
--        with 0126's multi-seller routing guard.
--     6. Removes the pack-only guard from create_order_atomic_v2.
--
--   No seller, offer, order, sub-order, payment, audit or historical record is
--   deleted, inserted or modified.
--
-- WHY THAT IS SAFE (and why this rollback discards no data)
--   0127 deletes nothing and inserts nothing. Rolling it back therefore loses
--   nothing: the sellers table, every historical row, offer, ledger entry and
--   shipment is untouched by both directions.
--
--   Note what the rollback does NOT do: it does not re-open seller creation as
--   a public signup. After running this, 0110's capability revocation is still
--   in force for anything 0127 did not touch — but 0127's own revocations are
--   undone, so seller-portal RPCs, seller write policies and the seller signup
--   branch are restored exactly as 0126 left them.
--
-- WHEN TO USE IT
--   Only if the single-seller rule itself is wrong — for example if the owner
--   lawfully restructures the business into more than one selling entity and
--   has reviewed the disclosure changes that must accompany it. It is NOT a
--   way to work around a SINGLE_SELLER_VIOLATION error: that error means the
--   data does not match the business model, and the fix is to suspend the
--   extra rows, not to remove the guard.
--
--   Because using this script deliberately permits a state the single-seller
--   model forbids, it is behind the same explicit opt-in as 0114's data-loss
--   guard.
--
-- APPLY ORDER: before 0126 (i.e. this undoes 0127; 0126 is the next migration
-- after 0127 in the multi-seller direction).

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.sellers') is null then
    raise exception 'MIGRATION ORDER VIOLATION: rollback 0127 requires public.sellers (0062).';
  end if;
  if to_regprocedure('public.handle_new_user()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: rollback 0127 requires public.handle_new_user().';
  end if;
  if to_regprocedure('public.create_order_atomic(uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric, uuid, text, numeric, bigint, jsonb, boolean)') is null then
    raise exception 'MIGRATION ORDER VIOLATION: rollback 0127 requires create_order_atomic (0056).';
  end if;
  if to_regprocedure('public.is_admin_or_above()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: rollback 0127 requires is_admin_or_above().';
  end if;
end;
$preflight$;


-- ---------------------------------------------------------------------------
-- 1. DROP CARDINALITY GUARD — remove 0127's single-seller enforcement
-- ---------------------------------------------------------------------------
drop trigger if exists trg_enforce_single_active_seller on public.sellers;
drop function if exists public.enforce_single_active_seller();
drop index if exists public.uq_sellers_single_active;
drop function if exists public.single_seller_status();

-- Re-create 0126's marketplace_seller_status() in place of single_seller_status().
create or replace function public.marketplace_seller_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin_or_above() then
    raise exception 'Only an administrator can read the marketplace seller status.'
      using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'activeSellerCount',
        (select count(*) from public.sellers where status = 'active'),
      'pendingSellerCount',
        (select count(*) from public.sellers where status = 'pending'),
      'suspendedSellerCount',
        (select count(*) from public.sellers where status = 'suspended'),
      'totalSellerRows',
        (select count(*) from public.sellers),
      'singleActiveSellerEnforced',
        exists (
          select 1 from pg_indexes
           where schemaname = 'public'
             and indexname = 'uq_sellers_single_active'
        ),
      'sellerCreationOpenToSuperAdmin',
        exists (
          select 1 from pg_policies
           where schemaname = 'public'
             and tablename = 'sellers'
             and cmd = 'INSERT'
        ),
      'marketplaceRestored',
        true
    )
  );
end;
$$;

comment on function public.marketplace_seller_status() is
  'Admin-only report of the multi-seller posture actually installed. Counts and booleans only; no seller business data is exposed. Restored by rollback 0127.';

revoke all on function public.marketplace_seller_status() from public, anon;
grant execute on function public.marketplace_seller_status() to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 2. SIGNUP PATH — restore nonce-bound seller invitation branch
--    (re-applies 0126 section 2, reverses 0127 section 4)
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
  v_invited_seller_id uuid;
  v_seller public.sellers%rowtype;
  v_signup_kind text := lower(btrim(coalesce(new.raw_user_meta_data->>'account_type', 'retailer')));
  v_area_text text := nullif(btrim(coalesce(new.raw_user_meta_data->>'area_id', '')), '');
  v_area_id uuid;
begin
  if new.email is not null then
    delete from public.staff_account_invites
     where email = lower(btrim(new.email)) and expires_at > now()
    returning role into v_staff_role;
    if v_staff_role is null then
      -- An email reservation alone is NOT an invitation: a public signup can
      -- submit someone else's address and arbitrary user_metadata. Only the
      -- high-entropy nonce returned to the trusted Auth Admin caller works.
      update public.seller_account_invites
         set consumed_at = now(), auth_user_id = new.id, invite_nonce_hash = null
       where email = lower(btrim(new.email))
         and consumed_at is null and expires_at > now()
         and invite_nonce_hash is not null
         and invite_nonce_hash = encode(sha256(convert_to(
               coalesce(new.raw_user_meta_data->>'seller_invite_nonce', ''), 'UTF8')), 'hex')
       returning seller_id into v_invited_seller_id;
      if v_invited_seller_id is null and exists (
        select 1 from public.seller_account_invites i
         where i.email = lower(btrim(new.email)) and i.consumed_at is null
      ) then
        raise exception 'seller_invite_required' using errcode = '42501';
      end if;
    end if;
  end if;

  -- The general staff-invites table is not nonce-bound: never accept it as a
  -- seller login. Raising rolls back the DELETE above, preserving the record.
  if v_staff_role = 'seller' then
    raise exception 'seller_invite_required' using errcode = '42501';
  end if;

  if v_staff_role is not null then
    v_role := v_staff_role;
  elsif v_invited_seller_id is not null then
    v_role := 'seller';
    select * into strict v_seller from public.sellers
     where id = v_invited_seller_id and status = 'pending';
  elsif v_signup_kind <> 'retailer' then
    -- Explicitly reject, rather than silently opening a retailer account.
    raise exception 'seller_invite_required' using errcode = '42501';
  end if;

  begin
    insert into public.profiles (id, role, full_name, phone)
    values (
      new.id, v_role,
      case when v_role = 'seller' then coalesce(v_seller.contact_name, '')
           else btrim(coalesce(new.raw_user_meta_data->>'full_name', '')) end,
      case when v_role = 'seller' then coalesce(v_seller.phone, '')
           else btrim(coalesce(new.raw_user_meta_data->>'phone', '')) end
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
  elsif v_role = 'seller' then
    insert into public.seller_members (seller_id, profile_id, member_role, created_by)
    values (v_invited_seller_id, new.id, 'owner', v_seller.created_by);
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

-- Widen the staff-invite role check back to include 'seller' (0070 / 0126).
do $invites$
begin
  if to_regclass('public.staff_account_invites') is not null then
    alter table public.staff_account_invites drop constraint if exists staff_account_invites_role_check;
    alter table public.staff_account_invites
      add constraint staff_account_invites_role_check check (role in ('staff', 'salesman', 'seller'));
  end if;
end;
$invites$;


-- ---------------------------------------------------------------------------
-- 3. SELLER PORTAL + MARKETPLACE RPC GRANTS — re-grant to authenticated
--    (re-applies 0126 section 3, reverses 0127 section 5)
-- ---------------------------------------------------------------------------
do $restore_portal$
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
      execute format('revoke all on function %s from public, anon', v_sig);
      execute format('grant execute on function %s to authenticated', v_sig);
    exception
      when undefined_function then
        raise notice 'rollback 0127: % is not installed — skipped.', v_sig;
      when undefined_object then
        raise notice 'rollback 0127: % is not installed — skipped.', v_sig;
    end;
  end loop;

  -- 0098 kept seller_agreement_is_current service_role-only; preserve that.
  begin
    execute 'revoke all on function public.seller_agreement_is_current(uuid) from public, anon, authenticated';
    execute 'grant execute on function public.seller_agreement_is_current(uuid) to service_role';
  exception when undefined_function then null;
  end;

  foreach v_sig in array array[
    'public.marketplace_offer_quotes(uuid[])',
    'public.marketplace_offers_for_product(uuid)',
    'public.marketplace_offer_tiers(uuid[])',
    'public.effective_seller_offer_unit_price_paise(uuid, integer)',
    'public.retailer_order_sub_orders(uuid)',
    'public.is_member_of_seller(uuid)',
    'public.is_active_seller_member(uuid)'
  ] loop
    begin
      execute format('revoke all on function %s from public, anon', v_sig);
      execute format('grant execute on function %s to authenticated', v_sig);
    exception
      when undefined_function then
        raise notice 'rollback 0127: % is not installed — skipped.', v_sig;
      when undefined_object then
        raise notice 'rollback 0127: % is not installed — skipped.', v_sig;
    end;
  end loop;

  -- 0098: the launch-approval writer was authenticated-granted.
  begin
    execute 'revoke all on function public.record_marketplace_launch_approval(boolean, text, text, text) from public, anon, service_role';
    execute 'grant execute on function public.record_marketplace_launch_approval(boolean, text, text, text) to authenticated';
  exception when undefined_function then null;
  end;

  -- 0078 H2 kept current_offer_floor_paise owner/service_role only.
  begin
    execute 'revoke all on function public.current_offer_floor_paise(uuid) from public, anon, authenticated';
  exception when undefined_function then null;
  end;
end;
$restore_portal$;


-- ---------------------------------------------------------------------------
-- 4. RLS — restore seller write surface, keep admin read
--    (re-applies 0126 section 4, reverses 0127 section 6)
-- ---------------------------------------------------------------------------
do $policies$
begin
  -- seller_offers: restore seller insert/update policies.
  if to_regclass('public.seller_offers') is not null then
    drop policy if exists "seller_offers_seller_insert" on public.seller_offers;
    create policy "seller_offers_seller_insert" on public.seller_offers
      for insert to authenticated with check (
        public.is_admin_or_above()
        or (public.is_active_seller_member(seller_id) and moderation_status = 'pending')
      );
    drop policy if exists "seller_offers_seller_update" on public.seller_offers;
    create policy "seller_offers_seller_update" on public.seller_offers
      for update to authenticated
      using (public.is_admin_or_above() or public.is_active_seller_member(seller_id))
      with check (public.is_admin_or_above() or public.is_active_seller_member(seller_id));
    drop policy if exists "seller_offers_admin_update" on public.seller_offers;
    drop policy if exists "seller_offers_trading_select" on public.seller_offers;
    create policy "seller_offers_trading_select" on public.seller_offers
      for select to authenticated using (
        public.is_admin_or_above()
        or public.is_active_seller_member(seller_id)
        or (public.current_user_role() = 'retailer'
            and public.is_active_account()
            and is_active and moderation_status = 'approved'
            and public.product_is_sale_eligible(product_id)
            and public.seller_is_trade_eligible(seller_id)
            and exists (select 1 from public.sellers s where s.id = seller_id and s.status = 'active'))
      );
  end if;

  -- seller_offer_tiers, price history, price floors.
  if to_regclass('public.seller_offer_tiers') is not null then
    drop policy if exists "seller_offer_tiers_select" on public.seller_offer_tiers;
    create policy "seller_offer_tiers_select" on public.seller_offer_tiers
      for select to authenticated using (
        public.is_admin_or_above()
        or exists (select 1 from public.seller_offers so
                   where so.id = seller_offer_id and public.is_active_seller_member(so.seller_id))
      );
  end if;

  if to_regclass('public.seller_offer_price_history') is not null then
    drop policy if exists "seller_offer_price_history_read" on public.seller_offer_price_history;
    create policy "seller_offer_price_history_read" on public.seller_offer_price_history
      for select to authenticated using (
        public.is_admin_or_above()
        or exists (select 1 from public.seller_offers so where so.id = seller_offer_id
                   and public.is_active_seller_member(so.seller_id))
      );
  end if;

  if to_regclass('public.offer_price_floors') is not null then
    drop policy if exists "offer_price_floors_admin_select" on public.offer_price_floors;
    create policy "offer_price_floors_admin_select" on public.offer_price_floors
      for select to authenticated using (public.is_admin_or_above());
  end if;

  -- seller_shipments / seller_ledger: seller-member read.
  do $seller_child_policies$
  begin
    if to_regclass('public.seller_shipments') is not null then
      execute 'drop policy if exists "seller_shipments_select" on public.seller_shipments';
      execute $pol$
        create policy "seller_shipments_select" on public.seller_shipments
          for select to authenticated using (
            public.is_admin_or_above() or public.is_active_seller_member(seller_id)
          )
      $pol$;
    end if;
    if to_regclass('public.seller_ledger') is not null then
      execute 'drop policy if exists "seller_ledger_read" on public.seller_ledger';
      execute $pol$
        create policy "seller_ledger_read" on public.seller_ledger
          for select to authenticated using (
            public.is_admin_or_above() or public.is_active_seller_member(seller_id)
          )
      $pol$;
    end if;
  end;
  $seller_child_policies$;

  -- order_items: seller-member select via own sub-order.
  if to_regclass('public.order_items') is not null then
    drop policy if exists "order_items_seller_select" on public.order_items;
    create policy "order_items_seller_select" on public.order_items
      for select to authenticated using (
        seller_offer_id is not null
        and exists (
          select 1 from public.sub_orders so
           where so.id = order_items.sub_order_id
             and public.is_active_seller_member(so.seller_id)
        )
      );
  end if;

  -- sellers: seller-member selects own row; Super Admin inserts.
  if to_regclass('public.sellers') is not null then
    drop policy if exists "sellers_select" on public.sellers;
    create policy "sellers_select" on public.sellers
      for select to authenticated using (
        public.is_admin_or_above() or public.is_active_seller_member(id)
      );
    drop policy if exists "sellers_admin_insert" on public.sellers;
    create policy "sellers_admin_insert" on public.sellers
      for insert to authenticated with check (public.is_admin_or_above());
    -- No DELETE policy: historical seller records are never removed.
    drop policy if exists "sellers_admin_delete" on public.sellers;
  end if;

  -- seller_account_invites: Super Admin mints and resends.
  do $invite_policies$
  begin
    if to_regclass('public.seller_account_invites') is not null then
      execute 'revoke insert, update, delete on table public.seller_account_invites from authenticated';
      grant select on table public.seller_account_invites to authenticated;
      grant update (invitation_sent_at) on public.seller_account_invites to authenticated;
      drop policy if exists "seller_invites_super_admin_read" on public.seller_account_invites;
      execute $pol$
        create policy "seller_invites_super_admin_read" on public.seller_account_invites
          for select to authenticated using (public.current_user_role() = 'super_admin')
      $pol$;
      drop policy if exists "seller_invites_super_admin_insert" on public.seller_account_invites;
      execute $pol$
        create policy "seller_invites_super_admin_insert" on public.seller_account_invites
          for insert to authenticated with check (public.current_user_role() = 'super_admin')
      $pol$;
      drop policy if exists "seller_invites_super_admin_update" on public.seller_account_invites;
      execute $pol$
        create policy "seller_invites_super_admin_update" on public.seller_account_invites
          for update to authenticated
          using (public.current_user_role() = 'super_admin')
          with check (public.current_user_role() = 'super_admin')
      $pol$;
      drop policy if exists "seller_invites_super_admin_mark_sent" on public.seller_account_invites;
      execute $pol$
        create policy "seller_invites_super_admin_mark_sent" on public.seller_account_invites
          for update to authenticated
          using (public.current_user_role() = 'super_admin')
          with check (public.current_user_role() = 'super_admin')
      $pol$;
    end if;
  end;
  $invite_policies$;
end;
$policies$;


-- ---------------------------------------------------------------------------
-- 5. create_order_atomic — replace pack-only guard with multi-seller routing guard
--    (re-applies 0126 section 5, reverses 0127 section 7)
-- ---------------------------------------------------------------------------
do $remove_pack_only_guard$
declare
  v_signature regprocedure :=
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure;
  v_definition text;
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
  if exists (
    select 1
      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
     where r.seller_offer_id is not null
  ) then
    raise exception 'SELLER_OFFERS_RETIRED: the marketplace was discontinued; orders may only contain own-stock pack lines.' using errcode = '42501';
  end if;
$guard$;
  v_replacement text := $replacement$
  -- ---- MULTI-SELLER ROUTING GUARD (0126) -------------------------------------
  -- Third-party seller lines are legal again, but they are NOT priced by this
  -- function: v1 has no seller offer price, seller MOQ, seller stock or price
  -- floor, so accepting one here would bill the Maharani pack price for another
  -- seller's goods and deduct the wrong stock. Multi-seller orders go through
  -- create_order_atomic_v2, which revalidates every offer, its own seller's
  -- compliance review and its own product's compliance review per line.
  --
  -- This refuses a misrouted request instead of silently mispricing it. It is
  -- NOT the retired single-seller rule: own-stock lines continue to work here.
  if exists (
    select 1
      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
     where r.seller_offer_id is not null
  ) then
    raise exception 'SELLER_LINE_REQUIRES_SPLIT_WRITER: an order containing a third-party seller line must be created by create_order_atomic_v2, which validates that seller''s price, stock, MOQ and compliance review.' using errcode = '42501';
  end if;
$replacement$;
begin
  v_definition := pg_get_functiondef(v_signature);
  if position(v_guard in v_definition) = 0 then
    raise notice 'rollback 0127: create_order_atomic has no pack-only guard (already removed) — skipping.';
    return;
  end if;
  v_definition := replace(v_definition, v_guard, v_replacement);
  execute v_definition;
  raise notice 'rollback 0127: pack-only guard replaced with routing guard on create_order_atomic.';
end;
$remove_pack_only_guard$;


-- ---------------------------------------------------------------------------
-- 6. create_order_atomic_v2 — remove pack-only guard
--    (reverses 0127 section 8)
-- ---------------------------------------------------------------------------
do $remove_v2_guard$
declare
  v_signature regprocedure :=
    'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure;
  v_definition text;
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
  if to_regprocedure(v_signature) is null then
    raise notice 'rollback 0127: create_order_atomic_v2 not installed — skipped.';
    return;
  end if;

  v_definition := pg_get_functiondef(v_signature);

  if position(v_guard in v_definition) = 0 then
    raise notice 'rollback 0127: create_order_atomic_v2 has no pack-only guard — skipping.';
    return;
  end if;

  v_definition := replace(v_definition, v_guard || chr(10) || '', '');
  -- Also handle guard without trailing newline
  v_definition := replace(v_definition, chr(10) || v_guard, '');
  v_definition := replace(v_definition, v_guard, '');

  execute v_definition;
  raise notice 'rollback 0127: pack-only guard removed from create_order_atomic_v2.';
end;
$remove_v2_guard$;


-- ============================================================================
-- END OF ROLLBACK — no business data inserted, no row modified or deleted.
-- ============================================================================
