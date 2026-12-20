-- =============================================================================
-- 0004 — Supply chain and inventory
-- =============================================================================
-- Suppliers are VENDORS, not marketplace sellers: they never receive an account,
-- a login or a product listing. GRNs and batches are the only path by which
-- stock enters the business.
--
-- Inventory integrity rules encoded here (and exercised by
-- tests/neon-repositories-db.test.ts):
--   * one stock row per (product, warehouse) — no duplicate balances;
--   * quantity/reserved are never negative and reserved never exceeds quantity;
--   * a batch's remaining quantity is never negative;
--   * every stock change is accompanied by an immutable stock_movements row
--     written in the SAME transaction (enforced by the repository, proved by a
--     rollback test).
-- =============================================================================

begin;

create table if not exists business.suppliers (
  id               uuid primary key default gen_random_uuid(),
  business_name    text not null,
  legal_name       text,
  contact_name     text,
  phone            text,
  email            text,
  address_line     text,
  city             text,
  state            text,
  pincode          text,
  gstin            text,
  -- Copied verbatim from the source. FALSE means "not verified", which is the
  -- only value this system may assume on its own; nothing here verifies a GSTIN.
  gstin_verified   boolean not null default false,
  product_categories text,
  status           business.supplier_status not null default 'pending',
  rejection_reason text,
  reviewed_by      uuid,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- NEON: verification cannot be claimed without a reviewer.
  constraint suppliers_verified_requires_reviewer
    check (not gstin_verified or reviewed_by is not null)
);

create index if not exists suppliers_status_idx on business.suppliers (status);
create index if not exists suppliers_business_name_idx on business.suppliers (lower(business_name));

drop trigger if exists suppliers_touch_updated_at on business.suppliers;
create trigger suppliers_touch_updated_at
  before update on business.suppliers
  for each row execute function business.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Goods received notes (the "purchase record" for a single-seller business)
-- ---------------------------------------------------------------------------
create table if not exists business.grns (
  id                  uuid primary key default gen_random_uuid(),
  grn_number          text not null,
  warehouse_id        uuid not null references business.warehouses (id) on delete restrict,
  status              business.grn_status not null default 'draft',
  supplier_reference  text,
  invoice_reference   text,
  notes               text,
  created_by          uuid,
  confirmed_by        uuid,
  confirmed_at        timestamptz,
  cancelled_by        uuid,
  cancelled_at        timestamptz,
  cancellation_reason text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint grns_confirmation_consistent
    check (status <> 'confirmed' or confirmed_at is not null),
  constraint grns_cancellation_consistent
    check (status <> 'cancelled' or cancelled_at is not null)
);

create unique index if not exists grns_number_unique on business.grns (grn_number);
create index if not exists grns_warehouse_created_idx on business.grns (warehouse_id, created_at desc);

drop trigger if exists grns_touch_updated_at on business.grns;
create trigger grns_touch_updated_at
  before update on business.grns
  for each row execute function business.touch_updated_at();

create table if not exists business.inventory_batches (
  id                uuid primary key default gen_random_uuid(),
  product_id        uuid not null references business.products (id) on delete restrict,
  warehouse_id      uuid not null references business.warehouses (id) on delete restrict,
  batch_number      text not null,
  manufacturing_date date,
  expiry_date       date,
  received_quantity integer not null default 0,
  current_quantity  integer not null default 0,
  reserved_quantity integer not null default 0,
  damaged_quantity  integer not null default 0,
  expired_quantity  integer not null default 0,
  unit_cost         numeric,
  supplier_reference text,
  grn_id            uuid references business.grns (id) on delete set null,
  is_active         boolean not null default true,
  created_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint inventory_batches_quantities_non_negative
    check (received_quantity >= 0 and current_quantity >= 0 and reserved_quantity >= 0
           and damaged_quantity >= 0 and expired_quantity >= 0),
  constraint inventory_batches_reserved_within_current
    check (reserved_quantity <= current_quantity),
  constraint inventory_batches_dates_ordered
    check (manufacturing_date is null or expiry_date is null or expiry_date >= manufacturing_date),
  constraint inventory_batches_unit_cost_non_negative check (unit_cost is null or unit_cost >= 0)
);

create unique index if not exists inventory_batches_natural_key
  on business.inventory_batches (product_id, warehouse_id, batch_number);
-- FEFO picking and the expiry report both scan this.
create index if not exists inventory_batches_fefo_idx
  on business.inventory_batches (product_id, warehouse_id, expiry_date)
  where is_active;
create index if not exists inventory_batches_expiry_idx
  on business.inventory_batches (expiry_date) where is_active;

drop trigger if exists inventory_batches_touch_updated_at on business.inventory_batches;
create trigger inventory_batches_touch_updated_at
  before update on business.inventory_batches
  for each row execute function business.touch_updated_at();

create table if not exists business.grn_items (
  id                uuid primary key default gen_random_uuid(),
  grn_id            uuid not null references business.grns (id) on delete cascade,
  product_id        uuid not null references business.products (id) on delete restrict,
  batch_number      text,
  manufacturing_date date,
  expiry_date       date,
  received_quantity integer not null,
  unit_cost         numeric,
  batch_id          uuid references business.inventory_batches (id) on delete set null,
  created_at        timestamptz not null default now(),
  constraint grn_items_quantity_positive check (received_quantity > 0),
  constraint grn_items_unit_cost_non_negative check (unit_cost is null or unit_cost >= 0)
);

create index if not exists grn_items_grn_idx on business.grn_items (grn_id);
create index if not exists grn_items_product_idx on business.grn_items (product_id);

-- ---------------------------------------------------------------------------
-- Live stock balance per (product, warehouse)
-- ---------------------------------------------------------------------------
create table if not exists business.inventory_stock (
  id                 uuid primary key default gen_random_uuid(),
  product_id         uuid not null references business.products (id) on delete cascade,
  warehouse_id       uuid not null references business.warehouses (id) on delete restrict,
  quantity           integer not null default 0,
  reserved_quantity  integer not null default 0,
  updated_at         timestamptz not null default now(),
  constraint inventory_stock_quantities_non_negative
    check (quantity >= 0 and reserved_quantity >= 0),
  constraint inventory_stock_reserved_within_quantity
    check (reserved_quantity <= quantity)
);

create unique index if not exists inventory_stock_product_warehouse_unique
  on business.inventory_stock (product_id, warehouse_id);
create index if not exists inventory_stock_warehouse_idx on business.inventory_stock (warehouse_id);

drop trigger if exists inventory_stock_touch_updated_at on business.inventory_stock;
create trigger inventory_stock_touch_updated_at
  before update on business.inventory_stock
  for each row execute function business.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Immutable stock ledger
-- ---------------------------------------------------------------------------
create table if not exists business.stock_movements (
  id                  uuid primary key default gen_random_uuid(),
  product_id          uuid not null references business.products (id) on delete restrict,
  warehouse_id        uuid references business.warehouses (id) on delete restrict,
  movement_type       business.stock_movement_type not null,
  quantity            integer not null,
  reference_order_id  uuid,
  reason              text,
  performed_by        uuid,
  created_at          timestamptz not null default now(),
  batch_id            uuid references business.inventory_batches (id) on delete set null,
  reference_type      text,
  reference_id        uuid,
  previous_quantity   integer,
  new_quantity        integer,
  direction           text,
  releases_reserved   integer,
  seq                 bigint generated always as identity,
  constraint stock_movements_quantity_positive check (quantity > 0),
  constraint stock_movements_direction_known
    check (direction is null or direction in ('in', 'out')),
  constraint stock_movements_new_quantity_non_negative
    check (new_quantity is null or new_quantity >= 0)
);

create index if not exists stock_movements_product_created_idx
  on business.stock_movements (product_id, created_at desc);
create index if not exists stock_movements_order_idx
  on business.stock_movements (reference_order_id) where reference_order_id is not null;
create index if not exists stock_movements_batch_idx
  on business.stock_movements (batch_id) where batch_id is not null;

-- The ledger is append-only: a correction is a NEW row, never an edit. This
-- mirrors the Supabase `audit_logs` intent and makes reconciliation trustworthy.
create or replace function business.reject_ledger_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'stock_movements is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists stock_movements_append_only on business.stock_movements;
create trigger stock_movements_append_only
  before update or delete on business.stock_movements
  for each row execute function business.reject_ledger_mutation();

commit;
