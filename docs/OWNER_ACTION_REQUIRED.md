# Owner Action Required — Maha Bazar by Maharani

**Updated:** 5 December 2026 (UTC)
**Owner declaration recorded:** `OWNER_DECLARATION_ALL_COMPLIANCE_DOCUMENTS_AVAILABLE`
**Decision:** **CAN TRANSACTIONS BE ACTIVATED NOW — NO.**

## Owner declaration — no repeat document request

On 5 December 2026, the owner declared that AJAY GENERAL is the seller, AJAY KUMAR is the legal proprietor, GST registration is active, all required compliance details/documents are available with the owner, including GST, CA/legal, invoice numbering, product-wise HSN/GST and TCS-related documents/decisions, and there is no owner-reported pending compliance issue.

This declaration is recorded as **owner-confirmed**. It is not represented as independent document inspection, CA/legal validation or production implementation verification. **No task below asks the owner to confirm again whether documents exist or to resubmit them.** A reviewer may inspect the on-file records; this audit did not receive/read the underlying CA/legal/TCS opinions. Earlier PR notes document an owner-supplied GST REG-06 certificate and nominated issuer, but the original PDF is not in the current checkout for fresh re-inspection.

Identity and scope to preserve: **AJAY GENERAL (AJAY KUMAR) — seller and intended invoice issuer; Maha Bazar by Maharani — separate platform identity.** The platform is not seller, stockist or product owner. Do not name a platform operator's legal identity absent evidence and approval. Customer payments go directly to AJAY GENERAL. No third-party sellers. Cosmetics and non-food FMCG only; no food products.

## Remaining work — reviewers and developers, not document resupply by the owner

1. **Developer — prove production Supabase linkage safely.** Use non-secret deployment/runtime evidence; do not decrypt secrets or infer a project ref from environment variable names. Vercel production currently reports the `main` deployment at `53d6f66adb7094e93815515a7c367bf2489c7c5d`. Two connected Supabase projects differ; neither is attributed to production.
2. **Developer — reconcile the actual linked project read-only.** Check migration history, protected readiness settings, identity/profile/seller records, published policies, active catalog, tax fields, stock, orders and delivery pins. Current candidate project data conflict with the owner-confirmed AJAY GENERAL (AJAY KUMAR) identity; preserve historic records and do not blend datasets.
3. **CA/authorized reviewer — inspect the on-file GST registration evidence.** Record the source and check date for current registration status and reconcile certificate details against the actual seller/profile records. Do not represent this audit as a live GST portal check. No owner resubmission request.
4. **CA — inspect the on-file product-wise HSN/GST schedule.** Reconcile every active SKU, correct effective dates and calculations. A format/slab validator and a populated database field do not establish the applicable legal treatment. Do not infer rates from product names or alter historic records as a shortcut.
5. **CA — inspect and record the on-file TCS decision.** Analyze seller identity, platform role, direct seller payment and actual order/settlement flow. Record an evidenced applicability or non-applicability conclusion, effective date/rate if applicable, and filing/collection responsibility. This audit makes no TCS determination. No checkout deduction exists locally; do not add one until reviewed.
6. **CA/legal reviewer — inspect invoice controls on the on-file evidence.** Validate the declared series/prefix and financial-year reset, mandatory particulars, correction/credit-note approach, and any applicable e-invoice requirements. Local invoice issuance remains fail-closed until the evidence-backed system is implemented and tested.
7. **Lawyer — review on-file legal/privacy approvals and live operational disclosures.** Reconcile platform and seller identities; consumer/e-commerce, privacy, retention, grievance/contact and returns statements. Candidate `gbx...` published pages were marked `owner_review_pending`; populated contact fields are not proof of officer authority or monitoring. No policy was published in this audit.
8. **Developer/operations reviewer — validate catalog, inventory and delivery on the linked project.** Candidate projects disagree: one had 95 active products and no active delivery PINs; the other had no active products and 23 zero-fee pins. Confirm actual cosmetics/non-food FMCG catalog, physical stock, serviceable PINs and fees. No new owner declaration is being requested for already-confirmed documents.
9. **Developer — verify the launch gate and APIs.** Local `createOrderForRetailer` checks readiness before order side-effects; both candidate project queries showed no `ordering_launch_readiness` row and no 0123 identity guard. Verify the actual linked system in staging. No production write is authorized.
10. **Developer — run cross-channel tests after linkage/evidence review.** Web/PWA checkout, order, direct-payment disclosure, seller attestation, receipts, invoice denial and delivery; Android Gradle tests/lint/build have passed in hosted debug CI; authenticated device flow and live checkout/payment E2E have not been run. The local shell has no JDK, but hosted workflow run is recorded in the runbook.
11. **Owner/authorized operator — explicitly approve activation only after review.** The owner has declared documents available and no pending owner compliance issue. Activation still needs independent reviewer sign-off, exact-runtime verification, passing staging tests and a new audit decision. This item is an approval after evidence review, not a request to repeat the document declaration.

## Current technical and deployment status

- Local web invoice page, HTML download and mobile invoice API fail closed; Android invoice action is disabled. These are local branch safeguards, not proof of deployed behavior.
- Local product tax arithmetic still consumes stored tax fields. Display copy marks them unverified; tax treatment is not legally validated by this audit.
- Local code contains TCS configuration, but no checkout deduction/reporting implementation was found. No applicability decision is made here.
- Supabase read-only history: `fhr...` through migration 0122 with gaps; `gbx...` no migration list returned. Neither candidate showed migration 0123/0124, the 0123 guard, or a readiness record in the checks performed.
- Vercel production remains on the `main` base commit above. PR #152 has a staged preview reported in Vercel metadata; it is not production. No manual production deploy, migration, policy publication, write or merge occurred in this audit.

## Closure criteria

The owner’s declaration is already recorded and should not be requested again. Close the remaining blockers by documenting reviewer inspection/validation of the owner-held evidence, proving the actual production project and the enabled fail-closed gate, reconciling its data/content, and passing approved staging tests for web/PWA/Android. Keep transactions, TCS deductions/reporting and tax-invoice issuance disabled until a subsequent written audit confirms all applicable controls.

## Engineering follow-up — 5 December 2026

The updated local web tree passes typecheck, lint, production build, and the full suite (**4,064/4,064 tests across 283 files**). The Android workflow now defaults to debug-only and cannot push repository commits. Debug-only run `47537748420` passed Android tests/lint/build and APK identity/version checks and uploaded the debug artifact; SHA-256 is recorded in `docs/ANDROID_E2E_COMPLIANCE_RUNBOOK.md`. Any isolated staging commerce E2E remains unverified. See `docs/ANDROID_E2E_COMPLIANCE_RUNBOOK.md` for the safe manual steps. The passing local web checks do not change the activation decision or establish production readiness.
