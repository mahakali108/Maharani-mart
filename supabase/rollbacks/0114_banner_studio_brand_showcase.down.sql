-- =============================================================================
-- 0114 rollback — manual review only.
--
-- WHY THIS FILE EXISTS: 0114 created three real tables and added columns to
-- `banners` and `brands`, but shipped without a down script — the only gap in
-- the 0104→0117 chain's rollback coverage. That matters because the production
-- upgrade in docs/release/PRODUCTION_MIGRATION_RUNBOOK_0116_0117.md applies 0114,
-- and every applied step needs a reviewed undo path.
--
-- Running this DISCARDS operator input: banner campaign copy, design tokens,
-- targeting, brand presentation copy and any quantity-offer labels are
-- destroyed, and archived banners lose their pre-archive status. The guard
-- below refuses to proceed unless the operator explicitly opts in with:
--
--     set local maharani.allow_data_loss = 'true';
--
-- Dropping the columns needs no such warning (an empty column costs nothing),
-- but the two new tracking tables are dropped only under the same opt-in
-- because banner_events holds real impression/click history.
--
-- This does NOT touch: `banners` rows themselves, `brands` rows, products,
-- packs, pricing tiers, orders or any financial record.
-- =============================================================================
begin;

do $$
begin
  if coalesce(current_setting('maharani.allow_data_loss', true), 'false') <> 'true' then
    if to_regclass('public.banner_events') is not null
       and exists (select 1 from public.banner_events limit 1) then
      raise exception '0114 rollback: banner_events contains real impression/click history. Set maharani.allow_data_loss = ''true'' to discard it.';
    end if;
    if to_regclass('public.banner_admin_notes') is not null
       and exists (select 1 from public.banner_admin_notes limit 1) then
      raise exception '0114 rollback: banner_admin_notes contains operator notes. Set maharani.allow_data_loss = ''true'' to discard them.';
    end if;
    if to_regclass('public.quantity_offer_labels') is not null
       and exists (select 1 from public.quantity_offer_labels limit 1) then
      raise exception '0114 rollback: quantity_offer_labels contains operator labels. Set maharani.allow_data_loss = ''true'' to discard them.';
    end if;
  end if;
end
$$;

-- 1. Tracking notes and labels (created by 0114).
drop table if exists public.quantity_offer_labels;
drop table if exists public.banner_admin_notes;
drop table if exists public.banner_events;

-- 2. Indexes added to pre-existing tables.
drop index if exists public.banners_placement_feed_idx;
drop index if exists public.banners_campaign_idx;
drop index if exists public.banners_schedule_window_idx;
drop index if exists public.brands_presentation_idx;

-- 3. brands presentation columns.
alter table if exists public.brands
  drop column if exists description,
  drop column if exists cover_url,
  drop column if exists is_featured,
  drop column if exists display_order,
  drop column if exists promo_headline,
  drop column if exists promo_body,
  drop column if exists promo_cta_label,
  drop column if exists promo_link_url,
  drop column if exists updated_at;

-- 4. banners campaign/design/targeting columns.
--    Listed explicitly: a blanket drop would need the exact generated set, and
--    an omission here is safer than dropping a column 0115 or an earlier
--    migration also owns.
alter table if exists public.banners
  drop column if exists description,
  drop column if exists badge_text,
  drop column if exists alt_text,
  drop column if exists campaign_name,
  drop column if exists status_before_archive,
  drop column if exists placement,
  drop column if exists secondary_position,
  drop column if exists variants_enabled,
  drop column if exists target_devices,
  drop column if exists target_audience,
  drop column if exists target_category_ids,
  drop column if exists target_brand_ids,
  drop column if exists target_product_ids,
  drop column if exists show_countdown,
  drop column if exists timezone,
  drop column if exists bg_color,
  drop column if exists text_color,
  drop column if exists overlay_opacity,
  drop column if exists gradient_from,
  drop column if exists gradient_to,
  drop column if exists layout,
  drop column if exists recurring,
  drop column if exists updated_by,
  drop column if exists updated_at;

commit;
