-- Rollback for 0008. Destroys migration EVIDENCE only; no business row is
-- touched. Always take a Neon branch/snapshot first — see docs/neon/MIGRATION_GUIDE.md.
begin;
drop table if exists business.migration_discrepancies;
drop table if exists business.migration_runs;
drop table if exists business.migration_checkpoints;
commit;
