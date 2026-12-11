-- ============================================================================
-- 0129: Account invitations (Business Admin / CA) + CA read-only reporting
-- ============================================================================
--
-- WHY THIS MIGRATION EXISTS
--   Migration 0128 introduced the `business_admin` and `chartered_accountant`
--   roles and made a CA session structurally read-only. This migration adds the
--   two operational halves those roles need:
--
--     * a one-time, expiring, revocable INVITATION record, so an account can
--       only ever be created for an email the owner has actually supplied —
--       never guessed, never self-registered;
--     * vetted, read-only REPORT functions for the Chartered Accountant, plus
--       an honest account-status view for the Super Admin.
--
-- INVARIANTS (enforced here, not in the UI)
--   1. Only an ACTIVE Super Admin can create or revoke an invitation, and only
--      through the SECURITY DEFINER functions below (`create_account_invite`,
--      `revoke_account_invite`). There is no INSERT/UPDATE policy for any API
--      role, so a Business Admin or CA cannot mint another privileged account.
--   2. An invitation is for exactly one of two roles: `business_admin` or
--      `chartered_accountant`. `super_admin`, `admin`, `staff`, `salesman`,
--      `seller` and `retailer` are refused.
--   3. An invitation is single-use and expires (default 72h, hard maximum 7
--      days). Consuming it stamps `consumed_at`/`consumed_by` and the role is
--      assigned by `handle_new_user()` — the row is then dead for reuse.
--   4. A revoked or expired invitation can never mint a privileged role. A
--      sign-up using such an address is refused outright with
--      `account_invite_inactive` rather than silently becoming a retailer, so
--      an old link cannot create ANY account on this platform.
--   5. The invited role is only consumed when the Auth user's email is already
--      confirmed. A public, unverified sign-up with a CA's address therefore
--      cannot hijack or squat the invitation.
--   6. Invitation rows are append-only for API callers; the audit trigger
--      records every insert/update/delete.
--
-- WHAT THIS MIGRATION DOES NOT DO
--   * It creates no account, no profile, no invitation row and no email.
--     Email delivery is the Super Admin action in /admin/accounts, which must
--     use a real, owner-supplied address.
--   * It makes no tax determination. Every CA report function returns
--     `preparation_only: true`, `filed: false`, `gstn_integrated: false` and
--     lists the inputs that are still missing. It does not invent a GSTIN, an
--     invoice series, an HSN rate, a CGST/SGST split or a TCS position.
--   * It does not enable statutory invoice issuance. The fail-closed guard in
--     lib/retailer/tax-invoice-readiness.ts is untouched; the "invoice
--     register" is explicitly an ORDER-DOCUMENT register.
--   * It does not run on production. Source only; applying it is a separate,
--     explicitly owner-approved change window, after 0123–0128.
--
-- SAFETY
--   * Idempotent (IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS).
--   * Reversible: supabase/rollbacks/0129_account_invitations_and_ca_reporting.down.sql
--   * Depends on 0128 (new roles), 0127 (retailer-only signup base),
--     0052 (current_user_role), 0017 (grns/grn_items), 0001 (orders/order_items).
--
-- APPLY ORDER: after 0128.

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
     where t.typname = 'user_role' and e.enumlabel = 'business_admin'
  ) or not exists (
    select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
     where t.typname = 'user_role' and e.enumlabel = 'chartered_accountant'
  ) then
    raise exception 'MIGRATION ORDER VIOLATION: 0129 requires the 0128 roles. Apply 0128 first.';
  end if;

  if to_regprocedure('public.handle_new_user()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0129 requires public.handle_new_user().';
  end if;

  if to_regclass('public.orders') is null or to_regclass('public.order_items') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0129 requires orders / order_items (0001).';
  end if;
end;
$preflight$;


-- ---------------------------------------------------------------------------
-- 1. INVITATION TABLE
-- ---------------------------------------------------------------------------
create table if not exists public.account_invites (
  id uuid primary key default uuid_generate_v4(),
  -- Normalised, syntactically valid address. The owner supplies it; nothing in
  -- this repository invents one.
  email text not null check (
    email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  ),
  -- ONLY the two separated business roles. super_admin/admin are never
  -- invitation roles: platform ownership is a bootstrap/team decision (0106).
  role public.user_role not null check (role in ('business_admin', 'chartered_accountant')),
  -- Optional owner-supplied label ("AJAY GENERAL"). Never used for anything
  -- else and never printed on a statutory document.
  label text check (label is null or char_length(btrim(label)) between 1 and 120),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '72 hours'),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete restrict,
  revocation_reason text check (revocation_reason is null or char_length(btrim(revocation_reason)) between 1 and 500),
  consumed_at timestamptz,
  consumed_by uuid references auth.users(id) on delete set null,
  invitation_sent_at timestamptz,
  constraint account_invites_consumption_shape check ((consumed_at is null) = (consumed_by is null)),
  constraint account_invites_revocation_shape check ((revoked_at is null) = (revoked_by is null)),
  constraint account_invites_not_consumed_and_revoked check (consumed_at is null or revoked_at is null),
  -- Expiry is bounded: a typo of 8760 hours must not grant a year-long link.
  constraint account_invites_expiry_window check (
    expires_at > created_at and expires_at <= created_at + interval '7 days'
  )
);

-- At most one LIVE invitation per address. Consumed/revoked rows are kept for
-- audit and do not block a later, deliberate re-invitation.
create unique index if not exists uq_account_invites_pending_email
  on public.account_invites (email)
  where consumed_at is null and revoked_at is null;

create index if not exists idx_account_invites_role_status
  on public.account_invites (role, expires_at desc);

alter table public.account_invites enable row level security;

-- Read: Super Admin only. Write: NO API policy at all — the RPCs below are the
-- only writers, and they check the caller themselves.
revoke all on public.account_invites from public, anon, authenticated;
grant select on public.account_invites to authenticated;

drop policy if exists account_invites_super_admin_read on public.account_invites;
create policy account_invites_super_admin_read on public.account_invites
  for select to authenticated
  using (public.current_user_role() = 'super_admin');

drop trigger if exists trg_audit_account_invites on public.account_invites;
create trigger trg_audit_account_invites
  after insert or update or delete on public.account_invites
  for each row execute function public.log_audit();

-- Append-only for API callers. SECURITY DEFINER RPCs and the Auth trigger run
-- as the owner, so they are unaffected.
create or replace function public.guard_account_invite_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('authenticated', 'anon') then
    raise exception 'ACCOUNT_INVITE_IMMUTABLE: invitations are created and revoked only through the audited Super Admin functions.'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_guard_account_invite_mutation on public.account_invites;
create trigger trg_guard_account_invite_mutation
  before update or delete on public.account_invites
  for each row execute function public.guard_account_invite_mutation();

revoke all on function public.guard_account_invite_mutation() from public, anon, authenticated, service_role;

comment on table public.account_invites is
  '0129: one-time, expiring, revocable invitations for business_admin / chartered_accountant accounts only. Written exclusively by create_account_invite()/revoke_account_invite() (Super Admin) and consumed by handle_new_user(). No API write policy exists.';


-- ---------------------------------------------------------------------------
-- 2. INVITATION RPCs — Super Admin only
-- ---------------------------------------------------------------------------
create or replace function public.create_account_invite(
  p_email text,
  p_role public.user_role,
  p_expires_hours integer default 72,
  p_label text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_id uuid;
  v_existing_profile uuid;
begin
  if auth.role() is distinct from 'authenticated' or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin authorization required.' using errcode = '42501';
  end if;

  if p_role is null or p_role not in ('business_admin', 'chartered_accountant') then
    raise exception 'ACCOUNT_INVITE_ROLE_REFUSED: only business_admin or chartered_accountant may be invited.'
      using errcode = '42501';
  end if;

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 320 then
    raise exception 'ACCOUNT_INVITE_EMAIL_INVALID: supply a real, verified email address.' using errcode = '22023';
  end if;

  if p_expires_hours is null or p_expires_hours < 1 or p_expires_hours > 168 then
    raise exception 'ACCOUNT_INVITE_EXPIRY_INVALID: expiry must be between 1 and 168 hours.' using errcode = '22023';
  end if;

  -- An address that already holds a platform account is never re-invited into
  -- a different role; the existing account is managed from Control Center.
  select p.id into v_existing_profile
    from public.profiles p
    join auth.users u on u.id = p.id
   where lower(btrim(u.email)) = v_email
   limit 1;

  if v_existing_profile is not null then
    raise exception 'ACCOUNT_INVITE_ALREADY_REGISTERED: this email already has an account. Change its role from Control Center instead.'
      using errcode = '23505';
  end if;

  -- A live invitation for the same address is a conflict (unique index), made
  -- readable rather than a raw 23505.
  if exists (
    select 1 from public.account_invites i
     where i.email = v_email and i.consumed_at is null and i.revoked_at is null
  ) then
    raise exception 'ACCOUNT_INVITE_DUPLICATE: a live invitation already exists for this email. Revoke it first if you meant to replace it.'
      using errcode = '23505';
  end if;

  insert into public.account_invites (email, role, label, created_by, expires_at)
  values (v_email, p_role, nullif(btrim(coalesce(p_label, '')), ''), auth.uid(), now() + make_interval(hours => p_expires_hours))
  returning id into v_id;

  insert into public.super_admin_audit_logs (actor_id, target_id, action, after_data, reason)
  values (
    auth.uid(),
    null,
    'ACCOUNT_INVITE_CREATED',
    jsonb_build_object('invite_id', v_id, 'email', v_email, 'role', p_role::text, 'expires_hours', p_expires_hours),
    'Super Admin invitation for a separated business/CA account'
  );

  return v_id;
end;
$$;

create or replace function public.revoke_account_invite(p_invite_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invite public.account_invites%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if auth.role() is distinct from 'authenticated' or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin authorization required.' using errcode = '42501';
  end if;

  if char_length(v_reason) < 4 then
    raise exception 'ACCOUNT_INVITE_REASON_REQUIRED: record why the invitation is being revoked.' using errcode = '22023';
  end if;

  select * into v_invite from public.account_invites where id = p_invite_id for update;
  if not found then
    raise exception 'ACCOUNT_INVITE_NOT_FOUND.' using errcode = '23503';
  end if;
  if v_invite.consumed_at is not null then
    raise exception 'ACCOUNT_INVITE_ALREADY_CONSUMED: the account already exists; deactivate it instead.' using errcode = '23514';
  end if;
  if v_invite.revoked_at is not null then
    raise exception 'ACCOUNT_INVITE_ALREADY_REVOKED.' using errcode = '23514';
  end if;

  update public.account_invites
     set revoked_at = now(), revoked_by = auth.uid(), revocation_reason = left(v_reason, 500)
   where id = p_invite_id;

  insert into public.super_admin_audit_logs (actor_id, target_id, action, before_data, after_data, reason)
  values (
    auth.uid(), null, 'ACCOUNT_INVITE_REVOKED',
    jsonb_build_object('invite_id', p_invite_id, 'email', v_invite.email, 'role', v_invite.role::text),
    jsonb_build_object('revoked', true),
    left(v_reason, 500)
  );
end;
$$;

revoke all on function public.create_account_invite(text, public.user_role, integer, text) from public, anon;
revoke all on function public.revoke_account_invite(uuid, text) from public, anon;
grant execute on function public.create_account_invite(text, public.user_role, integer, text) to authenticated;
grant execute on function public.revoke_account_invite(uuid, text) to authenticated;


-- ---------------------------------------------------------------------------
-- 3. SIGNUP — consume an invitation, or refuse a dead one
-- ---------------------------------------------------------------------------
-- This is 0127's retailer-only `handle_new_user()` plus one branch: a live,
-- unexpired, unrevoked invitation for the CONFIRMED email assigns exactly that
-- role. Everything else is unchanged, including the seller-invite refusal.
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
      -- Only an address proven by the AUTH SERVER may consume the invitation:
      -- either already confirmed, or created by the Auth Admin invite flow
      -- (`invited_at` is set only by GoTrue's admin API, which needs the
      -- service-role key held server-side). A public sign-up with somebody
      -- else's address is neither, so it cannot hijack or squat the invite.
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
      --    Refuse the sign-up outright: an old link must not create a retailer
      --    account under a business/CA address.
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

      if v_staff_role is null then
        if exists (
          select 1 from public.seller_account_invites i
           where i.email = lower(btrim(new.email)) and i.consumed_at is null
        ) then
          raise exception 'seller_invite_required' using errcode = '42501';
        end if;
      end if;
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

revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;


-- ---------------------------------------------------------------------------
-- 4. SUPER ADMIN ACCOUNT STATUS (role, active flag, last sign-in)
-- ---------------------------------------------------------------------------
-- "Last login where safely available": auth.users.last_sign_in_at is the only
-- honest source, and it is exposed to a Super Admin only. No password, token,
-- hash, session or refresh secret is returned by this function.
create or replace function public.super_admin_account_overview()
returns table (
  user_id uuid,
  email text,
  role public.user_role,
  is_active boolean,
  created_at timestamptz,
  last_sign_in_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() is distinct from 'authenticated' or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin authorization required.' using errcode = '42501';
  end if;

  return query
    select p.id,
           u.email,
           p.role,
           p.is_active,
           p.created_at,
           u.last_sign_in_at
      from public.profiles p
      join auth.users u on u.id = p.id
     order by p.role, p.created_at;
end;
$$;

revoke all on function public.super_admin_account_overview() from public, anon;
grant execute on function public.super_admin_account_overview() to authenticated;


-- ---------------------------------------------------------------------------
-- 5. CA REPORT FUNCTIONS — read-only, preparation data only
-- ---------------------------------------------------------------------------
-- Every function:
--   * is SECURITY DEFINER (so the CA can read authorised aggregates without
--     any table-level grant — 0128 denies those at the table layer);
--   * asserts `auth.role() = 'authenticated'` AND (CA OR admin-tier) as its
--     first statement — a Business Admin cannot call it, and an anonymous
--     caller is refused before any row is read;
--   * returns `preparation_only: true`, `filed: false` and
--     `gstn_integrated: false` in its payload, plus the list of facts that are
--     still missing, so no consumer can mistake it for a GST return;
--   * never invents a GST rate, HSN code, invoice number, GSTIN, CGST/SGST
--     split or TCS amount. Where the source data cannot support a field, the
--     payload says so explicitly.

-- One shared guard, so the four report functions cannot drift apart.
create or replace function public.assert_ca_report_access()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() is distinct from 'authenticated' then
    raise exception 'CA_REPORT_AUTH_REQUIRED' using errcode = '42501';
  end if;
  if not (public.is_chartered_accountant() or public.is_admin_or_above()) then
    raise exception 'CA_REPORT_FORBIDDEN: this report is available to the Chartered Accountant and the platform owner only.'
      using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.assert_ca_report_access() from public, anon;
grant execute on function public.assert_ca_report_access() to authenticated;

-- Report metadata that must appear on every response.
create or replace function public.ca_report_meta(p_report text, p_from date, p_to date)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'report', p_report,
    'preparation_only', true,
    'filed', false,
    'gstn_integrated', false,
    'document_label', 'Preparation data for Chartered Accountant review — NOT a filed GST return, NOT a statutory invoice, and not evidence that any tax was charged, collected or reported.',
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'pending_inputs', jsonb_build_array(
      'AJAY GENERAL verified GSTIN and registered address',
      'Invoice series / numbering rule approved by the CA',
      'CA-confirmed HSN/category GST rates (a product name or HSN code alone is not a rate determination)',
      'Written CA determination of Section 52 TCS applicability, rate and effective date',
      'Written CA determination of the CGST/SGST/IGST place-of-supply split rules for this business'
    )
  )
$$;
revoke all on function public.ca_report_meta(text, date, date) from public, anon;
grant execute on function public.ca_report_meta(text, date, date) to authenticated;

-- 5a. SALES REGISTER — one row per order in the period.
create or replace function public.ca_sales_register(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
  v_count integer;
begin
  perform public.assert_ca_report_access();

  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'CA_REPORT_PERIOD_INVALID: supply a from/to date with to >= from.' using errcode = '22023';
  end if;
  if p_to - p_from > 400 then
    raise exception 'CA_REPORT_PERIOD_TOO_LONG: choose a period of at most 400 days.' using errcode = '22023';
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'order_number', o.order_number,
               'order_date', (o.placed_at at time zone 'Asia/Kolkata')::date,
               'status', o.status::text,
               'taxable_value', coalesce(o.subtotal, 0) - coalesce(o.discount_total, 0),
               'gst_amount_recorded', coalesce(o.gst_total, 0),
               'order_total', coalesce(o.grand_total, 0),
               -- Truthful document state: nothing in this system issues a
               -- statutory tax invoice (tax-invoice-readiness is fail-closed).
               'document_type', 'order_summary',
               'statutory_tax_invoice', false,
               'gst_split', null
             ) order by o.placed_at, o.order_number
           ),
           '[]'::jsonb
         ),
         count(*)
    into v_rows, v_count
    from public.orders o
   where o.status <> 'cancelled'
     and (o.placed_at at time zone 'Asia/Kolkata')::date between p_from and p_to;

  return public.ca_report_meta('ca_sales_register', p_from, p_to) || jsonb_build_object(
    'row_count', v_count,
    'rows', v_rows,
    'gst_split_available', false,
    'gst_split_reason', 'The orders table records a single gst_total. No place-of-supply determination or CGST/SGST/IGST split exists, and inventing one would fabricate a tax position.',
    'invoice_register_note', 'This is an ORDER-DOCUMENT register, not an invoice register: statutory tax invoice issuance is disabled pending verified issuer particulars and CA-approved tax configuration.'
  );
end;
$$;
revoke all on function public.ca_sales_register(date, date) from public, anon;
grant execute on function public.ca_sales_register(date, date) to authenticated;

-- 5b. HSN / TAX SUMMARY — grouped by recorded HSN code and recorded GST %
create or replace function public.ca_hsn_summary(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
begin
  perform public.assert_ca_report_access();

  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'CA_REPORT_PERIOD_INVALID: supply a from/to date with to >= from.' using errcode = '22023';
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'hsn_code', t.hsn_code,
               -- NULL / blank rather than a guessed code.
               'hsn_recorded', t.hsn_code is not null,
               'gst_percent_recorded', t.gst_percent,
               'quantity', t.quantity,
               'taxable_value', t.taxable_value,
               'gst_amount_recorded', t.gst_amount
             ) order by t.hsn_code nulls last, t.gst_percent
           ),
           '[]'::jsonb
         )
    into v_rows
    from (
      select pr.hsn_code,
             oi.gst_percent,
             sum(oi.quantity)::numeric as quantity,
             sum(oi.line_total - round(oi.line_total * oi.gst_percent / (100 + oi.gst_percent), 2)) as taxable_value,
             sum(round(oi.line_total * oi.gst_percent / (100 + oi.gst_percent), 2)) as gst_amount
        from public.order_items oi
        join public.orders o on o.id = oi.order_id
        join public.products pr on pr.id = oi.product_id
       where o.status <> 'cancelled'
         and (o.placed_at at time zone 'Asia/Kolkata')::date between p_from and p_to
       group by pr.hsn_code, oi.gst_percent
    ) t;

  return public.ca_report_meta('ca_hsn_summary', p_from, p_to) || jsonb_build_object(
    'rows', v_rows,
    'rate_verified', false,
    'rate_note', 'The GST percentage is the value RECORDED on each order line. It is not a CA-confirmed rate determination for the HSN code, and this summary must not be used as if it were.'
  );
end;
$$;
revoke all on function public.ca_hsn_summary(date, date) from public, anon;
grant execute on function public.ca_hsn_summary(date, date) to authenticated;

-- 5c. PURCHASE REGISTER — confirmed GRNs in the period.
-- The schema records no supplier GSTIN, supplier invoice tax or GST rate on a
-- GRN (0070's supplier_gstin lives on the retired seller identity, not here),
-- so no purchase GST is reported. Cost value is quantity x recorded unit cost.
create or replace function public.ca_purchase_register(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
begin
  perform public.assert_ca_report_access();

  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'CA_REPORT_PERIOD_INVALID: supply a from/to date with to >= from.' using errcode = '22023';
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'grn_number', g.grn_number,
               'received_date', (coalesce(g.confirmed_at, g.created_at) at time zone 'Asia/Kolkata')::date,
               'status', g.status::text,
               'supplier_reference', g.supplier_reference,
               'supplier_invoice_reference', g.invoice_reference,
               'line_count', t.line_count,
               'quantity', t.quantity,
               'recorded_cost_value', t.cost_value,
               'purchase_gst_available', false
             ) order by coalesce(g.confirmed_at, g.created_at), g.grn_number
           ),
           '[]'::jsonb
         )
    into v_rows
    from public.grns g
    join (
      select gi.grn_id,
             count(*)::int as line_count,
             sum(gi.received_quantity)::numeric as quantity,
             sum(gi.received_quantity * coalesce(gi.unit_cost, 0))::numeric as cost_value
        from public.grn_items gi
       group by gi.grn_id
    ) t on t.grn_id = g.id
   where g.status = 'confirmed'
     and (coalesce(g.confirmed_at, g.created_at) at time zone 'Asia/Kolkata')::date between p_from and p_to;

  return public.ca_report_meta('ca_purchase_register', p_from, p_to) || jsonb_build_object(
    'rows', v_rows,
    'purchase_gst_available', false,
    'purchase_gst_reason', 'A GRN records a free-text supplier reference and a recorded unit cost. It does not record a supplier GSTIN, supplier invoice number or input GST, so no ITC or purchase-GST figure can be prepared from this data without the CA supplying and verifying the underlying tax invoices.'
  );
end;
$$;
revoke all on function public.ca_purchase_register(date, date) from public, anon;
grant execute on function public.ca_purchase_register(date, date) to authenticated;

-- 5d. CREDIT / DEBIT NOTES — preparation from return events.
-- No statutory credit/debit note has ever been issued by this system (no
-- series, no GSTIN, no approved note format), so the rows are labelled
-- preparation records with `statutory_credit_note: false`.
create or replace function public.ca_credit_debit_notes(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
begin
  perform public.assert_ca_report_access();

  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'CA_REPORT_PERIOD_INVALID: supply a from/to date with to >= from.' using errcode = '22023';
  end if;

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'order_number', o.order_number,
               'return_request_id', r.id,
               'decided_date', (coalesce(r.resolved_at, r.requested_at) at time zone 'Asia/Kolkata')::date,
               'status', r.status::text,
               'units_returned', t.units,
               'recorded_value', t.value,
               'document_type', 'credit_note_preparation',
               'statutory_credit_note', false,
               'statutory_note_available', false
             ) order by coalesce(r.resolved_at, r.requested_at), r.id
           ),
           '[]'::jsonb
         )
    into v_rows
    from public.return_requests r
    join public.orders o on o.id = r.order_id
    left join lateral (
      select coalesce(sum(e.units_restored), 0)::numeric as units,
             coalesce(sum(e.units_restored * coalesce(oi.unit_price, 0)), 0)::numeric as value
        from public.return_request_events e
        left join public.order_items oi on oi.id = r.order_item_id
       where e.return_request_id = r.id
    ) t on true
   where r.status in ('approved', 'completed')
     and (coalesce(r.resolved_at, r.requested_at) at time zone 'Asia/Kolkata')::date between p_from and p_to;

  return public.ca_report_meta('ca_credit_debit_notes', p_from, p_to) || jsonb_build_object(
    'rows', v_rows,
    'statutory_note_available', false,
    'statutory_note_reason', 'No credit/debit note series, issuer GSTIN or approved note format exists. These rows are preparation records for the CA, not issued GST credit or debit notes.'
  );
end;
$$;
revoke all on function public.ca_credit_debit_notes(date, date) from public, anon;
grant execute on function public.ca_credit_debit_notes(date, date) to authenticated;

-- 5e. GSTR-1 / GSTR-3B PREPARATION PACK — composes the four registers.
-- It does NOT compute a return: fields that cannot be supported by recorded,
-- verified data are returned as null with a reason.
create or replace function public.ca_gst_preparation_pack(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.assert_ca_report_access();

  return public.ca_report_meta('ca_gst_preparation_pack', p_from, p_to) || jsonb_build_object(
    'gstr1_preparation', jsonb_build_object(
      'status', 'preparation_only',
      'outward_supplies', public.ca_sales_register(p_from, p_to) -> 'rows',
      'hsn_summary', public.ca_hsn_summary(p_from, p_to) -> 'rows',
      'credit_notes', public.ca_credit_debit_notes(p_from, p_to) -> 'rows',
      'b2b_invoices', null,
      'b2b_invoices_reason', 'No statutory invoice numbering exists, so a B2B invoice table cannot be produced. This system has no invoice series and issues no tax invoice.',
      'taxable_value', null,
      'taxable_value_reason', 'Requires CA-confirmed rates and place-of-supply rules plus a verified issuer GSTIN before an outward taxable value can be stated for a return.',
      'tcs', null,
      'tcs_reason', 'Section 52 TCS applicability is PENDING a written CA determination. No TCS has been charged, collected or reported.'
    ),
    'gstr3b_preparation', jsonb_build_object(
      'status', 'preparation_only',
      'outward_taxable_value', null,
      'outward_taxable_value_reason', 'Not computable from recorded data without CA-confirmed rates and place-of-supply rules.',
      'itc_available', null,
      'itc_reason', 'Purchase records (GRNs) carry no supplier GSTIN or input GST. ITC cannot be prepared from this data.',
      'tax_paid', null,
      'tax_paid_reason', 'No GST has been determined as payable, and there is no GSTN integration. Nothing here is a filed return.',
      'tcs', null,
      'tcs_reason', 'PENDING written CA determination.'
    ),
    'declaration', 'This pack is preparation data compiled from order, purchase and return records for review by the Chartered Accountant. It is NOT a filed return, NOT a GSTN submission, and NOT a statement that any tax was correctly determined.'
  );
end;
$$;
revoke all on function public.ca_gst_preparation_pack(date, date) from public, anon;
grant execute on function public.ca_gst_preparation_pack(date, date) to authenticated;


-- ---------------------------------------------------------------------------
-- 6. VERIFY
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_policy boolean;
  v_fn text;
  v_missing text[] := '{}';
begin
  select exists (
    select 1 from pg_policy p join pg_class c on c.oid = p.polrelid
     where c.relname = 'account_invites' and p.polname = 'account_invites_super_admin_read'
  ) into v_policy;
  if not v_policy then
    raise exception '0129 VERIFICATION FAILED: account_invites read policy missing.';
  end if;

  foreach v_fn in array array[
    'public.create_account_invite(text, public.user_role, integer, text)',
    'public.revoke_account_invite(uuid, text)',
    'public.super_admin_account_overview()',
    'public.ca_sales_register(date, date)',
    'public.ca_hsn_summary(date, date)',
    'public.ca_purchase_register(date, date)',
    'public.ca_credit_debit_notes(date, date)',
    'public.ca_gst_preparation_pack(date, date)'
  ]
  loop
    if to_regprocedure(v_fn) is null then
      v_missing := v_missing || v_fn;
    end if;
  end loop;

  if array_length(v_missing, 1) is not null then
    raise exception '0129 VERIFICATION FAILED: missing function(s): %', v_missing;
  end if;

  -- Anonymous callers must not be able to execute any report/invite function.
  if has_function_privilege('anon', 'public.ca_sales_register(date, date)', 'EXECUTE') then
    raise exception '0129 VERIFICATION FAILED: ca_sales_register is executable by anon.';
  end if;

  raise notice '0129: invitations + CA report functions installed and verified.';
end;
$verify$;
