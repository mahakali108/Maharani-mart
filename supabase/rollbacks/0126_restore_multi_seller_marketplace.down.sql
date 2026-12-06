-- ============================================================================
-- ROLLBACK for 0126_restore_multi_seller_marketplace.sql
-- REVIEW ONLY — not applied anywhere by the author of 0126.
-- ============================================================================
--
-- WHAT THIS RESTORES
--   Re-applies the single-seller model: 0110's capability revocation and 0118's
--   cardinality rule. It is the mirror of 0126 and is included because a
--   migration that changes the business model must ship its own reversal.
--
-- WHY IT IS DANGEROUS, AND WHY IT REFUSES TO RUN BY DEFAULT
--   Reversing 0126 puts the platform back to "exactly one active seller". On a
--   database that already has a second verified seller trading, that state is
--   UNREPRESENTABLE — 0118's partial unique index cannot be created and the
--   migration fails halfway. Suspending a real seller to make a schema fit is a
--   business decision with contractual consequences, not a repair.
--
--   It also re-closes seller onboarding and re-installs a checkout guard that
--   rejects third-party lines, which will break the seller portal and every
--   split order for as long as it is in force.
--
--   Therefore this file requires an explicit opt-in variable AND refuses to run
--   if more than one seller is active.
--
-- RUN
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 \
--        -c "set maharani.allow_model_change = 'true'" \
--        -f supabase/rollbacks/0126_restore_multi_seller_marketplace.down.sql
--
-- ORDER (only ever this way round)
--   1. roll back the APPLICATION first (git revert the multi-seller app commit)
--   2. then run this file
-- ============================================================================

\set ON_ERROR_STOP on

begin;

do $guard$
declare
  v_active integer;
begin
  if coalesce(current_setting('maharani.allow_model_change', true), '') <> 'true' then
    raise exception
      'REFUSED: reversing 0126 turns the marketplace back into a single-seller store. Re-run only after the business model change is approved.'
      using hint = 'This is a model change, not a repair. Set maharani.allow_model_change = ''true''.';
  end if;

  select count(*) into v_active from public.sellers where status = 'active';
  if v_active > 1 then
    raise exception
      'REFUSED: % sellers are active. The single-seller rule cannot be re-installed over a live multi-seller database; suspend the extra sellers first, deliberately.',
      v_active;
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------------
-- 1. Re-close the capability surface (0110 §1–§6 equivalents)
-- ---------------------------------------------------------------------------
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
      if exists (
        select 1 from public.seller_account_invites i
         where i.email = lower(btrim(new.email)) and i.consumed_at is null
      ) then
        raise exception 'seller_invite_required' using errcode = '42501';
      end if;
    end if;
  end if;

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
revoke all on function public.handle_new_user() from public, anon, authenticated;

alter table public.staff_account_invites drop constraint if exists staff_account_invites_role_check;
alter table public.staff_account_invites
  add constraint staff_account_invites_role_check check (role in ('staff', 'salesman'));

do $revoke$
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
    'public.claim_seller_invite_attempt(uuid)',
    'public.marketplace_offer_quotes(uuid[])',
    'public.marketplace_offers_for_product(uuid)',
    'public.marketplace_offer_tiers(uuid[])',
    'public.effective_seller_offer_unit_price_paise(uuid, integer)',
    'public.retailer_order_sub_orders(uuid)',
    'public.record_marketplace_launch_approval(boolean, text, text, text)'
  ]
  loop
    begin
      execute format('revoke all on function %s from public, anon, authenticated', v_sig);
    exception
      when undefined_function then null;
      when undefined_object then null;
    end;
  end loop;
end;
$revoke$;

-- Seller write policies off; admin read kept.
drop policy if exists "seller_offers_seller_insert" on public.seller_offers;
drop policy if exists "seller_offers_seller_update" on public.seller_offers;
drop policy if exists "order_items_seller_select" on public.order_items;
drop policy if exists "sellers_admin_insert" on public.sellers;
drop policy if exists "seller_members_admin_insert" on public.seller_members;
drop policy if exists "seller_invites_super_admin_insert" on public.seller_account_invites;
drop policy if exists "seller_invites_super_admin_update" on public.seller_account_invites;
drop policy if exists "seller_invites_super_admin_mark_sent" on public.seller_account_invites;
revoke insert, update, delete on table public.seller_account_invites from authenticated;

drop policy if exists "sellers_select" on public.sellers;
create policy "sellers_select" on public.sellers
  for select to authenticated using (public.is_admin_or_above());

drop policy if exists "seller_offers_trading_select" on public.seller_offers;
create policy "seller_offers_trading_select" on public.seller_offers
  for select to authenticated using (public.is_admin_or_above());

-- ---------------------------------------------------------------------------
-- 2. Re-install 0118's cardinality rule
-- ---------------------------------------------------------------------------
create unique index if not exists uq_sellers_single_active
  on public.sellers ((true))
  where status = 'active';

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
   where s.status = 'active' and s.id is distinct from new.id;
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

drop trigger if exists trg_enforce_single_active_seller on public.sellers;
create trigger trg_enforce_single_active_seller
  before insert or update of status on public.sellers
  for each row execute function public.enforce_single_active_seller();

drop function if exists public.marketplace_seller_status();

-- ---------------------------------------------------------------------------
-- 3. Re-install the pack-only checkout guard
-- ---------------------------------------------------------------------------
do $reguard$
declare
  v_signature regprocedure :=
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'::regprocedure;
  v_definition text;
  v_anchor text := $anchor$
  if p_retailer_id is null
     or p_request_key is null$anchor$;
  v_guarded text := $guarded$
  if exists (
    select 1
      from jsonb_to_recordset(p_order_items) as r(seller_offer_id uuid)
     where r.seller_offer_id is not null
  ) then
    raise exception 'SELLER_OFFERS_RETIRED: the marketplace was discontinued; orders may only contain own-stock pack lines.' using errcode = '42501';
  end if;

  if p_retailer_id is null
     or p_request_key is null$guarded$;
begin
  v_definition := pg_get_functiondef(v_signature);
  if position('SELLER_LINE_REQUIRES_SPLIT_WRITER' in v_definition) = 0 then
    raise notice '0126 rollback: create_order_atomic has no 0126 routing guard — skipping.';
    return;
  end if;
  if position(v_anchor in v_definition) = 0 then
    raise exception '0126 rollback: could not locate the insertion point in create_order_atomic.';
  end if;
  v_definition := replace(v_definition, v_anchor, v_guarded);
  execute v_definition;
end;
$reguard$;

commit;
