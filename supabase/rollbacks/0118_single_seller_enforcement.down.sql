-- ============================================================================
-- ROLLBACK for 0118_single_seller_enforcement
-- ============================================================================
--
-- WHAT THIS RESTORES
--   Removes the cardinality index, the activation guard and the status function,
--   returning public.sellers to the state 0110 left it in: no creation path in
--   the application, but no table-level cardinality rule either.
--
-- WHY THAT IS SAFE (and why this rollback discards no data)
--   0118 deletes no row, alters no column and inserts nothing. Rolling it back
--   therefore loses nothing: the sellers table, every historical row, offer,
--   ledger entry and shipment is untouched by both directions.
--
--   Note what the rollback does NOT do: it does not re-open seller creation.
--   After running this, migration 0110 is still in force, so the signup path
--   still refuses a seller account and the invitation RPCs are still revoked.
--   Removing 0118 weakens the "only one active seller" guarantee; it does not
--   restore the marketplace.
--
-- WHEN TO USE IT
--   Only if the cardinality rule itself is wrong — for example if the owner
--   lawfully restructures the business into more than one selling entity and has
--   reviewed the disclosure changes that must accompany it. It is NOT a way to
--   work around a SINGLE_SELLER_VIOLATION error: that error means the data does
--   not match the business model, and the fix is to suspend the extra rows, not
--   to remove the guard.
--
--   Because using this script deliberately permits a state the business model
--   forbids, it is behind the same explicit opt-in as 0114's data-loss guard.
--
-- RUN
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 \
--        -v allow_model_change=true \
--        -f supabase/rollbacks/0118_single_seller_enforcement.down.sql
-- ============================================================================

\set ON_ERROR_STOP on

begin;

do $guard$
begin
  -- Set the psql variable with -v allow_model_change=true to proceed.
  if coalesce(current_setting('maharani.allow_model_change', true), '') <> 'true' then
    raise exception
      'REFUSED: rolling back 0118 permits more than one active seller, which the single-seller business model forbids. Re-run with -c "set maharani.allow_model_change = ''true''" only after the business model change is approved.'
      using hint = 'This is a model change, not a repair.';
  end if;
end;
$guard$;

-- 1. Trigger (dropped before its function).
drop trigger if exists trg_enforce_single_active_seller on public.sellers;

-- 2. Trigger function.
drop function if exists public.enforce_single_active_seller();

-- 3. The cardinality index.
drop index if exists public.uq_sellers_single_active;

-- 4. The status projection.
drop function if exists public.single_seller_status();

commit;
