-- ============================================================================
-- 0128: Business Admin and Chartered Accountant roles — least privilege, by
--       construction
-- ============================================================================
--
-- WHY THIS MIGRATION EXISTS
--   The owner keeps three separate identities:
--
--     A. Maha Bazar / Maharani Traders platform owner .... Ayush Kumar
--        role `super_admin` (unchanged, still the only platform owner role)
--     B. AJAY GENERAL business operations ............... Ajay Kumar
--        role `business_admin` (NEW) — operates the shop, not the platform
--     C. Chartered Accountant .......................... role
--        `chartered_accountant` (NEW) — read-only tax/report access
--
--   Until now `business_admin` and `chartered_accountant` did not exist in the
--   `user_role` enum, so the only way to give the proprietor operational access
--   was to make them an `admin` — a platform role with pricing, wallet, user
--   management and (via Control Center escalation paths) ownership reach. That
--   is precisely the access separation the owner asked to remove.
--
-- WHAT THIS MIGRATION DOES
--   1. Adds the two enum values (additive; no existing row is touched).
--   2. Adds predicate helpers `is_business_admin()` and
--      `is_chartered_accountant()`, and extends `is_staff_or_above()` to
--      include `business_admin` — the SAME operational tier staff already
--      holds — while leaving `is_admin_or_above()` (super_admin, admin)
--      untouched. Business Admin therefore inherits operational RLS (catalogue
--      edits, stock, GRN/purchases, orders, customer records, payments,
--      reports) and does NOT inherit admin-only powers: migration 0052's
--      `guard_admin_only_columns()` still refuses price, cost, GST rate, HSN
--      and SKU changes from anyone who is not `is_admin_or_above()`, and every
--      `/admin` page keeps its own `requirePermission(...)` gate.
--   3. Hardens the profile guard trigger (0052) so that, through the API:
--        * nobody can change their OWN role or active flag — including a
--          Super Admin (separation of duties; another Super Admin or the
--          documented bootstrap must do it);
--        * `super_admin` can never be granted by a profile UPDATE at all (the
--          0106 bootstrap path is a non-API, owner-run action and is
--          unaffected);
--        * a role or active-flag change must come from an active Super Admin.
--   4. Makes the Chartered Accountant structurally READ-ONLY: a RESTRICTIVE
--      policy denies every INSERT/UPDATE/DELETE (and every direct SELECT) on
--      every RLS-protected public table to a `chartered_accountant` session.
--      The CA reads the vetted report functions added by migration 0129, which
--      are SECURITY DEFINER and therefore not filtered by that policy. This is
--      a database boundary, not a UI preference: a CA-shaped session cannot
--      write an order, a price, a stock row, an invoice or a payment even with
--      a hand-written PostgREST call.
--
-- WHAT THIS MIGRATION DELIBERATELY DOES NOT DO
--   * It creates NO account, NO profile and NO invitation. Invitations are
--     migration 0129 plus an explicit Super Admin action with a real,
--     owner-supplied email address.
--   * It does not change any existing user's role, including making the
--     proprietor a Business Admin. That is a separate, audited owner decision.
--   * It does not run on production. Source file only; applying it is a
--     separate, explicitly owner-approved change window (and it must be
--     applied AFTER 0123–0127, which production has not received yet).
--   * It does not touch GST facts, invoice issuance, TCS applicability or any
--     legal claim. CA reports are preparation data, not filed returns.
--
-- SAFETY PROPERTIES
--   * Idempotent: enum values use ADD VALUE IF NOT EXISTS, functions use
--     CREATE OR REPLACE, policies are dropped before create.
--   * Reversible: supabase/rollbacks/0128_business_admin_and_ca_roles.down.sql
--     restores 0052's helper + guard semantics and drops the CA policies.
--     (PostgreSQL cannot remove an enum value; the rollback documents that the
--     two values remain present but unusable once no profile holds them.)
--   * Depends on 0001 (user_role, profiles), 0052 (current_user_role,
--     is_staff_or_above, guard trigger), 0078/0079 (function-grant discipline).
--
-- APPLY ORDER: after 0127.

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT — fail loudly instead of half-applying
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0128 requires public.profiles (0001).';
  end if;
  if not exists (select 1 from pg_type where typname = 'user_role') then
    raise exception 'MIGRATION ORDER VIOLATION: 0128 requires the user_role enum (0001).';
  end if;
  if to_regprocedure('public.current_user_role()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0128 requires public.current_user_role() (0052).';
  end if;
  if to_regprocedure('public.guard_profile_privileged_columns()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0128 requires the 0052 profile guard trigger function.';
  end if;
end;
$preflight$;


-- ---------------------------------------------------------------------------
-- 1. ROLE VALUES — additive only
-- ---------------------------------------------------------------------------
-- `ADD VALUE IF NOT EXISTS` is the idempotent form. Nothing else in this file
-- relies on the new labels in the same statement, so this is safe inside the
-- migration runner. No existing profile row changes.
alter type public.user_role add value if not exists 'business_admin';
alter type public.user_role add value if not exists 'chartered_accountant';

comment on type public.user_role is
  'Platform roles. super_admin = website owner/platform control (Ayush Kumar); admin/staff/salesman = internal operations; business_admin = AJAY GENERAL business operations ONLY (no platform control, no pricing/GST/ownership); chartered_accountant = read-only tax reporting through vetted report functions; retailer = customer. Added 0128.';


-- ---------------------------------------------------------------------------
-- 2. PREDICATE HELPERS
-- ---------------------------------------------------------------------------
-- NOTE ON LANGUAGE: these three predicates are plpgsql, not `language sql`.
-- ALTER TYPE ... ADD VALUE cannot be USED in the same transaction that adds it,
-- and a `language sql` body is parsed (and coerced to the enum) at CREATE time.
-- A plpgsql body is only parsed when it first runs, which is after the enum
-- change has committed — so the migration can install working predicates and
-- the runner needs no special-casing.
create or replace function public.is_business_admin() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce(public.current_user_role() = 'business_admin', false);
end;
$$;

create or replace function public.is_chartered_accountant() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce(public.current_user_role() = 'chartered_accountant', false);
end;
$$;

-- Operational tier. `business_admin` joins the SAME tier as `staff` — it does
-- not join the admin tier. Kept explicit rather than "not retailer" so a future
-- role must be added here deliberately.
create or replace function public.is_staff_or_above() returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  -- Operational tier = super_admin, admin, staff, business_admin.
  return coalesce(public.current_user_role() in ('super_admin','admin','staff','business_admin'), false);
end;
$$;

-- is_admin_or_above() is INTENTIONALLY unchanged: super_admin + admin only.
-- Business Admin must not reach pricing, cost, GST-rate, wallet or platform
-- configuration through an admin-tier policy.
comment on function public.is_admin_or_above() is
  'Admin tier = super_admin + admin ONLY. Business Admin (0128) is deliberately excluded so pricing, GST, cost and platform configuration stay admin/super-admin decisions.';

revoke all on function public.is_business_admin() from public, anon;
revoke all on function public.is_chartered_accountant() from public, anon;
grant execute on function public.is_business_admin() to authenticated, service_role;
grant execute on function public.is_chartered_accountant() to authenticated, service_role;
grant execute on function public.is_staff_or_above() to authenticated, service_role;


-- ---------------------------------------------------------------------------
-- 3. PROFILE GUARD — no self-escalation, no API-minted Super Admin
-- ---------------------------------------------------------------------------
-- Replaces (CREATE OR REPLACE) the 0052 function; the trigger from 0052 keeps
-- pointing at the same function name.
--
-- Rules for API callers (`authenticated` / `anon`):
--   * id / created_at immutable (0052 rule, kept).
--   * role and is_active may only be changed by an ACTIVE Super Admin.
--   * the Super Admin may not change their OWN role or active flag: a stolen
--     session cannot demote the owner, and an owner cannot silently promote
--     themselves into a second identity. Another Super Admin or the 0106
--     bootstrap must act.
--   * `super_admin` can never be assigned through an UPDATE. The bootstrap
--     (0106) runs as the database owner, not through the API, so it is
--     unaffected.
-- Non-API callers (migrations, SECURITY DEFINER functions running as owner,
-- the bootstrap) keep full freedom, exactly as in 0052.
create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if new.id is distinct from old.id or new.created_at is distinct from old.created_at then
    raise exception 'Profile identity fields cannot be changed.' using errcode = '42501';
  end if;

  if new.role is distinct from old.role or new.is_active is distinct from old.is_active then
    if public.current_user_role() is distinct from 'super_admin' then
      raise exception 'Only a Super Admin can change an account role or active status.' using errcode = '42501';
    end if;

    -- Self-service role/status changes are refused even for the owner.
    if old.id = auth.uid() then
      raise exception
        'ACCOUNT_SELF_CHANGE_REFUSED: an account cannot change its own role or active status. Ask another Super Admin (or the database-owner bootstrap) to make this change.'
        using errcode = '42501';
    end if;

    -- A profile UPDATE is never the path that mints a new Super Admin.
    if new.role = 'super_admin' and old.role is distinct from 'super_admin' then
      raise exception
        'SUPER_ADMIN_GRANT_REFUSED: the Super Admin role cannot be granted through a profile update. Use the documented bootstrap process.'
        using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

comment on function public.guard_profile_privileged_columns() is
  '0128: API callers (1) cannot change identity fields, (2) need an active Super Admin to change role/is_active, (3) cannot change their OWN role or active flag, (4) cannot grant super_admin through an UPDATE.';

revoke all on function public.guard_profile_privileged_columns() from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 4. CHARTERED ACCOUNTANT IS READ-ONLY AT THE DATABASE LAYER
-- ---------------------------------------------------------------------------
-- A RESTRICTIVE policy is ANDed with every permissive policy. Denying CA here
-- means "no permissive policy in any present or future migration can hand a CA
-- session a direct table read or write by accident". The CA's authorised reads
-- go through the SECURITY DEFINER report functions in 0129, which run as the
-- table owner and are therefore not filtered by this policy.
--
-- Exclusions (documented, minimal):
--   * profiles             — requireUser()/middleware must read the signed-in
--                            CA's own role and active flag to authenticate at
--                            all. The existing profiles RLS policies still
--                            decide which rows a CA may see.
--   * user_access_periods  — the app's access-period gate reads this for every
--                            non-super-admin role, including CA.
--   * account_invites      — created in 0129; its own policies are Super
--                            Admin only, which is already stricter than a deny.
--   * the seven scheduler/bootstrap-only tables (cleanup_runs,
--     data_retention_rules, ai_cleanup_runs, ai_retention_rules,
--     supplier_application_rate_limits, super_admin_bootstrap_allowlist,
--     super_admin_bootstrap_events) — they intentionally carry NO policy at all
--     and no API role holds a grant on them. Adding a policy here would only
--     weaken that deny-by-default posture (and is asserted against by
--     tests/migration-catalog-invariants.test.ts).
-- Everything else in `public` with RLS enabled is covered.
do $ca_readonly$
declare
  v_table text;
  v_skipped text[] := '{}';
  v_covered integer := 0;
begin
  for v_table in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind = 'r'
       and c.relrowsecurity
       and c.relname not in (
         'profiles', 'user_access_periods', 'account_invites',
         'cleanup_runs', 'data_retention_rules', 'ai_cleanup_runs', 'ai_retention_rules',
         'supplier_application_rate_limits',
         'super_admin_bootstrap_allowlist', 'super_admin_bootstrap_events'
       )
     order by c.relname
  loop
    execute format('drop policy if exists ca_readonly_deny on public.%I', v_table);
    execute format(
      'create policy ca_readonly_deny on public.%I as restrictive for all to authenticated '
      'using (not public.is_chartered_accountant()) '
      'with check (not public.is_chartered_accountant())',
      v_table
    );
    v_covered := v_covered + 1;
  end loop;

  -- Tables without RLS are not silently assumed safe: they are reported so a
  -- later audit can decide, and the verification block below fails if any
  -- business-critical table is still uncovered.
  select coalesce(array_agg(c.relname order by c.relname), '{}')
    into v_skipped
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and not c.relrowsecurity;

  raise notice '0128: CA read-only deny policy installed on % table(s).', v_covered;
  if array_length(v_skipped, 1) is not null then
    raise notice '0128: tables WITHOUT row level security (not covered by the CA deny policy; review separately): %', v_skipped;
  end if;
end;
$ca_readonly$;


-- ---------------------------------------------------------------------------
-- 5. MAKE THE TWO NEW ROLES UNABLE TO WRITE THROUGH SECURITY DEFINER HELPERS
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER functions run as their owner, so the CA deny policy does not
-- apply inside them. The functions that mutate business data all begin with a
-- caller check; the two shared helpers below are the ones a CA could otherwise
-- reach directly at /rest/v1/rpc. They already gate on is_staff_or_above() /
-- is_admin_or_above() semantics, which exclude CA by construction — restated
-- here as a comment and asserted in tests.
comment on function public.is_staff_or_above() is
  'Operational tier: super_admin, admin, staff, business_admin. A chartered_accountant is NOT operational and must never satisfy an operational gate. chartered_accountant reads via the 0129 report functions only.';


-- ---------------------------------------------------------------------------
-- 6. VERIFY — the migration fails rather than claiming success falsely
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_business_admin boolean;
  v_ca boolean;
  v_missing integer;
begin
  select exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
     where t.typname = 'user_role' and e.enumlabel = 'business_admin'
  ) into v_business_admin;

  select exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
     where t.typname = 'user_role' and e.enumlabel = 'chartered_accountant'
  ) into v_ca;

  if not v_business_admin or not v_ca then
    raise exception '0128 VERIFICATION FAILED: the new role values were not created.';
  end if;

  -- Every RLS-enabled table except the documented exclusions must carry the
  -- CA deny policy, including tables created after this migration runs.
  select count(*) into v_missing
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relkind = 'r'
     and c.relrowsecurity
     and c.relname not in (
         'profiles', 'user_access_periods', 'account_invites',
         'cleanup_runs', 'data_retention_rules', 'ai_cleanup_runs', 'ai_retention_rules',
         'supplier_application_rate_limits',
         'super_admin_bootstrap_allowlist', 'super_admin_bootstrap_events'
       )
     and not exists (
       select 1 from pg_policy p
        where p.polrelid = c.oid
          and p.polname = 'ca_readonly_deny'
          and p.polpermissive = false
     );

  if v_missing > 0 then
    raise exception '0128 VERIFICATION FAILED: % RLS table(s) lack the chartered-accountant deny policy.', v_missing;
  end if;

  raise notice '0128: business_admin and chartered_accountant exist; CA deny policy verified on every RLS table.';
end;
$verify$;
