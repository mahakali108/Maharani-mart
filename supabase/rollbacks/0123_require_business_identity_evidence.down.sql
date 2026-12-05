-- Rollback for 0123_require_business_identity_evidence.sql.
-- Removes only the fail-closed verification guard. No rows or historic evidence
-- are modified. Roll back only as part of a reviewed deployment that replaces
-- this guard with an evidence-backed verification workflow.

drop trigger if exists trg_prevent_unverifiable_business_profile_approval on public.platform_settings;
drop function if exists public.prevent_unverifiable_business_profile_approval();
