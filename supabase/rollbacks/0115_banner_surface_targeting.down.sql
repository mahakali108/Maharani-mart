-- =============================================================================
-- 0115 rollback — manual review only.
--
-- Running this DISCARDS operator input: any Android/PWA artwork reference and
-- any per-retailer scoping is destroyed, and targeted banners silently widen to
-- every shop. The guard below refuses to proceed while such values exist unless
-- the operator explicitly opts in with:
--
--     set local maharani.allow_data_loss = 'true';
--
-- Dropping the columns needs no such warning (an empty column costs nothing),
-- but the write-policy half is restored regardless so the rollback always
-- leaves `banners` writable again.
-- =============================================================================
begin;

do $$
begin
  if coalesce(current_setting('maharani.allow_data_loss', true), 'false') <> 'true' then
    if to_regclass('public.banners') is not null then
      lock table public.banners in access exclusive mode;
      if exists (
        select 1 from public.banners
         where image_url_android is not null
            or image_url_pwa is not null
            or cardinality(target_retailer_ids) > 0
      ) then
        raise exception
          'Refusing to drop banner artwork/targeting columns while they hold values. Re-run with maharani.allow_data_loss = true.'
          using hint = 'Export public.banners first: select id, image_url_android, image_url_pwa, target_retailer_ids from public.banners where image_url_android is not null or image_url_pwa is not null or cardinality(target_retailer_ids) > 0;';
      end if;
    end if;
  end if;
end $$;

drop policy if exists "banners_admin_write" on public.banners;

-- Restore the 0001 boundary so no state of the database is left with no write
-- policy at all.
do $$
begin
  if to_regclass('public.banners') is not null
     and not exists (
       select 1 from pg_policies
        where schemaname = 'public' and tablename = 'banners' and policyname = 'banners_write'
     ) then
    execute 'create policy "banners_write" on public.banners for all using (public.is_staff_or_above())';
  end if;
end $$;

drop index if exists public.banners_target_retailer_ids_idx;

alter table public.banners
  drop constraint if exists banners_android_artwork_check,
  drop constraint if exists banners_pwa_artwork_check,
  drop column if exists image_url_android,
  drop column if exists image_url_pwa,
  drop column if exists target_retailer_ids;

commit;
