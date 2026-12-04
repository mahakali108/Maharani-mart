-- ============================================================================
-- ROLLBACK for 0121_order_payment_confirmation
-- ============================================================================
--
-- WHAT THIS RESTORES
--   Drops `order_payment_confirmations` and its bound-enforcement function,
--   returning the schema to the state 0120 left it in.
--
-- WHAT IT LOSES
--   Every row is destroyed: which orders the seller reported as paid, by what
--   method, for how much, and who attested to it.
--
--   Nothing derives from those rows. They are not a balance, not a credit, and no
--   wallet or collection calculation reads them — so dropping the table cannot
--   corrupt a financial total or hide a liability. That is only true BECAUSE this
--   table was built as an attestation. What is lost is evidence, not money.
--
--   The real money did not move back. Ajay General still received it. Deleting
--   the record makes the books less reconciled, not more.
--
-- WHEN TO USE IT
--   Only to recover from a defective 0121 deployment, before administrators have
--   started recording confirmations. It does NOT re-open the payment channels
--   closed by 0120 — those need 0120's own rollback and its model-change opt-in.
--
-- RUN
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 \
--        -f supabase/rollbacks/0121_order_payment_confirmation.down.sql
-- ============================================================================

\set ON_ERROR_STOP on

begin;

-- Refuse a silently-destructive rollback: with confirmations recorded, dropping
-- the table destroys audit evidence for which no other copy exists.
do $guard$
begin
  if to_regclass('public.order_payment_confirmations') is not null then
    if exists (select 1 from public.order_payment_confirmations) then
      if coalesce(current_setting('maharani.allow_evidence_loss', true), '') <> 'true' then
        raise exception
          'REFUSED: order_payment_confirmations contains rows. Dropping it destroys the only record of seller-confirmed payments (the money itself is unaffected).'
          using hint = 'Export the rows first, then re-run with maharani.allow_evidence_loss = ''true'' if the loss is understood.';
      end if;
    end if;
  end if;
end;
$guard$;

drop trigger if exists trg_audit_order_payment_confirmations
  on public.order_payment_confirmations;
drop trigger if exists trg_enforce_order_payment_confirmation_bounds
  on public.order_payment_confirmations;

drop function if exists public.enforce_order_payment_confirmation_bounds();

drop table if exists public.order_payment_confirmations;

commit;
