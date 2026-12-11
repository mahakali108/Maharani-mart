-- ============================================================================
-- ROLLBACK for 0128_business_admin_and_ca_roles.sql
-- ============================================================================
-- Restores the pre-0128 posture:
--   * every `ca_readonly_deny` RESTRICTIVE policy is dropped;
--   * `is_staff_or_above()` is restored to 0052's three-role definition, so a
--     `business_admin` loses the operational tier immediately;
--   * `is_business_admin()` / `is_chartered_accountant()` are dropped;
--   * `guard_profile_privileged_columns()` is restored to 0052's version.
--
-- WHAT IT CANNOT DO
--   PostgreSQL cannot remove a value from an enum type. `business_admin` and
--   `chartered_accountant` therefore REMAIN in `public.user_role`. This script
--   REFUSES to run while any profile still holds either value, because dropping
--   their helper functions while accounts keep the role would leave those
--   accounts in an inconsistent, half-reverted state. Reassign or deactivate
--   such accounts first (Super Admin, recorded reason), then rollback.
--
-- Apply only in an owner-approved change window.

begin;

-- 0. Refuse a half-revert ---------------------------------------------------
do $guard$
declare
  v_held integer;
begin
  select count(*) into v_held
    from public.profiles
   where role::text in ('business_admin', 'chartered_accountant');

  if v_held > 0 then
    raise exception
      'ROLLBACK BLOCKED: % profile(s) still hold business_admin or chartered_accountant. Reassign or deactivate them first; the enum values cannot be removed and the helpers must not disappear under a live account.',
      v_held;
  end if;
end;
$guard$;

-- 1. Drop the CA deny policy from every table that carries it --------------
do $drop_ca$
declare
  v_record record;
begin
  for v_record in
    select c.relname
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and p.polname = 'ca_readonly_deny'
  loop
    execute format('drop policy if exists ca_readonly_deny on public.%I', v_record.relname);
  end loop;
end;
$drop_ca$;

-- 2. Restore 0052's operational tier ---------------------------------------
create or replace function public.is_staff_or_above() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_user_role() in ('super_admin','admin','staff'), false)
$$;
grant execute on function public.is_staff_or_above() to authenticated, service_role;

drop function if exists public.is_business_admin();
drop function if exists public.is_chartered_accountant();

-- 3. Restore 0052's profile guard ------------------------------------------
create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if new.id is distinct from old.id or new.created_at is distinct from old.created_at then
    raise exception 'Profile identity fields cannot be changed.' using errcode = '42501';
  end if;
  if (new.role is distinct from old.role or new.is_active is distinct from old.is_active)
     and public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Only a Super Admin can change an account role or active status.' using errcode = '42501';
  end if;
  return new;
end;
$$;

comment on function public.guard_profile_privileged_columns() is
  'Restored by the 0128 rollback: API callers need an active Super Admin to change role/is_active (0052).';

commit;
