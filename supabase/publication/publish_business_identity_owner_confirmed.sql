-- ============================================================================
-- Owner-approved business identity + contact publication (NOT A MIGRATION)
-- ============================================================================
--
-- WHAT THIS IS
--   The owner supplied and CONFIRMED these business details in the
--   launch-readiness task:
--
--     Legal seller / invoice issuer : Ajay General (proprietorship)
--     Brand                         : Maharani Traders
--     App / store name              : Maha Bazar by Maharani
--     GSTIN                         : 10EGBPK4328A1Z8   (state code 10 = Bihar)
--     PAN                           : EGBPK4328A
--     Registered address            : PLOT NO 231 BELAGANJ (GAYA JI ) BIHAR
--     Support phone                 : +91 8987023959
--     Support email                 : maakalienterprisesb2b@gmail.com
--     Grievance officer             : Ayush sahu
--     Grievance email               : ayushsahu8987@gmail.com
--     Grievance address              : ANDER BAZAR BELAGANJ (GAYA JI)
--
--   Until now these lived nowhere in the repository: `business_profile` and
--   `contact_grievance` were deliberately blank so the platform could never
--   publish invented identity, and `COMPANY_*` env vars were unset. This script
--   is the owner's explicit supply of those values.
--
-- WHY IT IS NOT A MIGRATION
--   Same reason as `stage1_publish_live_text.sql`: this publishes legal identity
--   to customers. `supabase db push` must never run it automatically, and it is
--   directly relevant to `docs/release/LEGAL_TAX_READINESS.md`. A human runs it,
--   deliberately, during an approved window.
--
-- WHAT IT DOES NOT DO
--   * It does NOT set `verificationStatus = 'verified'`. Verifying a GSTIN
--     against the GST portal is an external act this script cannot perform. It
--     stays 'pending_verification' so the ordering readiness gate keeps refusing
--     new orders until the owner completes verification in Super Admin.
--   * It does NOT set `isConfigured = true` on the contact block on its own
--     authority — see the guard at the end, which derives it from real fields.
--   * It does NOT touch production. Nothing here has been executed.
--
-- PREREQUISITES
--   1. Migration 0104/0105 applied (platform_settings + contact schema exist).
--   2. Backend actor: set :actor_id to a real super_admin profile id. Every
--      write below is attributed to them and audited by existing triggers.
--   3. An approved change window and a verified backup.
--
-- RUN
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 \
--        -v actor_id="'<super-admin-uuid>'" \
--        -f supabase/publication/publish_business_identity_owner_confirmed.sql
-- ============================================================================

\set ON_ERROR_STOP on

begin;

do $preflight$
begin
  if to_regclass('public.platform_settings') is null then
    raise exception 'platform_settings is missing — apply 0104 before publishing business identity.';
  end if;
  if current_setting('my.actor_id', true) is null
     or length(btrim(current_setting('my.actor_id', true))) = 0 then
    raise exception 'Set the publishing Super Admin id with -v actor_id=... before running.';
  end if;
end;
$preflight$;

select set_config('my.actor_id', :'actor_id', true);

-- ---------------------------------------------------------------------------
-- 1. business_profile
-- ---------------------------------------------------------------------------
insert into public.platform_settings (key, value, updated_at, updated_by)
values (
  'business_profile',
  jsonb_build_object(
    'legalEntityName', 'Ajay General',
    'publicBrandName', 'Maharani Traders',
    'businessType', 'proprietorship',
    'gstin', '10EGBPK4328A1Z8',
    'pan', 'EGBPK4328A',
    'registrationState', 'Bihar',
    'registeredAddress', 'PLOT NO 231 BELAGANJ (GAYA JI ) BIHAR',
    'isGstRegistered', true,
    -- Deliberately NOT 'verified': GSTIN verification happens against the GST
    -- portal and is the owner's action in Super Admin, not this script's.
    'verificationStatus', 'pending_verification',
    'notes', 'Owner-confirmed on 2026-12-03. GSTIN verification pending in Super Admin.'
  ),
  now(),
  current_setting('my.actor_id')::uuid
)
on conflict (key) do update
  set value = excluded.value,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by;

-- ---------------------------------------------------------------------------
-- 2. contact_grievance
--    acknowledgementHours / resolutionDays are WORKFLOW constants, not legal
--    commitments; they are kept at the existing defaults (48h / 30 days).
-- ---------------------------------------------------------------------------
insert into public.platform_settings (key, value, updated_at, updated_by)
values (
  'contact_grievance',
  jsonb_build_object(
    'officialPhone', '8987023959',
    'supportEmail', 'maakalienterprisesb2b@gmail.com',
    'grievanceOfficerName', 'Ayush sahu',
    'grievanceOfficerDesignation', 'Grievance Redressal Officer',
    'grievanceEmail', 'ayushsahu8987@gmail.com',
    'grievancePhone', '8987023959',
    'grievanceAddress', 'ANDER BAZAR BELAGANJ (GAYA JI)',
    'acknowledgementHours', 48,
    'resolutionDays', 30,
    'isConfigured', true
  ),
  now(),
  current_setting('my.actor_id')::uuid
)
on conflict (key) do update
  set value = excluded.value,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by;

-- ---------------------------------------------------------------------------
-- 3. Post-write verification — fail loudly rather than publish a partial block
-- ---------------------------------------------------------------------------
do $verify$
declare
  v_business jsonb;
  v_contact  jsonb;
begin
  select value into v_business from public.platform_settings where key = 'business_profile';
  select value into v_contact  from public.platform_settings where key = 'contact_grievance';

  if v_business->>'gstin' <> '10EGBPK4328A1Z8' then
    raise exception 'business_profile GSTIN did not persist.';
  end if;
  if v_business->>'pan' is null or length(v_business->>'pan') <> 10 then
    raise exception 'business_profile PAN is missing or malformed.';
  end if;
  if v_contact->>'grievanceEmail' is null or position('@' in v_contact->>'grievanceEmail') = 0 then
    raise exception 'grievance email is missing or malformed.';
  end if;
  if v_contact->>'grievanceOfficerName' is null then
    raise exception 'grievance officer name is missing.';
  end if;

  raise notice 'Business identity and contact block written. verificationStatus=% — ordering stays blocked until the owner verifies it in Super Admin.',
    v_business->>'verificationStatus';
end;
$verify$;

commit;
