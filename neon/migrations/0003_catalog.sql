-- =============================================================================
-- 0003 — Catalogue, taxonomy and geography
-- =============================================================================
-- Column-for-column compatible with the Supabase tables of the same name, so
-- the data migration is a copy rather than a transformation, ids are preserved,
-- and reconciliation can compare row-by-row. Any ADDED or DIVERGENT column is
-- called out with a `-- NEON:` comment.
--
-- BUSINESS SCOPE (owner-confirmed, do not widen):
--   * single seller: AJAY GENERAL, own inventory, no marketplace, no seller
--     offers, no supplier listing;
--   * cosmetics + non-food FMCG only. `categories.compliance_scope` and
--     `products.regulatory_classification` are copied verbatim and default to
--     the fail-closed values ('unapproved' / 'unclassified'), so a migrated
--     product cannot become sellable by being copied.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Geography: areas (service districts) and warehouses (stock locations)
-- ---------------------------------------------------------------------------
create table if not exists business.areas (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  district    text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create unique index if not exists areas_name_unique on business.areas (name);
create index if not exists areas_district_idx on business.areas (district) where district is not null;

create table if not exists business.warehouses (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  area_id     uuid references business.areas (id) on delete restrict,
  address     text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create index if not exists warehouses_area_idx on business.warehouses (area_id);
create index if not exists warehouses_active_idx on business.warehouses (is_active) where is_active;

-- ---------------------------------------------------------------------------
-- Brands
-- ---------------------------------------------------------------------------
create table if not exists business.brands (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  logo_url          text,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  description       text,
  cover_url         text,
  is_featured       boolean not null default false,
  display_order     integer not null default 0,
  promo_headline    text,
  promo_body        text,
  promo_cta_label   text,
  promo_link_url    text,
  updated_at        timestamptz not null default now()
);

create unique index if not exists brands_name_unique on business.brands (lower(name));
create index if not exists brands_active_idx on business.brands (is_active, display_order);

drop trigger if exists brands_touch_updated_at on business.brands;
create trigger brands_touch_updated_at
  before update on business.brands
  for each row execute function business.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Categories (self-referencing tree; `compliance_scope` is the sellability gate)
-- ---------------------------------------------------------------------------
create table if not exists business.categories (
  id                        uuid primary key default gen_random_uuid(),
  name                      text not null,
  parent_id                 uuid references business.categories (id) on delete set null,
  image_url                 text,
  sort_order                integer not null default 0,
  is_active                 boolean not null default true,
  created_at                timestamptz not null default now(),
  compliance_scope          text not null default 'unapproved',
  compliance_scope_reason   text,
  compliance_scope_reviewed_by uuid,
  compliance_scope_reviewed_at timestamptz,
  -- NEON: fail-closed vocabulary check. A typo can never widen what is sellable.
  constraint categories_compliance_scope_known
    check (compliance_scope in ('unapproved', 'approved', 'blocked'))
);

create index if not exists categories_parent_idx on business.categories (parent_id);
create index if not exists categories_active_idx on business.categories (is_active, sort_order);
create unique index if not exists categories_sibling_name_unique
  on business.categories (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- ---------------------------------------------------------------------------
-- Products and packs
-- ---------------------------------------------------------------------------
create table if not exists business.products (
  id                                    uuid primary key default gen_random_uuid(),
  sku_code                              text,
  name                                  text not null,
  brand_id                              uuid references business.brands (id) on delete set null,
  category_id                           uuid references business.categories (id) on delete set null,
  unit                                  text not null,
  units_per_case                        integer not null default 1,
  base_price                            numeric not null,
  cost_price                            numeric,
  gst_percent                           numeric not null default 0,
  hsn_code                              text,
  lead_time_days                        integer not null default 2,
  is_new_launch                         boolean not null default false,
  is_active                             boolean not null default true,
  created_by                            uuid,
  created_at                            timestamptz not null default now(),
  updated_at                            timestamptz not null default now(),
  barcode                               text,
  min_stock                             integer not null default 0,
  reorder_level                         integer not null default 0,
  max_stock                             integer not null default 0,
  regulatory_classification             text not null default 'unclassified',
  regulatory_classification_reason      text,
  regulatory_classification_reviewed_by uuid,
  regulatory_classification_reviewed_at timestamptz,
  compliance_revision                   bigint not null default 1,
  description                           text,
  -- NEON: money and quantity sanity. Never a tax RATE default — `gst_percent`
  -- is copied from the source record and is never invented or auto-filled.
  constraint products_non_negative_money
    check (base_price >= 0 and (cost_price is null or cost_price >= 0) and gst_percent >= 0),
  constraint products_non_negative_stock_limits
    check (min_stock >= 0 and reorder_level >= 0 and max_stock >= 0),
  constraint products_units_per_case_positive check (units_per_case > 0),
  constraint products_classification_known
    check (regulatory_classification in ('unclassified', 'cosmetic', 'fmcg_non_food', 'blocked'))
);

create unique index if not exists products_sku_unique
  on business.products (sku_code) where sku_code is not null;
create index if not exists products_category_active_idx on business.products (category_id, is_active);
create index if not exists products_brand_idx on business.products (brand_id);
create index if not exists products_name_idx on business.products (lower(name));
create index if not exists products_created_keyset_idx on business.products (created_at, id);

drop trigger if exists products_touch_updated_at on business.products;
create trigger products_touch_updated_at
  before update on business.products
  for each row execute function business.touch_updated_at();

create table if not exists business.product_packs (
  id                 uuid primary key default gen_random_uuid(),
  product_id         uuid not null references business.products (id) on delete cascade,
  pack_name          text not null,
  pack_sku_code      text not null,
  units_per_case     integer not null default 1,
  base_price         numeric not null,
  cost_price         numeric,
  is_active          boolean not null default true,
  sort_order         integer not null default 0,
  created_by         uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  mrp                numeric,
  ptr                numeric,
  wholesale_price    numeric,
  barcode            text,
  moq                integer not null default 1,
  case_price         numeric not null,
  image_url          text,
  allow_loose_pieces boolean not null default true,
  stock_quantity     integer not null default 0,
  constraint product_packs_money_non_negative
    check (base_price >= 0 and case_price >= 0
           and (mrp is null or mrp >= 0)
           and (ptr is null or ptr >= 0)
           and (wholesale_price is null or wholesale_price >= 0)
           and (cost_price is null or cost_price >= 0)),
  -- Stock can never go negative: the reservation path must fail, not corrupt.
  constraint product_packs_stock_non_negative check (stock_quantity >= 0),
  constraint product_packs_units_positive check (units_per_case > 0 and moq > 0)
);

create unique index if not exists product_packs_sku_unique on business.product_packs (pack_sku_code);
create unique index if not exists product_packs_product_name_unique
  on business.product_packs (product_id, lower(pack_name));
create index if not exists product_packs_product_idx on business.product_packs (product_id, is_active);

drop trigger if exists product_packs_touch_updated_at on business.product_packs;
create trigger product_packs_touch_updated_at
  before update on business.product_packs
  for each row execute function business.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Media metadata (NOT the files themselves — media stays in Supabase Storage
-- until a separately-approved media migration; see docs/neon/MEDIA_PLAN.md)
-- ---------------------------------------------------------------------------
create table if not exists business.product_images (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references business.products (id) on delete cascade,
  image_url   text not null,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists product_images_product_idx on business.product_images (product_id, sort_order);

create table if not exists business.product_pack_images (
  id               uuid primary key default gen_random_uuid(),
  product_pack_id  uuid not null references business.product_packs (id) on delete cascade,
  image_url        text not null,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now()
);

create index if not exists product_pack_images_pack_idx
  on business.product_pack_images (product_pack_id, sort_order);

-- ---------------------------------------------------------------------------
-- Pricing configuration (quantity slabs). Prices are NUMERIC like the source;
-- the application converts to paise at the boundary, never the reverse.
-- ---------------------------------------------------------------------------
create table if not exists business.product_pricing_tiers (
  id              uuid primary key default gen_random_uuid(),
  product_pack_id uuid not null references business.product_packs (id) on delete cascade,
  min_quantity    integer not null,
  max_quantity    integer,
  price_per_piece numeric not null,
  rule_type       text,
  label           text,
  is_active       boolean not null default true,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint product_tiers_quantity_positive check (min_quantity > 0),
  constraint product_tiers_range_sane check (max_quantity is null or max_quantity >= min_quantity),
  constraint product_tiers_price_non_negative check (price_per_piece >= 0)
);

create unique index if not exists product_tiers_pack_min_unique
  on business.product_pricing_tiers (product_pack_id, min_quantity);

drop trigger if exists product_tiers_touch_updated_at on business.product_pricing_tiers;
create trigger product_tiers_touch_updated_at
  before update on business.product_pricing_tiers
  for each row execute function business.touch_updated_at();

commit;
