-- Rollback for 0007. DESTROYS the audit trail — export it first.
-- `drop table` is intentionally NOT cascading to other business tables.
begin;
drop table if exists business.audit_logs;
drop table if exists business.platform_settings;
drop function if exists business.reject_audit_mutation();
commit;
