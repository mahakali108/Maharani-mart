# Ordering review — 5 December 2026

**Release status: NOT READY / ordering not activated by this change.** This is a partial safety correction, not the comprehensive implementation or a compliance certification. No production data, publication, deployment, or approval was changed. The owner reports that pending work is complete; this has not been independently verified.

## Access and evidence

The owner identified production as `fhrmsrumsraprvutrpeo`. Supabase's project and migration-list APIs returned 403 for that reference. The connected account's project list did not include it. Therefore the production migration ledger, complaints and support tickets, product reviews, identity evidence, delivery areas, RLS/grants/storage, legal acceptance, account status, stock, pricing and payment configuration were **not inspected**. Connect an account with access to that project's organization. Do not interpret historical documentation as proof of its current state.

The owner states that Maha Bazar by Maharani is a platform owned by Aayush Kumar, and that Ajay General is its sole seller, with Ajay Kumar as proprietor. That statement is not a GST registration check or proof of the platform's legal operator. Do not present GST as verified until authoritative active-status evidence and the appropriate review are available. Historical seeded legal content can describe the platform and seller inconsistently; it needs a reviewed forward correction before publication. Do not rewrite an applied migration to fix it.

## Code findings

* Web registration requires a configured area (`components/auth/register-retailer-form.tsx`, `lib/auth/actions.ts`); Android also requires selection from the area directory (`RegisterViewModel.kt`, `lib/mobile/auth-api.ts`). Thus location-independent registration is **not implemented**. Removing only the UI restriction would not fix server/database validation or Android parity. It needs a coordinated schema/API/UI change, preserving pending approval and account data, tested on staging.
* Saved address validation accepts a six-digit PIN and does not restrict district to Gaya (`lib/retailer/address-shared.ts`, `lib/areas/district.ts`). This is source inspection, not proof that the live database accepts every Indian address.
* Checkout checks configured district/state/PIN and fails closed on missing coverage (`lib/config/delivery-serviceability.ts`). A nonzero delivery fee blocks online ordering because the atomic order flow does not allocate it. Do not enable paid-area checkout until charges are correctly included and persisted atomically.
* This branch fixes malformed fee/minimum values such as null or an empty string being coerced to zero in the delivery preview. The database commit-time check remains essential. This does not activate any area.
* Repository ordering readiness remains gated (`lib/compliance/ordering-readiness.ts`); real owner/reviewer evidence and the validity policy are required. The reported completion must not be converted into fabricated legal, CA, GST, safety or complaint decisions. Support complaints and statutory/product reviews are separate workflows.
* The seller marketplace retirement and single-seller constraints are present in repository migrations 0110 and 0118. Their production application and effectiveness were not verified.
* Owner-requested registration, full identity disclosures, payment validation, legal version publication and complete live lifecycle remain unfinished. No test order or real customer change was made.

## Migration review limitations

PR #147 is merged and includes `0116_app_distribution.sql`. PR #148 is merged and its file list includes 0105 and 0116 through 0121, including `0117_super_admin_system_usage.sql`. Current repository filenames have no duplicate version prefixes. That does **not** establish live ledger compatibility, nor whether a version was previously applied with different contents. Existing `PRODUCTION_MIGRATION_RUNBOOK_0116_0117.md` records a historical 0103 baseline and staged prerequisites; it is not a current live check. The test suite also logged that a remote 0116 coexistence check was skipped because the historical branch could not be fetched. Compare every migration to a fresh production ledger, inspect drift and rehearse against a restorable staging copy before requesting explicit migration authorization. Do not use migration repair or rewrite applied migrations to conceal conflicts.

## Local verification

* `npm test`: 281 files / 4,064 tests passed, including 13 new delivery-response cases. Some tests report simulated network errors; the historical remote coexistence check reported SKIPPED. These are not live end-to-end tests.
* `npm run typecheck`: passed.
* `npm run build`: passed locally; no production deployment performed.
* `npm run android:test`: could not run; Java/JAVA_HOME unavailable. Android behaviour and device parity remain unverified.
* `npm ci` failed due to existing package-lock/package.json inconsistencies. Tests were run after `npm install --no-save --package-lock=false`; the lockfile was not changed.

## Required before activation

1. Restore authorized access to the official Supabase organization and inspect the live records and full migration ledger, without mutating customer data.
2. Review each outstanding support complaint and compliance item individually with its actual evidence, reviewer and date; confirm seller GST active status and applicable product tax treatment with authoritative evidence/CA.
3. Implement and test location-independent registration end to end on web and Android, and review seller/platform wording and approved legal documents and versions.
4. Verify inventory, product safety, configured coverage, delivery fees, COD and all order lifecycle operations using isolated test accounts and test orders in staging; test RLS and Android/PWA parity.
5. Record genuine readiness approvals and explicit validity, rehearse migrations and rollback with backups, then obtain separate owner authorization before production migrations, legal publication or deployment. Confirm activation with a controlled end-to-end check; do not assume a merged PR activates ordering.
