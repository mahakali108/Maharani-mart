-- =============================================================================
-- 0011 — Rate limiting (server-side, atomic, database-backed)
-- =============================================================================
-- WHY IN POSTGRES INSTEAD OF MEMORY
--   Vercel runs many short-lived instances; an in-process counter is per-instance
--   and therefore not a limit. The limiter must survive cold starts, be shared by
--   every invocation, and be atomic under concurrency. A single upsert per hit
--   gives both properties without a second datastore (Redis is explicitly out of
--   scope: no new database).
--
-- SEMANTICS
--   Fixed window of `p_window_seconds`, bucketed by `floor(epoch / window)`.
--   `consume_rate_limit` inserts-or-increments in one statement and returns the
--   verdict, so two concurrent callers can never both read the same `hits`.
--   The bucket key is built by the CALLER from trusted server-side data only
--   (e.g. actor id + action, or hashed IP + route). Never put user-supplied text
--   straight into the bucket: it is a primary-key column.
--
-- RETENTION
--   Windows are pruned by `prune_rate_limit_windows()`. Call it from the
--   maintenance job; stale rows are inert but keep the table small.
-- =============================================================================

begin;

create table if not exists business.rate_limit_windows (
  bucket       text not null,
  window_start timestamptz not null,
  hits         integer not null default 1,
  constraint rate_limit_windows_bucket_sane check (length(bucket) between 1 and 200),
  constraint rate_limit_windows_hits_positive check (hits > 0),
  primary key (bucket, window_start)
);

create index if not exists rate_limit_windows_start_idx
  on business.rate_limit_windows (window_start);

-- Atomic "take one slot" primitive.
create or replace function business.consume_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns table (allowed boolean, remaining integer, reset_at timestamptz, current_hits integer)
language plpgsql
security definer
set search_path = business, pg_temp
as $$
declare
  v_window timestamptz;
  v_hits   integer;
begin
  if p_bucket is null or length(p_bucket) = 0 or length(p_bucket) > 200 then
    raise exception 'rate limit bucket must be 1..200 characters' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100000 then
    raise exception 'rate limit must be between 1 and 100000' using errcode = '22023';
  end if;
  if p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'rate limit window must be 1..86400 seconds' using errcode = '22023';
  end if;

  v_window := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds
  );

  insert into business.rate_limit_windows (bucket, window_start, hits)
  values (p_bucket, v_window, 1)
  on conflict (bucket, window_start)
    do update set hits = business.rate_limit_windows.hits + 1
  returning hits into v_hits;

  return query
    select v_hits <= p_limit,
           greatest(p_limit - v_hits, 0),
           v_window + make_interval(secs => p_window_seconds),
           v_hits;
end;
$$;

comment on function business.consume_rate_limit(text, integer, integer) is
  'Atomic fixed-window limiter. Returns whether the caller is allowed, how many slots remain, when the window resets and the current hit count. Bucket keys must be composed from trusted server-side values.';

create or replace function business.prune_rate_limit_windows(p_retain interval default '1 day')
returns integer
language plpgsql
security definer
set search_path = business, pg_temp
as $$
declare
  v_deleted integer;
begin
  if p_retain < interval '1 hour' then
    raise exception 'retain must be at least 1 hour' using errcode = '22023';
  end if;
  delete from business.rate_limit_windows where window_start < now() - p_retain;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Only the application role (owner of these objects, used by the server runtime)
-- may consume slots. Public/anon roles get nothing: Neon is never called from a
-- browser in this architecture, but least privilege is still applied.
revoke all on function business.consume_rate_limit(text, integer, integer) from public;
revoke all on function business.prune_rate_limit_windows(interval) from public;

commit;
