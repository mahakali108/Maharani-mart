-- =============================================================================
-- 0006 — Invoice register
-- =============================================================================
-- WHY A NEW TABLE (and not a copy)
--   The Supabase schema has NO invoice table: invoices are rendered documents
--   produced from an order, and the project's own readiness gates
--   (docs/tax-invoice-readiness, migration 0124) deliberately refuse to claim
--   GST filing. The owner's requirement is that invoice RECORDS survive a
--   migration and are registered for the Chartered Accountant. So this table is
--   an ADDITION, created empty, and explicitly fail-closed:
--
--     * `status` starts at 'draft' and nothing in this repository may write
--       'issued' without passing `assertInvoiceIssuable()` in
--       lib/db/repositories/invoices.ts (seller legal name + GSTIN + HSN per line
--       + a dispatched/delivered order), which reads CONFIGURED values only;
--     * there is no GSTN / e-invoice / filing column at all. A future, real
--       integration must add its own evidence columns rather than reuse a
--       boolean that could be flipped without proof;
--     * nothing here invents a GSTIN, HSN code, tax rate or invoice number.
-- =============================================================================

begin;

create table if not exists business.invoices (
  id                uuid primary key default gen_random_uuid(),
  invoice_number    text,
  order_id          uuid not null unique references business.orders (id) on delete restrict,
  status            business.invoice_status not null default 'draft',
  issued_at         timestamptz,
  -- Seller identity snapshot, taken from configured business settings at issue
  -- time. NULL means "not configured", never "unknown but printed anyway".
  seller_legal_name text,
  seller_gstin      text,
  buyer_shop_name   text,
  buyer_gstin       text,
  place_of_supply   text,
  subtotal          numeric not null default 0,
  discount_total    numeric not null default 0,
  gst_total         numeric not null default 0,
  grand_total       numeric not null default 0,
  -- Per-rate breakdown (e.g. {"18": {"taxable": 100.00, "tax": 18.00}}) as
  -- recorded, never inferred at read time.
  tax_split         jsonb,
  notes             text,
  created_by        uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint invoices_money_non_negative
    check (subtotal >= 0 and discount_total >= 0 and gst_total >= 0 and grand_total >= 0),
  -- An ISSUED invoice carries every element a tax invoice requires; a draft may
  -- be incomplete. This is the fail-closed gate at the storage layer.
  constraint invoices_issued_requires_identity
    check (
      status <> 'issued'
      or (invoice_number is not null
          and issued_at is not null
          and seller_legal_name is not null
          and seller_gstin is not null)
    ),
  constraint invoices_void_requires_issue
    check (status <> 'void' or issued_at is not null)
);

create unique index if not exists invoices_number_unique
  on business.invoices (invoice_number) where invoice_number is not null;
create index if not exists invoices_status_issued_idx
  on business.invoices (status, issued_at desc);

drop trigger if exists invoices_touch_updated_at on business.invoices;
create trigger invoices_touch_updated_at
  before update on business.invoices
  for each row execute function business.touch_updated_at();

create table if not exists business.invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references business.invoices (id) on delete cascade,
  order_item_id uuid,
  product_id   uuid references business.products (id) on delete restrict,
  -- Snapshots, not joins: an invoice must render the same in five years even if
  -- the product was renamed or its HSN corrected.
  description  text not null,
  hsn_code     text,
  quantity     integer not null,
  unit_price   numeric not null,
  gst_percent  numeric not null default 0,
  line_total   numeric not null,
  constraint invoice_lines_quantity_positive check (quantity > 0),
  constraint invoice_lines_money_non_negative
    check (unit_price >= 0 and line_total >= 0 and gst_percent >= 0)
);

create index if not exists invoice_lines_invoice_idx on business.invoice_lines (invoice_id);
create index if not exists invoice_lines_product_idx on business.invoice_lines (product_id);

commit;
