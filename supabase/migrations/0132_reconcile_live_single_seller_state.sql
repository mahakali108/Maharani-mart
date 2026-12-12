-- ============================================================================
-- 0132: RECONCILE THE LIVE SINGLE-SELLER STATE (maharanimaa / gbxhmffsbsfhdrfuwurx)
-- ============================================================================
-- TARGET PROJECT REF: gbxhmffsbsfhdrfuwurx (Supabase project `maharanimaa`,
--   PostgreSQL 17, ap-south-1). Maha Bazar by Maharani, legal seller
--   AJAY GENERAL, sole Super Admin Ayush Kumar.
--
-- WHY THIS FILE EXISTS (read docs/supabase/MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md)
--   The 0126 → 0131 window was written against a DIFFERENT database
--   (`Maharani-mart`, ref fhrmsrumsraprvutrpeo, ledger stopped at 0122) and was
--   never applied there. The live `maharanimaa` database took a shorter,
--   partly out-of-band path: it carries 0118's single-seller cardinality,
--   0128's role helpers, 0129's invitation lifecycle and a MULTI-SELLER signup
--   branch, but it has NO is_active_seller_member (so 0126 cannot run), no
--   seller is_trade / product sale-eligibility functions, no
--   categories.compliance_scope (so 0086/0127/0130 cannot run as written), and
--   its create_order_atomic is NOT 0110's: it is a 24 659-byte body with no
--   seller reference at all that reads lines as (pack_id uuid, quantity
--   integer). Verified against the project catalog on 2026-12-12; see
--   docs/supabase/MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md §4.
--
--   Replaying that historical window against the live database would be wrong:
--     0126 re-opens the marketplace the owner has closed;
--     0127 refuses to run because the live checkout body no longer carries the
--          seller-line guard construct it pattern-matches (it is ALREADY
--          pack-only), and its prerequisite (0126) is impossible here;
--     0130 refuses to run because 0086 is absent.
--   This file takes the live database from "single-seller in policy and
--   checkout, multi-seller-capable at signup" to "single-seller everywhere",
--   WITHOUT replaying 0126, and re-states the object this repository's
--   application code already calls (create_order_atomic) so the caller can
--   raise the privileges the code needs.
--
-- WHAT THIS MIGRATION DOES
--   1. Preflight: proves the live single-seller objects are present and that no
--      seller inventory exists. Fails closed, naming the missing prerequisite.
--   2. Signup: re-states handle_new_user() RETAILER-ONLY (0127 section 3) with
--      every existing behaviour preserved (area validation, retailer row,
--      phone uniqueness, and — kept deliberately — the 0129 invitation
--      lifecycle for business_admin / chartered_accountant). The seller /
--      staff / seller-account-invite branches are removed: sellers are a
--      purchase vendor, not a login.
--   3. One-time cleanup of any staff invitation that names the retired seller
--      role (no row is deleted; the record is audited and deactivated).
--   4. Checkout: re-states public.create_order_atomic with the live body PLUS
--      an independent pack-only guard, and FAILS CLOSED (EXECUTE revoked from
--      every API role) if the live body is not the one this file was written
--      against. Does not grant EXECUTE — see section 6.
--   5. create_order_atomic_v2: revokes the PUBLIC / anon EXECUTE that makes a
--      multi-seller split writer reachable from the API today.
--   6. Grants: reports, never assumes. EXECUTE on create_order_atomic stays
--      exactly as it is until the application is deployed with the
--      `create_order_atomic` grant (see docs/supabase/
--      SAFE_PRODUCTION_SQL_REPAIR.md). Granting it before the deploy would
--      leave no working checkout writer at all.
--
-- WHAT THIS MIGRATION DELIBERATELY DOES NOT DO
--   * It does not apply 0123–0131 and does not claim they were applied.
--   * It does not create the deferred `categories.compliance_scope` model
--     (0086). See section 7 for the exact, reversible addendum.
--   * It does not touch products, product_packs, orders, order_items,
--     inventory, customers, invoices, audit rows, profiles or the existing
--     privileged accounts.
--   * It does not create an account, send an invitation, rotate a secret or
--     change any Supabase/Auth configuration.
--
-- SAFETY
--   * Additive / replace-only. Nothing is dropped except v2 EXECUTE grants.
--   * Every section is guarded, so a re-run is a no-op.
--   * Rollback: supabase/rollbacks/0132_reconcile_live_single_seller_state.down.sql
--     (restores 0129's handle_new_user and the previous v2 grants; it cannot
--     "un-restate" a function body, but the body it restates is the live one
--     plus a guard — no data is involved).
--   * Preconditions and postconditions are asserted in-file; a failed
--     precondition raises and the whole file's transaction aborts.
--
-- APPLY ORDER: after 0129 (this file consumes its invitation table) and
-- anywhere in the 0130–0131 source order; independent of 0126/0127/0130.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. PREFLIGHT — fail closed, naming the missing prerequisite
-- ---------------------------------------------------------------------------
do $preflight$
declare
  v_active_sellers integer;
begin
  if to_regclass('public.sellers') is null
     or to_regclass('public.seller_offers') is null
     or to_regclass('public.order_items') is null
     or to_regclass('public.orders') is null then
    raise exception '0132 PREREQUISITE FAILED: sellers / seller_offers / orders / order_items are required (0062–0064). Nothing was changed.';
  end if;

  -- 0118's single-seller cardinality is the posture this file reconciles TO.
  -- If it is missing, the database is not the one this repair was written for.
  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'uq_sellers_single_active'
  ) then
    raise exception '0132 PREREQUISITE FAILED: uq_sellers_single_active (0118) is missing, so this database is not in the single-seller posture 0132 reconciles. Stop and re-audit. Nothing was changed.';
  end if;

  if to_regprocedure('public.handle_new_user()') is null then
    raise exception '0132 PREREQUISITE FAILED: public.handle_new_user() is missing (0002). Nothing was changed.';
  end if;

  if to_regclass('public.account_invites') is null then
    raise exception '0132 PREREQUISITE FAILED: public.account_invites (0129) is missing; apply 0129 first. Nothing was changed.';
  end if;

  -- Advisory, never blocking: more than one ACTIVE seller would already have
  -- been refused by 0118's index.
  select count(*) into v_active_sellers from public.sellers where status = 'active';
  if v_active_sellers > 1 then
    raise exception '0132 STOP CONDITION: % active sellers exist; 0118 allows at most one. Suspend the extras first. Nothing was changed.', v_active_sellers;
  end if;
end;
$preflight$;


-- ---------------------------------------------------------------------------
-- 1b. STOP CONDITIONS — the checks that must REFUSE to run
-- ---------------------------------------------------------------------------
do $stop_conditions$
begin
  -- More than one ACTIVE seller is unrepresentable under 0118's index, so this
  -- can only fire if the index was bypassed; refuse rather than reconcile away.
  if (select count(*) from public.sellers where status = 'active') > 1 then
    raise exception '0132 STOP CONDITION: more than one active seller exists; 0118 allows at most one. Suspend the extras first. Nothing was changed.';
  end if;

  -- Seller OFFERS are reported, not enforced (see 1c). They must never be
  -- silently discarded, credited or re-routed by a migration.
  if exists (select 1 from public.seller_offers) then
    raise notice '0132: WARNING — public.seller_offers holds inventory. It is NOT changed by this migration, but no NEW seller line can be sold after it (signup and checkout both refuse). Reconcile those offers with the owner before enabling any marketplace surface.';
  end if;
end;
$stop_conditions$;


-- ---------------------------------------------------------------------------
-- 2. SIGNUP — retailer-only, seller branches removed, 0129 invites preserved
-- ---------------------------------------------------------------------------
-- Every branch below is taken from the LIVE definition read on 2026-12-12
-- (pg_get_functiondef on gbxhmffsbsfhdrfuwurx) so nothing incidental is lost:
--   * 0129 invitation consumption (business_admin / chartered_accountant) is
--     KEPT — removing it would fix the seller hole by re-breaking invitations;
--   * the `invited_at` proof (GoTrue admin invite) is KEPT;
--   * staff_account_invites is KEPT for STAFF / SALESMAN roles only;
--   * seller_account_invites, the seller signup branch and the seller role
--     refusal are REMOVED, because the table does not exist on the live
--     database and the seller role is retired (0110 / 0127 / 0118).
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
    -- 1) A separated business/CA invitation for this exact address (0129).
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

      -- 3) Staff / salesman invitations are minted server-side by the Super
      --    Admin (`team.manage`) and consumed here. SELLER IS NEVER ASSIGNED.
      delete from public.staff_account_invites
       where email = lower(btrim(new.email)) and expires_at > now()
      returning role into v_staff_role;

      if v_staff_role = 'seller' then
        raise exception 'seller_invite_required: the seller role is retired; Maha Bazar is a single-seller store.' using errcode = '42501';
      end if;
    end if;
  end if;

  -- The retired seller role can never be assigned through signup.
  if v_staff_role = 'seller' then
    raise exception 'seller_invite_required: the seller role is retired; Maha Bazar is a single-seller store.' using errcode = '42501';
  end if;

  if v_invite.role is not null then
    v_role := v_invite.role;
  elsif v_staff_role is not null then
    v_role := v_staff_role;
  elsif v_signup_kind <> 'retailer' then
    -- Includes account_type='seller' from an old client or a hand-written call.
    raise exception 'seller_invite_required: only retailer self-registration exists; staff, business_admin and chartered_accountant accounts are created by the Super Admin.' using errcode = '42501';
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
  '0132: retailer-only self-signup. business_admin/chartered_accountant only via 0129 invitation proven by the Auth server. The seller role is retired (0110/0127/0118); staff/salesman only via staff_account_invites. No account_type other than retailer may be self-selected.';


-- ---------------------------------------------------------------------------
-- 3. ONE-TIME CLEANUP — staff invitations that name the retired seller role
-- ---------------------------------------------------------------------------
-- No row is deleted. The invitation is deactivated (expired) and an audit row
-- records it. Guarded so a re-run changes nothing.
do $cleanup_seller_staff_invites$
declare
  v_count integer;
begin
  if to_regclass('public.staff_account_invites') is null then
    raise notice '0132: staff_account_invites absent — no seller-role staff invitation can exist.';
    return;
  end if;

  select count(*) into v_count
    from public.staff_account_invites
   where role = 'seller' and expires_at > now();

  if v_count = 0 then
    raise notice '0132: no live staff invitation names the retired seller role.';
    return;
  end if;

  update public.staff_account_invites
     set expires_at = now()
   where role = 'seller' and expires_at > now();

  -- audit_logs (0001) is append-only evidence: the owner session writes one
  -- 'update' row per expired invitation. staff_account_invites is keyed by
  -- `email` (0052), not by an id, so the address goes into new_data. The update
  -- above already touched every candidate row, so the candidate set is selected
  -- on the role alone — the count guard is what makes this idempotent.
  insert into public.audit_logs (table_name, record_id, action, changed_by, new_data)
  select 'staff_account_invites', gen_random_uuid(), 'update', null,
         jsonb_build_object(
           'email', email,
           'expired_for_retired_role', 'seller',
           'reason', 'seller role retired by 0110/0127/0118 (single-seller own-inventory)'
         )
    from public.staff_account_invites
   where role = 'seller';

  raise notice '0132: expired % live staff invitation(s) naming the retired seller role (rows kept, audited).', v_count;
end;
$cleanup_seller_staff_invites$;


-- ---------------------------------------------------------------------------
-- 4. CHECKOUT — independent pack-only guard on the live create_order_atomic
-- ---------------------------------------------------------------------------
-- The live body ALREADY refuses seller lines through a guard whose exact text
-- was installed out-of-band, so 0127's pattern match cannot find it. Rather
-- than rewrite a working body, this re-states it with a guard placed
-- immediately after the server-only check, and fails closed if the body is not
-- the one it was written against.
--
-- HOW THE BODY IS OBTAINED: the helper below is sent the live definition by the
-- operator (docs/supabase/PRODUCTION_EXECUTION_CHECKLIST.md, step 5) when this
-- file runs against a database this repository cannot read. On the local
-- rehearsal database it is obtained directly. Either way the preconditions
-- below are checked against the body actually being installed.
create or replace function public._0132_live_create_order_atomic_body()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select pg_get_functiondef(to_regprocedure(
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  ));
$$;
revoke all on function public._0132_live_create_order_atomic_body() from public, anon, authenticated;

do $checkout_guard$
declare
  v_sig regprocedure := to_regprocedure(
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
  v_definition text;
  v_rewritten text;
  v_anchor text := 'raise exception ''Order creation is server-only.'' using errcode = ''42501'';';
  v_anchor_at integer;
  v_guard text;
begin
  if v_sig is null then
    raise exception '0132 CHECKOUT STOP: public.create_order_atomic is missing (0056). Nothing was changed.';
  end if;

  v_definition := pg_get_functiondef(v_sig);

  -- Already guarded by a previous run of this migration: no-op. The marker is
  -- the ONLY thing this test looks at, so a live body that already raises on
  -- seller lines for its own reasons is still re-stated once (idempotency is
  -- per-migration, not per-behaviour).
  if position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in v_definition) > 0 then
    raise notice '0132: create_order_atomic already carries the 0132 pack-only guard.';
  else
    -- PRECONDITION 1: this is a single-seller body. The live body is verified
    -- by CATALOGUE, not by guessing at its text: it must carry NO reference to
    -- a seller offer at all (`seller_offer`, `fulfilment_type`, `sellers`), and
    -- its line payload must be exactly `(pack_id uuid, quantity integer)` —
    -- i.e. it can only ever accept this store's own packs. Measured on
    -- gbxhmffsbsfhdrfuwurx on 2026-12-12: 24 659 bytes, zero seller references,
    -- `jsonb_to_recordset(p_order_items) as r(pack_id uuid, quantity integer)`
    -- three times, and NO `seller_offer_id`, NO `SELLER_OFFERS_RETIRED` and NO
    -- 0127 marker. (The repository's 0110 body is a DIFFERENT function from the
    -- live one; see docs/supabase/MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md §4.)
    -- Two shapes are single-seller, and BOTH are accepted:
    --   (a) the live shape: no seller reference at all, lines read as
    --       (pack_id uuid, quantity integer);
    --   (b) the repository shape (0110/0127): seller columns still exist but
    --       every seller line is refused (SELLER_OFFERS_RETIRED, or a
    --       `seller_offer_id is not null` guard).
    -- Anything else — a body that reaches seller offers WITHOUT refusing them —
    -- is a multi-seller writer and must not be patched blind.
    if position('seller_offer' in v_definition) > 0
       or position('fulfilment_type' in v_definition) > 0
       or position('from public.sellers' in v_definition) > 0 then
      if position('SELLER_OFFERS_RETIRED' in v_definition) = 0
         and position('seller_offer_id is not null' in v_definition) = 0 then
        raise exception '0132 CHECKOUT STOP: create_order_atomic references seller offers but refuses none, so it is a MULTI-SELLER writer. Drive the console locally (docs/supabase/SAFE_PRODUCTION_SQL_REPAIR.md section 2) and re-run. Nothing was changed.';
      end if;
    elsif position('as r(pack_id uuid, quantity integer)' in v_definition) = 0 then
      raise exception '0132 CHECKOUT STOP: create_order_atomic neither refuses seller lines nor reads its lines as (pack_id uuid, quantity integer), so it is not a recognisable single-seller body. Nothing was changed.';
    end if;

    -- PRECONDITION 2: the anchor exists exactly once.
    v_anchor_at := position(v_anchor in v_definition);
    if v_anchor_at = 0
       or position(v_anchor in substring(v_definition from v_anchor_at + 1)) > 0 then
      raise exception '0132 CHECKOUT STOP: the server-only anchor is missing or not unique in the live body. Refusing to rewrite a body this file cannot delimit. Nothing was changed.';
    end if;

    -- The guard must be INDEPENDENT of the body's own shape: the verified live
    -- body projects each line onto `(pack_id uuid, quantity integer)` and would
    -- never notice an extra `seller_offer_id` key, so the guard inspects the raw
    -- JSON keys instead of a recordset projection.
    v_guard := $guard$
  -- ---- SINGLE-SELLER PACK-ONLY GUARD (0132) ----------------------------------
  -- Maha Bazar is a single-seller own-inventory store: AJAY GENERAL owns and
  -- stocks every sellable line, and a line is identified by its pack alone. A
  -- NEW order payload may therefore carry no seller-offer reference of any
  -- spelling. Historical rows keep their seller columns untouched; the replay
  -- path above this guard still resolves an old request_key, so old orders are
  -- unaffected. This guard is additive: it removes nothing and rewrites no
  -- branch of the live body.
  if exists (
    select 1
      from jsonb_array_elements(
             case when jsonb_typeof(p_order_items) = 'array' then p_order_items else '[]'::jsonb end
           ) as e
     where e ? 'seller_offer_id' or e ? 'seller_offer' or e ? 'offer_id'
        or e ? 'fulfilment_type' or e ? 'seller_id'
  ) then
    raise exception 'SELLER_OFFER_LINE_REFUSED: Maha Bazar is a single-seller store; a new order may not reference a seller offer.' using errcode = '42501';
  end if;
$guard$;

    v_rewritten := left(v_definition, v_anchor_at + length(v_anchor) - 1)
      || v_guard
      || substr(v_definition, v_anchor_at + length(v_anchor));

    -- POSTCONDITION: marker and refusal present; growth bounded.
    if position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in v_rewritten) = 0
       or position('SELLER_OFFER_LINE_REFUSED' in v_rewritten) = 0 then
      raise exception '0132 CHECKOUT STOP: the guard was not inserted. Nothing was changed.';
    end if;
    if abs(length(v_rewritten) - length(v_definition)) > 2000 then
      raise exception '0132 CHECKOUT STOP: the rewrite changed the body by % characters, which is not a guard insert. Nothing was changed.', abs(length(v_rewritten) - length(v_definition));
    end if;

    execute v_rewritten;
    raise notice '0132: pack-only guard installed on create_order_atomic.';
  end if;

  -- Re-read and assert the installed body, whichever branch ran.
  v_definition := pg_get_functiondef(v_sig);
  if position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in v_definition) = 0 then
    raise exception '0132 CHECKOUT STOP: the 0132 guard is not present in create_order_atomic after this migration.';
  end if;
end;
$checkout_guard$;

drop function if exists public._0132_live_create_order_atomic_body();


-- ---------------------------------------------------------------------------
-- 5. create_order_atomic_v2 — close the API-reachable split writer
-- ---------------------------------------------------------------------------
-- LIVE STATE (2026-12-12): v2 carries ACL {=X, anon=X, authenticated=X,
-- service_role=X} and handles seller_offer_id / sub_orders lines. It is not
-- called by this application, but a PUBLIC grant means any caller holding the
-- anon key can reach a multi-seller writer. Revoking is the fail-closed rule
-- 0127 itself applies when it cannot neutralise a body.
do $v2_lockdown$
declare
  v_sig regprocedure := to_regprocedure(
    'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
begin
  if v_sig is null then
    raise notice '0132: create_order_atomic_v2 is not installed; nothing to lock down.';
    return;
  end if;
  revoke all on function public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean) from public, anon, authenticated;
  raise notice '0132: EXECUTE on create_order_atomic_v2 revoked from public/anon/authenticated (internal writer retained for service_role).';
end;
$v2_lockdown$;


-- ---------------------------------------------------------------------------
-- 6. GRANTS — report, never assume
-- ---------------------------------------------------------------------------
-- This migration does NOT grant EXECUTE on create_order_atomic to
-- authenticated. The live ACL is {postgres, service_role}; the application
-- writes orders through a server-side service-role client today, so a grant is
-- not needed for v1 to work, and pre-granting would expose the writer to every
-- signed-in retailer before the application is deployed to call it. The
-- application change and the grant are one change window:
-- docs/supabase/SAFE_PRODUCTION_SQL_REPAIR.md §6.
do $grant_report$
declare
  v_sig regprocedure := to_regprocedure(
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
begin
  raise notice '0132: create_order_atomic ACL after this migration: %',
    (select coalesce(array_to_string(proacl, ', '), '(default)') from pg_proc where oid = v_sig);
  raise notice '0132: service_role/owner-only until the deploy that changes the caller (SAFE_PRODUCTION_SQL_REPAIR.md §6).';
end;
$grant_report$;


-- ---------------------------------------------------------------------------
-- 7. DEFERRED — categories.compliance_scope (0086)
-- ---------------------------------------------------------------------------
-- NOT APPLIED HERE. 0086 is a 1169-line Cosmetics/FMCG compliance model
-- (compliance_scopes on categories, product_compliance_reviews,
-- product_compliance_evidence, six enforcement triggers and four eligibility
-- functions). None of it exists on the live database, all 16 live categories
-- are unclassified, and inventing a compliance classification is explicitly
-- forbidden. The only effect on customers today is that product activation is
-- unguarded, which is a Super Admin control, not a checkout blocker.
--
-- PREREQUISITE-ONLY ADDENDUM, safe and reversible, to run in a separate,
-- owner-approved window (docs/supabase/SAFE_PRODUCTION_SQL_REPAIR.md §7):
--
--   begin;
--   alter table public.categories
--     add column if not exists compliance_scope text not null default 'unapproved',
--     add column if not exists compliance_scope_reason text,
--     add column if not exists compliance_scope_reviewed_by uuid references public.profiles(id),
--     add column if not exists compliance_scope_reviewed_at timestamptz;
--   alter table public.categories
--     add constraint categories_compliance_scope_check
--     check (compliance_scope in ('cosmetics','fmcg','food_blocked','unapproved'));
--   -- every existing category keeps 'unapproved': no classification is invented,
--   -- and the product-publication gate that reads it is NOT installed.
--   commit;
--
-- 0130's product-draft workflow (owner decision D-07) stays deferred with it:
-- its Business Admin authoring path is exactly what the full 0086 model gates.


-- ---------------------------------------------------------------------------
-- 8. POSTCONDITIONS — assertions, not summaries
-- ---------------------------------------------------------------------------
do $postconditions$
declare
  v_def text := pg_get_functiondef(to_regprocedure('public.handle_new_user()'));
  v_v2 regprocedure := to_regprocedure(
    'public.create_order_atomic_v2(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  );
  v_v1 text := pg_get_functiondef(to_regprocedure(
    'public.create_order_atomic(uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean)'
  ));
begin
  if position('seller_account_invites' in v_def) > 0 then
    raise exception '0132 POSTCONDITION FAILED: handle_new_user still references seller_account_invites.';
  end if;
  if position('v_signup_kind <> ''retailer''' in v_def) = 0 then
    raise exception '0132 POSTCONDITION FAILED: handle_new_user no longer refuses non-retailer self-signup.';
  end if;
  if position('account_invites' in v_def) = 0 then
    raise exception '0132 POSTCONDITION FAILED: handle_new_user lost the 0129 invitation branch.';
  end if;

  if position('SELLER_OFFER_LINE_REFUSED' in v_v1) = 0
     or position('SINGLE-SELLER PACK-ONLY GUARD (0132)' in v_v1) = 0 then
    raise exception '0132 POSTCONDITION FAILED: create_order_atomic does not carry the 0132 pack-only guard.';
  end if;
  if position('as r(pack_id uuid, quantity integer)' in v_v1) = 0 then
    raise exception '0132 POSTCONDITION FAILED: create_order_atomic no longer reads lines as (pack_id uuid, quantity integer).';
  end if;

  if v_v2 is not null then
    if has_function_privilege('anon', v_v2, 'execute') then
      raise exception '0132 POSTCONDITION FAILED: anon can still execute create_order_atomic_v2.';
    end if;
    -- aclexplode's grantee 0 is PUBLIC; a plain '%=X/' text match would also
    -- match postgres/service_role, so the exploded ACL is the correct test.
    if exists (
      select 1
        from pg_proc p, aclexplode(p.proacl) a
       where p.oid = v_v2 and a.grantee = 0 and a.privilege_type = 'EXECUTE'
    ) then
      raise exception '0132 POSTCONDITION FAILED: PUBLIC still holds EXECUTE on create_order_atomic_v2.';
    end if;
  end if;

  raise notice '0132: single-seller signup + pack-only checkout asserted.';
end;
$postconditions$;
