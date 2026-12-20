-- Rollback for 0002. DESTROYS the authorization projection — the Supabase
-- identity is untouched, but no Neon business operation can be authorized until
-- 0002 is re-applied and re-synced.
begin;
drop table if exists identity.accounts;
commit;
