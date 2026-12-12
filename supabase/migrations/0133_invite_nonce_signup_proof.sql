-- ============================================================================
-- 0133: INVITATION SIGNUP — NONCE-BOUND PROOF (replaces invited_at as the proof)
-- ============================================================================
-- TARGET PROJECT REF: gbxhmffsbsfhdrfuwurx (Supabase project `maharanimaa`,
--   PostgreSQL 17, ap-south-1). Maha Bazar by Maharani.
--
-- THE REPORTED DEFECT (Error D)
--   "The invitation was recorded but the Auth server did not issue a link
--    (Database error saving new user)", previously also SQLSTATE 42501 from
--   `account_invite_email_unverified`.
--
-- TWO INDEPENDENT CAUSES
--   CAUSE 1 — fixed by 0132.
--     The live handle_new_user() still reads public.seller_account_invites, a
--     table the live project does not have, so EVERY insert into auth.users
--     raised 42501 and GoTrue reported "Database error saving new user".
--
--   CAUSE 2 — fixed here.
--     0129/0132 accept an invitation only when the new auth row already has
--     `email_confirmed_at` or `invited_at`. Neither exists at INSERT time:
--       * supabase/auth internal/api/mail.go, InviteVerification branch:
--           user, terr = a.signupNewUser(tx, inviteUser)      -- the INSERT
--           ...
--           user.InvitedAt = &now
--           tx.UpdateOnly(user, "confirmation_token",
--                              "confirmation_sent_at", "invited_at")
--         → the AFTER INSERT trigger sees invited_at IS NULL, refuses, and the
--           whole Auth transaction (user row, identity, email) rolls back.
--       * a public /signup leaves email_confirmed_at NULL as well.
--     CONCLUSION: invited_at cannot be the proof of an invitation, and neither
--     can "the caller is the Auth server" — GoTrue is the caller for an admin
--     invite AND for a stranger's public signup of the same address. The only
--     discriminator that survives is a secret the stranger cannot obtain.
--     (This is exactly why 0126's seller branch was nonce-bound, and why 0129's
--     own comment claimed a property that does not hold.)
--
-- THE REPAIR — a high-entropy nonce, hashed at rest, in the invite metadata
--   1. `account_invites` gains `invite_nonce_hash` (sha256 hex) and
--      `auth_user_id`. The nonce itself is NEVER stored: only its hash. It is
--      generated in the trusted server action (crypto.randomBytes(32)) and
--      passed to the Auth Admin API as `user_metadata.account_invite_nonce`
--      (see lib/accounts/actions.ts).
--   2. `handle_new_user()` accepts the invitation branch only when the hash of
--      the supplied nonce equals the stored hash for that address, and clears
--      the hash in the same statement that consumes the row. Possession of the
--      nonce requires the service-role caller that both reserved the invite and
--      asked the Auth server for the link — a stranger's public signup has no
--      nonce, so it is refused with the same 42501 as before.
--   3. `email_confirmed_at` / `invited_at` remain accepted as a PROOF OF
--      VERIFICATION (they are only set by the Auth server), so a link-click
--      replay and the direct admin path keep working.
--   4. An invitation with NO nonce hash ("legacy": reserved before 0133, or by
--      the four-argument RPC) is accepted ONLY under the original 0129 rule —
--      the new auth row is already `email_confirmed_at`-confirmed or already
--      `invited_at`-invited. That keeps the direct-creation path
--      (`createUser({ email_confirm: true })`) working and is FAIL-CLOSED for
--      every other case: a nonce-less invitation cannot be consumed by a fresh
--      insert. It is audited distinctly (`ACCOUNT_INVITE_CONSUMED_LEGACY`) and
--      the owner's remedy is to revoke and re-invite (section 5).
--   5. Phone rules per role (a real bug this suite found): retailers/staff must
--      supply a phone, but the separated business/CA accounts are created
--      WITHOUT a usable phone number (direct creation writes an internal
--      placeholder; an invitation has no phone field at all). A CA invitation
--      today therefore raises `phone_already_registered`, because several
--      privileged profiles share the empty phone ''. The trigger now derives a
--      deterministic, per-role placeholder for any non-retailer/non-staff row
--      (`__privileged_<role>_<id>__`), which cannot collide with a real Indian
--      mobile number and keeps `profiles.phone` UNIQUE NOT NULL intact.
--
-- WHAT THIS MIGRATION DOES NOT DO
--   * It does not weaken email verification: GoTrue still refuses password
--     login for an unconfirmed address (`email_not_confirmed`), and the
--     invitation email still must be clicked.
--   * It does not let an API role (anon/authenticated) mint a privileged
--     profile: every path requires the nonce, or a confirmed/invited row plus a
--     trusted caller.
--   * It creates no account, sends no email, revokes/deletes no invitation and
--     reads no secret.
--
-- SAFETY
--   * Additive columns (nullable) + one function body. No data is deleted.
--   * Idempotent: `add column if not exists`, CREATE OR REPLACE, marker check.
--   * Rollback: supabase/rollbacks/0133_invite_nonce_signup_proof.down.sql
--     restores the 0129/0132 proof test; the two columns are left in place
--     (dropping them would destroy evidence about which invites were nonce-bound).
--
-- APPLY ORDER: after 0132.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT — fail closed, naming the missing prerequisite
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regprocedure('public.handle_new_user()') is null then
    raise exception '0133 PREREQUISITE FAILED: public.handle_new_user() is missing (0002). Nothing was changed.';
  end if;
  if to_regclass('public.account_invites') is null then
    raise exception '0133 PREREQUISITE FAILED: public.account_invites (0129) is missing; apply 0129 and 0132 first. Nothing was changed.';
  end if;
  if to_regclass('public.super_admin_audit_logs') is null then
    raise exception '0133 PREREQUISITE FAILED: public.super_admin_audit_logs (0020) is missing. Nothing was changed.';
  end if;
  if position('seller_account_invites' in pg_get_functiondef(to_regprocedure('public.handle_new_user()'))) > 0 then
    raise exception '0133 PREREQUISITE FAILED: handle_new_user() still references public.seller_account_invites; apply 0132 first. Nothing was changed.';
  end if;
end;
$preflight$;


-- ---------------------------------------------------------------------------
-- 1. THE INVITATION CARRIES A HASHED NONCE
-- ---------------------------------------------------------------------------
alter table public.account_invites
  add column if not exists invite_nonce_hash text,
  add column if not exists auth_user_id uuid references auth.users(id) on delete set null;

comment on column public.account_invites.invite_nonce_hash is
  '0133: sha256 hex of the one-time nonce handed to the Auth Admin API as user_metadata.account_invite_nonce. The nonce itself is never stored. NULL on invitations reserved before 0133 (legacy path).';
comment on column public.account_invites.auth_user_id is
  '0133: the auth user the invitation created, recorded at consumption time for traceability (consumed_by already holds the profile id).';

create index if not exists idx_account_invites_nonce_hash
  on public.account_invites (invite_nonce_hash)
  where invite_nonce_hash is not null;

-- The hash is derived server-side; the table only stores/clears it.
create or replace function public.account_invite_nonce_hash(p_nonce text)
returns text
language sql
immutable
set search_path = pg_catalog, public, pg_temp
as $$
  select encode(sha256(convert_to(coalesce(p_nonce, ''), 'UTF8')), 'hex')
$$;

revoke all on function public.account_invite_nonce_hash(text) from public, anon, authenticated;


-- ---------------------------------------------------------------------------
-- 2. handle_new_user() — nonce-bound invitation, per-role phone, audited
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
  v_caller name := current_user;
  v_nonce text := nullif(btrim(coalesce(new.raw_user_meta_data->>'account_invite_nonce', '')), '');
  v_consumed_invite_id uuid;
  v_audit_action text := 'ACCOUNT_INVITE_CONSUMED_BY_AUTH';
  v_phone text;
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
      if v_invite.invite_nonce_hash is not null then
        -- 1a) NORMAL PATH (0133 onward). The caller must present the nonce
        -- whose sha256 is stored on the invitation. Email reservation alone is
        -- never proof: a public signup can submit somebody else's address.
        if v_nonce is null
           or public.account_invite_nonce_hash(v_nonce) is distinct from v_invite.invite_nonce_hash then
          raise exception 'account_invite_email_unverified' using errcode = '42501';
        end if;

        update public.account_invites
           set consumed_at = now(),
               consumed_by = new.id,
               auth_user_id = new.id,
               invite_nonce_hash = null
         where id = v_invite.id and consumed_at is null and revoked_at is null;

        if not found then
          raise exception 'account_invite_inactive' using errcode = '42501';
        end if;
      else
        -- 1b) LEGACY PATH — the invitation carries no nonce (it was reserved
        -- before 0133, or through the four-argument RPC). No relaxation is
        -- granted here: the original 0129 rule stands, so the row must ALREADY
        -- be confirmed or invited by the Auth server. That is satisfied by
        -- direct creation (`createUser({ email_confirm: true })`) and by a
        -- replay for an existing row, and it is deliberately NOT satisfied by
        -- a fresh invite insert (which would hand a privileged role to whoever
        -- typed the address into /signup) — the owner revokes and re-invites.
        if new.email_confirmed_at is null and new.invited_at is null then
          raise exception 'account_invite_email_unverified' using errcode = '42501';
        end if;

        update public.account_invites
           set consumed_at = now(), consumed_by = new.id, auth_user_id = new.id
         where id = v_invite.id and consumed_at is null and revoked_at is null;

        if not found then
          raise exception 'account_invite_inactive' using errcode = '42501';
        end if;

        v_audit_action := 'ACCOUNT_INVITE_CONSUMED_LEGACY';
      end if;

      v_role := v_invite.role;

      -- Audited AFTER the profile exists (super_admin_audit_logs.actor_id is a
      -- FK to profiles); see the end of this function.
      v_consumed_invite_id := v_invite.id;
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

      -- 3) Existing staff/salesman invitation path (0127 behaviour, unchanged).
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

  -- Phone: only retailers and staff hold a real number. The separated
  -- business/CA accounts are created without one (direct creation writes an
  -- internal placeholder; an invitation carries no phone at all), and several
  -- such rows would otherwise share '' and collide with each other. Each gets a
  -- deterministic per-role, per-id placeholder that no Indian mobile input can
  -- match — profiles.phone stays UNIQUE NOT NULL.
  v_phone := btrim(coalesce(new.raw_user_meta_data->>'phone', ''));
  if v_role not in ('retailer', 'staff', 'salesman') then
    v_phone := coalesce(
      nullif(v_phone, ''),
      '__privileged_' || v_role::text || '_' || new.id::text || '__'
    );
  end if;

  begin
    insert into public.profiles (id, role, full_name, phone)
    values (
      new.id, v_role,
      btrim(coalesce(new.raw_user_meta_data->>'full_name', '')),
      v_phone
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

  -- Durable, append-only evidence outside the invitation row. No password,
  -- token, link or nonce is recorded — only ids, the address and the role.
  if v_consumed_invite_id is not null then
    insert into public.super_admin_audit_logs (actor_id, target_id, action, after_data, reason)
    values (
      new.id,
      new.id,
      v_audit_action,
      jsonb_build_object(
        'invite_id', v_consumed_invite_id,
        'email', lower(btrim(new.email)),
        'role', v_role::text,
        'auth_caller', v_caller
      ),
      'Invitation consumed by the Auth server signup trigger; the invited role was assigned.'
    );
  end if;

  return new;
end;
$$;

comment on function public.handle_new_user() is
  'Signup trigger (0127 retailer-only + 0129 invitation lifecycle + 0133 nonce-bound proof). 0133:invite-nonce-proof. An invitation is consumed only when the signup presents the one-time nonce whose sha256 is stored on the invite; a nonce-less (legacy) invitation still requires an already-confirmed or already-invited auth row. invited_at is written by a LATER update in the Auth server and is never proof on its own. Roles are never read from client user_metadata.';

revoke all on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;


-- ---------------------------------------------------------------------------
-- 2b. INVITATION RPC — an overload that records the nonce hash
-- ---------------------------------------------------------------------------
-- The existing four-argument signature is PRESERVED exactly (same name, same
-- argument types, same Super Admin checks), because callers, tests and the
-- rollback plan reference it by identity. A five-argument overload is added and
-- the four-argument form delegates to it with a NULL hash, which is what makes
-- an invitation "legacy" for handle_new_user().
--
-- No default is given to p_nonce_hash: a default would make a 4-argument call
-- ambiguous between the two overloads.
create or replace function public.account_invite_reserve(
  p_email text,
  p_role public.user_role,
  p_expires_hours integer,
  p_label text,
  p_nonce_hash text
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
  v_hash text := nullif(btrim(coalesce(p_nonce_hash, '')), '');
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

  -- A nonce hash, when supplied, must be a lowercase sha256 hex digest: the
  -- caller must hand over a hash it computed, never a raw secret for storage.
  if v_hash is not null and v_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'ACCOUNT_INVITE_NONCE_INVALID: the nonce hash must be a lowercase sha256 hex digest.' using errcode = '22023';
  end if;

  select p.id into v_existing_profile
    from public.profiles p
    join auth.users u on u.id = p.id
   where lower(btrim(u.email)) = v_email
   limit 1;

  if v_existing_profile is not null then
    raise exception 'ACCOUNT_INVITE_ALREADY_REGISTERED: this email already has an account. Change its role from Control Center instead.'
      using errcode = '23505';
  end if;

  if exists (
    select 1 from public.account_invites i
     where i.email = v_email and i.consumed_at is null and i.revoked_at is null
  ) then
    raise exception 'ACCOUNT_INVITE_DUPLICATE: a live invitation already exists for this email. Revoke it first if you meant to replace it.'
      using errcode = '23505';
  end if;

  insert into public.account_invites (email, role, label, created_by, expires_at, invite_nonce_hash)
  values (v_email, p_role, nullif(btrim(coalesce(p_label, '')), ''), auth.uid(),
          now() + make_interval(hours => p_expires_hours), v_hash)
  returning id into v_id;

  insert into public.super_admin_audit_logs (actor_id, target_id, action, after_data, reason)
  values (
    auth.uid(),
    null,
    'ACCOUNT_INVITE_CREATED',
    jsonb_build_object('invite_id', v_id, 'email', v_email, 'role', p_role::text,
                       'expires_hours', p_expires_hours, 'nonce_bound', v_hash is not null),
    'Super Admin invitation for a separated business/CA account'
  );

  return v_id;
end;
$$;

revoke all on function public.account_invite_reserve(text, public.user_role, integer, text, text)
  from public, anon, authenticated;

-- Both entry points keep the guard IN THEIR OWN BODY, not only in the helper:
-- the public surface must be self-defending (a SECURITY DEFINER function that
-- merely delegates is one edit away from an unguarded endpoint, and the
-- repository's definer-hygiene invariant checks every function body).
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
begin
  if auth.role() is distinct from 'authenticated' or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin authorization required.' using errcode = '42501';
  end if;
  return public.account_invite_reserve(p_email, p_role, p_expires_hours, p_label, null);
end;
$$;

create or replace function public.create_account_invite(
  p_email text,
  p_role public.user_role,
  p_expires_hours integer,
  p_label text,
  p_nonce_hash text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() is distinct from 'authenticated' or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin authorization required.' using errcode = '42501';
  end if;
  return public.account_invite_reserve(p_email, p_role, p_expires_hours, p_label, p_nonce_hash);
end;
$$;

-- The delegation must not widen the API surface: SECURITY DEFINER bodies run
-- as the owner, so only these two entry points are grantable, and both keep the
-- 0129 grants.
revoke all on function public.create_account_invite(text, public.user_role, integer, text) from public, anon;
revoke all on function public.create_account_invite(text, public.user_role, integer, text, text) from public, anon;
grant execute on function public.create_account_invite(text, public.user_role, integer, text) to authenticated;
grant execute on function public.create_account_invite(text, public.user_role, integer, text, text) to authenticated;


-- ---------------------------------------------------------------------------
-- 3. POSTCONDITIONS
-- ---------------------------------------------------------------------------
do $postconditions$
declare
  v_def text := pg_get_functiondef(to_regprocedure('public.handle_new_user()'));
begin
  if position('0133:invite-nonce-proof' in coalesce(obj_description(to_regprocedure('public.handle_new_user()'), 'pg_proc'), '')) = 0 then
    raise exception '0133 POSTCONDITION FAILED: the function comment marker is missing.';
  end if;
  if position('account_invite_nonce_hash' in v_def) = 0 then
    raise exception '0133 POSTCONDITION FAILED: handle_new_user does not check the invitation nonce.';
  end if;
  if position('account_invite_email_unverified' in v_def) = 0 then
    raise exception '0133 POSTCONDITION FAILED: the unverified-signup refusal is gone.';
  end if;
  if position('account_invites' in v_def) = 0 then
    raise exception '0133 POSTCONDITION FAILED: handle_new_user lost the 0129 invitation branch.';
  end if;
  if position('seller_account_invites' in v_def) > 0 then
    raise exception '0133 POSTCONDITION FAILED: handle_new_user regained the seller-invite read.';
  end if;
  if position('v_signup_kind <> ''retailer''' in v_def) = 0 then
    raise exception '0133 POSTCONDITION FAILED: handle_new_user no longer refuses non-retailer self-signup.';
  end if;
  if has_function_privilege('anon', to_regprocedure('public.handle_new_user()'), 'execute')
     or has_function_privilege('authenticated', to_regprocedure('public.handle_new_user()'), 'execute') then
    raise exception '0133 POSTCONDITION FAILED: an API role can execute handle_new_user().';
  end if;
  if has_function_privilege('anon', to_regprocedure('public.account_invite_nonce_hash(text)'), 'execute')
     or has_function_privilege('authenticated', to_regprocedure('public.account_invite_nonce_hash(text)'), 'execute') then
    raise exception '0133 POSTCONDITION FAILED: an API role can compute invitation nonce hashes.';
  end if;

  if to_regprocedure('public.create_account_invite(text, public.user_role, integer, text, text)') is null then
    raise exception '0133 POSTCONDITION FAILED: the five-argument create_account_invite overload is missing.';
  end if;
  if to_regprocedure('public.create_account_invite(text, public.user_role, integer, text)') is null then
    raise exception '0133 POSTCONDITION FAILED: the original four-argument create_account_invite disappeared.';
  end if;
  if has_function_privilege('anon', to_regprocedure('public.create_account_invite(text, public.user_role, integer, text, text)'), 'execute') then
    raise exception '0133 POSTCONDITION FAILED: anon can execute the nonce-aware invitation RPC.';
  end if;
  if has_function_privilege('authenticated', to_regprocedure('public.account_invite_reserve(text, public.user_role, integer, text, text)'), 'execute') then
    raise exception '0133 POSTCONDITION FAILED: the internal reserve helper is executable by authenticated.';
  end if;

  raise notice '0133: invitation signup is nonce-bound; invited_at is no longer the proof.';
end;
$postconditions$;


-- ---------------------------------------------------------------------------
-- 4. NOTE FOR THE NEXT MIGRATION (not executed here)
-- ---------------------------------------------------------------------------
-- Once the server action that reserves invitations also stores the nonce hash
-- (lib/accounts/actions.ts), the legacy branch 1b should be closed by:
--
--   update public.account_invites
--      set invite_nonce_hash = public.account_invite_nonce_hash(gen_random_uuid()::text)
--    where invite_nonce_hash is null and consumed_at is null and revoked_at is null;
--
-- (setting a throwaway hash makes the row unusable until it is re-invited,
-- which is the correct outcome for an invitation that cannot prove itself).
-- That statement is deliberately NOT part of 0133: it would invalidate live
-- invitations the owner may still be holding.
