-- =============================================================================
-- 0008 — Data-migration support (checkpoints, runs, reconciliation)
-- =============================================================================
-- WHY THESE TABLES LIVE IN `business`
--   The copy from Supabase to Neon must be restartable: a 400k-row `orders`
--   table over a REST API can fail at row 271k (rate limit, timeout, a single
--   malformed row). Without a checkpoint the operator either restarts from zero
--   or guesses. These tables record, per source table, exactly how far the copy
--   got and what was verified — so a retry is a resume, and a "successful"
--   migration always has evidence attached to it.
--
--   They are ordinary business tables (not a separate database) because the
--   reconciliation queries join them to the migrated data.
-- =============================================================================

begin;

create table if not exists business.migration_checkpoints (
  source_table   text primary key,
  target_table   text not null,
  -- Keyset cursor: the ordering key of the last row committed. NULL = not
  -- started; an empty checkpoint with status='completed' means "all rows".
  last_key       text,
  rows_copied    bigint not null default 0,
  rows_skipped   bigint not null default 0,
  status         text not null default 'pending',
  last_error     text,
  updated_at     timestamptz not null default now(),
  constraint migration_checkpoints_status_known
    check (status in ('pending', 'running', 'completed', 'failed', 'deferred')),
  constraint migration_checkpoints_rows_non_negative
    check (rows_copied >= 0 and rows_skipped >= 0),
  constraint migration_checkpoints_identifier_format
    check (source_table ~ '^[a-z_][a-z0-9_]*$' and target_table ~ '^[a-z_][a-z0-9_]*$')
);

create table if not exists business.migration_runs (
  id            uuid primary key default gen_random_uuid(),
  mode          text not null,
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  status        text not null default 'running',
  -- Full JSON report: per-table counts, checksum mismatches, orphan rows,
  -- financial and inventory totals. Written by scripts/neon/data.mjs and
  -- scripts/neon/verify.mjs so evidence is stored with the database it describes.
  report        jsonb,
  constraint migration_runs_mode_known check (mode in ('dry-run', 'apply', 'verify')),
  constraint migration_runs_status_known
    check (status in ('running', 'completed', 'failed', 'aborted'))
);

create index if not exists migration_runs_started_idx on business.migration_runs (started_at desc);

-- A verification FAILURE is data worth keeping: it names the table, the check
-- and the offending keys so a human can reconcile without re-running everything.
create table if not exists business.migration_discrepancies (
  id            uuid primary key default gen_random_uuid(),
  run_id        uuid references business.migration_runs (id) on delete cascade,
  source_table  text not null,
  check_name    text not null,
  severity      text not null default 'error',
  detail        jsonb,
  created_at    timestamptz not null default now(),
  constraint migration_discrepancies_severity_known check (severity in ('error', 'warning', 'info'))
);

create index if not exists migration_discrepancies_run_idx
  on business.migration_discrepancies (run_id, source_table);

commit;
