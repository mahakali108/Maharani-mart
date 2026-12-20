-- =============================================================================
-- 0007 — Business settings and audit log
-- =============================================================================
-- `platform_settings` is copied column-for-column from Supabase so existing
-- configuration keys (`invoice.*`, `pricing.*`, delivery pins, feature flags)
-- keep their values and their `updated_by` attribution.
--
-- `audit_logs` is append-only at the database level (no UPDATE, no DELETE, from
-- ANY caller, including the application role). That is deliberate: an audit
-- trail a compromised application can rewrite is not an audit trail.
--
-- Business settings hold CONFIGURATION. They must never hold credentials: the
-- server-only secret values (Supabase service role, Neon URL, payment keys) stay
-- in Vercel environment variables. tests/neon-sql-safety.test.ts scans this
-- schema's usage for that rule.
-- =============================================================================

begin;

create table if not exists business.platform_settings (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,
  value       jsonb not null,
  description text,
  updated_by  uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint platform_settings_key_format check (key ~ '^[a-z0-9_.-]{1,120}$')
);

create index if not exists platform_settings_prefix_idx on business.platform_settings (key text_pattern_ops);

drop trigger if exists platform_settings_touch_updated_at on business.platform_settings;
create trigger platform_settings_touch_updated_at
  before update on business.platform_settings
  for each row execute function business.touch_updated_at();

create table if not exists business.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  table_name  text not null,
  record_id   uuid,
  action      text not null,
  changed_by  uuid,
  old_data    jsonb,
  new_data    jsonb,
  created_at  timestamptz not null default now(),
  constraint audit_logs_action_known
    check (action in ('insert', 'update', 'delete', 'login', 'logout', 'role_change', 'migration', 'export'))
);

create index if not exists audit_logs_created_idx on business.audit_logs (created_at desc);
create index if not exists audit_logs_table_record_idx on business.audit_logs (table_name, record_id);
create index if not exists audit_logs_actor_idx on business.audit_logs (changed_by, created_at desc)
  where changed_by is not null;

create or replace function business.reject_audit_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_logs is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists audit_logs_append_only on business.audit_logs;
create trigger audit_logs_append_only
  before update or delete on business.audit_logs
  for each row execute function business.reject_audit_mutation();

commit;
