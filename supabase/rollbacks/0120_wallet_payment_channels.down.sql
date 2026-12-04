-- ============================================================================
-- ROLLBACK for 0120_wallet_payment_channels
-- ============================================================================
--
-- WHAT THIS RESTORES
--   Re-opens the money->Coins channels:
--     * payment_collections accepts inserts again (the salesman policy is
--       restored) and an administrator may verify a collection again;
--     * retailer_wallet_ledger accepts PAYMENT_CREDIT inserts again;
--     * retailer_credit_accounts accepts payment terms again.
--
-- WHAT IT REINTRODUCES, AND WHY THAT MATTERS
--   Verifying a collection, or recording a "top-up", reduces outstanding and
--   therefore RESTORES spendable Coins. Re-opening these paths means the platform
--   can once more fund customer discounts with cash it says it never receives,
--   and the customer-facing Coins policy would have to be walked back to
--   describing Coins as a payment balance.
--
--   Worse: once the application no longer calls these paths, restoring the
--   permissions creates a money-handling capability that nothing displays or
--   audits in the UI. A silent capability is a worse place to be than a closed
--   one. Prefer forward-fixing 0120 over rolling it back.
--
--   Rollback does NOT delete or reactivate any historical row: it changes which
--   writes are permitted, nothing more.
--
-- WHEN TO USE IT
--   Only if 0120 breaks a demo environment and there is a deliberate decision to
--   run the pre-0120 model again. Because that re-establishes platform payment
--   collection, it requires an explicit opt-in.
--
-- RUN
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 \
--        -c "set maharani.allow_model_change = 'true'" \
--        -f supabase/rollbacks/0120_wallet_payment_channels.down.sql
-- ============================================================================

\set ON_ERROR_STOP on

begin;

do $guard$
begin
  if coalesce(current_setting('maharani.allow_model_change', true), '') <> 'true' then
    raise exception
      'REFUSED: rolling back 0120 re-opens platform cash collection and money-funded Coins — the contradiction the business model forbids.'
      using hint = 'This is a model change, not just a policy revert. Re-run with maharani.allow_model_change = ''true'' only if that is the deliberate intent.';
  end if;
end;
$guard$;

-- ---------------------------------------------------------------------------
-- 3. restore payment terms
-- ---------------------------------------------------------------------------
drop trigger if exists trg_forbid_payment_terms_writes on public.retailer_credit_accounts;
drop function if exists public.forbid_payment_terms_writes();

-- ---------------------------------------------------------------------------
-- 2. restore PAYMENT_CREDIT writes
-- ---------------------------------------------------------------------------
drop trigger if exists trg_forbid_payment_credit_entries on public.retailer_wallet_ledger;
drop function if exists public.forbid_payment_credit_entries();
drop policy if exists "wallet_ledger_no_payment_credit" on public.retailer_wallet_ledger;
drop policy if exists "wallet_ledger_no_payment_credit_insert" on public.retailer_wallet_ledger;

-- ---------------------------------------------------------------------------
-- 1. restore collection insert + verification
-- ---------------------------------------------------------------------------
drop trigger if exists trg_forbid_collection_verification on public.payment_collections;
drop function if exists public.forbid_collection_verification();

drop policy if exists "payment_collections_no_insert" on public.payment_collections;
drop policy if exists "payment_collections_reject_only_update" on public.payment_collections;

-- Restored verbatim from 0044 so the rollback target is exactly the pre-0120 state.
drop policy if exists "payment_collections_salesman_insert" on public.payment_collections;
create policy "payment_collections_salesman_insert" on public.payment_collections
  for insert with check (
    current_user_role() = 'salesman'
    and collected_by = auth.uid()
    and is_retailer_assigned_to_current_salesman(retailer_id)
  );

drop policy if exists "payment_collections_admin_update" on public.payment_collections;
create policy "payment_collections_admin_update" on public.payment_collections
  for update using (is_admin_or_above())
  with check (is_admin_or_above());

commit;
