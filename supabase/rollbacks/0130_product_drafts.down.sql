-- ============================================================================
-- ROLLBACK 0130 — BUSINESS ADMIN PRODUCT DRAFTS
-- ============================================================================
-- Removes ONLY what 0130 created:
--   * the three workflow RPCs,
--   * the write guard, its trigger and the two RLS helpers,
--   * the table (and therefore its four RLS policies).
--
-- It does not touch products, product_packs, categories, profiles or any object
-- owned by 0123–0129, and it cannot un-publish anything: an approved draft's
-- published product stays in the catalogue (it was created inactive, and
-- deactivating a live product is a business decision, not a rollback).
--
-- Before dropping the table this script reports how many drafts would be lost,
-- so an operator sees the data cost instead of discovering it afterwards.
-- ============================================================================
do $rollback$
declare
  v_drafts bigint := 0;
  v_approved bigint := 0;
begin
  if to_regclass('public.product_drafts') is null then
    raise notice '0130 rollback: product_drafts does not exist — nothing to do.';
    return;
  end if;

  execute 'select count(*) from public.product_drafts' into v_drafts;
  execute $q$select count(*) from public.product_drafts where status = 'approved'$q$ into v_approved;

  raise notice '0130 rollback: dropping % draft row(s), % of them approved (their products remain in the catalogue).',
    v_drafts, v_approved;
end;
$rollback$;

drop function if exists public.reject_product_draft(uuid, text);
drop function if exists public.approve_product_draft(uuid, text, numeric, numeric, text, numeric, jsonb);
drop function if exists public.submit_product_draft(uuid);

drop trigger if exists trg_guard_product_draft_writes on public.product_drafts;
drop function if exists public.guard_product_draft_writes();

drop table if exists public.product_drafts;

-- AFTER the table: its four RLS policies reference this helper, so dropping the
-- function first fails with "other objects depend on it". The policies go away
-- with the table, which is what makes this order correct.
drop function if exists public.is_product_draft_reviewer();
drop function if exists public.is_product_draft_author();

do $verify$
begin
  if to_regclass('public.product_drafts') is not null then
    raise exception '0130 rollback FAILED: product_drafts still exists.';
  end if;
  if to_regprocedure('public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)') is not null then
    raise exception '0130 rollback FAILED: approve_product_draft still exists.';
  end if;
  -- Untouched by this rollback, asserted so a partial run is obvious.
  if to_regclass('public.products') is null or to_regclass('public.product_packs') is null then
    raise exception '0130 rollback FAILED: it touched products/product_packs, which it must never do.';
  end if;
  raise notice '0130 rollback: product drafts removed; products and packs untouched.';
end;
$verify$;
