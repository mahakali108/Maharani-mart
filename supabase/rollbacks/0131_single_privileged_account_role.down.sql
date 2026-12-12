-- ============================================================================
-- 0131 rollback: drop the single-instance privileged-role index.
--
-- Pure index removal — no data is deleted, profiles.phone's UNIQUE constraint
-- was never touched, and the role labels from 0128 are intentionally kept
-- (enum labels cannot be dropped safely while any row may reference them; the
-- 0128 rollback documents that stance). After this rollback the application
-- pre-checks remain the only duplicate-role guard, so this script is for
-- reverting the index itself, not for re-enabling duplicate privileged
-- accounts.
-- ============================================================================

drop index if exists public.uq_profiles_single_privileged_role;
