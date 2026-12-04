-- Rollback for 0116_super_admin_system_usage.sql (NOT APPLIED TO PRODUCTION)
-- Removes only what 0116 added. No business data is touched.

drop function if exists public.super_admin_database_usage();
drop table if exists public.system_usage_snapshots;
