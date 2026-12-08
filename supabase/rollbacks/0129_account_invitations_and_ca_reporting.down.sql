-- ============================================================================
-- ROLLBACK for 0129_account_invitations_and_ca_reporting.sql
-- ============================================================================
-- Restores the pre-0129 posture:
--   * drops every CA report function and the invitation RPCs/overview;
--   * drops public.account_invites (guard trigger first);
--   * restores 0127's retailer-only handle_new_user(), so a business_admin or
--     chartered_accountant invitation can no longer assign a role.
--
-- WHAT IT DOES NOT DO
--   * It does not delete a profile or an auth user. If an invited account was
--     already created, deactivate it (Super Admin) or re-run 0129.
--   * It does not touch orders, purchases, tax facts or legal content.
--
-- Apply only after 0128 has been rolled back (or together with it), and only in
-- an owner-approved change window.

begin;

-- 1. CA report surface ------------------------------------------------------
drop function if exists public.ca_gst_preparation_pack(date, date);
drop function if exists public.ca_credit_debit_notes(date, date);
drop function if exists public.ca_purchase_register(date, date);
drop function if exists public.ca_hsn_summary(date, date);
drop function if exists public.ca_sales_register(date, date);
drop function if exists public.ca_report_meta(text, date, date);
drop function if exists public.assert_ca_report_access();

-- 2. Account management surface --------------------------------------------
drop function if exists public.super_admin_account_overview();
drop function if exists public.revoke_account_invite(uuid, text);
drop function if exists public.create_account_invite(text, public.user_role, integer, text);

-- 3. Restore the 0127 signup function BEFORE the table disappears ----------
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

-- 4. Invitations table ------------------------------------------------------
drop trigger if exists trg_guard_account_invite_mutation on public.account_invites;
drop trigger if exists trg_audit_account_invites on public.account_invites;
drop function if exists public.guard_account_invite_mutation();
drop table if exists public.account_invites;

commit;
