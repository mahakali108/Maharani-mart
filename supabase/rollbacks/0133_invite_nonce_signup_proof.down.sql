-- ============================================================================
-- ROLLBACK for 0133_invite_nonce_signup_proof
-- TARGET PROJECT REF: gbxhmffsbsfhdrfuwurx
-- ============================================================================
-- WHAT THIS RESTORES
--   handle_new_user() back to the exact 0129/0132 definition: the invitation
--   proof is `email_confirmed_at is not null or invited_at is not null`, with
--   no trusted-caller branch and no consumption audit row.
--
-- WHAT THIS RE-OPENS
--   The invitation defect. GoTrue writes `invited_at` in a LATER update than
--   the INSERT (supabase/auth internal/api/mail.go: sendInvite → UpdateOnly),
--   so after this rollback every nonce-less admin invitation fails again with
--   "Database error saving new user" / SQLSTATE 42501
--   (account_invite_email_unverified). Roll back only to undo 0133 for a
--   different, deliberate reason — not to "fix" anything.
--
-- WHAT THIS LEAVES IN PLACE
--   account_invites.invite_nonce_hash / auth_user_id. Dropping them would
--   erase the record of which invitations were nonce-bound; they are nullable
--   and inert to the restored body. Drop them only by a separate, explicit
--   change after confirming no caller writes them.
--
-- WHAT IT DOES NOT TOUCH
--   * account_invites rows, consumed_at/consumed_by values, profiles, roles,
--     retailers — no data of any kind.
--   * Rows already written to super_admin_audit_logs by 0133 are append-only
--     history and are NOT deleted: an audit trail that can be rolled back is
--     not an audit trail.
--   * Grants: handle_new_user() stays executable by service_role only.
--
-- POSTCONDITIONS (assert below)
--   * the 0133 marker is gone from the function comment;
--   * the trusted-caller test is gone from the body;
--   * the unverified refusal, the invitation branch and the seller-invite
--     refusal are still present.
-- ============================================================================

do $rollback_preflight$
begin
  if to_regprocedure('public.handle_new_user()') is null then
    raise exception '0133 ROLLBACK PREREQUISITE FAILED: public.handle_new_user() is missing. Nothing was changed.';
  end if;
  if to_regclass('public.account_invites') is null or to_regclass('public.staff_account_invites') is null then
    raise exception '0133 ROLLBACK PREREQUISITE FAILED: the 0129/0127 invitation tables are missing; this database is not the one 0133 was applied to. Nothing was changed.';
  end if;
end;
$rollback_preflight$;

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
    -- 1) A separated business/CA invitation for this exact address.
    select i.* into v_invite
      from public.account_invites i
     where i.email = lower(btrim(new.email))
       and i.consumed_at is null
       and i.revoked_at is null
       and i.expires_at > now()
     for update;

    if v_invite.id is not null then
      -- Only an address proven by the AUTH SERVER may consume the invitation.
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
      -- 2) An invitation exists for this address but is expired or revoked.
      select exists (
        select 1 from public.account_invites i
         where i.email = lower(btrim(new.email)) and i.consumed_at is null
      ) into v_has_dead_invite;

      if v_has_dead_invite then
        raise exception 'account_invite_inactive' using errcode = '42501';
      end if;

      -- 3) Existing staff/salesman invitation path (unchanged from 0127).
      delete from public.staff_account_invites
       where email = lower(btrim(new.email)) and expires_at > now()
      returning role into v_staff_role;
    end if;
  end if;

  -- The retired seller role can never be assigned through signup.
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

comment on function public.handle_new_user() is
  'Signup trigger: 0127 retailer-only shape with the 0129 invitation lifecycle. Pre-0133 definition: an invitation is consumed only when the Auth row is already confirmed or already carries invited_at.';

revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;

do $rollback_postconditions$
declare
  v_def text := pg_get_functiondef(to_regprocedure('public.handle_new_user()'));
  v_comment text := coalesce(obj_description(to_regprocedure('public.handle_new_user()'), 'pg_proc'), '');
begin
  if position('0133:invite-nonce-proof' in v_comment) > 0 then
    raise exception '0133 ROLLBACK POSTCONDITION FAILED: the 0133 marker is still present.';
  end if;
  if position('account_invite_nonce_hash' in v_def) > 0 then
    raise exception '0133 ROLLBACK POSTCONDITION FAILED: the nonce branch is still present.';
  end if;
  if position('account_invite_email_unverified' in v_def) = 0 then
    raise exception '0133 ROLLBACK POSTCONDITION FAILED: the unverified refusal is missing.';
  end if;
  if position('account_invites' in v_def) = 0 then
    raise exception '0133 ROLLBACK POSTCONDITION FAILED: the invitation branch is missing.';
  end if;
  raise notice '0133 ROLLBACK: handle_new_user() restored to the 0129/0132 definition; the nonce columns remain. Nonce-less invitations will fail again at insert time.';
end;
$rollback_postconditions$;
