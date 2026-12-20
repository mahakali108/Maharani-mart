-- =============================================================================
-- 0002 — Identity projection (Supabase Auth UUID → role + account status)
-- =============================================================================
-- WHAT THIS TABLE IS
--   The AUTHORITATIVE authorization source for Neon business operations. A
--   request's role is read from `identity.accounts.role` after the Supabase
--   access token has been verified server-side (`supabase.auth.getUser()`), and
--   never from a request body, cookie, query parameter or JWT claim.
--
-- WHAT THIS TABLE MUST NEVER CONTAIN
--   Password, password hash, salt, MFA secret, recovery token, refresh token,
--   provider access token or any other authentication secret. Authentication
--   stays in Supabase GoTrue. tests/neon-schema-db.test.ts fails if a column
--   name even looks like one of those.
--
-- THE SUPABASE UUID IS THE JOIN KEY
--   `user_id` is `auth.users.id` in Supabase. It is not a second user id and it
--   is not generated here; preserving it keeps every historical order, payment
--   and audit row attributable to the same human.
--
-- OWNER RULES ENCODED BELOW
--   * Exactly one Super Admin exists in practice (Ayush Kumar). The database
--     enforces "at most one ACTIVE super_admin" — a second one cannot be created
--     even by a mistaken script.
--   * `seller` (retired marketplace role) may only exist as `deactivated`, so a
--     historical row can be migrated without becoming usable.
--   * Business Admin and Chartered Accountant are operational roles with no
--     platform-ownership power; that restriction is enforced in
--     lib/auth/business-access.ts AND re-checked before any privileged write.
-- =============================================================================

begin;

create table if not exists identity.accounts (
  -- Supabase Auth `auth.users.id`. Never generated here.
  user_id           uuid primary key,
  email             text,
  phone             text,
  full_name         text not null default '',
  role              business.user_role not null default 'retailer',
  status            business.account_status not null default 'pending',
  -- Mirrors Supabase `profiles.is_active`; a deactivated profile is refused
  -- even if its role would otherwise be permitted.
  is_active         boolean not null default true,
  -- Set by the server after Supabase confirms the email address. Informational.
  email_verified_at timestamptz,
  -- Last time this projection was reconciled with Supabase Auth.
  last_verified_at  timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  -- A retired marketplace seller may be preserved but must be inert.
  constraint accounts_retired_seller_inactive
    check (role <> 'seller' or status = 'deactivated'),
  -- An active account is always an active profile.
  constraint accounts_active_requires_is_active
    check (status <> 'active' or is_active)
);

comment on table identity.accounts is
  'Authorization projection of a Supabase Auth user. Authentication secrets never live here.';
comment on column identity.accounts.user_id is
  'Supabase auth.users.id — the only identity anchor for business data.';

create unique index if not exists accounts_single_active_super_admin
  on identity.accounts (role)
  where role = 'super_admin' and status = 'active' and is_active;

create index if not exists accounts_role_status_idx
  on identity.accounts (role, status);

create index if not exists accounts_email_lower_idx
  on identity.accounts (lower(email))
  where email is not null;

drop trigger if exists accounts_touch_updated_at on identity.accounts;
create trigger accounts_touch_updated_at
  before update on identity.accounts
  for each row execute function business.touch_updated_at();

commit;
