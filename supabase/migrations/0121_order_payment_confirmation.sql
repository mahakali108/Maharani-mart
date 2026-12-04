-- ============================================================================
-- 0121: Seller-confirmed direct payment, recorded per order
-- ============================================================================
--
-- THE GAP 0120 LEFT
--   0120 closed every way the platform could accept money. That was necessary
--   but not sufficient: the seller still had no way to say "I received this
--   order's payment", so cash-on-delivery could not be reconciled per order and
--   an admin had nowhere to record what Ajay General confirmed.
--
--   The obvious shortcut — reuse `payment_collections`, which already has an
--   `order_id` column — is exactly wrong. That table is the money-received-by-the
--   -field-team ledger, and verifying one credits the customer's Coins. Reusing it
--   would both imply the platform received the money and turn a direct seller
--   payment into a customer discount.
--
-- WHAT THIS IS
--   One narrow, append-only ATTESTATION: "an authorised administrator recorded
--   that the SELLER received this order's payment directly from the customer."
--     * it holds no balance and grants no credit;
--     * it never writes to retailer_wallet_ledger or payment_collections;
--     * it cannot create, move or settle money;
--     * the amount records what the customer paid the SELLER (reconciliation),
--       not an amount the platform collected.
--
--   `confirmed_by` is the ADMIN who recorded the confirmation — not a recipient
--   of the funds. `note` is what the seller said. The audit trail therefore reads
--   "Ajay General confirmed receiving ₹X from the customer", never "Maha Bazar
--   received ₹X".
--
-- WHAT THIS IS NOT
--   * No payment gateway, no wallet, no stored value.
--   * No platform-held balance: nothing reads this table to compute a balance.
--   * Not a replacement for `payment_collections` history, which stays intact.
--
-- PAYMENT STATUS vs ORDER STATUS
--   Order status (pending → confirmed → … → delivered) describes FULFILMENT.
--   This table describes PAYMENT, separately. Nothing here advances an order, and
--   nothing in the order lifecycle asserts that money changed hands. A delivered
--   order with no confirmation row is honestly "not confirmed by the seller",
--   which is a real and common state.
--
-- SAFETY
--   Additive and idempotent. No existing row is read-modified or deleted.
--   One confirmation per order (unique `order_id`), so a replay or a
--   double-submit is refused rather than silently double-recorded.
--   Rollback: supabase/rollbacks/0121_order_payment_confirmation.down.sql
--
-- APPLY ORDER: after 0120.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.orders') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0121 requires public.orders (0001).';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0121 requires public.profiles (0001).';
  end if;
  if to_regprocedure('public.is_admin_or_above()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0121 requires public.is_admin_or_above() (0001).';
  end if;
  if to_regprocedure('public.log_audit()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0121 requires public.log_audit().';
  end if;
  -- 0120 must already have run: this table is only coherent once the platform has
  -- stopped collecting money. Refuse to install it on a DB where the old cash
  -- channels are still open, because two competing payment records would be worse
  -- than none.
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.retailer_wallet_ledger'::regclass
       and tgname = 'trg_forbid_payment_credit_entries'
       and not tgisinternal
  ) then
    raise exception 'MIGRATION ORDER VIOLATION: 0121 requires 0120 (the payment-credit closure) first.';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. THE TABLE
-- ---------------------------------------------------------------------------
create table if not exists public.order_payment_confirmations (
  id uuid primary key default uuid_generate_v4(),
  -- One confirmation per order. A retry updates nothing and is refused, so a
  -- double-click or a replay cannot produce a second attestation.
  order_id uuid not null unique references public.orders(id) on delete restrict,
  -- WHO recorded the attestation (an administrator, acting on the seller's word).
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now(),
  -- How the customer paid the SELLER. Deliberately the vocabulary the customer
  -- sees, with no card/gateway option because there is no gateway.
  method text not null check (method in ('cash_on_delivery', 'cash', 'upi', 'bank_transfer', 'cheque', 'other')),
  -- What the seller reports receiving, for reconciliation. NOT a platform receipt.
  amount_confirmed_paise bigint not null
    check (amount_confirmed_paise > 0 and amount_confirmed_paise <= 100000000000),
  -- Optional seller/UTR/receipt detail. Length-bounded, no markup.
  reference_note text check (
    reference_note is null
    or (char_length(btrim(reference_note)) between 1 and 200 and reference_note !~ '[<>]')
  ),
  -- Why the confirmation exists, in the recorder's words. Required: an
  -- attestation without a reason is not auditable.
  note text not null check (
    char_length(btrim(note)) between 3 and 500
    and note !~ '[<>]'
  ),
  -- Always 'seller_confirmed': the platform has nothing to verify against, so it
  -- never claims more than the seller's word.
  status text not null default 'seller_confirmed'
    check (status in ('seller_confirmed')),
  created_at timestamptz not null default now()
);

comment on table public.order_payment_confirmations is
  'Attestation that the SELLER (Ajay General) received an order payment directly from the customer. Not a platform financial ledger: holds no balance, grants no credit, settles nothing.';
comment on column public.order_payment_confirmations.confirmed_by is
  'The administrator who recorded the seller''s confirmation. Not a recipient of the funds.';
comment on column public.order_payment_confirmations.amount_confirmed_paise is
  'Amount the seller reports receiving directly from the customer, for reconciliation only.';

create index if not exists idx_opc_confirmed_by
  on public.order_payment_confirmations (confirmed_by, confirmed_at desc);

-- ---------------------------------------------------------------------------
-- 2. INTEGRITY — the amount cannot exceed what was actually billed
-- ---------------------------------------------------------------------------
-- A confirmation for more than the order total would be a false record. The order
-- total is the ceiling; a short payment is legitimate (a shortfall recorded at the
-- door), an over-payment is not something this table should assert.
create or replace function public.enforce_order_payment_confirmation_bounds()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_grand_total numeric(12,2);
begin
  select o.grand_total into v_grand_total
    from public.orders o
   where o.id = new.order_id;

  if v_grand_total is null then
    raise exception 'PAYMENT_CONFIRMATION: order % does not exist.', new.order_id
      using errcode = '23503';
  end if;

  -- grand_total is rupees; the confirmation is paise.
  if new.amount_confirmed_paise > round(v_grand_total * 100)::bigint then
    raise exception 'PAYMENT_CONFIRMATION: the confirmed amount (%) exceeds the order total (%). The seller cannot receive more than the customer was billed.',
      new.amount_confirmed_paise, round(v_grand_total * 100)::bigint
      using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_enforce_order_payment_confirmation_bounds
  on public.order_payment_confirmations;
create trigger trg_enforce_order_payment_confirmation_bounds
  before insert on public.order_payment_confirmations
  for each row execute function public.enforce_order_payment_confirmation_bounds();

revoke all on function public.enforce_order_payment_confirmation_bounds()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. RLS — append-only attestation, admin-only
-- ---------------------------------------------------------------------------
alter table public.order_payment_confirmations enable row level security;

-- Read: administrators, plus the customer who owns the order (they may see that
-- the seller confirmed their payment — it is their own transaction).
drop policy if exists "opc_admin_or_owner_read" on public.order_payment_confirmations;
create policy "opc_admin_or_owner_read" on public.order_payment_confirmations
  for select to authenticated
  using (
    public.is_admin_or_above()
    or exists (
      select 1 from public.orders o
       where o.id = order_payment_confirmations.order_id
         and o.retailer_id = auth.uid()
    )
  );

-- Insert: administrators only, and the recorder must be the caller. A client
-- cannot attribute a confirmation to someone else.
drop policy if exists "opc_admin_insert" on public.order_payment_confirmations;
create policy "opc_admin_insert" on public.order_payment_confirmations
  for insert to authenticated
  with check (public.is_admin_or_above() and confirmed_by = auth.uid());

-- No UPDATE and no DELETE policy: an attestation about money received is never
-- edited or removed. A correction is a new, separately audited record.

-- RLS alone would make an attempted edit SILENTLY affect zero rows, which reads
-- to an administrator like a successful save. For a record of money received,
-- silence is the wrong failure mode, so the attempt is refused loudly as well.
--
-- The trigger is FOR EACH STATEMENT, not FOR EACH ROW: RLS removes the rows
-- BEFORE a row-level trigger could fire, so a row trigger would never run and the
-- update would complete "successfully" having changed nothing. A statement-level
-- trigger fires regardless of how many rows the policies matched.
create or replace function public.forbid_payment_confirmation_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  raise exception
    'PAYMENT_ATTESTATION_IMMUTABLE: a seller payment confirmation cannot be changed or deleted. Record a correction separately.'
    using hint = 'This row is evidence of what the seller reported receiving; see migration 0121.';
end;
$$;

drop trigger if exists trg_forbid_payment_confirmation_mutation
  on public.order_payment_confirmations;
create trigger trg_forbid_payment_confirmation_mutation
  before update or delete on public.order_payment_confirmations
  for each statement execute function public.forbid_payment_confirmation_mutation();

revoke all on function public.forbid_payment_confirmation_mutation()
  from public, anon, authenticated;

revoke all on table public.order_payment_confirmations from public, anon;
grant select, insert on table public.order_payment_confirmations to authenticated;
grant all on table public.order_payment_confirmations to service_role;

-- ---------------------------------------------------------------------------
-- 4. AUDIT
-- ---------------------------------------------------------------------------
do $audit$
begin
  drop trigger if exists trg_audit_order_payment_confirmations
    on public.order_payment_confirmations;
  create trigger trg_audit_order_payment_confirmations
    after insert on public.order_payment_confirmations
    for each row execute function public.log_audit();
end;
$audit$;

-- ---------------------------------------------------------------------------
-- 5. VERIFICATION
-- ---------------------------------------------------------------------------
do $verify$
begin
  if to_regclass('public.order_payment_confirmations') is null then
    raise exception '0121 VERIFY FAILED: order_payment_confirmations was not created.';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.order_payment_confirmations'::regclass
       and tgname = 'trg_enforce_order_payment_confirmation_bounds'
       and not tgisinternal
  ) then
    raise exception '0121 VERIFY FAILED: the amount-bounds trigger is missing.';
  end if;

  -- The whole point of this table is that it is NOT a money ledger. If someone
  -- later wires it into the wallet, that must be a deliberate, reviewed change —
  -- not something this migration silently allowed.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'order_payment_confirmations'
       and column_name in ('balance_paise', 'credit_paise', 'wallet_id', 'settlement_id', 'ledger_entry_id')
  ) then
    raise exception '0121 VERIFY FAILED: a balance/settlement/ledger column appeared in the attestation table.';
  end if;

  -- The immutability guard must exist, and be statement-level (see the comment
  -- on the trigger for why row-level would be useless here).
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.order_payment_confirmations'::regclass
       and tgname = 'trg_forbid_payment_confirmation_mutation'
       and not tgisinternal
  ) then
    raise exception '0121 VERIFY FAILED: the immutability guard is missing.';
  end if;

  -- And it must not be reachable by a non-admin write.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'order_payment_confirmations'
       and cmd in ('UPDATE', 'DELETE')
  ) then
    raise exception '0121 VERIFY FAILED: the attestation table must be append-only (no UPDATE/DELETE policy).';
  end if;
end;
$verify$;

-- ============================================================================
-- END OF MIGRATION — creates one attestation table. No existing row is read for
-- update, modified or deleted. Nothing is inserted.
-- ============================================================================
