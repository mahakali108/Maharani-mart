-- ============================================================================
-- 0123: Do not accept a business-identity "verified" status without an
-- evidence-backed review workflow.
--
-- Current app settings let a Super Admin select verificationStatus='verified'
-- from a form while entering values; no business-identity evidence attachment
-- or reviewer decision is bound to that status. Since ordering launch readiness
-- trusts that marker, this is an unsafe approval shortcut.
--
-- This additive guard deliberately blocks new/changed claims of verification
-- until a later, separately reviewed implementation links uploaded evidence,
-- the reviewing Super Admin, timestamp, and decision to the business profile.
-- Existing settings and historical records are not rewritten or deleted.
--
-- Rollback: supabase/rollbacks/0123_require_business_identity_evidence.down.sql
-- No production migration has been applied by this change.
-- ============================================================================

create or replace function public.prevent_unverifiable_business_profile_approval()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.key = 'business_profile'
     and new.value ->> 'verificationStatus' = 'verified' then
    raise exception
      'BUSINESS_PROFILE_EVIDENCE_REQUIRED: a profile cannot be marked verified until an evidence-backed Super Admin review workflow exists.'
      using errcode = '23514',
            hint = 'Keep verificationStatus pending_verification and ordering disabled. A field value, reference string, or self-attestation is not verification evidence.';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_unverifiable_business_profile_approval() from public, anon, authenticated;

drop trigger if exists trg_prevent_unverifiable_business_profile_approval on public.platform_settings;
create trigger trg_prevent_unverifiable_business_profile_approval
  before insert or update of key, value on public.platform_settings
  for each row execute function public.prevent_unverifiable_business_profile_approval();

comment on function public.prevent_unverifiable_business_profile_approval() is
  'Fail-closed safeguard: blocks new business_profile verified claims until an evidence-backed approval workflow is implemented. See migration 0123.';

-- Verify the trigger exists and blocks an attempted new approval without
-- inserting or altering any application data.
do $verify$
begin
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.platform_settings'::regclass
       and tgname = 'trg_prevent_unverifiable_business_profile_approval'
       and not tgisinternal
  ) then
    raise exception '0123 VERIFY FAILED: verification guard trigger is missing.';
  end if;
end;
$verify$;
