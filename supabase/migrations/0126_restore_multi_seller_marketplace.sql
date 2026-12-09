-- ============================================================================
-- 0126: RESTORE THE MULTI-SELLER MARKETPLACE
-- ============================================================================
-- OWNER DECISION (6 December 2026): Maha Bazar by Maharani operates as a
-- MULTI-SELLER MARKETPLACE. Every independently verified seller trades under its
-- own identity, with its own products, own stock and its own applicable invoice
-- configuration. The single-seller model introduced by 0110 and 0118 is reversed
-- here; the multi-seller architecture it never removed is re-enabled.
--
-- WHAT WAS ACTUALLY BLOCKING MULTI-SELLER
--   Two independent mechanisms, both introduced deliberately and both still in
--   force before this file:
--
--   1. 0118 — HARD CARDINALITY.
--      `create unique index uq_sellers_single_active on public.sellers ((true))
--       where status = 'active'` makes a second ACTIVE seller unrepresentable,
--      backed by trigger `enforce_single_active_seller()` which raises
--      SINGLE_SELLER_VIOLATION. 0118's own preflight REQUIRES 0110 to have run.
--
--   2. 0110 — CAPABILITY REVOCATION.
--      Closed the seller signup branch of handle_new_user(), revoked every
--      seller-portal and marketplace RPC, dropped the seller write policies and
--      added a pack-only guard to `create_order_atomic`.
--
--   Neither migration deleted a table, a row or a column. `sellers`,
--   `seller_members`, `seller_offers`, `seller_offer_tiers`, `offer_price_floors`,
--   `sub_orders` and `create_order_atomic_v2` all still exist. Restoring the
--   marketplace is therefore a reversal of guards and grants, NOT a schema build.
--
-- WHAT THIS MIGRATION DOES
--   1. Drops 0118's cardinality index, guard trigger, guard function and
--      single_seller_status() projection.
--   2. Restores the nonce-bound seller signup branch in handle_new_user(), and
--      widens the staff invite role check back to include 'seller' (0070).
--   3. Restores seller-portal and marketplace RPC grants, and the seller write
--      policies (0062/0069/0072 bodies), while keeping admin read.
--   4. Restores the `sellers_admin_insert` policy so a Super Admin can create a
--      seller business record over the API. Self-service public signup stays
--      closed: a seller account is created only by a Super Admin invitation and
--      consumed only by a nonce that matches a one-use SHA-256 hash.
--   5. Removes 0110's pack-only guard from `create_order_atomic` — by replacing
--      the function with its 0082+0125 body, which is the same body 0110 derived
--      from, minus the guard.
--   6. Re-states `create_order_atomic_v2` with two corrections that matter now
--      that split orders are live again:
--        (a) Coins are OPTIONAL. 0125 patched v1 only, so v2 still forced full
--            coin redemption — a zero-Coin retailer could not have checked out a
--            multi-seller order at all. That is a defect, not a policy.
--        (b) Per-seller and per-product eligibility are enforced per line
--            (seller_is_trade_eligible / product_is_sale_eligible), so one
--            seller's verification can never authorise another seller's goods.
--   7. Restores `retailer_order_sub_orders()` and `marketplace_offer_*` so the
--      retailer app can price and display third-party offers.
--
-- WHAT THIS MIGRATION DELIBERATELY DOES NOT DO
--   * It does not create a seller. Creating one is an owner action.
--   * It does not open the marketplace launch gate. `third_party_offers_enabled()`
--     (0098) still returns whatever the last `marketplace_launch_approvals` row
--     says, and offering/ordering a third-party line still raises
--     MARKETPLACE_NOT_OPEN until the owner AND the Chartered Accountant have
--     recorded two separate approvals. This file restores the CAPABILITY; the
--     gate stays a separate, audited decision.
--   * It does not delete or rewrite a single seller, offer, order, sub-order,
--     acceptance, audit row or invoice record.
--   * It does not re-activate the seller-role profiles 0110 deactivated. That is
--     a separate, audited decision per account, exactly as 0110 argued.
--   * It does not touch 0120/0121. The platform still collects no money; COD
--     remains a seller-collected, admin-attested record.
--
-- APPLY ORDER: after 0125. Reversible attempt: the file is idempotent and can be
-- re-run; a full reverse would be 0110 + 0118 again, which is NOT recommended.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.sellers') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires public.sellers (0062).';
  end if;
  if to_regclass('public.seller_offers') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires public.seller_offers (0063).';
  end if;
  if to_regclass('public.sub_orders') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires public.sub_orders (0064).';
  end if;
  if to_regprocedure('public.is_active_seller_member(uuid)') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires public.is_active_seller_member(uuid) (0072).';
  end if;
  if to_regprocedure('public.seller_is_trade_eligible(uuid)') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires public.seller_is_trade_eligible(uuid) (0086).';
  end if;
  if to_regprocedure('public.create_order_atomic(uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric, uuid, text, numeric, bigint, jsonb, boolean)') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires create_order_atomic (0056).';
  end if;
  if to_regprocedure('public.create_order_atomic_v2(uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric, uuid, text, numeric, bigint, jsonb, boolean)') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires create_order_atomic_v2 (0065).';
  end if;
  -- 0125 is required because this file restores v1 WITHOUT its pack-only guard
  -- by re-stating the body, and that body must be the optional-Coins one.
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'orders' and column_name = 'coins_used_paise'
  ) then
    raise exception 'MIGRATION ORDER VIOLATION: 0126 requires 0125 (orders.coins_used_paise).';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. REVERSE 0118 — the cardinality rule
-- ---------------------------------------------------------------------------
-- Dropped BEFORE anything can activate a second seller, so the order of writes
-- below never trips the guard it is removing.
drop trigger if exists trg_enforce_single_active_seller on public.sellers;
drop function if exists public.enforce_single_active_seller();
drop index if exists public.uq_sellers_single_active;
drop function if exists public.single_seller_status();

-- A replacement projection that reports the MULTI-SELLER posture. The old name
-- is gone (re-creating it would imply the single-seller rule still exists), so
-- an audit asks a differently-named question and cannot read a stale answer.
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
      'activeSellerCount', (select count(*) from public.sellers where status = 'active'),
      'pendingSellerCount', (select count(*) from public.sellers where status = 'pending'),
      'suspendedSellerCount', (select count(*) from public.sellers where status = 'suspended'),
      'totalSellerRows', (select count(*) from public.sellers),
      'singleActiveSellerEnforced',
        exists (select 1 from pg_indexes
                 where schemaname = 'public' and indexname = 'uq_sellers_single_active'),
      'sellerCreationOpenToSuperAdmin',
        exists (select 1 from pg_policies
                 where schemaname = 'public' and tablename = 'sellers' and cmd = 'INSERT'),
      'marketplaceLaunchGateInstalled',
        to_regprocedure('public.third_party_offers_enabled()') is not null,
      'thirdPartyOffersEnabled',
        coalesce(public.third_party_offers_enabled(), false)
    )
  );
end;
$$;

comment on function public.marketplace_seller_status() is
  'Admin-only report of the multi-seller posture actually installed. Counts and booleans only; no seller business data is exposed.';

revoke all on function public.marketplace_seller_status() from public, anon;
grant execute on function public.marketplace_seller_status() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. SIGNUP PATH — restore the nonce-bound seller invitation branch
-- ---------------------------------------------------------------------------
-- This is the 0072 body. A seller account is still impossible to create by
-- public signup:
--   * the email must carry an UNCONSUMED invitation row,
--   * that row must carry a nonce hash, and
--   * the signup metadata must carry the nonce that hashes to it.
-- An email reservation alone is not an invitation, so submitting someone else's
-- address still fails. A non-retailer account_type without a valid invitation is
-- still refused outright.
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

-- The trigger function must not be reachable over PostgREST (0078 H3 rule).
revoke all on function public.handle_new_user() from public, anon, authenticated;

-- Widen the staff invite role check back to 0070's set.
alter table public.staff_account_invites drop constraint if exists staff_account_invites_role_check;
alter table public.staff_account_invites
  add constraint staff_account_invites_role_check check (role in ('staff', 'salesman', 'seller'));

-- ---------------------------------------------------------------------------
-- 3. SELLER PORTAL + MARKETPLACE RPC GRANTS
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
  ]
  loop
    begin
      execute format('revoke all on function %s from public, anon', v_sig);
      execute format('grant execute on function %s to authenticated', v_sig);
    exception
      when undefined_function then
        raise notice '0126: % is not installed — skipped.', v_sig;
      when undefined_object then
        raise notice '0126: % is not installed — skipped.', v_sig;
    end;
  end loop;

  -- 0098 kept these service_role-only; preserve that contract exactly.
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
  ]
  loop
    begin
      execute format('revoke all on function %s from public, anon', v_sig);
      execute format('grant execute on function %s to authenticated', v_sig);
    exception
      when undefined_function then
        raise notice '0126: % is not installed — skipped.', v_sig;
      when undefined_object then
        raise notice '0126: % is not installed — skipped.', v_sig;
    end;
  end loop;

  -- 0098: the launch-approval writer was authenticated-granted. It still
  -- requires an authenticated SUPER ADMIN and two separate approvals inside its
  -- body, so this restores the ability to record a decision, not to bypass one.
  begin
    execute 'revoke all on function public.record_marketplace_launch_approval(boolean, text, text, text) from public, anon, service_role';
    execute 'grant execute on function public.record_marketplace_launch_approval(boolean, text, text, text) to authenticated';
  exception when undefined_function then null;
  end;

  -- 0078 H2 kept this owner/service_role only.
  begin
    execute 'revoke all on function public.current_offer_floor_paise(uuid) from public, anon, authenticated';
  exception when undefined_function then null;
  end;
end;
$restore_portal$;

-- ---------------------------------------------------------------------------
-- 4. RLS — restore the seller write surface, keep admin read
-- ---------------------------------------------------------------------------
-- Every body below is the pre-0110 text from 0062/0069/0072. Admin SELECT is
-- kept everywhere so historical records stay auditable.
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

drop policy if exists "seller_offer_tiers_select" on public.seller_offer_tiers;
create policy "seller_offer_tiers_select" on public.seller_offer_tiers
  for select to authenticated using (
    public.is_admin_or_above()
    or exists (select 1 from public.seller_offers so
               where so.id = seller_offer_id and public.is_active_seller_member(so.seller_id))
  );

drop policy if exists "seller_offer_price_history_read" on public.seller_offer_price_history;
create policy "seller_offer_price_history_read" on public.seller_offer_price_history
  for select to authenticated using (
    public.is_admin_or_above()
    or exists (select 1 from public.seller_offers so where so.id = seller_offer_id
               and public.is_active_seller_member(so.seller_id))
  );

drop policy if exists "offer_price_floors_admin_select" on public.offer_price_floors;
create policy "offer_price_floors_admin_select" on public.offer_price_floors
  for select to authenticated using (public.is_admin_or_above());

-- sellers: a seller member reads its OWN row; a Super Admin/Admin creates one.
-- There is still no public INSERT path and still no DELETE path.
drop policy if exists "sellers_select" on public.sellers;
create policy "sellers_select" on public.sellers
  for select to authenticated using (
    public.is_admin_or_above() or public.is_active_seller_member(id)
  );
drop policy if exists "sellers_admin_insert" on public.sellers;
create policy "sellers_admin_insert" on public.sellers
  for insert to authenticated with check (public.is_admin_or_above());
-- No DELETE policy is created: historical seller records are never removed.
drop policy if exists "sellers_admin_delete" on public.sellers;

drop policy if exists "seller_members_select" on public.seller_members;
create policy "seller_members_select" on public.seller_members
  for select to authenticated using (
    public.is_admin_or_above() or profile_id = auth.uid()
  );
drop policy if exists "seller_members_admin_insert" on public.seller_members;
create policy "seller_members_admin_insert" on public.seller_members
  for insert to authenticated with check (public.is_admin_or_above());

-- seller_shipments / seller_ledger: a seller member reads its own rows.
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

-- order_items: a seller member reads the lines routed to its own sub-order.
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

-- seller_account_invites: Super Admin mints and resends; nobody else sees them.
do $invite_policies$
begin
  if to_regclass('public.seller_account_invites') is not null then
    execute 'revoke insert, update, delete on table public.seller_account_invites from authenticated';
    grant select on table public.seller_account_invites to authenticated;
    grant update (invitation_sent_at) on public.seller_account_invites to authenticated;
    execute 'drop policy if exists "seller_invites_super_admin_read" on public.seller_account_invites';
    execute $pol$
      create policy "seller_invites_super_admin_read" on public.seller_account_invites
        for select to authenticated using (public.current_user_role() = 'super_admin')
    $pol$;
    execute 'drop policy if exists "seller_invites_super_admin_insert" on public.seller_account_invites';
    execute $pol$
      create policy "seller_invites_super_admin_insert" on public.seller_account_invites
        for insert to authenticated with check (public.current_user_role() = 'super_admin')
    $pol$;
    execute 'drop policy if exists "seller_invites_super_admin_update" on public.seller_account_invites';
    execute $pol$
      create policy "seller_invites_super_admin_update" on public.seller_account_invites
        for update to authenticated
        using (public.current_user_role() = 'super_admin')
        with check (public.current_user_role() = 'super_admin')
    $pol$;
    execute 'drop policy if exists "seller_invites_super_admin_mark_sent" on public.seller_account_invites';
    execute $pol$
      create policy "seller_invites_super_admin_mark_sent" on public.seller_account_invites
        for update to authenticated
        using (public.current_user_role() = 'super_admin')
        with check (public.current_user_role() = 'super_admin')
    $pol$;
  end if;
end;
$invite_policies$;

-- ---------------------------------------------------------------------------
-- 5. create_order_atomic — remove 0110's pack-only guard
-- ---------------------------------------------------------------------------
-- 0110 replaced the 0082 body with itself plus one guard that raised
-- SELLER_OFFERS_RETIRED on any line carrying a seller_offer_id.
--
-- That guard is NOT simply deleted. Deleting it would be worse than keeping it:
-- `create_order_atomic` (v1) prices every line from `product_packs` and deducts
-- `product_packs` stock. It has no per-offer price, seller MOQ, seller stock or
-- floor revalidation — that is what `create_order_atomic_v2` exists for (0065).
-- If v1 accepted a seller line it would charge the Maharani pack price for
-- another seller's goods and deduct the wrong stock.
--
-- So the guard is REPLACED with a routing guard that keeps the same protection
-- and states the real reason. The retired text claimed "the marketplace was
-- discontinued", which is no longer true; the new text says which writer a
-- multi-seller line must use.
do $replace_pack_only_guard$
declare
  -- to_regprocedure(text) instead of a ::regprocedure cast: the cast raises
  -- "function does not exist" on a database that predates the RPC, so the
  -- explicit prerequisite check below could never run.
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
$guard$;
begin
  -- PREREQUISITE: the function this migration edits must exist. Absent it the
  -- chain is broken (0065/0110 never applied) and continuing would produce a
  -- database that looks migrated but has no checkout guard at all.
  if v_signature is null then
    raise exception '0126 FAILED: public.create_order_atomic is not installed, so the pack-only guard cannot be replaced. Apply 0065 and 0110 first.';
  end if;

  v_definition := pg_get_functiondef(v_signature);

  if position('SELLER_LINE_REQUIRES_SPLIT_WRITER' in v_definition) > 0 then
    raise notice '0126: create_order_atomic already carries the routing guard — no change.';
    return;
  end if;

  v_start := strpos(v_definition, v_head);
  if v_start > 0 then
    -- The first "end if;" after the head terminates the guard block, so the
    -- scan cannot run past it and delete the rest of the body.
    v_end := strpos(substring(v_definition from v_start), 'end if;');
    if v_end = 0 then
      raise exception '0126 FAILED: the seller-line guard is not terminated by "end if;". Refusing to rewrite a body it cannot delimit.';
    end if;
    -- v_end is the 1-based offset of the terminator, which is 7 characters
    -- ('end if;'), so the block length is (v_end - 1) + 7.
    v_block := substring(v_definition from v_start for v_end + 6);
  end if;

  if v_start = 0 then
    -- No recognisable guard at all: not a "nothing to do" case, but a body whose
    -- guard was removed or rewritten by hand. Fail loudly rather than migrate a
    -- checkout RPC that can be handed seller lines.
    raise exception '0126 FAILED: create_order_atomic carries no recognisable seller-line guard (expected the "if exists (select 1 from jsonb_to_recordset(p_order_items) ... seller_offer_id is not null)" construct). Refusing to continue: restore the 0110 body, then re-apply.';
  end if;

  v_old_length := length(v_definition);
  v_definition := replace(v_definition, v_block, v_guard);

  -- A guard swap changes a few hundred characters. Anything larger means the scan
  -- ran past the guard, so refuse to execute a damaged function.
  if abs(length(v_definition) - v_old_length) > 1500 then
    raise exception '0126 FAILED: the guard replacement changed the body by % characters, which is not a guard swap. Refusing to execute a damaged function.', abs(length(v_definition) - v_old_length);
  end if;

  if position('SELLER_LINE_REQUIRES_SPLIT_WRITER' in v_definition) = 0 then
    raise exception '0126 FAILED: the routing guard was not written into create_order_atomic.';
  end if;
  if position('SELLER_OFFERS_RETIRED' in v_definition) > 0 then
    raise exception '0126 FAILED: the retired single-seller rule is still present in create_order_atomic after the rewrite.';
  end if;

  execute v_definition;
  raise notice '0126: pack-only guard replaced with the multi-seller routing guard on create_order_atomic.';
end;
$replace_pack_only_guard$;

-- ---------------------------------------------------------------------------
-- 6. create_order_atomic_v2 — optional Coins + per-seller eligibility
-- ---------------------------------------------------------------------------
-- Restated in full. Two changes from the 0082 body, both explained in the header
-- of this file. Coins are optional (0125 parity with v1); eligibility is checked
-- per SELLER and per PRODUCT, so no seller inherits another seller's approval.
-- Everything else is the existing body verbatim.
create or replace function public.create_order_atomic_v2(
  p_retailer_id uuid,
  p_collected_by uuid,
  p_request_key uuid,
  p_request_fingerprint text,
  p_notes text,
  p_shipping_address jsonb,
  p_subtotal numeric,
  p_gst_total numeric,
  p_discount_total numeric,
  p_grand_total numeric,
  p_coupon_id uuid,
  p_coupon_code text,
  p_coupon_discount numeric,
  p_expected_coins_used_paise bigint,
  p_order_items jsonb,
  p_clear_cart_after_order boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $v2$
declare
  v_existing public.orders%rowtype;
  v_order public.orders%rowtype;
  v_item record;
  v_child record;
  v_product_id uuid;
  v_units_per_case integer;
  v_moq integer;
  v_pack_active boolean;
  v_product_active boolean;
  v_gst_percent numeric;
  v_pack_case_price numeric;
  v_pack_ptr numeric;
  v_pack_base_price numeric;
  v_retailer_area_id uuid;
  v_product_override numeric;
  v_current_case_price numeric;
  v_current_tier_price numeric;
  v_expected_unit_price numeric;
  v_category_piece_price numeric;
  v_has_explicit_loose_tier boolean;
  v_retailer_status text;
  v_assigned_salesman_id uuid;
  v_item_count bigint;
  v_line_identity_count bigint;
  v_line_total numeric;
  v_expected_gst numeric;
  v_order_total_paise bigint;
  v_available_coins_paise bigint;
  v_coins_used_paise bigint;
  v_coins_balance_after_paise bigint;
  v_active_coupon_id uuid;
  v_coupon public.coupons%rowtype;
  v_coupon_eligible_subtotal numeric;
  v_expected_coupon_discount numeric;
  v_ledger_coins_paise bigint;
  v_offer_price_paise bigint;
  v_offer_moq integer;
  v_offer_stock integer;
  v_offer_active boolean;
  v_offer_moderation text;
  v_offer_pack uuid;
  v_offer_product uuid;
  v_offer_fulfilment text;
  v_offer_seller uuid;
  v_seller_status text;
  v_floor bigint;
  v_profile text;
  v_maharani_count integer := 0;
  v_seller_line_count integer := 0;
  v_child_ids uuid[];
  v_child_sort integer[] := '{}';
  v_child_gross bigint[] := '{}';
  v_child_gst bigint[] := '{}';
  v_child_coupon_base bigint[] := '{}';
  v_child_payable_before_coins bigint[] := '{}';
  v_coupon_shares bigint[];
  v_coins_shares bigint[];
  v_children_json jsonb := '[]'::jsonb;
  v_sub public.sub_orders%rowtype;
  v_line_gst numeric;
  v_line_gst_paise bigint;
  v_child_coupon_total bigint := 0;
  v_child_coins_total bigint := 0;
  v_parent_gross_paise bigint;
  v_parent_gst_paise bigint;
  v_coupon_discount_paise bigint;
  v_maharani_child_id uuid;
  v_child_counter integer := 0;
  v_all_pack_stock boolean := true;
  v_all_seller_stock boolean := true;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Order creation is server-only.' using errcode = '42501';
  end if;

  if p_retailer_id is null
     or p_request_key is null
     or p_request_fingerprint is null
     or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Order request identity is invalid.' using errcode = '22023';
  end if;
  if p_notes is not null and char_length(p_notes) > 1000 then
    raise exception 'Order notes are too long.' using errcode = '22023';
  end if;
  if p_shipping_address is not null and (
       jsonb_typeof(p_shipping_address) <> 'object'
       or nullif(btrim(p_shipping_address ->> 'line'), '') is null
  ) then
    raise exception 'The delivery address is invalid.' using errcode = '22023';
  end if;
  if p_order_items is null
     or jsonb_typeof(p_order_items) <> 'array'
     or jsonb_array_length(p_order_items) < 1
     or jsonb_array_length(p_order_items) > 200 then
    raise exception 'Order lines are invalid.' using errcode = '22023';
  end if;
  if p_subtotal is null or p_gst_total is null or p_discount_total is null
     or p_grand_total is null or p_expected_coins_used_paise is null
     or p_subtotal < 0 or p_gst_total < 0 or p_discount_total < 0
     or p_grand_total < 0 or p_expected_coins_used_paise < 0 then
    raise exception 'Order totals are invalid.' using errcode = '22023';
  end if;

  -- === Lock order (global): request-key → retailer → cart → coupon →
  --     product pricing (ASC) → offer rows (shared) → stock → wallet. ===

  perform pg_advisory_xact_lock(
    hashtextextended('order-request:' || p_request_key::text, 0)
  );
  select * into v_existing
    from public.orders o
   where o.request_key = p_request_key
   for update;
  if found then
    if v_existing.retailer_id is distinct from p_retailer_id
       or v_existing.collected_by is distinct from p_collected_by then
      raise exception 'IDEMPOTENCY_CONFLICT: request key belongs to a different order owner.' using errcode = '23505';
    end if;
    if v_existing.request_fingerprint is not null
       and v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception 'IDEMPOTENCY_CONFLICT: request key was reused with different order details.' using errcode = '23505';
    end if;
    if v_existing.request_fingerprint is null and p_collected_by is null then
      raise exception 'IDEMPOTENCY_CONFLICT: this legacy request cannot be verified safely.' using errcode = '23505';
    end if;
    if v_existing.status = 'cancelled' then
      raise exception 'ORDER_REQUEST_CANCELLED: this request was already cancelled.' using errcode = 'P0001';
    end if;
    if v_existing.request_completed_at is null
       or not exists (select 1 from public.order_items oi where oi.order_id = v_existing.id) then
      raise exception 'ORDER_REQUEST_INCOMPLETE: this request is not finalized.' using errcode = 'P0001';
    end if;

    if v_existing.coins_used_paise is not null then
      v_ledger_coins_paise := v_existing.coins_used_paise;
    else
      select coalesce(sum(w.amount_paise), 0)
        into v_ledger_coins_paise
        from public.retailer_wallet_ledger w
       where w.retailer_id = p_retailer_id
         and w.reference_type = 'order'
         and w.reference_id = v_existing.id
         and w.transaction_type = 'ORDER_DEBIT'
         and not w.is_reversed;
    end if;

    return jsonb_build_object(
      'id', v_existing.id,
      'orderNumber', v_existing.order_number,
      'status', v_existing.status::text,
      'grandTotalPaise', round(v_existing.grand_total * 100)::bigint,
      'coinsUsedPaise', coalesce(v_ledger_coins_paise, 0),
      'coinsBalanceAfterPaise', v_existing.coins_balance_after_paise,
      'placedAt', v_existing.placed_at,
      'replayed', true
    );
  end if;

  select r.status::text, r.assigned_salesman_id
    into v_retailer_status, v_assigned_salesman_id
    from public.retailers r
   where r.id = p_retailer_id
   for update;
  if not found or v_retailer_status <> 'active' then
    raise exception 'RETAILER_NOT_ACTIVE: orders require an active retailer.' using errcode = '42501';
  end if;
  if p_collected_by is null then
    if not exists (
      select 1 from public.profiles pr
       where pr.id = p_retailer_id and pr.role = 'retailer' and pr.is_active
    ) then
      raise exception 'RETAILER_NOT_ACTIVE: retailer profile is not eligible to order.' using errcode = '42501';
    end if;
  else
    if not exists (
      select 1 from public.profiles pr
       where pr.id = p_collected_by and pr.role = 'salesman' and pr.is_active
    ) or v_assigned_salesman_id is distinct from p_collected_by then
      raise exception 'RETAILER_ASSIGNMENT_REQUIRED: only the assigned active salesman may capture this order.' using errcode = '42501';
    end if;
  end if;

  -- Structural reconciliation on LINE IDENTITY (pack + offer), not pack alone.
  select count(*),
         count(distinct (r.pack_id::text || '|' || coalesce(r.seller_offer_id::text, 'm'))),
         round(coalesce(sum(r.line_total), 0), 2)
    into v_item_count, v_line_identity_count, v_line_total
    from jsonb_to_recordset(p_order_items) as r(
      pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
      gst_percent numeric, line_total numeric
    );
  if v_item_count <> v_line_identity_count or v_item_count < 1 then
    raise exception 'ORDER_QUOTE_INVALID: order lines contain duplicate or missing line identities.' using errcode = '22023';
  end if;
  if exists (
    select 1
      from jsonb_to_recordset(p_order_items) as r(
        pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
        gst_percent numeric, line_total numeric
      )
     where r.pack_id is null or r.quantity is null or r.quantity < 1 or r.quantity > 100000
        or r.unit_price is null or r.unit_price <= 0
        or r.gst_percent is null or r.gst_percent < 0 or r.gst_percent > 100
        or r.line_total is null or r.line_total <= 0
        or round(r.unit_price * r.quantity, 2) <> round(r.line_total, 2)
  ) then
    raise exception 'ORDER_QUOTE_INVALID: an order line is not a valid server-priced piece line.' using errcode = '22023';
  end if;
  select round(coalesce(sum(
           case when r.gst_percent = 0 then 0
                else round((r.line_total * r.gst_percent) / (100 + r.gst_percent), 2)
           end
         ), 0), 2)
    into v_expected_gst
    from jsonb_to_recordset(p_order_items) as r(
      pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
      gst_percent numeric, line_total numeric
    );
  if round(v_line_total, 2) <> round(p_subtotal + p_gst_total, 2)
     or round(v_expected_gst, 2) <> round(p_gst_total, 2)
     or round(p_subtotal + p_gst_total - p_discount_total, 2) <> round(p_grand_total, 2) then
    raise exception 'ORDER_QUOTE_INVALID: order totals do not reconcile with the quoted lines.' using errcode = '22023';
  end if;

  -- Fulfilment profile from the quoted lines (pack stock vs seller stock).
  select count(*) filter (where r.seller_offer_id is null or
           exists (select 1 from public.seller_offers so
                    where so.id = r.seller_offer_id and so.fulfilment_type = 'maharani')),
         count(*) filter (where r.seller_offer_id is not null),
         count(*) filter (where r.seller_offer_id is not null and
           exists (select 1 from public.seller_offers so
                    where so.id = r.seller_offer_id and so.fulfilment_type = 'seller'))
    into v_maharani_count, v_seller_line_count, v_item_count
    from jsonb_to_recordset(p_order_items) as r(pack_id uuid, seller_offer_id uuid);
  if v_maharani_count > 0 and v_item_count > 0 then
    v_profile := 'mixed';
  elsif v_item_count > 0 then
    v_profile := 'all_seller';
  else
    v_profile := 'all_maharani';
  end if;

  -- Warehouse rule (0054 trigger re-enforces profile-conditional): seller-only
  -- orders need no warehouse; anything touching pack stock needs exactly one.
  if v_profile <> 'all_seller' then
    if (select count(*) from public.warehouses w where w.is_active) <> 1 then
      raise exception 'WAREHOUSE_CONFIGURATION_ERROR: exactly one active warehouse is required.' using errcode = '22023';
    end if;
  end if;

  if p_clear_cart_after_order then
    perform pg_advisory_xact_lock(
      hashtextextended('retailer-cart:' || p_retailer_id::text, 0)
    );
    perform 1 from public.cart_items ci
     where ci.retailer_id = p_retailer_id
     order by ci.id
     for update;

    select count(*),
           count(distinct (r.pack_id::text || '|' || coalesce(r.seller_offer_id::text, 'm')))
      into v_item_count, v_line_identity_count
      from jsonb_to_recordset(p_order_items) as r(pack_id uuid, seller_offer_id uuid, quantity integer);
    if v_item_count <> v_line_identity_count
       or (select count(*) from public.cart_items ci where ci.retailer_id = p_retailer_id) <> v_item_count
       or exists (
         select ci.pack_id, ci.seller_offer_id, ci.quantity from public.cart_items ci where ci.retailer_id = p_retailer_id
         except
         select r.pack_id, r.seller_offer_id, r.quantity from jsonb_to_recordset(p_order_items) as r(pack_id uuid, seller_offer_id uuid, quantity integer)
       )
       or exists (
         select r.pack_id, r.seller_offer_id, r.quantity from jsonb_to_recordset(p_order_items) as r(pack_id uuid, seller_offer_id uuid, quantity integer)
         except
         select ci.pack_id, ci.seller_offer_id, ci.quantity from public.cart_items ci where ci.retailer_id = p_retailer_id
       ) then
      raise exception 'CART_CHANGED: the saved cart changed after it was reviewed.' using errcode = '40001';
    end if;
  end if;

  if p_clear_cart_after_order then
    perform pg_advisory_xact_lock(
      hashtextextended('retailer-coupon:' || p_retailer_id::text, 0)
    );
  end if;

  -- Coupon snapshot checks — exact mirror of the v1 block.
  if p_coupon_id is null then
    if coalesce(p_coupon_code, '') <> ''
       or coalesce(p_coupon_discount, 0) <> 0
       or p_discount_total <> 0 then
      raise exception 'COUPON_INVALID: coupon snapshot does not match the quote.' using errcode = '22023';
    end if;
    if p_clear_cart_after_order and exists (
      select 1 from public.retailer_active_coupons rac where rac.retailer_id = p_retailer_id
    ) then
      raise exception 'COUPON_INVALID: the active coupon changed after the quote.' using errcode = '40001';
    end if;
  else
    if nullif(btrim(p_coupon_code), '') is null
       or p_coupon_discount is null
       or round(p_coupon_discount, 2) <> round(p_discount_total, 2) then
      raise exception 'COUPON_INVALID: coupon snapshot does not match the quote.' using errcode = '22023';
    end if;
    select rac.coupon_id into v_active_coupon_id
      from public.retailer_active_coupons rac
     where rac.retailer_id = p_retailer_id
     for update;
    if v_active_coupon_id is distinct from p_coupon_id then
      raise exception 'COUPON_INVALID: the active coupon changed after the quote.' using errcode = '40001';
    end if;

    select * into v_coupon
      from public.coupons c
     where c.id = p_coupon_id
     for update;
    if not found
       or v_coupon.is_active is not true
       or now() < v_coupon.starts_at
       or now() > v_coupon.expires_at
       or (v_coupon.retailer_id is not null and v_coupon.retailer_id <> p_retailer_id)
       or upper(btrim(v_coupon.code)) <> upper(btrim(p_coupon_code)) then
      raise exception 'COUPON_INVALID: this coupon is no longer eligible.' using errcode = '23514';
    end if;
  end if;

  -- Product pricing locks (same as v1), stable ASC order.
  for v_item in
    select distinct pp.product_id
      from jsonb_to_recordset(p_order_items) as r(pack_id uuid)
      join public.product_packs pp on pp.id = r.pack_id
     order by pp.product_id
  loop
    perform pg_advisory_xact_lock(
      hashtextextended('retailer-pricing:' || v_item.product_id::text, 0)
    );
  end loop;

  -- Per-line revalidation: Maharani lines mirror v1 exactly; seller lines
  -- revalidate offer + seller + floor + offer price under a shared row lock.
  for v_item in
    select r.pack_id, r.seller_offer_id, r.quantity, r.unit_price, r.gst_percent, r.line_total
      from jsonb_to_recordset(p_order_items) as r(
        pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
        gst_percent numeric, line_total numeric
      )
     order by r.pack_id, r.seller_offer_id nulls first
  loop
    if v_item.seller_offer_id is null then
      select pp.product_id, pp.units_per_case, pp.moq, pp.is_active, p.is_active,
             p.gst_percent, pp.case_price, pp.ptr, pp.base_price, r.area_id
        into v_product_id, v_units_per_case, v_moq, v_pack_active, v_product_active,
             v_gst_percent, v_pack_case_price, v_pack_ptr, v_pack_base_price, v_retailer_area_id
        from public.product_packs pp
        join public.products p on p.id = pp.product_id
        join public.retailers r on r.id = p_retailer_id
       where pp.id = v_item.pack_id
       for share of pp, p;
      if not found or not v_pack_active or not v_product_active then
        raise exception 'PACK_UNAVAILABLE: a selected pack is no longer active.' using errcode = '23514';
      end if;
      if v_item.quantity < v_moq then
        raise exception 'MINIMUM_ORDER_QUANTITY: minimum is % pieces for this pack.', v_moq using errcode = '23514';
      end if;
      if round(v_item.gst_percent, 2) is distinct from round(v_gst_percent, 2) then
        raise exception 'ORDER_PRICE_CHANGED: the GST rate changed after the quote.' using errcode = '40001';
      end if;

      select pl.price
        into v_product_override
        from public.price_lists pl
       where pl.product_id = v_product_id
         and pl.scope = 'retailer'
         and pl.retailer_id = p_retailer_id
         and pl.is_active
         and pl.valid_from <= now()
       order by pl.priority desc
       limit 1;
      if v_product_override is null and v_retailer_area_id is not null then
        select pl.price
          into v_product_override
          from public.price_lists pl
         where pl.product_id = v_product_id
           and pl.scope = 'area'
           and pl.area_id = v_retailer_area_id
           and pl.is_active
           and pl.valid_from <= now()
         order by pl.priority desc
         limit 1;
      end if;
      v_current_case_price := coalesce(v_product_override, v_pack_case_price, v_pack_ptr, v_pack_base_price);

      -- 0082 — retailer category tier pricing is authoritative. When a category
      -- price is configured for this pack + the retailer's category, it prices
      -- the line and no slab/override/case fallback applies. The helper returns
      -- NULL when no category price is configured, so every pre-existing
      -- pricing rule is byte-for-byte unchanged for those packs.
      v_category_piece_price := public.pack_category_price_per_piece(v_item.pack_id, p_retailer_id);
      if v_category_piece_price is not null then
        if round(v_item.unit_price, 2) is distinct from round(v_category_piece_price, 2) then
          raise exception 'ORDER_PRICE_CHANGED: the retailer category price changed after the quote.' using errcode = '40001';
        end if;
        continue;
      end if;

      select exists (
        select 1 from public.product_pricing_tiers ppt
         where ppt.product_pack_id = v_item.pack_id
           and ppt.is_active and ppt.rule_type = 'loose'
      ) into v_has_explicit_loose_tier;

      select ppt.price_per_piece
        into v_current_tier_price
        from public.product_pricing_tiers ppt
       where ppt.product_pack_id = v_item.pack_id
         and ppt.is_active
         and ((v_has_explicit_loose_tier and ppt.rule_type = 'loose')
           or (not v_has_explicit_loose_tier and ppt.rule_type <> 'case'))
         and ppt.min_quantity >= 1
         and ppt.min_quantity < v_units_per_case
         and (ppt.max_quantity is null or ppt.max_quantity > ppt.min_quantity)
         and ppt.min_quantity <= v_item.quantity
         and (ppt.max_quantity is null or v_item.quantity < ppt.max_quantity)
       order by ppt.min_quantity asc
       limit 1;
      if not found then
        select ppt.price_per_piece
          into v_current_tier_price
          from public.product_pricing_tiers ppt
         where ppt.product_pack_id = v_item.pack_id
           and ppt.is_active
           and ((v_has_explicit_loose_tier and ppt.rule_type = 'loose')
             or (not v_has_explicit_loose_tier and ppt.rule_type <> 'case'))
           and ppt.min_quantity >= 1
           and ppt.min_quantity < v_units_per_case
           and (ppt.max_quantity is null or ppt.max_quantity > ppt.min_quantity)
         order by ppt.min_quantity desc
         limit 1;
      end if;

      if v_current_tier_price is null then
        v_expected_unit_price := round(v_current_case_price / greatest(v_units_per_case, 1), 2);
      else
        v_expected_unit_price := v_current_tier_price;
      end if;
      if round(v_item.unit_price, 2) is distinct from round(v_expected_unit_price, 2) then
        raise exception 'ORDER_PRICE_CHANGED: the selling price changed after the quote.' using errcode = '40001';
      end if;
    else
      -- Seller offer line.
      select so.product_id, so.pack_id, so.fulfilment_type, so.unit_price_paise,
             so.moq, so.stock_quantity, so.is_active, so.moderation_status,
             so.seller_id, p.gst_percent, s.status
        into v_offer_product, v_offer_pack, v_offer_fulfilment, v_offer_price_paise,
             v_offer_moq, v_offer_stock, v_offer_active, v_offer_moderation,
             v_offer_seller, v_gst_percent, v_seller_status
        from public.seller_offers so
        join public.products p on p.id = so.product_id
        join public.sellers s on s.id = so.seller_id
       where so.id = v_item.seller_offer_id
       for share of so, s;
      if not found or not v_offer_active or v_offer_moderation <> 'approved'
         or v_seller_status <> 'active'
         or v_offer_pack is distinct from v_item.pack_id then
        raise exception 'OFFER_UNAVAILABLE: a selected seller offer is no longer available.' using errcode = '23514';
      end if;
      -- 0126: eligibility is PER SELLER and PER PRODUCT, never inherited.
      -- seller_is_trade_eligible() requires THIS seller's own approved,
      -- unexpired compliance review (0086); product_is_sale_eligible()
      -- requires THIS product's own approved review. One seller's approval
      -- never authorises another seller's goods.
      if not public.seller_is_trade_eligible(v_offer_seller) then
        raise exception 'SELLER_NOT_VERIFIED: this seller does not hold its own approved compliance review and may not trade.' using errcode = '23514';
      end if;
      if not public.product_is_sale_eligible(v_offer_product) then
        raise exception 'PRODUCT_NOT_ELIGIBLE: this product does not hold its own approved compliance review.' using errcode = '23514';
      end if;
      v_floor := public.current_offer_floor_paise(v_item.pack_id);
      if v_floor is not null and v_offer_price_paise < v_floor then
        raise exception 'PRICE_BELOW_FLOOR: the offer price is below the admin minimum for this pack.' using errcode = '23514';
      end if;
      if v_item.quantity < greatest(v_offer_moq, 1) then
        raise exception 'MINIMUM_ORDER_QUANTITY: minimum is % pieces for this seller offer.', greatest(v_offer_moq, 1) using errcode = '23514';
      end if;
      if round(v_item.gst_percent, 2) is distinct from round(v_gst_percent, 2) then
        raise exception 'ORDER_PRICE_CHANGED: the GST rate changed after the quote.' using errcode = '40001';
      end if;
      v_expected_unit_price := round(v_offer_price_paise::numeric / 100, 2);
      if round(v_item.unit_price, 2) is distinct from round(v_expected_unit_price, 2) then
        raise exception 'ORDER_PRICE_CHANGED: the seller offer price changed after the quote.' using errcode = '40001';
      end if;
      if v_offer_fulfilment = 'seller' and v_offer_stock is not null and v_item.quantity > v_offer_stock then
        raise exception 'INSUFFICIENT_STOCK: only % available for this seller offer.', v_offer_stock using errcode = '23514';
      end if;
    end if;
  end loop;

  -- Coupon eligibility: exact mirror of v1 (GST-exclusive, product filters),
  -- now over the split line set (seller lines eligible by their product too).
  if p_coupon_id is not null then
    if p_subtotal < v_coupon.minimum_order_value then
      raise exception 'COUPON_INVALID: the order no longer meets the coupon minimum.' using errcode = '23514';
    end if;

    select round(coalesce(sum(
             r.line_total - case when r.gst_percent = 0 then 0
                                 else round((r.line_total * r.gst_percent) / (100 + r.gst_percent), 2)
                            end
           ), 0), 2)
      into v_coupon_eligible_subtotal
      from jsonb_to_recordset(p_order_items) as r(
        pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
        gst_percent numeric, line_total numeric
      )
      join public.product_packs pp on pp.id = r.pack_id
      join public.products p on p.id = pp.product_id
     where r.line_total > 0
       and (v_coupon.category_id is null or p.category_id = v_coupon.category_id)
       and (v_coupon.brand_id is null or p.brand_id = v_coupon.brand_id)
       and (v_coupon.product_id is null or p.id = v_coupon.product_id)
       and r.line_total - case when r.gst_percent = 0 then 0
                               else round((r.line_total * r.gst_percent) / (100 + r.gst_percent), 2)
                          end > 0;

    if (v_coupon.category_id is not null or v_coupon.brand_id is not null or v_coupon.product_id is not null)
       and coalesce(v_coupon_eligible_subtotal, 0) <= 0 then
      raise exception 'COUPON_INVALID: the coupon no longer applies to these products.' using errcode = '23514';
    end if;

    if v_coupon.discount_type = 'percentage' then
      v_expected_coupon_discount := round(v_coupon_eligible_subtotal * v_coupon.discount_value / 100, 2);
      if v_coupon.maximum_discount is not null and v_coupon.maximum_discount > 0 then
        v_expected_coupon_discount := least(v_expected_coupon_discount, v_coupon.maximum_discount);
      end if;
    else
      v_expected_coupon_discount := v_coupon.discount_value;
    end if;
    v_expected_coupon_discount := round(
      least(greatest(coalesce(v_expected_coupon_discount, 0), 0), coalesce(v_coupon_eligible_subtotal, 0)),
      2
    );

    if v_expected_coupon_discount <= 0
       or round(p_coupon_discount, 2) is distinct from v_expected_coupon_discount
       or round(p_discount_total, 2) is distinct from v_expected_coupon_discount then
      raise exception 'COUPON_INVALID: the coupon discount changed after the quote.' using errcode = '40001';
    end if;
  end if;

  -- === Commit phase: parent → children → lines → coupon → coins → finalize. ===

  v_parent_gross_paise := round((p_subtotal + p_gst_total) * 100)::bigint;
  v_parent_gst_paise := round(p_gst_total * 100)::bigint;
  v_coupon_discount_paise := round(coalesce(p_coupon_discount, 0) * 100)::bigint;

  insert into public.orders (
    retailer_id, collected_by, status, subtotal, gst_total, discount_total,
    grand_total, notes, shipping_address, coupon_id, coupon_code,
    coupon_discount, request_key, request_fingerprint, fulfilment_profile
  ) values (
    p_retailer_id, p_collected_by, 'pending', p_subtotal, p_gst_total,
    p_discount_total, p_grand_total, nullif(btrim(p_notes), ''),
    p_shipping_address, p_coupon_id, nullif(upper(btrim(p_coupon_code)), ''),
    coalesce(p_coupon_discount, 0), p_request_key, p_request_fingerprint, v_profile
  ) returning * into v_order;

  -- Build children: one maharani pack-stock child (if any pack-stock lines)
  -- plus one child per seller, in stable sort order (maharani first, then
  -- seller id ASC). sort_index is the largest-remainder tie-break base.
  create temp table if not exists tmp_v2_children (
    sort_index integer primary key,
    child_id uuid,
    seller_id uuid,
    fulfilment_type text,
    gross_paise bigint default 0,
    gst_paise bigint default 0,
    coupon_base_paise bigint default 0,
    payable_before_coins bigint default 0
  ) on commit drop;
  delete from tmp_v2_children;

  v_child_counter := 0;
  if v_maharani_count > 0 then
    insert into tmp_v2_children (sort_index, seller_id, fulfilment_type)
    values (v_child_counter, null, 'maharani');
    v_child_counter := v_child_counter + 1;
  end if;
  for v_child in
    select distinct so.seller_id,
           min(case when so.fulfilment_type = 'seller' then 'seller' else 'maharani' end) as any_seller,
           max(case when so.fulfilment_type = 'seller' then 1 else 0 end) as has_seller_stock
      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
      join public.seller_offers so on so.id = r.seller_offer_id
     where r.seller_offer_id is not null
     group by so.seller_id
     order by so.seller_id
  loop
    insert into tmp_v2_children (sort_index, seller_id, fulfilment_type)
    values (
      v_child_counter,
      v_child.seller_id,
      case when v_child.has_seller_stock = 1 then 'seller' else 'maharani' end
    );
    v_child_counter := v_child_counter + 1;
  end loop;

  -- Per-child money accumulation from the reconciled lines.
  for v_item in
    select r.pack_id, r.seller_offer_id, r.quantity, r.unit_price, r.gst_percent, r.line_total
      from jsonb_to_recordset(p_order_items) as r(
        pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
        gst_percent numeric, line_total numeric
      )
  loop
    select so.seller_id, so.fulfilment_type
      into v_offer_seller, v_offer_fulfilment
      from public.seller_offers so
     where so.id = v_item.seller_offer_id;

    v_line_gst := case when v_item.gst_percent = 0 then 0
                       else round((v_item.line_total * v_item.gst_percent) / (100 + v_item.gst_percent), 2)
                  end;
    v_line_gst_paise := round(v_line_gst * 100)::bigint;

    if v_item.seller_offer_id is null then
      update tmp_v2_children
         set gross_paise = gross_paise + round(v_item.line_total * 100)::bigint,
             gst_paise = gst_paise + v_line_gst_paise
       where seller_id is null;
    else
      update tmp_v2_children
         set gross_paise = gross_paise + round(v_item.line_total * 100)::bigint,
             gst_paise = gst_paise + v_line_gst_paise
       where seller_id = v_offer_seller;
    end if;

    -- Coupon eligibility base (GST-exclusive) per child — ineligible stays 0.
    if p_coupon_id is not null
       and v_item.line_total > 0
       and (v_coupon.category_id is null
            or exists (select 1 from public.product_packs pp join public.products p on p.id = pp.product_id
                        where pp.id = v_item.pack_id and p.category_id = v_coupon.category_id))
       and (v_coupon.brand_id is null
            or exists (select 1 from public.product_packs pp join public.products p on p.id = pp.product_id
                        where pp.id = v_item.pack_id and p.brand_id = v_coupon.brand_id))
       and (v_coupon.product_id is null
            or exists (select 1 from public.product_packs pp
                        where pp.id = v_item.pack_id and pp.product_id = v_coupon.product_id)) then
      update tmp_v2_children
         set coupon_base_paise = coupon_base_paise
             + greatest(0, round(v_item.line_total * 100)::bigint - v_line_gst_paise)
       where seller_id is not distinct from
             case when v_item.seller_offer_id is null then null else v_offer_seller end;
    end if;
  end loop;

  -- Largest-remainder shares (stable sort_index order): coupon over eligible
  -- GST-exclusive bases (ineligible children get 0), coins over post-coupon
  -- payable. Shares sum EXACTLY to the parent amounts.
  select array_agg(sort_index order by sort_index),
         array_agg(gross_paise order by sort_index),
         array_agg(gst_paise order by sort_index),
         array_agg(coupon_base_paise order by sort_index)
    into v_child_sort, v_child_gross, v_child_gst, v_child_coupon_base
    from tmp_v2_children;

  v_coupon_shares := public.allocate_largest_remainder(v_coupon_discount_paise, v_child_coupon_base);

  update tmp_v2_children
     set payable_before_coins = gross_paise - v_coupon_shares[sort_index + 1];

  select array_agg(payable_before_coins order by sort_index)
    into v_child_payable_before_coins
    from tmp_v2_children;

  v_order_total_paise := round(p_grand_total * 100)::bigint;
  -- 0126: Coins are OPTIONAL on the split path too. A zero expected amount is
  -- the explicit opt-out and must not read (or depend on) the Coins balance at
  -- all, so zero-coin checkout works even when the Coins service is unavailable.
  v_coins_used_paise := 0;
  if p_expected_coins_used_paise > 0 then
    v_available_coins_paise := greatest(
      0,
      public.get_retailer_available_credit_paise(p_retailer_id)
    );
    if p_expected_coins_used_paise > least(v_available_coins_paise, v_order_total_paise) then
      raise exception 'COIN_BALANCE_CHANGED: the available coin balance changed after the quote.' using errcode = '40001';
    end if;
    v_coins_used_paise := p_expected_coins_used_paise;
  end if;

  v_coins_shares := public.allocate_largest_remainder(
    least(v_coins_used_paise, (select coalesce(sum(payable_before_coins), 0) from tmp_v2_children)),
    v_child_payable_before_coins
  );

  -- Persist children with immutable snapshots.
  for v_child in
    select * from tmp_v2_children order by sort_index
  loop
    insert into public.sub_orders (
      parent_order_id, seller_id, fulfilment_type, status, sort_index,
      gross_paise, gst_paise, coupon_share_paise, coins_share_paise, payable_paise,
      commission_basis
    ) values (
      v_order.id,
      v_child.seller_id,
      v_child.fulfilment_type,
      'pending',
      v_child.sort_index,
      v_child.gross_paise,
      v_child.gst_paise,
      v_coupon_shares[v_child.sort_index + 1],
      v_coins_shares[v_child.sort_index + 1],
      v_child.gross_paise - v_coupon_shares[v_child.sort_index + 1] - v_coins_shares[v_child.sort_index + 1],
      'undecided'
    ) returning * into v_sub;

    v_child_ids := array_append(v_child_ids, v_sub.id);
    v_child_coupon_total := v_child_coupon_total + v_coupon_shares[v_child.sort_index + 1];
    v_child_coins_total := v_child_coins_total + v_coins_shares[v_child.sort_index + 1];
    v_children_json := v_children_json || jsonb_build_array(jsonb_build_object(
      'id', v_sub.id,
      'sellerId', v_sub.seller_id,
      'fulfilmentType', v_sub.fulfilment_type,
      'sortIndex', v_sub.sort_index,
      'grossPaise', v_sub.gross_paise,
      'gstPaise', v_sub.gst_paise,
      'couponSharePaise', v_sub.coupon_share_paise,
      'coinsSharePaise', v_sub.coins_share_paise,
      'payablePaise', v_sub.payable_paise
    ));

    if v_sub.seller_id is null then
      v_maharani_child_id := v_sub.id;
    end if;
  end loop;

  if v_child_coupon_total <> v_coupon_discount_paise
     or v_child_coins_total <> v_coins_used_paise then
    raise exception 'ALLOCATION_MISMATCH: child shares must sum exactly to the parent amounts.' using errcode = '22023';
  end if;
  if exists (select 1 from public.sub_orders where parent_order_id = v_order.id and payable_paise < 0) then
    raise exception 'ALLOCATION_MISMATCH: a child cannot carry a negative payable.' using errcode = '22023';
  end if;

  -- Lines: route to children, with the source-aware 0054/0065 deduction
  -- trigger firing per line (atomic; any failure rolls back everything).
  for v_item in
    select r.pack_id, r.seller_offer_id, r.quantity, r.unit_price, r.gst_percent, r.line_total
      from jsonb_to_recordset(p_order_items) as r(
        pack_id uuid, seller_offer_id uuid, quantity integer, unit_price numeric,
        gst_percent numeric, line_total numeric
      )
     order by r.pack_id, r.seller_offer_id nulls first
  loop
    select pp.product_id, pp.units_per_case
      into v_product_id, v_units_per_case
      from public.product_packs pp
     where pp.id = v_item.pack_id;

    if v_item.seller_offer_id is null then
      insert into public.order_items (
        order_id, product_id, pack_id, quantity, quantity_unit,
        quantity_pieces, units_per_case, unit_price, gst_percent, line_total,
        sub_order_id, seller_offer_id, source_type, fulfilment_type
      ) values (
        v_order.id, v_product_id, v_item.pack_id, v_item.quantity, 'pieces',
        v_item.quantity, v_units_per_case, v_item.unit_price,
        v_item.gst_percent, v_item.line_total,
        v_maharani_child_id, null, 'maharani', 'maharani'
      );
    else
      select so.seller_id, so.fulfilment_type
        into v_offer_seller, v_offer_fulfilment
        from public.seller_offers so
       where so.id = v_item.seller_offer_id;

      insert into public.order_items (
        order_id, product_id, pack_id, quantity, quantity_unit,
        quantity_pieces, units_per_case, unit_price, gst_percent, line_total,
        sub_order_id, seller_offer_id, source_type, fulfilment_type
      ) values (
        v_order.id, v_product_id, v_item.pack_id, v_item.quantity, 'pieces',
        v_item.quantity, v_units_per_case, v_item.unit_price,
        v_item.gst_percent, v_item.line_total,
        (select id from public.sub_orders
          where parent_order_id = v_order.id and seller_id = v_offer_seller),
        v_item.seller_offer_id,
        'seller',
        v_offer_fulfilment
      );
    end if;
  end loop;

  if p_coupon_id is not null then
    if not public.redeem_coupon(
      p_coupon_id, p_retailer_id, v_order.id, p_coupon_discount
    ) then
      raise exception 'COUPON_INVALID: this coupon is no longer eligible.' using errcode = '23514';
    end if;
    delete from public.retailer_active_coupons rac
     where rac.retailer_id = p_retailer_id and rac.coupon_id = p_coupon_id;
  end if;

  -- Coins are the payment layer: one ORDER_DEBIT per child, keys scoped to the
  -- child ('order:<parent>:<child>') with reference_id = parent id so legacy
  -- order-level replay sums stay exact.
  if v_coins_used_paise > 0 then
    for v_child in
      select * from public.sub_orders where parent_order_id = v_order.id order by sort_index
    loop
      if v_coins_shares[v_child.sort_index + 1] > 0 then
        perform public.check_and_debit_retailer_wallet(
          p_retailer_id,
          v_order.id,
          v_coins_shares[v_child.sort_index + 1],
          'order:' || v_order.id::text || ':' || v_child.id::text,
          coalesce(p_collected_by, p_retailer_id),
          'Order ' || v_order.order_number || ' — ₹' || to_char(p_grand_total, 'FM999999990.00')
        );
      end if;
    end loop;
  end if;

  -- Only a real redemption records a balance. A zero-coin order records the
  -- amount used (0) and leaves the balance snapshot empty rather than reading
  -- an optional service to store a number nobody needs.
  v_coins_balance_after_paise := null;
  update public.orders
     set coins_used_paise = v_coins_used_paise
   where id = v_order.id;
  if v_coins_used_paise > 0 then
    v_coins_balance_after_paise := greatest(
      0,
      public.get_retailer_available_credit_paise(p_retailer_id)
    );
    update public.orders
       set coins_balance_after_paise = v_coins_balance_after_paise
     where id = v_order.id;
  end if;

  if p_request_key is not null then
    update public.orders
       set request_completed_at = now()
     where id = v_order.id;
  end if;

  if p_clear_cart_after_order then
    delete from public.cart_items ci where ci.retailer_id = p_retailer_id;
  end if;

  return jsonb_build_object(
    'id', v_order.id,
    'orderNumber', v_order.order_number,
    'status', v_order.status::text,
    'grandTotalPaise', v_order_total_paise,
    'coinsUsedPaise', v_coins_used_paise,
    'coinsBalanceAfterPaise', v_coins_balance_after_paise,
    'placedAt', v_order.placed_at,
    'replayed', false,
    'fulfilmentProfile', v_profile,
    'subOrders', v_children_json
  );
end;
$v2$;

revoke all on function public.create_order_atomic_v2(
  uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric,
  uuid, text, numeric, bigint, jsonb, boolean
) from public, anon, authenticated;
grant execute on function public.create_order_atomic_v2(
  uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric,
  uuid, text, numeric, bigint, jsonb, boolean
) to service_role;

comment on function public.create_order_atomic_v2(
  uuid, uuid, uuid, text, text, jsonb, numeric, numeric, numeric, numeric,
  uuid, text, numeric, bigint, jsonb, boolean
) is
  'Multi-seller atomic checkout: per-line seller offer revalidation (state, floor, price, seller MOQ/stock), per-seller and per-product compliance eligibility, sub-order snapshots with exact largest-remainder coupon/coin allocation, profile-conditional warehouse resolution, line-identity cart claiming, and OPTIONAL Coins (0126) so a zero-Coin retailer can check out.';

-- ---------------------------------------------------------------------------
-- 7. VERIFICATION — fail rather than report success falsely
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_bad text;
begin
  if exists (select 1 from pg_indexes
              where schemaname = 'public' and indexname = 'uq_sellers_single_active') then
    raise exception '0126 VERIFY FAILED: uq_sellers_single_active still exists.';
  end if;

  if exists (select 1 from pg_trigger
              where tgrelid = 'public.sellers'::regclass
                and tgname = 'trg_enforce_single_active_seller'
                and not tgisinternal) then
    raise exception '0126 VERIFY FAILED: the single-active-seller guard trigger still exists.';
  end if;

  if to_regprocedure('public.single_seller_status()') is not null then
    raise exception '0126 VERIFY FAILED: single_seller_status() still exists.';
  end if;

  -- The signup path must be able to mint a seller again, and still only through
  -- a nonce. Both halves are asserted.
  if position('seller_invite_required' in
       (select prosrc from pg_proc where proname = 'handle_new_user')) = 0 then
    raise exception '0126 VERIFY FAILED: the seller invitation refusal is missing from handle_new_user().';
  end if;
  if position('seller_invite_nonce' in
       (select prosrc from pg_proc where proname = 'handle_new_user')) = 0 then
    raise exception '0126 VERIFY FAILED: handle_new_user() no longer checks the invitation nonce.';
  end if;

  -- The RETIRED single-seller refusal must be gone, and the routing guard that
  -- protects against mispriced seller lines must be present.
  if position('SELLER_OFFERS_RETIRED' in
       (select prosrc from pg_proc
         where proname = 'create_order_atomic'
           and pg_get_function_identity_arguments(oid) like '%jsonb%')) > 0 then
    raise exception '0126 VERIFY FAILED: create_order_atomic still carries the retired single-seller refusal.';
  end if;
  if position('SELLER_LINE_REQUIRES_SPLIT_WRITER' in
       (select prosrc from pg_proc
         where proname = 'create_order_atomic'
           and pg_get_function_identity_arguments(oid) like '%jsonb%')) = 0 then
    raise exception '0126 VERIFY FAILED: create_order_atomic lost its seller-line routing guard and would misprice a seller line.';
  end if;

  -- Optional Coins on the split path.
  if position('v_coins_used_paise := 0;' in
       (select prosrc from pg_proc where proname = 'create_order_atomic_v2')) = 0 then
    raise exception '0126 VERIFY FAILED: create_order_atomic_v2 still forces coin redemption.';
  end if;

  -- Per-seller eligibility on the split path.
  if position('seller_is_trade_eligible' in
       (select prosrc from pg_proc where proname = 'create_order_atomic_v2')) = 0 then
    raise exception '0126 VERIFY FAILED: create_order_atomic_v2 does not check per-seller eligibility.';
  end if;

  -- A seller invitation RPC must be callable again, and the multi-seller
  -- projections must be readable by an authenticated session.
  select string_agg(v_sig, ', ') into v_bad
    from unnest(array[
      'public.reserve_seller_invite(text, text, text, text, text, text, text)',
      'public.marketplace_offers_for_product(uuid)',
      'public.marketplace_offer_quotes(uuid[])'
    ]) as v_sig
   where to_regprocedure(v_sig) is not null
     and not has_function_privilege('authenticated', to_regprocedure(v_sig), 'EXECUTE');
  if v_bad is not null then
    raise exception '0126 VERIFY FAILED: these functions are not executable by an API role: %', v_bad;
  end if;

  -- No seller offer may be created against an ineligible seller: the 0086
  -- trigger must still be installed (it is what makes req 4 structural).
  if not exists (select 1 from pg_trigger
                  where tgrelid = 'public.seller_offers'::regclass
                    and tgname = 'trg_compliance_seller_offer'
                    and not tgisinternal) then
    raise exception '0126 VERIFY FAILED: the 0086 seller-offer compliance trigger is missing.';
  end if;

  -- Nothing was destroyed.
  if to_regclass('public.sub_orders') is null
     or to_regclass('public.seller_ledger') is null
     or to_regclass('public.seller_offers') is null then
    raise exception '0126 VERIFY FAILED: a marketplace table is missing.';
  end if;

  raise notice '0126: multi-seller marketplace restored; cardinality rule removed, capability restored, launch gate untouched.';
end;
$verify$;

-- ============================================================================
-- END OF MIGRATION — no seller created, no row deleted, no gate opened.
-- ============================================================================
