-- ============================================================================
-- 0116 — Super Admin system-usage observability (NOT APPLIED TO PRODUCTION)
-- ============================================================================
-- Adds measured, honest usage reporting for /admin/system-usage:
--
--   1. system_usage_snapshots — append-only history of measured database /
--      storage sizes so growth (bytes/day) and "estimated days until limit"
--      can be CALCULATED from real snapshots instead of invented.
--   2. super_admin_database_usage() — SECURITY DEFINER, service-role only.
--      Returns measured database size, per-table sizes/row estimates,
--      storage totals from storage.objects, and auth user counts. Row
--      counts from pg_class.reltuples are ESTIMATES and are labelled as
--      such by the application; sizes from pg_total_relation_size are
--      measured.
--
-- SAFETY
--   * additive only: one new table, one new function, comments.
--   * no existing row is inserted, updated or deleted; no policy is
--     weakened; no bucket is created.
--   * the function is revoked from public/anon/authenticated and granted
--     only to service_role, so it can be called solely from server code
--     that has already verified a Super Admin session. It never runs in
--     the browser.
--   * rollback: supabase/rollbacks/0116_super_admin_system_usage.down.sql
--   * NOT APPLIED. Requires the owner's approval before any project runs it.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Usage snapshots (growth history)
-- ---------------------------------------------------------------------------
create table if not exists public.system_usage_snapshots (
  id bigint generated always as identity primary key,
  captured_at timestamptz not null default now(),
  database_size_bytes bigint,
  storage_size_bytes bigint,
  storage_file_count bigint,
  auth_users_total bigint,
  source text not null default 'super_admin_database_usage',
  created_by uuid references public.profiles(id) on delete set null
);

create index if not exists idx_system_usage_snapshots_captured
  on public.system_usage_snapshots (captured_at desc);

alter table public.system_usage_snapshots enable row level security;

-- Super Admins may read history; writes happen only through the
-- service-role server path (no client insert policy).
drop policy if exists "system_usage_snapshots_super_admin_read" on public.system_usage_snapshots;
create policy "system_usage_snapshots_super_admin_read" on public.system_usage_snapshots
  for select using (public.current_user_role() = 'super_admin');

comment on table public.system_usage_snapshots is
  'Measured database/storage size history for Super Admin growth estimates. Written by server code only; never edited by clients.';

-- ---------------------------------------------------------------------------
-- 2. Measured usage function (service-role only)
-- ---------------------------------------------------------------------------
create or replace function public.super_admin_database_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_db_size bigint;
  v_table_count int;
  v_total_rows bigint;
  v_largest jsonb;
  v_storage_bytes bigint;
  v_storage_files bigint;
  v_storage_by_bucket jsonb;
  v_largest_files jsonb;
  v_auth_total bigint;
  v_auth_30d bigint;
begin
  -- Measured database size (includes indexes, toast, etc.).
  select pg_database_size(current_database()) into v_db_size;

  -- Per-table measured sizes + estimated row counts (reltuples is an
  -- ANALYZE estimate, NOT an exact count — the app labels it estimated).
  select count(*), coalesce(sum(c.reltuples), 0)::bigint
    into v_table_count, v_total_rows
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind in ('r', 'p');

  select coalesce(jsonb_agg(t order by t.size_bytes desc), '[]'::jsonb)
    into v_largest
    from (
      select c.relname as table_name,
             pg_total_relation_size(c.oid) as size_bytes,
             greatest(c.reltuples, 0)::bigint as rows_estimate,
             s.last_analyze as last_analyze,
             s.last_autoanalyze as last_autoanalyze
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        left join pg_stat_user_tables s on s.relid = c.oid
       where n.nspname = 'public' and c.relkind in ('r', 'p')
       order by pg_total_relation_size(c.oid) desc
       limit 15
    ) t;

  -- Measured storage totals from the storage catalog. metadata->>'size'
  -- is the object size recorded at upload; objects without it count as
  -- files with unknown size (reported, never guessed).
  select coalesce(sum((o.metadata->>'size')::bigint), 0), count(*)
    into v_storage_bytes, v_storage_files
    from storage.objects o;

  select coalesce(jsonb_agg(b order by b.size_bytes desc), '[]'::jsonb)
    into v_storage_by_bucket
    from (
      select o.bucket_id as bucket,
             count(*) as file_count,
             coalesce(sum((o.metadata->>'size')::bigint), 0) as size_bytes
        from storage.objects o
       group by o.bucket_id
    ) b;

  select coalesce(jsonb_agg(f order by f.size_bytes desc), '[]'::jsonb)
    into v_largest_files
    from (
      select o.bucket_id as bucket,
             o.name as name,
             (o.metadata->>'size')::bigint as size_bytes,
             o.updated_at as updated_at
        from storage.objects o
       where o.metadata->>'size' is not null
       order by (o.metadata->>'size')::bigint desc
       limit 10
    ) f;

  -- Auth user counts (measured from auth.users; login/OTP event counts
  -- are NOT stored here and remain unavailable in the app).
  select count(*), count(*) filter (where u.created_at >= now() - interval '30 days')
    into v_auth_total, v_auth_30d
    from auth.users u;

  return jsonb_build_object(
    'generated_at', now(),
    'database_size_bytes', v_db_size,
    'table_count', v_table_count,
    'total_rows_estimate', v_total_rows,
    'largest_tables', v_largest,
    'storage_size_bytes', v_storage_bytes,
    'storage_file_count', v_storage_files,
    'storage_by_bucket', v_storage_by_bucket,
    'largest_files', v_largest_files,
    'auth_users_total', v_auth_total,
    'auth_users_created_30d', v_auth_30d
  );
end;
$$;

revoke all on function public.super_admin_database_usage() from public, anon, authenticated;
grant execute on function public.super_admin_database_usage() to service_role;

comment on function public.super_admin_database_usage() is
  'Service-role-only measured usage for /admin/system-usage. Row counts are ANALYZE estimates; sizes are measured. Never granted to browser roles.';
