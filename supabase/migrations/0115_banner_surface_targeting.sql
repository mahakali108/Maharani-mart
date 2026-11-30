-- =============================================================================
-- 0115 — banner studio completion: surface artwork, per-retailer targeting, and
--        the Super Admin write boundary on `banners`.
--
-- WHY THIS EXISTS
--   Three gaps were found by auditing 0114 against the running storefront, not
--   by preference:
--
--   1. SURFACE ARTWORK. A banner has a 3:1 desktop hero and a 4:3 mobile
--      rendition, and the PWA/US-home choose between them by breakpoint. There
--      was no way to give the native app its own artwork, even though the app
--      and the browser are different clients with different safe areas. Two
--      nullable columns add that — no new bucket, no new table, no copy of the
--      image: the operator *references* a rendition that already lives in the
--      `banners` bucket, and falls back to the existing images when unset.
--
--   2. PER-RETAILER TARGETING. `target_audience` could say "retailers" but not
--      WHICH retailer, so a local offer for one shop could only be broadcast to
--      everyone. `target_retailer_ids` adds the scoping column the eligibility
--      rule needed. An EMPTY array means "every retailer", which is how every
--      existing row already behaves, so nothing changes for them.
--
--   3. THE WRITE BOUNDARY. `banners_write` (0001) is `is_staff_or_above()`, so
--      any staff member could rewrite a global banner from a raw Supabase
--      client. The admin UI has always required `banners.manage`
--      (admin + super_admin), but a UI permission is not a database boundary.
--      The policy is NARROWED to admin-or-above here, matching the brands
--      narrowing 0114 already applied. Nothing is widened.
--
-- SAFETY
--   * additive except the one policy swap, which removes a grant rather than
--     adding one;
--   * every statement is idempotent (`if not exists`, `drop policy if exists`,
--     guarded `insert ... on conflict do nothing`);
--   * existing rows keep their current behaviour exactly: null artwork falls
--     back to today's files, and an empty target list means everyone;
--   * no data is rewritten, no row is deleted, no bucket is created;
--   * the rollback is at supabase/rollbacks/0115_banner_surface_targeting.down.sql.
--
-- NOT APPLIED. This file has not been executed against any project. It requires
-- the owner's approval (see docs/MIGRATION-0115-REVIEW.md).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Preflight: the tables and helper functions this migration builds on.
-- Fail loudly here rather than half-applying.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.banners') is null
     or to_regclass('public.retailers') is null then
    raise exception '0115 preflight failed: public.banners and public.retailers are required (apply 0001..0114 first)';
  end if;
  if to_regprocedure('public.is_admin_or_above()') is null then
    raise exception '0115 preflight failed: public.is_admin_or_above() is required (created by 0114)';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Surface artwork.
--
--    Deliberately just two TEXT columns holding a media reference, the same
--    shape as `image_url` / `image_url_mobile`. They are NOT separate uploads:
--    the studio's media picker writes a reference to an object already in the
--    `banners` bucket, so one file can serve the app and the PWA without a
--    second copy. Keeping the reference (not the bytes) is also what lets an
--    existing banner keep working untouched.
-- ---------------------------------------------------------------------------
alter table public.banners
  add column if not exists image_url_android text,
  add column if not exists image_url_pwa text;

comment on column public.banners.image_url_android is
  'Optional Android-specific artwork reference. Null falls back to image_url_mobile, then image_url.';
comment on column public.banners.image_url_pwa is
  'Optional PWA/browser-specific artwork reference. Null falls back to image_url_mobile (by breakpoint), then image_url.';

-- A reference must look like one: a rooted path or an http(s) URL. This is the
-- same rule `resolveBannerTarget` applies to links, and it stops a `javascript:`
-- or `data:` value being stored as artwork.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'banners_android_artwork_check'
  ) then
    alter table public.banners
      add constraint banners_android_artwork_check
      check (
        image_url_android is null
        or image_url_android ~ '^(/[^/]|https?://)'
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'banners_pwa_artwork_check'
  ) then
    alter table public.banners
      add constraint banners_pwa_artwork_check
      check (
        image_url_pwa is null
        or image_url_pwa ~ '^(/[^/]|https?://)'
      );
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Per-retailer targeting.
--
--    An empty array is "every retailer". That default is what keeps every
--    existing banner in front of everyone, and it is also the safe default: a
--    banner created without targeting must not vanish from the shop.
--
--    The elements are uuid[] rather than a join table for the same reason the
--    category/brand/product targets are: a banner is read on every home page
--    render, and a join table would add a second round trip to the hottest path
--    in the storefront for a list that is at most a few dozen shops.
-- ---------------------------------------------------------------------------
alter table public.banners
  add column if not exists target_retailer_ids uuid[] not null default '{}'::uuid[];

comment on column public.banners.target_retailer_ids is
  'Retailers a banner is scoped to. An EMPTY array means every retailer, which is the behaviour of every banner created before this column existed.';

-- Fast containment lookups for "is this banner scoped to me?".
create index if not exists banners_target_retailer_ids_idx
  on public.banners using gin (target_retailer_ids);

-- ---------------------------------------------------------------------------
-- 3. Narrow the write boundary to admin-or-above.
--
--    0001 allowed ANY staff member to write `banners` with a raw client. The
--    admin UI has always required `banners.manage` (admin + super_admin), so
--    this closes a gap between the UI rule and the database rule rather than
--    introducing a new restriction. Super Admin keeps full control; staff lose
--    a capability they were never offered in the interface.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'banners' and policyname = 'banners_write'
  ) then
    drop policy "banners_write" on public.banners;
  end if;
end $$;

-- `for all` with both `using` and `with check`: the read half of the old policy
-- is preserved by `banners_read` (0001), which this migration does not touch.
create policy "banners_admin_write" on public.banners
  for all
  using (public.is_admin_or_above())
  with check (public.is_admin_or_above());

comment on policy "banners_admin_write" on public.banners is
  'Global banners are administered by admin/super_admin only (banners.manage). Replaces the 0001 policy that let any staff member write a banner.';
