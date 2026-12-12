-- ============================================================================
-- ROLLBACK for 0132_reconcile_live_single_seller_state
-- TARGET PROJECT REF: gbxhmffsbsfhdrfuwurx
-- ============================================================================
-- WHAT THIS RESTORES
--   1. handle_new_user() back to the 0129 definition (invitation-aware, with
--      the live multi-seller signup branch).
--   2. create_order_atomic_v2 EXECUTE grants back to public / anon /
--      authenticated — the PRE-0132 (unsafe) state, needed only if some
--      out-of-repository integration is found to call v2.
--
-- WHAT THIS CANNOT RESTORE
--   * The guard installed inside create_order_atomic cannot be "uninstalled"
--     by DDL: the body is the live body plus an inserted guard. Restoring the
--     original body requires re-running the captured definition documented in
--     docs/supabase/SAFE_PRODUCTION_SQL_REPAIR.md §2. The guard only refuses
--     NEW seller lines; reverting it re-opens that refusal, not any data.
--   * The seller-role staff invitations expired in section 3 are NOT
--     re-opened. They were expired because the seller role is retired; a
--     rollback of this file does not reinstate a retired role.
--   * No data is restored, because this migration deletes none.
--
-- SAFE TO RUN: any time. It removes no data and no table.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. handle_new_user() — 0129 definition (multi-seller signup branch included)
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role public.user_role := 'retailer';
  v_staff_role public.user_role;
  v_invite public.account_invites%rowtype;
  v_has_dead_invite boolean := false;
  v_signup_kind text := lower(btrim(coalesce(new.raw_user_meta_data->>'account_type', 'retailer')));
  v_area_text text := nullif(btrim(coalesce(new.raw_user_meta_data->>'area_id', '')), '');
  v_area_id uuid;
begin
  if new.email is not null then
    select i.* into v_invite
      from public.account_invites i
     where i.email = lower(btrim(new.email))
       and i.consumed_at is null
       and i.revoked_at is null
       and i.expires_at > now()
     for update;

    if v_invite.id is not null then
      if new.email_confirmed_at is null and new.invited_at is null then
        raise exception 'account_invite_email_unverified' using errcode = '42501';
      end if;

      v_role := v_invite.role;

      update public.account_invites
         set consumed_at = now(), consumed_by = new.id
       where id = v_invite.id and consumed_at is null and revoked_at is null;

      if not found then
        raise exception 'account_invite_inactive' using errcode = '42501';
      end if;
    else
      select exists (
        select 1 from public.account_invites i
         where i.email = lower(btrim(new.email)) and i.consumed_at is null
      ) into v_has_dead_invite;

      if v_has_dead_invite then
        raise exception 'account_invite_inactive' using errcode = '42501';
      end if;

      delete from public.staff_account_invites
       where email = lower(btrim(new.email)) and expires_at > now()
      returning role into v_staff_role;

      if v_staff_role is null then
        if to_regclass('public.seller_account_invites') is not null
           and exists (
             select 1 from public.seller_account_invites i
              where i.email = lower(btrim(new.email)) and i.consumed_at is null
           ) then
          raise exception 'seller_invite_required' using errcode = '42501';
        end if;
      end if;
    end if;
  end if;

  if v_staff_role = 'seller' then
    raise exception 'seller_invite_required' using errcode = '42501';
  end if;

  if v_invite.role is not null then
    v_role := v_invite.role;
  elsif v_staff_role is not null then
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

-- ---------------------------------------------------------------------------
-- 2. create_order_atomic_v2 grants — previous (unsafe) state
-- ---------------------------------------------------------------------------
-- Only run this if an out-of-repository integration is proven to call v2.
-- Leaving v2 reachable from anon is a multi-seller write path.
grant execute on function public.create_order_atomic_v2(
  uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean
) to public, anon, authenticated;
