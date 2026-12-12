-- ============================================================================
-- 0131: single-instance privileged roles — database-level duplicate-role
--       protection for direct Super Admin account creation.
--
-- Why: the Super Admin can now create the AJAY GENERAL Business Admin and the
-- Chartered Accountant directly from the Staff Add screen (lib/admin/
-- account-actions.ts) — password set by the owner, no invitation email. The
-- application pre-checks for an existing role, but a race between two
-- concurrent creations must not be able to produce a SECOND business_admin or
-- a SECOND chartered_accountant. The guarantee therefore lives here, in a
-- partial unique index, where no client can bypass it.
--
-- Additive only: one partial unique index. profiles.phone keeps its full
-- UNIQUE NOT NULL constraint untouched — the two privileged profiles carry
-- distinct internal placeholder phone values (lib/accounts/rules.ts,
-- privilegedProfilePhone) that no registration form can ever submit, so
-- retailer/staff phone-collision protection is unchanged.
--
-- Order: AFTER 0128 (the two role labels must exist — guarded below) and
-- after 0129/0130 in the same window. Never skip, never reorder.
-- Rollback: supabase/rollbacks/0131_single_privileged_account_role.down.sql
-- (pure index drop; safe at any time because it removes no data).
-- ============================================================================

do $mig0131_guard$
begin
  if not exists (
    select 1 from pg_enum e
      join pg_type t on t.oid = e.enumtypid
     where t.typname = 'user_role' and e.enumlabel = 'business_admin'
  ) or not exists (
    select 1 from pg_enum e
      join pg_type t on t.oid = e.enumtypid
     where t.typname = 'user_role' and e.enumlabel = 'chartered_accountant'
  ) then
    raise exception '0131 MIGRATION ORDER VIOLATION: apply 0128 first (business_admin / chartered_accountant labels missing).';
  end if;
end $mig0131_guard$;

create unique index if not exists uq_profiles_single_privileged_role
  on public.profiles (role)
  where role in ('business_admin', 'chartered_accountant');

comment on index public.uq_profiles_single_privileged_role is
  '0131: at most one business_admin and at most one chartered_accountant profile may exist — duplicate-role protection for direct Super Admin account creation.';
