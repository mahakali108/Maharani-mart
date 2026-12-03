-- =============================================================================
-- 0116 — Android app distribution and automatic updates.
--
-- REVIEW-ONLY. This file has NOT been executed against any Supabase project.
-- Applying it requires the owner's explicit approval (see
-- docs/APP_DISTRIBUTION_AND_UPDATES.md).
--
-- WHAT THIS ADDS
--   1. app_releases          one row per Android build ever offered, with a
--                            monotonic versionCode, optional/recommended/
--                            mandatory mode, minimum supported version, source
--                            (private storage object OR external HTTPS URL),
--                            file size, SHA-256 and the PUBLIC signing
--                            certificate fingerprint.
--   2. app_release_uploads   short-lived, single-use upload tickets. A browser
--                            uploads bytes DIRECTLY to Supabase Storage with a
--                            signed upload URL, so a ~10 MB APK never crosses a
--                            Vercel function body limit.
--   3. app_release_events    append-only release audit history.
--   4. current_app_release() + app_release_history() — safe public projections
--                            that never expose bucket names or object paths.
--   5. publish/enable/disable/rollback functions — atomic current-release
--                            changes, Super Admin only, with audit rows.
--   6. a private `app-releases` storage bucket and Super-Admin-only policies.
--
-- SAFETY
--   * additive: no existing table, policy, bucket or row is changed;
--   * idempotent: every object is guarded, and re-running is safe;
--   * applicationId is NOT stored as a free-form value: the APK validator and
--     the Android client both pin `com.maharanitraders.app`;
--   * no private signing material is stored here. Only the public certificate
--     SHA-256 fingerprint may be recorded.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Preflight.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception '0116 preflight failed: public.profiles is required (apply 0001..0115 first)';
  end if;
  if to_regprocedure('public.is_super_admin()') is null then
    raise exception '0116 preflight failed: public.is_super_admin() is required (created by 0104/0114)';
  end if;
  if to_regclass('storage.buckets') is null then
    raise exception '0116 preflight failed: storage.buckets is required';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Releases.
-- ---------------------------------------------------------------------------
create table if not exists public.app_releases (
  id uuid primary key default gen_random_uuid(),
  platform text not null default 'android',
  version_name text not null,
  version_code integer not null,
  release_title text not null,
  release_notes text not null default '',
  min_supported_version_code integer not null default 1,
  min_supported_version_name text not null default '1.0.0',
  update_mode text not null default 'optional',
  status text not null default 'draft',
  is_current boolean not null default false,
  storage_bucket text,
  storage_path text,
  external_url text,
  file_name text,
  file_size_bytes bigint not null,
  sha256_checksum text not null,
  signing_certificate_sha256 text,
  uploaded_by uuid references public.profiles(id),
  uploaded_at timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references public.profiles(id),
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_releases_platform_check check (platform in ('android')),
  constraint app_releases_version_name_check check (version_name ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  constraint app_releases_version_code_check check (version_code >= 1),
  constraint app_releases_min_code_check check (
    min_supported_version_code >= 1 and min_supported_version_code <= version_code
  ),
  constraint app_releases_min_name_check check (min_supported_version_name ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  constraint app_releases_title_check check (length(trim(release_title)) between 1 and 140),
  constraint app_releases_notes_check check (length(release_notes) <= 8000),
  constraint app_releases_update_mode_check check (update_mode in ('optional', 'recommended', 'mandatory')),
  constraint app_releases_status_check check (status in ('draft', 'published', 'disabled')),
  constraint app_releases_size_check check (file_size_bytes > 0 and file_size_bytes <= 157286400),
  constraint app_releases_sha256_check check (sha256_checksum ~ '^[0-9a-f]{64}$'),
  constraint app_releases_cert_sha256_check check (
    signing_certificate_sha256 is null or signing_certificate_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint app_releases_source_check check (
    (storage_bucket is not null and storage_path is not null and external_url is null)
    or (external_url is not null and storage_bucket is null and storage_path is null)
  ),
  constraint app_releases_external_https_check check (
    external_url is null or external_url ~ '^https://'
  ),
  constraint app_releases_platform_version_unique unique (platform, version_code),
  constraint app_releases_storage_path_unique unique (storage_path)
);

comment on table public.app_releases is
  'Android distribution releases. One row per versionCode; the current published row is what the stable download link and the app update check resolve to.';
comment on column public.app_releases.signing_certificate_sha256 is
  'PUBLIC SHA-256 of the APK signing certificate (lowercase hex). Never a private key. Required before a release can become current.';
comment on column public.app_releases.min_supported_version_code is
  'Devices below this versionCode are force-updated even when update_mode is optional/recommended.';

-- One current release per platform. A rollback re-points this flag; it never
-- rewrites the release history or deletes a newer version.
create unique index if not exists app_releases_one_current_idx
  on public.app_releases (platform)
  where is_current;

create index if not exists app_releases_public_lookup_idx
  on public.app_releases (platform, status, version_code desc);

-- ---------------------------------------------------------------------------
-- 2. Upload tickets.
-- ---------------------------------------------------------------------------
create table if not exists public.app_release_uploads (
  id uuid primary key default gen_random_uuid(),
  bucket text not null default 'app-releases',
  object_path text not null unique,
  created_by uuid not null references public.profiles(id),
  file_name text not null,
  file_size_bytes bigint not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  consumed_at timestamptz,
  release_id uuid references public.app_releases(id),
  constraint app_release_uploads_size_check check (file_size_bytes > 0 and file_size_bytes <= 157286400)
);

comment on table public.app_release_uploads is
  'Single-use, short-lived authorization for a direct browser-to-Storage APK upload. Finalization consumes the ticket and creates the release row.';

-- ---------------------------------------------------------------------------
-- 3. Append-only release audit events.
-- ---------------------------------------------------------------------------
create table if not exists public.app_release_events (
  id bigint generated always as identity primary key,
  release_id uuid references public.app_releases(id),
  actor_id uuid references public.profiles(id),
  action text not null,
  before_data jsonb,
  after_data jsonb,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists app_release_events_release_idx
  on public.app_release_events (release_id, id desc);

-- ---------------------------------------------------------------------------
-- 4. RLS. Every table is closed to anon; only Super Admin may read/manage.
--
--    Policies call this module-local wrapper rather than referencing
--    public.is_super_admin() directly: 0104's rollback drops that shared helper,
--    and a direct policy dependency would make the historical rollback fail.
--    The wrapper is SECURITY INVOKER, so it grants no privilege of its own.
-- ---------------------------------------------------------------------------
create or replace function public.app_release_is_super_admin()
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  return public.is_super_admin();
end;
$$;

revoke all on function public.app_release_is_super_admin() from public, anon;
grant execute on function public.app_release_is_super_admin() to authenticated;

alter table public.app_releases enable row level security;
alter table public.app_release_uploads enable row level security;
alter table public.app_release_events enable row level security;

revoke all on public.app_releases from public, anon, authenticated;
revoke all on public.app_release_uploads from public, anon, authenticated;
revoke all on public.app_release_events from public, anon, authenticated;

grant select, insert, update on public.app_releases to authenticated;
grant select, insert, update on public.app_release_uploads to authenticated;
grant select on public.app_release_events to authenticated;

drop policy if exists app_releases_super_admin_read on public.app_releases;
create policy app_releases_super_admin_read on public.app_releases
  for select to authenticated using (public.app_release_is_super_admin());

drop policy if exists app_releases_super_admin_insert on public.app_releases;
create policy app_releases_super_admin_insert on public.app_releases
  for insert to authenticated with check (public.app_release_is_super_admin());

drop policy if exists app_releases_super_admin_update on public.app_releases;
create policy app_releases_super_admin_update on public.app_releases
  for update to authenticated using (public.app_release_is_super_admin()) with check (public.app_release_is_super_admin());

drop policy if exists app_release_uploads_super_admin_all on public.app_release_uploads;
create policy app_release_uploads_super_admin_all on public.app_release_uploads
  for all to authenticated using (public.app_release_is_super_admin()) with check (public.app_release_is_super_admin());

drop policy if exists app_release_events_super_admin_read on public.app_release_events;
create policy app_release_events_super_admin_read on public.app_release_events
  for select to authenticated using (public.app_release_is_super_admin());

-- ---------------------------------------------------------------------------
-- 5. Guarded writes and automatic audit.
-- ---------------------------------------------------------------------------
create or replace function public.app_releases_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.version_code <= coalesce(
      (select max(r.version_code) from public.app_releases r where r.platform = new.platform),
      0
    ) then
      raise exception 'versionCode % must be greater than every previously uploaded release',
        new.version_code using errcode = '23514';
    end if;
  else
    if new.platform is distinct from old.platform
       or new.version_code is distinct from old.version_code
       or new.version_name is distinct from old.version_name then
      raise exception 'platform, versionCode and versionName are immutable once uploaded' using errcode = '23514';
    end if;
    -- For a storage-hosted APK the certificate was derived from the bytes by
    -- the server, so it must not be replaceable by a typed value later.
    if old.storage_path is not null
       and new.signing_certificate_sha256 is distinct from old.signing_certificate_sha256 then
      raise exception 'the APK signing certificate is immutable for an uploaded release' using errcode = '23514';
    end if;
    -- A published release's identity is immutable. A different certificate
    -- requires an explicit draft/publish review, and it can only become live
    -- when no other published row uses a different identity.
    if old.status = 'published'
       and new.signing_certificate_sha256 is distinct from old.signing_certificate_sha256 then
      raise exception 'the signing certificate is immutable once a release is published' using errcode = '23514';
    end if;
  end if;

  if new.status = 'published'
     and exists (
       select 1
         from public.app_releases r
        where r.platform = new.platform
          and r.status = 'published'
          and r.id is distinct from new.id
          and r.signing_certificate_sha256 is distinct from new.signing_certificate_sha256
     ) then
    raise exception 'all published releases must use the approved signing certificate' using errcode = '23514';
  end if;

  new.updated_at := now();

  if new.status = 'disabled' then
    new.is_current := false;
    new.disabled_at := coalesce(new.disabled_at, now());
  end if;

  if new.is_current then
    if new.status <> 'published' then
      raise exception 'Only a published release can be current' using errcode = '23514';
    end if;
    if new.signing_certificate_sha256 is null then
      raise exception 'A signing certificate SHA-256 fingerprint is required before publication' using errcode = '23514';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;

  return new;
end;
$$;

create or replace function public.app_releases_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.app_release_events (release_id, actor_id, action, before_data, after_data)
  values (
    coalesce(new.id, old.id),
    auth.uid(),
    case tg_op
      when 'INSERT' then 'release.uploaded'
      when 'UPDATE' then 'release.updated'
      else 'release.deleted'
    end,
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
  );
  return null;
end;
$$;

create or replace function public.app_release_events_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'app release audit events are append-only' using errcode = '42501';
end;
$$;

drop trigger if exists app_releases_before_write on public.app_releases;
create trigger app_releases_before_write
  before insert or update on public.app_releases
  for each row execute function public.app_releases_before_write();

drop trigger if exists app_releases_audit on public.app_releases;
create trigger app_releases_audit
  after insert or update on public.app_releases
  for each row execute function public.app_releases_audit();

drop trigger if exists app_release_events_immutable on public.app_release_events;
create trigger app_release_events_immutable
  before update or delete on public.app_release_events
  for each row execute function public.app_release_events_immutable();

-- ---------------------------------------------------------------------------
-- 6. Public projections. SECURITY DEFINER because anon must not read the
--    table; they return only safe columns and only published rows.
-- ---------------------------------------------------------------------------
create or replace function public.current_app_release()
returns table (
  id uuid,
  version_name text,
  version_code integer,
  release_title text,
  release_notes text,
  min_supported_version_code integer,
  min_supported_version_name text,
  update_mode text,
  file_size_bytes bigint,
  sha256_checksum text,
  signing_certificate_sha256 text,
  published_at timestamptz,
  download_path text
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id,
         r.version_name,
         r.version_code,
         r.release_title,
         r.release_notes,
         r.min_supported_version_code,
         r.min_supported_version_name,
         r.update_mode,
         r.file_size_bytes,
         r.sha256_checksum,
         r.signing_certificate_sha256,
         r.published_at,
         '/download/apk'::text as download_path
    from public.app_releases r
   where r.platform = 'android'
     and r.status = 'published'
   -- The explicitly selected current release wins even when it is older than
   -- another published row (rollback). If the current row was disabled, fall
   -- back to the highest published release automatically.
   order by r.is_current desc, r.version_code desc
   limit 1;
$$;

create or replace function public.app_release_history(p_limit integer default 6)
returns table (
  id uuid,
  version_name text,
  version_code integer,
  release_title text,
  release_notes text,
  file_size_bytes bigint,
  sha256_checksum text,
  published_at timestamptz,
  is_current boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id,
         r.version_name,
         r.version_code,
         r.release_title,
         r.release_notes,
         r.file_size_bytes,
         r.sha256_checksum,
         r.published_at,
         r.is_current
    from public.app_releases r
   where r.platform = 'android'
     and r.status = 'published'
   order by r.version_code desc
   limit greatest(1, least(coalesce(p_limit, 6), 20));
$$;

revoke all on function public.current_app_release() from public, anon, authenticated;
revoke all on function public.app_release_history(integer) from public, anon, authenticated;
grant execute on function public.current_app_release() to service_role;
grant execute on function public.app_release_history(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 7. Super-Admin lifecycle operations. Each is atomic and audited.
-- ---------------------------------------------------------------------------
create or replace function public.set_current_app_release(
  p_release_id uuid,
  p_action text,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_release public.app_releases%rowtype;
begin
  select * into v_release from public.app_releases where id = p_release_id for update;
  if not found then
    raise exception 'Release not found' using errcode = 'P0002';
  end if;
  if v_release.status = 'draft' and p_action <> 'release.published' then
    raise exception 'A draft cannot be rolled back or enabled before its first publication' using errcode = '23514';
  end if;
  if v_release.signing_certificate_sha256 is null then
    raise exception 'Record the APK signing certificate SHA-256 before publication' using errcode = '23514';
  end if;

  update public.app_releases
     set is_current = false
   where platform = v_release.platform and is_current;

  update public.app_releases
     set is_current = true,
         status = 'published',
         published_at = coalesce(published_at, now()),
         published_by = auth.uid(),
         disabled_at = null
   where id = p_release_id;

  insert into public.app_release_events (release_id, actor_id, action, after_data, reason)
  values (
    p_release_id,
    auth.uid(),
    p_action,
    jsonb_build_object(
      'version_name', v_release.version_name,
      'version_code', v_release.version_code,
      'update_mode', v_release.update_mode,
      'min_supported_version_code', v_release.min_supported_version_code
    ),
    nullif(trim(coalesce(p_reason, '')), '')
  );
end;
$$;

revoke all on function public.set_current_app_release(uuid, text, text) from public, anon, authenticated;

create or replace function public.publish_app_release(p_release_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Super Admin authorization required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(116, 1);
  perform public.set_current_app_release(p_release_id, 'release.published', p_reason);
end;
$$;

create or replace function public.rollback_app_release(p_release_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_published_at timestamptz;
begin
  if not public.is_super_admin() then
    raise exception 'Super Admin authorization required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(116, 1);
  select published_at into v_published_at from public.app_releases where id = p_release_id;
  if not found then
    raise exception 'Release not found' using errcode = 'P0002';
  end if;
  if v_published_at is null then
    raise exception 'Only a previously published release can be rolled back to' using errcode = '23514';
  end if;
  perform public.set_current_app_release(p_release_id, 'release.rollback', p_reason);
end;
$$;

create or replace function public.disable_app_release(p_release_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Super Admin authorization required' using errcode = '42501';
  end if;
  update public.app_releases
     set status = 'disabled',
         is_current = false,
         disabled_at = now()
   where id = p_release_id;
  if not found then
    raise exception 'Release not found' using errcode = 'P0002';
  end if;
  insert into public.app_release_events (release_id, actor_id, action, reason)
  values (p_release_id, auth.uid(), 'release.disabled', nullif(trim(coalesce(p_reason, '')), ''));
end;
$$;

create or replace function public.enable_app_release(p_release_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Super Admin authorization required' using errcode = '42501';
  end if;
  update public.app_releases
     set status = 'published',
         disabled_at = null
   where id = p_release_id
     and published_at is not null;
  if not found then
    raise exception 'Only a previously published release can be re-enabled' using errcode = '23514';
  end if;
  insert into public.app_release_events (release_id, actor_id, action, reason)
  values (p_release_id, auth.uid(), 'release.enabled', nullif(trim(coalesce(p_reason, '')), ''));
end;
$$;

revoke all on function public.publish_app_release(uuid, text) from public, anon;
revoke all on function public.rollback_app_release(uuid, text) from public, anon;
revoke all on function public.disable_app_release(uuid, text) from public, anon;
revoke all on function public.enable_app_release(uuid, text) from public, anon;
grant execute on function public.publish_app_release(uuid, text) to authenticated;
grant execute on function public.rollback_app_release(uuid, text) to authenticated;
grant execute on function public.disable_app_release(uuid, text) to authenticated;
grant execute on function public.enable_app_release(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Private storage bucket for release APKs.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'app-releases',
  'app-releases',
  false,
  157286400,
  array['application/vnd.android.package-archive', 'application/octet-stream']
)
on conflict (id) do update
  set name = excluded.name,
      public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types,
      updated_at = now();

drop policy if exists app_releases_objects_super_admin_read on storage.objects;
create policy app_releases_objects_super_admin_read on storage.objects
  for select to authenticated
  using (bucket_id = 'app-releases' and public.app_release_is_super_admin());

drop policy if exists app_releases_objects_super_admin_insert on storage.objects;
create policy app_releases_objects_super_admin_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'app-releases' and public.app_release_is_super_admin());

drop policy if exists app_releases_objects_super_admin_update on storage.objects;
create policy app_releases_objects_super_admin_update on storage.objects
  for update to authenticated
  using (bucket_id = 'app-releases' and public.app_release_is_super_admin())
  with check (bucket_id = 'app-releases' and public.app_release_is_super_admin());

drop policy if exists app_releases_objects_super_admin_delete on storage.objects;
create policy app_releases_objects_super_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'app-releases' and public.app_release_is_super_admin());

commit;