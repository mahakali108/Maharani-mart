-- ============================================================================
-- 0119: Record the revised wording of the two documents the single-seller
--       business model changed
-- ============================================================================
--
-- WHAT CHANGED, AND WHY A VERSION IS NEEDED
--   Two documents changed MEANING, not just phrasing:
--
--     marketplace-disclaimer 1.0  described a marketplace with independent
--                                 sellers and "seller offers". There is no
--                                 marketplace: the single-seller model allows
--                                 exactly one seller (0110 removed creation,
--                                 0118 enforces the cardinality).
--
--     seller-agreement 1.0        offered an agreement to independent sellers and
--                                 described commission, payouts and onboarding.
--                                 No seller can register, so there is nothing to
--                                 agree to.
--
--   `lib/legal/documents.ts` reprints both as version `1.1`. That file is only
--   the DEFAULT; `legal_document_current_versions` is the authority that
--   `record_legal_acceptance()` actually checks (0095/0098). If the two disagree,
--   the application asks a user to accept 1.1 while the database insists only 1.0
--   is current — the user is stuck and cannot complete acceptance. This migration
--   removes that divergence.
--
-- WHAT THIS MIGRATION IS NOT
--   It is NOT an approval. `reviewStatus` for both documents remains
--   `owner_review_pending` in the registry, neither page is published as site
--   content (publication is a separate owner act, see
--   supabase/publication/README.md), and nothing here states that a lawyer or CA
--   has reviewed the text. It records only that the current text is version 1.1.
--
--   It is also not a rewrite of history: any acceptance recorded against 1.0
--   stays in `legal_document_acceptances` exactly as it was. The new version
--   simply means a reader must accept the corrected text, which is the point of
--   versioning at all.
--
-- ROLLBACK: supabase/rollbacks/0119_revised_document_versions.down.sql
-- APPLY ORDER: after 0118.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. PREFLIGHT
-- ---------------------------------------------------------------------------
do $preflight$
begin
  if to_regclass('public.legal_document_current_versions') is null then
    raise exception 'MIGRATION ORDER VIOLATION: 0119 requires public.legal_document_current_versions (0098). Apply 0098 first.';
  end if;
end;
$preflight$;

-- ---------------------------------------------------------------------------
-- 1. Republish the two revised documents at 1.1
-- ---------------------------------------------------------------------------
-- Written directly rather than through publish_legal_document_version(), which
-- requires an authenticated Super Admin actor in auth.uid(). A migration runs
-- without a user session, and inventing an actor id to satisfy that function
-- would falsify the audit trail. Doing the insert explicitly keeps `published_by`
-- honestly NULL: the elected actor was the migration, not a person.
do $revise$
declare
  v_key text;
  v_previous text;
begin
  foreach v_key in array array['marketplace-disclaimer', 'seller-agreement']
  loop
    select document_version into v_previous
      from public.legal_document_current_versions
     where document_key = v_key;

    insert into public.legal_document_current_versions (document_key, document_version, published_at)
    values (v_key, '1.1', now())
    on conflict (document_key) do update
      set document_version = excluded.document_version,
          published_at = excluded.published_at
      where public.legal_document_current_versions.document_version
            is distinct from excluded.document_version;

    raise notice '0119: % % -> 1.1', v_key, coalesce(v_previous, '(absent)');
  end loop;
end;
$revise$;

-- ---------------------------------------------------------------------------
-- 2. VERIFY — the registry and the database must agree
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_missing text;
begin
  -- Both revised documents must now be current at 1.1. A silent no-op here would
  -- leave the acceptance flow broken in exactly the way this migration exists to
  -- prevent, so the check is explicit.
  select string_agg(k, ', ') into v_missing
    from unnest(array['marketplace-disclaimer', 'seller-agreement']) as k
   where not exists (
     select 1 from public.legal_document_current_versions c
      where c.document_key = k and c.document_version = '1.1'
   );

  if v_missing is not null then
    raise exception '0119 VERIFY FAILED: not current at 1.1: %', v_missing;
  end if;
end;
$verify$;

-- ============================================================================
-- END OF MIGRATION — records two version strings. No policy text, user data or
-- acceptance record is modified.
-- ============================================================================
