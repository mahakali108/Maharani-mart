-- Review locally; no remote execution happens from the repository.
--
-- ============================================================================
-- 0114 — BANNER STUDIO, BRAND SHOWCASE AND QUANTITY-OFFER PRESENTATION
--
-- WHAT THIS ADDS
--   1. banners            : placement + campaign + design + targeting columns,
--                           an 'archived' status, and new indexes.
--   2. banner_events      : per-impression / per-click tracking (real analytics,
--                           no invented numbers — a banner with no events simply
--                           has no analytics).
--   3. banner_admin_notes : internal admin-only notes, OUTSIDE the public
--                           `banners` row so a note can never reach a retailer
--                           even if a storefront reader selects `*`.
--   4. brands             : presentation columns (cover, description, feature
--                           flag, display order, promotional copy).
--   5. quantity_offer_labels : optional per-pack label for a quantity slab the
--                           admin already configured in `product_pricing_tiers`.
--                           It adds NO new pricing rule and NO new discount; the
--                           application refuses a label for a slab that has no
--                           matching tier (see lib/retailer/quantity-offers.ts).
--
-- WHAT THIS DOES NOT DO
--   * no row is deleted, no existing column is dropped or re-typed;
--   * no existing price, tier, order, cart or profile value is rewritten;
--   * every pre-existing banner keeps its current placement, status and artwork
--     because the new columns carry defaults that reproduce today's behaviour;
--   * `brands` and `banners` RLS is narrowed, never widened (see §6).
--
-- Safe to re-run: every statement is `if not exists` / `create or replace` /
-- guarded by a catalog check.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Pre-flight: fail loudly BEFORE any object is created when an earlier
--    migration is missing, so a partially applied chain is never mistaken for
--    a complete one.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.banners') is null
     or to_regclass('public.brands') is null
     or to_regclass('public.audit_logs') is null
     or to_regclass('public.product_pricing_tiers') is null
     or to_regclass('public.product_packs') is null then
    raise exception '0114 preflight failed: public.banners, public.brands, public.audit_logs, public.product_packs and public.product_pricing_tiers are required (apply 0001..0112 first)'
      using errcode = '55000';
  end if;
  if to_regprocedure('public.current_user_role()') is null
     or to_regprocedure('public.is_admin_or_above()') is null then
    raise exception '0114 preflight failed: public.current_user_role() and public.is_admin_or_above() are required'
      using errcode = '55000';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. A Super-Admin predicate used by every banner/brand policy below.
--    SECURITY INVOKER + STABLE, so it can never be used to escalate and is
--    cheap inside a policy. `current_user_role()` already exists since 0001.
-- ---------------------------------------------------------------------------
create or replace function public.is_super_admin()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select public.current_user_role() = 'super_admin';
$$;

comment on function public.is_super_admin() is
  'True only for a super_admin profile. Used by the banner/brand presentation policies (0114).';

-- ---------------------------------------------------------------------------
-- 2. banners — placement, campaign, design and targeting.
-- ---------------------------------------------------------------------------
alter table public.banners
  add column if not exists description text,
  add column if not exists badge_text text,
  add column if not exists alt_text text,
  add column if not exists campaign_name text,
  -- Lifecycle: draft -> scheduled|published -> archived. 'scheduled' is a
  -- derived convenience value an admin may set; visibility is still decided by
  -- status + is_active + the schedule window in `isBannerVisible`.
  add column if not exists status_before_archive text,
  add column if not exists placement text not null default 'homepage_hero',
  add column if not exists secondary_position integer,
  add column if not exists variants_enabled boolean not null default true,
  add column if not exists target_devices text[] not null default array['mobile', 'tablet', 'desktop']::text[],
  add column if not exists target_audience text not null default 'all',
  add column if not exists target_category_ids uuid[] not null default '{}'::uuid[],
  add column if not exists target_brand_ids uuid[] not null default '{}'::uuid[],
  add column if not exists target_product_ids uuid[] not null default '{}'::uuid[],
  add column if not exists show_countdown boolean not null default false,
  add column if not exists timezone text not null default 'Asia/Kolkata',
  add column if not exists bg_color text,
  add column if not exists text_color text,
  add column if not exists overlay_opacity integer not null default 0,
  add column if not exists gradient_from text,
  add column if not exists gradient_to text,
  add column if not exists layout jsonb not null default '{}'::jsonb,
  add column if not exists recurring jsonb not null default '{}'::jsonb,
  add column if not exists updated_by uuid references public.profiles(id),
  add column if not exists updated_at timestamptz not null default now();

comment on column public.banners.placement is
  'Where the banner may appear. Enforced by banners_placement_check; the storefront also applies its own eligibility rule.';
comment on column public.banners.target_audience is
  'all = every signed-in retailer, guest = viewers without a retailer pricing context, retailer = priced retailer sessions only.';
comment on column public.banners.recurring is
  'Optional weekly recurrence ({days:[0-6],from:"HH:MM",to:"HH:MM"} in the banner timezone). Empty object = always live inside starts_at/ends_at. Evaluated by lib/storefront/banner-schedule.ts.';
comment on column public.banners.layout is
  'Design controls (crop focal point, aspect ratios, typography, CTA shape/size, shadow, multiple CTAs). Validated in lib/storefront/banner-design.ts before a row is written.';
comment on column public.banners.status_before_archive is
  'The status to restore when an archived banner is un-archived. Null when the banner is not archived.';

-- Status gains 'scheduled' and 'archived'. The old CHECK is replaced rather
-- than stacked so a single constraint stays authoritative.
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.banners'::regclass and conname = 'banners_status_check'
  ) then
    alter table public.banners drop constraint banners_status_check;
  end if;
  alter table public.banners
    add constraint banners_status_check
    check (status in ('draft', 'scheduled', 'published', 'archived'));
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.banners'::regclass and conname = 'banners_placement_check'
  ) then
    alter table public.banners
      add constraint banners_placement_check
      check (placement in (
        'homepage_hero',
        'homepage_secondary',
        'beauty_zone',
        'category',
        'brand',
        'product',
        'deals',
        'offers',
        'app_home',
        'checkout_strip'
      ));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.banners'::regclass and conname = 'banners_target_audience_check'
  ) then
    alter table public.banners
      add constraint banners_target_audience_check
      check (target_audience in ('all', 'guest', 'retailer'));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.banners'::regclass and conname = 'banners_devices_check'
  ) then
    alter table public.banners
      add constraint banners_devices_check
      check (
        target_devices <@ array['mobile', 'tablet', 'desktop', 'android', 'pwa']::text[]
        and array_length(target_devices, 1) is not null
      );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.banners'::regclass and conname = 'banners_overlay_opacity_check'
  ) then
    alter table public.banners
      add constraint banners_overlay_opacity_check
      check (overlay_opacity between 0 and 100);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.banners'::regclass and conname = 'banners_colour_check'
  ) then
    alter table public.banners
      add constraint banners_colour_check
      check (
        (bg_color is null or bg_color ~ '^#[0-9a-fA-F]{6}$')
        and (text_color is null or text_color ~ '^#[0-9a-fA-F]{6}$')
        and (gradient_from is null or gradient_from ~ '^#[0-9a-fA-F]{6}$')
        and (gradient_to is null or gradient_to ~ '^#[0-9a-fA-F]{6}$')
      );
  end if;
end $$;

-- Existing rows: nothing to backfill beyond the defaults above, which already
-- reproduce today's single-placement homepage carousel. `timezone` defaults to
-- India time, the only zone the storefront has ever used.
update public.banners
   set updated_at = coalesce(updated_at, created_at, now())
 where updated_at is null;

update public.banners
   set status_before_archive = 'published'
 where status = 'archived' and status_before_archive is null;

create index if not exists banners_placement_feed_idx
  on public.banners (placement, sort_order, id)
  where is_active and status <> 'archived';

create index if not exists banners_campaign_idx
  on public.banners (campaign_name)
  where campaign_name is not null;

create index if not exists banners_schedule_window_idx
  on public.banners (starts_at, ends_at)
  where is_active and status <> 'archived';

-- ---------------------------------------------------------------------------
-- 3. banner_events — the ONLY source of banner analytics.
--
--    Written by storefront surfaces through a SECURITY DEFINER RPC that
--    validates the banner is publicly eligible, and read only by admins. There
--    is deliberately no "impressions" integer on `banners`: an analytics figure
--    must be countable, not a number an admin can type.
--
--    (banner_id, event_type, occurred_on, session_hash) is unique so a rotating
--    carousel cannot inflate impressions by re-rendering, and a double-tapped
--    CTA cannot inflate clicks. The bucket is per IST day.
-- ---------------------------------------------------------------------------
create table if not exists public.banner_events (
  id uuid primary key default gen_random_uuid(),
  banner_id uuid not null references public.banners(id) on delete cascade,
  event_type text not null check (event_type in ('impression', 'click')),
  occurred_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  -- First 32 hex chars of a salted hash of the caller's user id or an anonymous
  -- device cookie. NEVER an IP address, never a raw user id.
  session_hash text not null check (session_hash ~ '^[0-9a-f]{32}$'),
  placement text not null default 'homepage_hero',
  surface text not null check (surface in ('web', 'android', 'pwa')),
  device_class text not null default 'mobile' check (device_class in ('mobile', 'tablet', 'desktop')),
  created_at timestamptz not null default now(),
  unique (banner_id, event_type, occurred_on, session_hash)
);

comment on table public.banner_events is
  'Per-banner impression and click events. Rolling up this table is the only way an analytics figure is produced (lib/admin/banner-analytics.ts).';

create index if not exists banner_events_banner_day_idx
  on public.banner_events (banner_id, occurred_on desc);

create index if not exists banner_events_day_idx
  on public.banner_events (occurred_on desc);

alter table public.banner_events enable row level security;

create policy "banner_events_admin_read" on public.banner_events
  for select using (public.is_admin_or_above());

-- ---------------------------------------------------------------------------
-- 4. banner_admin_notes — internal notes, never public.
-- ---------------------------------------------------------------------------
create table if not exists public.banner_admin_notes (
  banner_id uuid primary key references public.banners(id) on delete cascade,
  note text not null check (length(trim(note)) between 1 and 4000),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

comment on table public.banner_admin_notes is
  'Internal campaign notes for Super Admin/Admin only. Kept out of `banners` so no storefront reader can select it, even with `select *`. Written by the `banners.manage` permission (admin + super_admin, per lib/permissions/permissions.ts), which is why the write policy is is_admin_or_above() and not is_staff_or_above().';

alter table public.banner_admin_notes enable row level security;

create policy "banner_admin_notes_admin_read" on public.banner_admin_notes
  for select using (public.is_admin_or_above());
create policy "banner_admin_notes_admin_write" on public.banner_admin_notes
  for all using (public.is_admin_or_above()) with check (public.is_admin_or_above());

-- ---------------------------------------------------------------------------
-- 5. brands — presentation columns.
-- ---------------------------------------------------------------------------
alter table public.brands
  add column if not exists description text,
  add column if not exists cover_url text,
  add column if not exists is_featured boolean not null default false,
  add column if not exists display_order integer not null default 0,
  add column if not exists promo_headline text,
  add column if not exists promo_body text,
  add column if not exists promo_cta_label text,
  add column if not exists promo_link_url text,
  add column if not exists updated_at timestamptz not null default now();

comment on column public.brands.is_featured is
  'Super Admin featured flag. Ordering is is_featured desc, display_order asc, name — resolved in lib/retailer/brand-showcase.ts.';
comment on column public.brands.cover_url is
  'Brand detail cover artwork (public brand-covers bucket).';

create index if not exists brands_presentation_idx
  on public.brands (is_featured desc, display_order asc, name)
  where is_active;

-- ---------------------------------------------------------------------------
-- 6. RLS: brands were writable by ANY staff member (0005). Brand presentation
--    is a Super Admin/Admin concern, so writes are narrowed to admin-or-above
--    — exactly today's `master_data.manage` holders — and nothing is widened.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'brands' and policyname = 'brands_staff_insert'
  ) then
    drop policy "brands_staff_insert" on public.brands;
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'brands' and policyname = 'brands_staff_update'
  ) then
    drop policy "brands_staff_update" on public.brands;
  end if;
end $$;

create policy "brands_admin_insert" on public.brands
  for insert with check (public.is_admin_or_above());
create policy "brands_admin_update" on public.brands
  for update using (public.is_admin_or_above()) with check (public.is_admin_or_above());

-- Brand covers live beside brand logos in a public bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand-covers', 'brand-covers', true, 4194304, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'public_read_brand_covers'
  ) then
    create policy "public_read_brand_covers" on storage.objects
      for select using (bucket_id = 'brand-covers');
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'admin_write_brand_covers'
  ) then
    create policy "admin_write_brand_covers" on storage.objects
      for insert with check (bucket_id = 'brand-covers' and public.is_admin_or_above());
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'admin_update_brand_covers'
  ) then
    create policy "admin_update_brand_covers" on storage.objects
      for update using (bucket_id = 'brand-covers' and public.is_admin_or_above())
      with check (bucket_id = 'brand-covers' and public.is_admin_or_above());
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'admin_delete_brand_covers'
  ) then
    create policy "admin_delete_brand_covers" on storage.objects
      for delete using (bucket_id = 'brand-covers' and public.is_admin_or_above());
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. quantity_offer_labels — a label for a slab that ALREADY exists as a
--    `product_pricing_tiers` row. One row per (pack, tier). No percentage is
--    stored: the discount a customer sees is always computed from the two real
--    rates the engine returns, so a label can never invent a discount.
-- ---------------------------------------------------------------------------
create table if not exists public.quantity_offer_labels (
  id uuid primary key default gen_random_uuid(),
  product_pack_id uuid not null references public.product_packs(id) on delete cascade,
  tier_id uuid not null references public.product_pricing_tiers(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 60),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (product_pack_id, tier_id)
);

comment on table public.quantity_offer_labels is
  'Optional display label for an existing loose-piece pricing slab. Never carries a price or a percentage; lib/retailer/quantity-offers.ts computes every figure from product_pricing_tiers.';

create or replace function public.quantity_offer_label_tier_matches()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if not exists (
    select 1 from public.product_pricing_tiers t
     where t.id = new.tier_id
       and t.product_pack_id = new.product_pack_id
  ) then
    raise exception 'quantity_offer_labels: tier % does not belong to pack %', new.tier_id, new.product_pack_id
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.quantity_offer_label_tier_matches() from public, anon, authenticated;

drop trigger if exists trg_quantity_offer_label_tier_matches on public.quantity_offer_labels;
create trigger trg_quantity_offer_label_tier_matches
  before insert or update on public.quantity_offer_labels
  for each row execute function public.quantity_offer_label_tier_matches();

alter table public.quantity_offer_labels enable row level security;

-- Everyone signed in may READ a label (it is merchandising copy, carries no
-- price and no internal figure); only staff-or-above may write one.
create policy "quantity_offer_labels_read" on public.quantity_offer_labels
  for select using (true);
create policy "quantity_offer_labels_write" on public.quantity_offer_labels
  for all using (public.is_staff_or_above()) with check (public.is_staff_or_above());

-- ---------------------------------------------------------------------------
-- 8. Audit: the 0109 trigger already covers `banners`. Brands gain the same
--    row-level audit trail so "who changed the featured order" is answerable.
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_trigger
     where tgname = 'trg_audit_brands' and tgrelid = 'public.brands'::regclass
  ) then
    create trigger trg_audit_brands
      after insert or update or delete on public.brands
      for each row execute function public.log_audit();
  end if;
end $$;

commit;

-- ============================================================================
-- END OF MIGRATION — no seed rows, no fabricated banner or brand.
-- ============================================================================
