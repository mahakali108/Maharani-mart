-- Manual review only. Restoring earlier settings is preferable to dropping storefront configuration.
begin;
do $$ begin
  if coalesce(current_setting('maharani.allow_data_loss', true), 'false') <> 'true' then
    if to_regclass('public.storefront_ui_translations') is not null then
      lock table public.storefront_ui_translations in access exclusive mode;
      if exists (select 1 from public.storefront_ui_translations) then
        raise exception 'Refusing to drop storefront_ui_translations without maharani.allow_data_loss = true';
      end if;
    end if;
    if to_regclass('public.storefront_appearance_settings') is not null then
      lock table public.storefront_appearance_settings in access exclusive mode;
      if exists (select 1 from public.storefront_appearance_settings where updated_by is not null) then
        raise exception 'Refusing to drop customized storefront_appearance_settings without maharani.allow_data_loss = true';
      end if;
    end if;
    if to_regclass('public.storefront_home_sections') is not null then
      lock table public.storefront_home_sections in access exclusive mode;
      if exists (select 1 from public.storefront_home_sections where updated_by is not null) then
        raise exception 'Refusing to drop customized storefront_home_sections without maharani.allow_data_loss = true';
      end if;
    end if;
  end if;
end $$;

drop function if exists public.admin_upsert_storefront_translation(text, text, text);
drop function if exists public.admin_save_storefront_appearance(text, text, boolean, boolean, text, text, text, text, text, text, text);
drop function if exists public.admin_save_storefront_section(text, text, text, integer, boolean);
drop table if exists public.storefront_ui_translations;
drop table if exists public.storefront_appearance_settings;
drop table if exists public.storefront_home_sections;
commit;
