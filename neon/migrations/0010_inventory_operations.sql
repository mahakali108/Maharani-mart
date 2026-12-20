-- =============================================================================
-- 0010 — Inventory operations: settings, transfers, and the reporting views
-- =============================================================================
-- Adds the three things the inventory workspace needs on Neon:
--   1. `inventory_settings` — one row of operational thresholds;
--   2. `stock_transfers` + `stock_transfer_items` — warehouse-to-warehouse moves;
--   3. `inventory_product_totals` / `inventory_expiry_report` — the two views the
--      dashboard renders, rebuilt here from the same definitions as the Supabase
--      originals (migration 0017), WITHOUT the `is_staff_or_above()` predicate:
--      Neon has no retail-facing connection, so the gate is the server-side
--      authorization in lib/auth/business-access.ts instead of RLS.
--
-- TRANSFER INTEGRITY
--   A transfer moves BATCH stock. The repository (`lib/db/repositories/transfers.ts`)
--   locks both warehouses' batch rows in a deterministic order, decrements the
--   source, increments the destination and appends two `stock_movements` rows in
--   ONE transaction. The constraints below make a half-applied move unstorable.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- Single-row operational settings (mirrors the source shape: id boolean)
-- ---------------------------------------------------------------------------
create table if not exists business.inventory_settings (
  id                            boolean primary key default true,
  expiry_critical_days          integer not null default 7,
  expiry_warning_days           integer not null default 30,
  low_stock_alert_cooldown_hours integer not null default 24,
  updated_by                    uuid,
  updated_at                    timestamptz not null default now(),
  -- Exactly one row can ever exist; the id is pinned to true.
  constraint inventory_settings_single_row check (id),
  constraint inventory_settings_thresholds_sane
    check (expiry_critical_days > 0 and expiry_warning_days >= expiry_critical_days
           and low_stock_alert_cooldown_hours > 0)
);

insert into business.inventory_settings (id) values (true) on conflict (id) do nothing;

drop trigger if exists inventory_settings_touch_updated_at on business.inventory_settings;
create trigger inventory_settings_touch_updated_at
  before update on business.inventory_settings
  for each row execute function business.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Transfers
-- ---------------------------------------------------------------------------

-- Human-readable transfer numbers. A sequence is used instead of
-- `max(number) + 1` because two concurrent transfers would otherwise derive the
-- same next number; the unique index below turns that race into an error rather
-- than a duplicate document number.
create sequence if not exists business.stock_transfer_number_seq;

create or replace function business.next_transfer_number()
returns text
language sql
volatile
as $$
  select 'TR-' || to_char(now(), 'YYYYMMDD') || '-' ||
         lpad(nextval('business.stock_transfer_number_seq')::text, 4, '0')
$$;

comment on function business.next_transfer_number() is
  'Generates a unique transfer document number (TR-YYYYMMDD-NNNN) from a sequence.';

create table if not exists business.stock_transfers (
  id                     uuid primary key default gen_random_uuid(),
  transfer_number        text not null,
  source_warehouse_id    uuid not null references business.warehouses (id) on delete restrict,
  destination_warehouse_id uuid not null references business.warehouses (id) on delete restrict,
  status                 business.transfer_status not null default 'pending',
  notes                  text,
  created_by             uuid,
  completed_by           uuid,
  completed_at           timestamptz,
  cancelled_by           uuid,
  cancelled_at           timestamptz,
  cancellation_reason    text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint stock_transfers_distinct_warehouses
    check (source_warehouse_id <> destination_warehouse_id),
  constraint stock_transfers_completion_consistent
    check (status <> 'completed' or completed_at is not null),
  constraint stock_transfers_cancellation_consistent
    check (status <> 'cancelled' or cancelled_at is not null)
);

create unique index if not exists stock_transfers_number_unique
  on business.stock_transfers (transfer_number);
create index if not exists stock_transfers_status_created_idx
  on business.stock_transfers (status, created_at desc);
create index if not exists stock_transfers_source_idx
  on business.stock_transfers (source_warehouse_id);

drop trigger if exists stock_transfers_touch_updated_at on business.stock_transfers;
create trigger stock_transfers_touch_updated_at
  before update on business.stock_transfers
  for each row execute function business.touch_updated_at();

create table if not exists business.stock_transfer_items (
  id          uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references business.stock_transfers (id) on delete cascade,
  product_id  uuid not null references business.products (id) on delete restrict,
  batch_id    uuid not null references business.inventory_batches (id) on delete restrict,
  quantity    integer not null,
  constraint stock_transfer_items_quantity_positive check (quantity > 0)
);

create index if not exists stock_transfer_items_transfer_idx
  on business.stock_transfer_items (transfer_id);
create index if not exists stock_transfer_items_batch_idx
  on business.stock_transfer_items (batch_id);

-- ---------------------------------------------------------------------------
-- Reporting views (same columns as Supabase; illustrative, read-only)
-- ---------------------------------------------------------------------------
create or replace view business.inventory_product_totals as
select
  p.id as product_id,
  p.name as product_name,
  p.sku_code,
  coalesce(s.quantity, 0) as quantity_on_hand,
  coalesce(s.reserved_quantity, 0) as reserved_quantity,
  coalesce(s.quantity, 0) - coalesce(s.reserved_quantity, 0) as available_quantity,
  coalesce(b.batch_quantity, 0) as batch_quantity,
  coalesce(b.batch_value, 0)
    + greatest(coalesce(s.quantity, 0) - coalesce(b.batch_quantity, 0), 0) * coalesce(p.cost_price, 0)
    as estimated_value,
  p.min_stock,
  p.reorder_level,
  p.max_stock,
  case
    when coalesce(s.quantity, 0) - coalesce(s.reserved_quantity, 0) <= 0 then 'out_of_stock'
    when p.reorder_level > 0
      and coalesce(s.quantity, 0) - coalesce(s.reserved_quantity, 0) <= p.reorder_level then 'low_stock'
    else 'healthy'
  end as stock_status,
  s.warehouse_count
from business.products p
left join (
  select product_id, sum(quantity) as quantity, sum(reserved_quantity) as reserved_quantity,
         count(*) as warehouse_count
  from business.inventory_stock group by product_id
) s on s.product_id = p.id
left join (
  select product_id, sum(current_quantity) as batch_quantity,
         sum(current_quantity * coalesce(unit_cost, 0)) as batch_value
  from business.inventory_batches group by product_id
) b on b.product_id = p.id;

create or replace view business.inventory_expiry_report as
select
  b.id as batch_id,
  b.product_id,
  p.name as product_name,
  p.sku_code,
  b.warehouse_id,
  w.name as warehouse_name,
  b.batch_number,
  b.manufacturing_date,
  b.expiry_date,
  b.current_quantity,
  b.reserved_quantity,
  b.current_quantity - b.reserved_quantity as available_quantity,
  b.current_quantity * coalesce(b.unit_cost, 0) as estimated_value,
  case
    when b.expiry_date is null then null
    else b.expiry_date - current_date
  end as days_remaining,
  case
    when b.expiry_date is null then 'healthy'
    when b.expiry_date < current_date then 'expired'
    when b.expiry_date <= current_date + coalesce((select expiry_critical_days from business.inventory_settings limit 1), 7) then 'critical'
    when b.expiry_date <= current_date + coalesce((select expiry_warning_days from business.inventory_settings limit 1), 30) then 'warning'
    else 'healthy'
  end as expiry_status
from business.inventory_batches b
join business.products p on p.id = b.product_id
join business.warehouses w on w.id = b.warehouse_id
where b.current_quantity > 0;

commit;
