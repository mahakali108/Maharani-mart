-- =============================================================================
-- 0009 — Pricing: schemes, price lists, category tier prices
-- =============================================================================
-- Column-for-column compatible with the Supabase tables of the same name so the
-- copy is a copy and reconciliation is row-for-row.
--
-- SCOPE / OWNER RULES
--   * Prices are configuration, not tax policy. Nothing here computes or invents a
--     GST rate, and `gst_percent` stays on `business.products` as recorded data.
--   * A price list is scoped (base / area / retailer / scheme / festival) exactly
--     as the source enum says. The Neon table does not add a new scope.
--
-- WHY THE CONSTRAINTS ARE NARROWER THAN THE SOURCE
--   The source relies on RLS + RPCs to keep prices sane. Neon has no RLS (no
--   browser connection), so the equivalent brake is a CHECK: a negative price, a
--   tier price outside the retailer-category enum, or a scheme that ends before it
--   starts cannot be stored at all.
-- =============================================================================

begin;

do $$ begin
  create type business.price_scope as enum ('base', 'area', 'retailer', 'scheme', 'festival');
exception when duplicate_object then null; end $$;

do $$ begin
  create type business.transfer_status as enum ('pending', 'completed', 'cancelled');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Promotions / festival windows
-- ---------------------------------------------------------------------------
create table if not exists business.schemes (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  is_festival boolean not null default false,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  is_active   boolean not null default true,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  constraint schemes_window_ordered check (ends_at > starts_at),
  constraint schemes_name_not_blank check (length(btrim(name)) > 0)
);

create index if not exists schemes_active_window_idx
  on business.schemes (starts_at, ends_at) where is_active;

-- ---------------------------------------------------------------------------
-- Price lists (explicit, dated price overrides per product and scope)
-- ---------------------------------------------------------------------------
create table if not exists business.price_lists (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references business.products (id) on delete cascade,
  scope       business.price_scope not null default 'base',
  area_id     uuid references business.areas (id) on delete cascade,
  retailer_id uuid references business.retailers (id) on delete cascade,
  scheme_id   uuid references business.schemes (id) on delete cascade,
  price       numeric not null,
  priority    integer not null default 0,
  valid_from  timestamptz not null default now(),
  valid_to    timestamptz,
  is_active   boolean not null default true,
  created_by  uuid,
  created_at  timestamptz not null default now(),
  constraint price_lists_price_non_negative check (price >= 0),
  constraint price_lists_validity_ordered check (valid_to is null or valid_to > valid_from)
);

create index if not exists price_lists_product_scope_idx
  on business.price_lists (product_id, scope, is_active);
create index if not exists price_lists_validity_idx
  on business.price_lists (valid_from, valid_to) where is_active;
-- One active override per (product, scope, target) so two rows cannot both claim
-- to be the price. NULLs in the target columns are normalised away by using
-- COALESCE against the all-zero UUID.
create unique index if not exists price_lists_active_scope_unique
  on business.price_lists (
    product_id,
    scope,
    coalesce(area_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(retailer_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(scheme_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  where is_active;

-- ---------------------------------------------------------------------------
-- Category tier prices per pack (general / silver / gold)
-- ---------------------------------------------------------------------------
create table if not exists business.product_tier_prices (
  id                uuid primary key default gen_random_uuid(),
  product_pack_id   uuid not null references business.product_packs (id) on delete cascade,
  retailer_category business.retailer_category not null default 'general',
  price_per_piece   numeric not null,
  is_active         boolean not null default true,
  created_by        uuid,
  updated_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint product_tier_prices_non_negative check (price_per_piece >= 0)
);

create unique index if not exists product_tier_prices_pack_category_unique
  on business.product_tier_prices (product_pack_id, retailer_category);
create index if not exists product_tier_prices_pack_active_idx
  on business.product_tier_prices (product_pack_id) where is_active;

drop trigger if exists product_tier_prices_touch_updated_at on business.product_tier_prices;
create trigger product_tier_prices_touch_updated_at
  before update on business.product_tier_prices
  for each row execute function business.touch_updated_at();

commit;
