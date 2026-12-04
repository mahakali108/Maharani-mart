-- ============================================================================
-- ROLLBACK for 0119_revised_document_versions
-- ============================================================================
--
-- WHAT THIS RESTORES
--   Returns the two revised documents to version 1.0 in
--   `legal_document_current_versions` — the state 0098 left them in.
--
-- WHAT IT LOSES (and why that matters here, unlike 0118)
--   Acceptances already recorded against 1.1 refer to text that was published.
--   Rolling this back makes 1.1 no longer current, so those rows stop satisfying
--   the acceptance check and the affected users are asked to accept 1.0 — the
--   OLD wording, which describes a marketplace the business no longer operates
--   and a seller agreement that no longer exists. That is a worse state for the
--   reader than leaving 1.1 in place.
--
--   The acceptance rows themselves are NOT deleted. This script only changes
--   which version is treated as current.
--
-- WHEN TO USE IT
--   Only to recover from a bad 1.1 draft that was published in error. Because it
--   reintroduces wording that misdescribes the business model, it requires the
--   same explicit opt-in as the 0114/0118 model guards.
--
-- RUN
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 \
--        -c "set maharani.allow_model_change = 'true'" \
--        -f supabase/rollbacks/0119_revised_document_versions.down.sql
-- ============================================================================

\set ON_ERROR_STOP on

begin;

do $guard$
begin
  if coalesce(current_setting('maharani.allow_model_change', true), '') <> 'true' then
    raise exception
      'REFUSED: rolling back 0119 restores wording that describes a marketplace the business no longer operates. Re-run with maharani.allow_model_change = ''true'' only to recover from a bad 1.1 draft.'
      using hint = 'This reintroduces retired marketplace wording, not just an older version number.';
  end if;
end;
$guard$;

update public.legal_document_current_versions
   set document_version = '1.0',
       published_at = now()
 where document_key in ('marketplace-disclaimer', 'seller-agreement')
   and document_version = '1.1';

commit;
