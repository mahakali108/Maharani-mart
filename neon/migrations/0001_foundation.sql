-- =============================================================================
-- 0001 — Neon foundation: schemas, enums, migration ledger, shared triggers
-- =============================================================================
-- ARCHITECTURE
--   Supabase  → authentication + user identity ONLY.
--   Neon      → ALL business/application data (this database).
--
-- WHY SCHEMAS INSTEAD OF `public`
--   `public` is the prefix Supabase's PostgREST exposes and where the legacy
--   business tables live. Keeping the Neon implementation in `business` and
--   `identity` makes it impossible to point a Supabase client at a Neon table
--   by accident, makes `search_path` mistakes loud instead of silent, and lets
--   the migration utility copy `public.orders` → `business.orders` without a
--   name collision on the same connection.
--
--   `identity` does NOT mean "a second auth system". It holds the *authorization
--   projection* of a Supabase user (role, account status, display name) keyed by
--   the Supabase Auth UUID. No password, hash, token or provider secret may ever
--   be stored here; tests/neon-schema-db.test.ts asserts that column-by-column.
--
-- RE-RUN SAFETY
--   Every object is `if not exists` / `create or replace`, so replaying this file
--   is a no-op. The migration runner still records a checksum and refuses a
--   CHANGED already-applied file (see scripts/neon/schema.mjs).
-- =============================================================================

begin;

create schema if not exists business;
create schema if not exists identity;

-- The application connects as a role that owns nothing else in this database.
-- PUBLIC gets no privileges on the new schemas (Neon's `public` schema keeps its
-- own defaults; these two are ours).
revoke all on schema business from public;
revoke all on schema identity from public;

-- ---------------------------------------------------------------------------
-- Migration ledger — read by scripts/neon/schema.mjs and lib/db/health.ts
-- ---------------------------------------------------------------------------
create table if not exists business.schema_migrations (
  version       text primary key,
  name          text not null,
  checksum      text not null,
  applied_at    timestamptz not null default now(),
  execution_ms  integer
);

comment on table business.schema_migrations is
  'Ordered, checksummed record of applied Neon migrations. The runner refuses to re-apply a file whose checksum changed.';

-- ---------------------------------------------------------------------------
-- Enumerated domains — mirrored from the Supabase types so a migrated row keeps
-- its exact value. `seller` is retained in the enum ONLY because historical rows
-- and audit rows may carry it; identity.accounts refuses an ACTIVE seller (see
-- 0002), so the retired marketplace role cannot be used.
-- ---------------------------------------------------------------------------
do $$ begin
  create type business.user_role as enum (
    'super_admin', 'admin', 'staff', 'salesman', 'retailer', 'seller',
    'business_admin', 'chartered_accountant'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.account_status as enum ('pending', 'active', 'suspended', 'deactivated');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.retailer_status as enum ('pending_approval', 'active', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.retailer_category as enum ('general', 'silver', 'gold');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.order_status as enum (
    'pending', 'confirmed', 'processing', 'packed', 'dispatched', 'delivered', 'cancelled', 'returned'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.stock_movement_type as enum (
    'inward', 'outward', 'damage', 'return', 'transfer', 'adjustment', 'opening_stock',
    'grn_receipt', 'sale', 'sale_reservation', 'sale_release', 'expiry',
    'stock_adjustment', 'transfer_out', 'transfer_in', 'manual_correction'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.grn_status as enum ('draft', 'confirmed', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.supplier_status as enum ('pending', 'approved', 'rejected', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.invoice_status as enum ('draft', 'issued', 'void');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Shared trigger: maintain `updated_at` without trusting the caller.
-- ---------------------------------------------------------------------------
create or replace function business.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function business.touch_updated_at() is
  'Sets updated_at = now() on UPDATE. Used by every mutable business table so a client-supplied timestamp can never win.';

commit;
