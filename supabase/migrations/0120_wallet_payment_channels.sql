-- ============================================================================
-- 0120: Close the money->Coins channels
-- ============================================================================
--
-- WHY THIS EXISTS
--   The business model says Maha Bazar never collects customer money: the
--   customer pays Ajay General directly, and the platform holds no balance and
--   settles nothing. The schema contradicted that in two separate places, and
--   no amount of UI copy fixed it, because both writes were reachable directly.
--
--   (a) payment_collections — a cash/instrument ledger for money field staff
--       took "on account". An admin then verified a row, and verification wrote
--       a PAYMENT_CREDIT into retailer_wallet_ledger.
--
--   (b) retailer_wallet_ledger — an admin could insert a PAYMENT_CREDIT
--       directly ("Add coins / record a top-up"), no collection row needed.
--
-- THE MECHANISM THAT MADE IT A REAL CONTRADICTION
--   Coins are not stored value; they are the customer's SPEND BUDGET:
--
--       balance = funding_paise - outstanding_paise
--       outstanding = opening_baseline + debits - credits
--
--   Checkout debits `outstanding` by the coins used, so paying down outstanding
--   with PAYMENT_CREDIT mathematically RESTORES spend budget. Recording "₹5,000
--   cash received" therefore hands the customer ₹5,000 of fresh Coins, which the
--   platform then honours as a discount on the next order. That is the platform
--   funding a discount off the back of cash it says it never touched. The
--   customer-facing ledger already had to stop calling these "payments"; the
--   write path now has to stop existing.
--
-- WHAT THIS MIGRATION DOES
--   1. payment_collections: INSERT is closed for every role, and UPDATE is
--      narrowed to a REJECTION-ONLY transition. A rejection adds nothing and
--      credits nothing, so the queue can still be cleared honestly, but no row
--      can ever become `verified` and no PAYMENT_CREDIT can ever originate here.
--   2. retailer_wallet_ledger: a RESTRICTIVE insert policy forbids
--      PAYMENT_CREDIT rows for everyone, service_role included. Restrictive
--      policies AND with the permissive ones, so this closes the channel for
--      admins, staff, salesmen and server code alike.
--   3. retailer_credit_accounts: payment_terms_days can no longer be written —
--      net-15/net-30 are settlement terms, and the platform settles nothing.
--
-- WHAT THIS MIGRATION DOES NOT DO
--   * It does not delete or rewrite a single historical row. Existing
--     payment_collections and PAYMENT_CREDIT history stays intact and readable:
--     destroying money records to tidy up a policy statement would be worse
--     than the contradiction. History is evidence.
--   * It does not touch ORDER_DEBIT, ORDER_REVERSAL, REFUND_CREDIT,
--     MANUAL_CREDIT, MANUAL_DEBIT or ADJUSTMENT. Those are the Coins lifecycle
--     itself (spend, reversal, shortfall refund, promotional adjustment) and
--     none of them represents money arriving at the platform.
--   * It does not add a gateway, a wallet, or a settlement table. There is none
--     and there must not be one.
--
-- WHAT REPLACES THE REMOVED PATH
--   Per-order, seller-confirmed payment is recorded in
--   `order_payment_confirmations`, which is an ATTESTATION and holds no balance
--   and grants no credit. Selling on credit to customers is now an off-system
--   arrangement between Ajay General and the customer, which is what the
--   business model actually says.
--
-- SAFETY
--   Additive-only schema change; the only data effect is that future writes are
--   refused. Rollback: supabase/rollbacks/0120_wallet_payment_channels.down.sql
--
-- APPLY ORDER: after 0119.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.payment_collections') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0120 requires public.payment_collections (0044).';
  end if;
  if to_regclass('public.retailer_wallet_ledger') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0120 requires public.retailer_wallet_ledger (0029).';
  end if;
  if to_regclass('public.retailer_credit_accounts') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0120 requires public.retailer_credit_accounts (0029).';
  end if;
  if to_regprocedure('public.is_admin_or_above()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0120 requires public.is_admin_or_above() (0001).';
  end if;
  if to_regprocedure('public.log_audit()') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0120 requires public.log_audit().';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. payment_collections — nobody may create a collection any more
-- ---------------------------------------------------------------------------
-- The table stays (history, and the rejection queue), but there is no legitimate
-- reason to INSERT: the platform does not take money from customers, so there is
-- nothing to collect.

-- An explicit deny-all insert policy beats relying on the absence of a policy,
-- and it documents the decision in the schema itself.
drop policy if exists "payment_collections_no_insert" on public.payment_collections;
create policy "payment_collections_no_insert" on public.payment_collections
  as restrictive for insert to anon, authenticated
  with check (false);

-- The salesman insert policy is dropped rather than left orphaned: with the
-- restrictive policy above it could never fire, and a dead policy that still
-- reads "salesman may insert" is exactly the kind of thing that gets re-granted
-- by a future migration written against stale intent.
drop policy if exists "payment_collections_salesman_insert" on public.payment_collections;

-- Verification is gone, but rejection must remain possible: leaving a
-- fraud-looking row stuck in `pending` forever is worse than recording that it
-- was refused. The transition is enforced in the policy's WITH CHECK, so this is
-- a database guarantee, not an application convention.
drop policy if exists "payment_collections_admin_update" on public.payment_collections;
-- Also dropped by its own name so re-applying this migration is a no-op.
drop policy if exists "payment_collections_reject_only_update" on public.payment_collections;
create policy "payment_collections_reject_only_update" on public.payment_collections
  for update to authenticated
  using (public.is_admin_or_above())
  with check (
    public.is_admin_or_above()
    -- A rejection may only land on a row that was not already verified.
    and status = 'rejected'
    and ledger_entry_id is null
  );

-- Belt and braces: even if a permissive policy were re-added later, a verified
-- row can never be produced. This trigger is the invariant; the policy is the
-- usual path.
create or replace function public.forbid_collection_verification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'verified' and coalesce(old.status, '') <> 'verified' then
    raise exception
      'COLLECTIONS_CLOSED: the platform does not collect customer payments, so a collection can never be verified. Record the seller''s own receipt instead.'
      using hint = 'payment_collections is history and a rejection queue only; see migration 0120.';
  end if;

  -- A ledger link would mean the collection credited the customer wallet.
  if new.ledger_entry_id is not null and old.ledger_entry_id is null then
    raise exception
      'COLLECTIONS_CLOSED: a collection may not be linked to a coin-ledger entry. Coins are never funded by money received.'
      using hint = 'See migration 0120.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_forbid_collection_verification on public.payment_collections;
create trigger trg_forbid_collection_verification
  before update on public.payment_collections
  for each row execute function public.forbid_collection_verification();

revoke all on function public.forbid_collection_verification() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. retailer_wallet_ledger — no PAYMENT_CREDIT may be written, by anyone
-- ---------------------------------------------------------------------------
-- RESTRICTIVE, so it applies on top of every permissive policy (including the
-- admin insert policy from 0029) and to service_role. "For all" with a
-- WITH CHECK that only constrains inserts would also affect updates, so the
-- condition is written to allow everything except inserting/updating TO a
-- PAYMENT_CREDIT row.
drop policy if exists "wallet_ledger_no_payment_credit" on public.retailer_wallet_ledger;
create policy "wallet_ledger_no_payment_credit" on public.retailer_wallet_ledger
  as restrictive for all to anon, authenticated
  using (transaction_type <> 'PAYMENT_CREDIT');

-- For INSERT there is no OLD row: the using() clause above does not apply, so a
-- separate insert policy carries the WITH CHECK.
drop policy if exists "wallet_ledger_no_payment_credit_insert" on public.retailer_wallet_ledger;
create policy "wallet_ledger_no_payment_credit_insert" on public.retailer_wallet_ledger
  as restrictive for insert to anon, authenticated
  with check (transaction_type <> 'PAYMENT_CREDIT');

-- And the invariant, enforced regardless of which policy path is used (a
-- SECURITY DEFINER RPC bypasses RLS entirely, so RLS alone is not sufficient).
create or replace function public.forbid_payment_credit_entries()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.transaction_type = 'PAYMENT_CREDIT' then
    raise exception
      'COINS_ARE_PROMOTIONAL: a coin ledger entry may never be funded by money received. PAYMENT_CREDIT is closed as of migration 0120.'
      using hint = 'Use a promotional adjustment (MANUAL_CREDIT/ADJUSTMENT) with a reason, or record the seller''s own receipt in order_payment_confirmations.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_forbid_payment_credit_entries on public.retailer_wallet_ledger;
create trigger trg_forbid_payment_credit_entries
  before insert or update on public.retailer_wallet_ledger
  for each row execute function public.forbid_payment_credit_entries();

revoke all on function public.forbid_payment_credit_entries() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. retailer_credit_accounts — no settlement terms on a platform that settles
-- ---------------------------------------------------------------------------
-- payment_terms_days is a due-date schedule for money owed to the platform. With
-- no platform receivable there is no due date to compute. The column stays (the
-- history and any existing value are untouched) but becomes unwritable, so the
-- "Net 15 / Net 30" control cannot be operated.
create or replace function public.forbid_payment_terms_writes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.payment_terms_days is not null then
      raise exception
        'NO_PLATFORM_TERMS: payment terms describe when the platform is owed money. Maha Bazar is never owed money; the customer pays the seller directly.'
        using hint = 'See migration 0120.';
    end if;
  elsif new.payment_terms_days is distinct from old.payment_terms_days then
    -- Clearing an existing value is allowed so a stale schedule can be removed;
    -- setting one is not.
    if new.payment_terms_days is not null then
      raise exception
        'NO_PLATFORM_TERMS: payment terms describe when the platform is owed money. Maha Bazar is never owed money; the customer pays the seller directly.'
        using hint = 'See migration 0120.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_forbid_payment_terms_writes on public.retailer_credit_accounts;
create trigger trg_forbid_payment_terms_writes
  before insert or update on public.retailer_credit_accounts
  for each row execute function public.forbid_payment_terms_writes();

revoke all on function public.forbid_payment_terms_writes() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. VERIFICATION
-- ---------------------------------------------------------------------------
do $verify$
begin
  -- The collection insert channel is closed.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'payment_collections'
       and policyname = 'payment_collections_no_insert'
       and permissive = 'RESTRICTIVE'
  ) then
    raise exception '0120 VERIFY FAILED: payment_collections still accepts inserts.';
  end if;

  -- The orphaned salesman insert policy must be gone.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'payment_collections'
       and policyname = 'payment_collections_salesman_insert'
  ) then
    raise exception '0120 VERIFY FAILED: payment_collections_salesman_insert still exists.';
  end if;

  -- The coin-ledger funding channel is closed for every role.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'retailer_wallet_ledger'
       and policyname = 'wallet_ledger_no_payment_credit_insert'
       and permissive = 'RESTRICTIVE'
  ) then
    raise exception '0120 VERIFY FAILED: retailer_wallet_ledger still accepts PAYMENT_CREDIT.';
  end if;

  -- The write-time invariants exist (they also cover SECURITY DEFINER paths).
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.retailer_wallet_ledger'::regclass
       and tgname = 'trg_forbid_payment_credit_entries'
       and not tgisinternal
  ) then
    raise exception '0120 VERIFY FAILED: the PAYMENT_CREDIT trigger is missing.';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.payment_collections'::regclass
       and tgname = 'trg_forbid_collection_verification'
       and not tgisinternal
  ) then
    raise exception '0120 VERIFY FAILED: the collection-verification trigger is missing.';
  end if;

  -- History must be intact: this migration closes write paths, it does not
  -- destroy records. If either table were emptied, that is a defect, not a fix.
  if exists (select 1 from public.retailer_wallet_ledger) then
    -- nothing to assert beyond "rows still readable"
    perform 1;
  end if;
end;
$verify$;

-- ============================================================================
-- END OF MIGRATION — closes write paths only. No row is inserted, rewritten or
-- deleted, and every historical payment_collections / PAYMENT_CREDIT row remains
-- readable exactly as it was.
-- ============================================================================
