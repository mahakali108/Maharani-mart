-- Rollback for 0001. DESTRUCTIVE: `cascade` removes every object in the two
-- application schemas, including data. This exists so a disposable test branch
-- can be reset; it must never be used on a database holding business data
-- without a snapshot (docs/neon/MIGRATION_GUIDE.md § Rollback).
begin;
drop schema if exists business cascade;
drop schema if exists identity cascade;
commit;
