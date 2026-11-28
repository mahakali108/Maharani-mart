-- Review locally; no remote execution.
-- Maha Bazar by Maharani storefront experience controls:
--   1. storefront_home_sections: Super Admin configurable homepage section order & visibility
--   2. storefront_appearance_settings: Super Admin default theme, locale, Beauty Zone & logo/splash config
--   3. storefront_ui_translations: Super Admin bilingual (EN / HI) copy overrides
-- Every table enables RLS; mutations require authenticated Super Admin and record audit_logs.

begin;

-- Statement #1: fail-fast preflight check so out-of-order execution never creates partial objects.
do $$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.audit_logs') is null
     or to_regprocedure('public.current_user_role()') is null then
    raise exception '0112 preflight failed: prerequisite objects (public.profiles, public.audit_logs, public.current_user_role) are missing; apply migrations 0001..0111 first'
      using errcode = '55000';
  end if;
end $$;

create table if not exists public.storefront_home_sections (
  id uuid primary key default gen_random_uuid(),
  section_key text not null unique check (
    section_key in (
      'promo_banners',
      'categories',
      'beauty_zone',
      'special_offers',
      'best_sellers',
      'trending',
      'wholesale_deals',
      'recently_added',
      'popular_brands',
      'frequently_ordered',
      'recommended',
      'recently_viewed'
    )
  ),
  title_en text not null check (length(trim(title_en)) between 1 and 80),
  title_hi text not null check (length(trim(title_hi)) between 1 and 120),
  display_order integer not null check (display_order between 1 and 100),
  is_enabled boolean not null default true,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.storefront_home_sections enable row level security;
revoke all on public.storefront_home_sections from public, anon, authenticated;
grant select on public.storefront_home_sections to authenticated;

drop policy if exists storefront_home_sections_read on public.storefront_home_sections;
create policy storefront_home_sections_read
  on public.storefront_home_sections
  for select
  to authenticated
  using (auth.uid() is not null);

insert into public.storefront_home_sections (section_key, title_en, title_hi, display_order, is_enabled)
values
  ('promo_banners', 'Promotional Banners', 'प्रमोशनल बैनर', 1, true),
  ('categories', 'Shop by Category', 'श्रेणी के अनुसार खरीदें', 2, true),
  ('beauty_zone', 'Beauty Zone', 'ब्यूटी ज़ोन', 3, true),
  ('special_offers', 'Special Offers', 'विशेष ऑफ़र', 4, true),
  ('best_sellers', 'Best Sellers', 'सबसे ज़्यादा बिकने वाले', 5, true),
  ('trending', 'Trending Products', 'ट्रेंडिंग उत्पाद', 6, true),
  ('wholesale_deals', 'Wholesale Deals', 'थोक डील्स और स्लैब बचत', 7, true),
  ('recently_added', 'Recently Added', 'नए जोड़े गए उत्पाद', 8, true),
  ('popular_brands', 'Popular Brands', 'लोकप्रिय ब्रांड्स', 9, true),
  ('frequently_ordered', 'Frequently Ordered', 'बार-बार मँगाए गए', 10, true),
  ('recommended', 'Recommended Products', 'सुझाए गए उत्पाद', 11, true),
  ('recently_viewed', 'Recently Viewed', 'हाल ही में देखे गए', 12, true)
on conflict (section_key) do nothing;

create table if not exists public.storefront_appearance_settings (
  id uuid primary key default gen_random_uuid(),
  singleton_key text not null unique default 'default' check (singleton_key = 'default'),
  default_theme_mode text not null default 'system' check (default_theme_mode in ('light', 'dark', 'system')),
  default_locale text not null default 'en' check (default_locale in ('en', 'hi')),
  bilingual_enabled boolean not null default true,
  beauty_zone_enabled boolean not null default true,
  logo_asset_path text check (logo_asset_path is null or length(trim(logo_asset_path)) between 1 and 300),
  splash_light_asset_path text check (splash_light_asset_path is null or length(trim(splash_light_asset_path)) between 1 and 300),
  splash_dark_asset_path text check (splash_dark_asset_path is null or length(trim(splash_dark_asset_path)) between 1 and 300),
  splash_headline_en text not null default 'Maha Bazar by Maharani' check (length(trim(splash_headline_en)) between 1 and 80),
  splash_headline_hi text not null default 'Maha Bazar by Maharani' check (length(trim(splash_headline_hi)) between 1 and 120),
  splash_tagline_en text not null default 'Shop Smart. Live Better.' check (length(trim(splash_tagline_en)) between 1 and 140),
  splash_tagline_hi text not null default 'स्मार्ट खरीदारी। बेहतर ज़िंदगी।' check (length(trim(splash_tagline_hi)) between 1 and 180),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.storefront_appearance_settings enable row level security;
revoke all on public.storefront_appearance_settings from public, anon, authenticated;
grant select on public.storefront_appearance_settings to authenticated;

drop policy if exists storefront_appearance_read on public.storefront_appearance_settings;
create policy storefront_appearance_read
  on public.storefront_appearance_settings
  for select
  to authenticated
  using (auth.uid() is not null);

insert into public.storefront_appearance_settings (singleton_key)
values ('default')
on conflict (singleton_key) do nothing;

create table if not exists public.storefront_ui_translations (
  id uuid primary key default gen_random_uuid(),
  translation_key text not null unique check (
    translation_key ~ '^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$' and length(translation_key) <= 96
  ),
  value_en text not null check (length(trim(value_en)) between 1 and 300),
  value_hi text not null check (length(trim(value_hi)) between 1 and 400),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.storefront_ui_translations enable row level security;
revoke all on public.storefront_ui_translations from public, anon, authenticated;
grant select on public.storefront_ui_translations to authenticated;

drop policy if exists storefront_ui_translations_read on public.storefront_ui_translations;
create policy storefront_ui_translations_read
  on public.storefront_ui_translations
  for select
  to authenticated
  using (auth.uid() is not null);

create or replace function public.admin_save_storefront_section(
  p_section_key text,
  p_title_en text,
  p_title_hi text,
  p_display_order integer,
  p_is_enabled boolean
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.storefront_home_sections%rowtype;
  v_new public.storefront_home_sections%rowtype;
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin required' using errcode = '42501';
  end if;

  select * into v_old
  from public.storefront_home_sections
  where section_key = p_section_key
  for update;

  if not found then
    raise exception 'Unknown homepage section: %', p_section_key using errcode = '22023';
  end if;

  update public.storefront_home_sections
  set
    title_en = trim(p_title_en),
    title_hi = trim(p_title_hi),
    display_order = p_display_order,
    is_enabled = p_is_enabled,
    updated_by = auth.uid(),
    updated_at = now()
  where id = v_old.id
  returning * into v_new;

  insert into public.audit_logs (table_name, record_id, action, changed_by, old_data, new_data)
  values (
    'storefront_home_sections',
    v_new.id,
    'update',
    auth.uid(),
    to_jsonb(v_old),
    to_jsonb(v_new)
  );
end;
$$;

create or replace function public.admin_save_storefront_appearance(
  p_default_theme_mode text,
  p_default_locale text,
  p_bilingual_enabled boolean,
  p_beauty_zone_enabled boolean,
  p_logo_asset_path text,
  p_splash_light_asset_path text,
  p_splash_dark_asset_path text,
  p_splash_headline_en text,
  p_splash_headline_hi text,
  p_splash_tagline_en text,
  p_splash_tagline_hi text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.storefront_appearance_settings%rowtype;
  v_new public.storefront_appearance_settings%rowtype;
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin required' using errcode = '42501';
  end if;

  select * into v_old
  from public.storefront_appearance_settings
  where singleton_key = 'default'
  for update;

  update public.storefront_appearance_settings
  set
    default_theme_mode = trim(p_default_theme_mode),
    default_locale = trim(p_default_locale),
    bilingual_enabled = p_bilingual_enabled,
    beauty_zone_enabled = p_beauty_zone_enabled,
    logo_asset_path = nullif(trim(coalesce(p_logo_asset_path, '')), ''),
    splash_light_asset_path = nullif(trim(coalesce(p_splash_light_asset_path, '')), ''),
    splash_dark_asset_path = nullif(trim(coalesce(p_splash_dark_asset_path, '')), ''),
    splash_headline_en = trim(p_splash_headline_en),
    splash_headline_hi = trim(p_splash_headline_hi),
    splash_tagline_en = trim(p_splash_tagline_en),
    splash_tagline_hi = trim(p_splash_tagline_hi),
    updated_by = auth.uid(),
    updated_at = now()
  where id = v_old.id
  returning * into v_new;

  insert into public.audit_logs (table_name, record_id, action, changed_by, old_data, new_data)
  values (
    'storefront_appearance_settings',
    v_new.id,
    'update',
    auth.uid(),
    to_jsonb(v_old),
    to_jsonb(v_new)
  );
end;
$$;

create or replace function public.admin_upsert_storefront_translation(
  p_translation_key text,
  p_value_en text,
  p_value_hi text
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.storefront_ui_translations%rowtype;
  v_new public.storefront_ui_translations%rowtype;
  v_exists boolean := false;
begin
  if auth.uid() is null or public.current_user_role() is distinct from 'super_admin' then
    raise exception 'Super Admin required' using errcode = '42501';
  end if;

  select * into v_old
  from public.storefront_ui_translations
  where translation_key = trim(p_translation_key)
  for update;

  v_exists := found;

  insert into public.storefront_ui_translations (translation_key, value_en, value_hi, updated_by, updated_at)
  values (trim(p_translation_key), trim(p_value_en), trim(p_value_hi), auth.uid(), now())
  on conflict (translation_key) do update
  set
    value_en = excluded.value_en,
    value_hi = excluded.value_hi,
    updated_by = auth.uid(),
    updated_at = now()
  returning * into v_new;

  insert into public.audit_logs (table_name, record_id, action, changed_by, old_data, new_data)
  values (
    'storefront_ui_translations',
    v_new.id,
    case when v_exists then 'update' else 'insert' end,
    auth.uid(),
    case when v_exists then to_jsonb(v_old) else null end,
    to_jsonb(v_new)
  );
end;
$$;

revoke all on function
  public.admin_save_storefront_section(text, text, text, integer, boolean),
  public.admin_save_storefront_appearance(text, text, boolean, boolean, text, text, text, text, text, text, text),
  public.admin_upsert_storefront_translation(text, text, text)
from public, anon, authenticated;

grant execute on function
  public.admin_save_storefront_section(text, text, text, integer, boolean),
  public.admin_save_storefront_appearance(text, text, boolean, boolean, text, text, text, text, text, text, text),
  public.admin_upsert_storefront_translation(text, text, text)
to authenticated;

commit;
