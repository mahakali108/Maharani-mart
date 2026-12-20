-- =============================================================================
-- 0005 — Customers, orders, payments
-- =============================================================================
-- A customer (retailer) exists in Neon ONLY as a business record: shop name,
-- area, credit terms, order history. Their credentials live in Supabase. The
-- shared UUID (`retailers.id = auth.users.id`) links the two without copying a
-- single authentication column.
--
-- ORDER INTEGRITY, ENCODED HERE:
--   * totals and per-line amounts are stored server-computed and constrained
--     to be non-negative;
--   * a line's quantity is positive; a line's unit price is non-negative;
--   * `orders.request_key` is UNIQUE when present, so a double-tapped checkout
--     cannot create two orders;
--   * `payment_collections` rejects a replay of the same collection reference
--     for the same order (partial unique index) — the duplicate-payment guard;
--   * deleting an order is not offered: status transitions and cancellation
--     preserve the history that invoices and reports reconcile against.
-- =============================================================================

begin;

create table if not exists business.retailers (
  id                    uuid primary key,  -- = Supabase auth.users.id
  shop_name             text not null,
  gstin                 text,
  area_id               uuid references business.areas (id) on delete restrict,
  address               text,
  credit_limit          numeric not null default 0,
  outstanding_balance   numeric not null default 0,
  status                business.retailer_status not null default 'pending_approval',
  approved_by           uuid,
  approved_at           timestamptz,
  assigned_salesman_id  uuid,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  retailer_category     business.retailer_category not null default 'general',
  constraint retailers_credit_limit_non_negative check (credit_limit >= 0),
  -- Approval must be attributable: an approved shop has an approver and a time.
  constraint retailers_approved_requires_audit
    check (status <> 'active' or (approved_by is not null and approved_at is not null))
);

create index if not exists retailers_status_idx on business.retailers (status);
create index if not exists retailers_area_idx on business.retailers (area_id);
create index if not exists retailers_salesman_idx
  on business.retailers (assigned_salesman_id) where assigned_salesman_id is not null;

drop trigger if exists retailers_touch_updated_at on business.retailers;
create trigger retailers_touch_updated_at
  before update on business.retailers
  for each row execute function business.touch_updated_at();

create table if not exists business.retailer_addresses (
  id            uuid primary key default gen_random_uuid(),
  retailer_id   uuid not null references business.retailers (id) on delete cascade,
  label         text not null,
  receiver_name text not null,
  phone         text not null,
  line1         text not null,
  line2         text,
  landmark      text,
  city          text not null,
  district      text,
  state         text not null,
  pincode       text not null,
  is_default    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists retailer_addresses_retailer_idx
  on business.retailer_addresses (retailer_id, created_at);
-- At most one default address per retailer.
create unique index if not exists retailer_addresses_one_default
  on business.retailer_addresses (retailer_id) where is_default;

drop trigger if exists retailer_addresses_touch_updated_at on business.retailer_addresses;
create trigger retailer_addresses_touch_updated_at
  before update on business.retailer_addresses
  for each row execute function business.touch_updated_at();

create table if not exists business.retailer_credit_accounts (
  id                        uuid primary key default gen_random_uuid(),
  retailer_id               uuid not null unique references business.retailers (id) on delete cascade,
  credit_limit_paise        bigint not null default 0,
  allow_overdue             boolean not null default false,
  overdue_limit_paise       bigint not null default 0,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  created_by                uuid,
  updated_by                uuid,
  notes                     text,
  migrated_from_rupees      numeric,
  opening_outstanding_paise bigint not null default 0,
  payment_terms_days        integer,
  constraint credit_limits_non_negative
    check (credit_limit_paise >= 0 and overdue_limit_paise >= 0 and opening_outstanding_paise >= 0),
  constraint credit_terms_non_negative
    check (payment_terms_days is null or payment_terms_days >= 0)
);

drop trigger if exists retailer_credit_accounts_touch_updated_at on business.retailer_credit_accounts;
create trigger retailer_credit_accounts_touch_updated_at
  before update on business.retailer_credit_accounts
  for each row execute function business.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
-- Order numbers come from a SEQUENCE, not from a clock + random suffix: a
-- sequence cannot hand the same number to two concurrent checkouts, and the
-- unique index below then has nothing to reject. Gaps are allowed (a rolled-back
-- checkout burns a number) — an invoice register cares about uniqueness, not
-- density.
create sequence if not exists business.order_number_seq;

create table if not exists business.orders (
  id                          uuid primary key default gen_random_uuid(),
  order_number                text not null,
  retailer_id                 uuid not null references business.retailers (id) on delete restrict,
  warehouse_id                uuid references business.warehouses (id) on delete restrict,
  status                      business.order_status not null default 'pending',
  collected_by                uuid,
  subtotal                    numeric not null default 0,
  discount_total              numeric not null default 0,
  gst_total                   numeric not null default 0,
  grand_total                 numeric not null default 0,
  notes                       text,
  placed_at                   timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  cancelled_reason            text,
  dispatched_by               uuid,
  dispatched_at               timestamptz,
  delivered_at                timestamptz,
  shipping_address            jsonb,
  coupon_id                   uuid,
  coupon_code                 text,
  coupon_discount             numeric not null default 0,
  simple_stock_mode           boolean not null default false,
  request_key                 uuid,
  request_completed_at        timestamptz,
  request_fingerprint         text,
  coins_balance_after_paise   bigint,
  fulfilment_profile          text,
  delivery_service_area_id    uuid,
  delivery_minimum_order_paise bigint,
  delivery_fee_paise          bigint not null default 0,
  coins_used_paise            bigint not null default 0,
  constraint orders_money_non_negative
    check (subtotal >= 0 and discount_total >= 0 and gst_total >= 0 and grand_total >= 0
           and coupon_discount >= 0 and delivery_fee_paise >= 0 and coins_used_paise >= 0),
  constraint orders_delivery_fee_non_negative
    check (delivery_minimum_order_paise is null or delivery_minimum_order_paise >= 0)
);

create unique index if not exists orders_number_unique on business.orders (order_number);
-- Idempotent checkout: the same request_key can never create a second order.
create unique index if not exists orders_request_key_unique
  on business.orders (request_key) where request_key is not null;
create index if not exists orders_retailer_placed_idx
  on business.orders (retailer_id, placed_at desc, id);
create index if not exists orders_status_placed_idx
  on business.orders (status, placed_at desc);
create index if not exists orders_warehouse_idx on business.orders (warehouse_id);

drop trigger if exists orders_touch_updated_at on business.orders;
create trigger orders_touch_updated_at
  before update on business.orders
  for each row execute function business.touch_updated_at();

create table if not exists business.order_items (
  id                          uuid primary key default gen_random_uuid(),
  order_id                    uuid not null references business.orders (id) on delete cascade,
  product_id                  uuid not null references business.products (id) on delete restrict,
  quantity                    integer not null,
  unit_price                  numeric not null,
  gst_percent                 numeric not null default 0,
  line_total                  numeric not null,
  pack_id                     uuid references business.product_packs (id) on delete restrict,
  quantity_unit               text,
  quantity_pieces             integer,
  units_per_case              integer,
  stock_deducted_quantity     integer not null default 0,
  stock_restored_quantity     integer not null default 0,
  sub_order_id                uuid,
  seller_offer_id             uuid,
  source_type                 text,
  fulfilment_type             text,
  shipped_quantity            integer,
  accepted_quantity           integer,
  missing_damaged_quantity    integer,
  returned_received_quantity  integer,
  constraint order_items_quantity_positive check (quantity > 0),
  constraint order_items_money_non_negative
    check (unit_price >= 0 and line_total >= 0 and gst_percent >= 0),
  constraint order_items_stock_quantities_non_negative
    check (stock_deducted_quantity >= 0 and stock_restored_quantity >= 0)
);

create index if not exists order_items_order_idx on business.order_items (order_id);
create index if not exists order_items_product_idx on business.order_items (product_id);
create index if not exists order_items_pack_idx on business.order_items (pack_id) where pack_id is not null;

create table if not exists business.order_status_history (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references business.orders (id) on delete cascade,
  status      business.order_status not null,
  changed_by  uuid,
  note        text,
  created_at  timestamptz not null default now()
);

create index if not exists order_status_history_order_idx
  on business.order_status_history (order_id, created_at);

-- Batch-level reservations. Kept separate from order_items so FEFO allocation is
-- auditable per batch without widening the order line.
create table if not exists business.order_stock_allocations (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references business.orders (id) on delete cascade,
  order_item_id       uuid not null references business.order_items (id) on delete cascade,
  product_id          uuid not null references business.products (id) on delete restrict,
  warehouse_id        uuid not null references business.warehouses (id) on delete restrict,
  batch_id            uuid not null references business.inventory_batches (id) on delete restrict,
  quantity_reserved   integer not null default 0,
  quantity_dispatched integer not null default 0,
  quantity_returned   integer not null default 0,
  status              text not null default 'reserved',
  created_at          timestamptz not null default now(),
  constraint allocations_quantities_non_negative
    check (quantity_reserved >= 0 and quantity_dispatched >= 0 and quantity_returned >= 0)
);

create index if not exists allocations_order_idx on business.order_stock_allocations (order_id);
create index if not exists allocations_batch_idx on business.order_stock_allocations (batch_id);

-- ---------------------------------------------------------------------------
-- Payment collections
-- ---------------------------------------------------------------------------
create table if not exists business.payment_collections (
  id                uuid primary key default gen_random_uuid(),
  retailer_id       uuid not null references business.retailers (id) on delete restrict,
  order_id          uuid references business.orders (id) on delete restrict,
  collected_by      uuid,
  amount_paise      bigint not null,
  method            text not null,
  reference_number  text,
  proof_url         text,
  notes             text,
  status            text not null default 'pending',
  verified_by       uuid,
  verified_at       timestamptz,
  ledger_entry_id   uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  -- NEON: replay key supplied by the payment-recording caller (never by the
  -- customer). Makes "record this UPI reference once" enforceable.
  idempotency_key   text,
  constraint payment_amount_positive check (amount_paise > 0),
  constraint payment_method_known
    check (method in ('cash', 'upi', 'bank_transfer', 'cheque', 'card', 'credit_note')),
  constraint payment_status_known
    check (status in ('pending', 'verified', 'rejected', 'reversed')),
  constraint payment_verification_consistent
    check ((status = 'verified') = (verified_by is not null and verified_at is not null))
);

create index if not exists payment_collections_retailer_idx
  on business.payment_collections (retailer_id, created_at desc);
create index if not exists payment_collections_order_idx
  on business.payment_collections (order_id) where order_id is not null;
-- Duplicate-payment prevention: one collection per external reference per order.
create unique index if not exists payment_collections_reference_unique
  on business.payment_collections (order_id, reference_number)
  where order_id is not null and reference_number is not null;
create unique index if not exists payment_collections_idempotency_unique
  on business.payment_collections (idempotency_key) where idempotency_key is not null;

drop trigger if exists payment_collections_touch_updated_at on business.payment_collections;
create trigger payment_collections_touch_updated_at
  before update on business.payment_collections
  for each row execute function business.touch_updated_at();

commit;
