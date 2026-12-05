# Owner Action Required — Maha Bazar by Maharani

**Decision:** **CAN TRANSACTIONS BE ACTIVATED NOW — NO.**  
**Current status:** Do not enable customer order transactions, payment collection, TCS deductions/reporting, or tax-invoice issuance. This list records missing evidence and assigned approvals; it does not authorize a production change.

## P0 — Stop: establish what production is connected to

1. **Owner + Developer — prove production Supabase linkage safely.** Obtain non-secret deployment/runtime evidence that identifies the Supabase project/ref used by the deployed Vercel application. Do not rely on environment variable names, decrypt secrets, or assume either connected project is production. Current Vercel deployment metadata points to `main` at base commit `53d6f66adb7094e93815515a7c367bf2489c7c5d`; it does not prove the database endpoint.
2. **Developer — reconcile that exact project read-only before launch.** Capture its migration ledger, ordering-readiness settings, seller/profile identity, published policy snapshots, active products, tax/HSN fields, orders, stock and delivery coverage. Keep historical records intact. Current connected project observations disagree materially; do not combine their datasets.
3. **Developer — prove the launch guard runs on the linked runtime.** Local `createOrderForRetailer` fails closed unless protected business, grievance and valid current ordering-readiness records exist. The queried `gbx...` project returned no readiness record and did not show the local 0123 trigger/function. Do not assume the local gate or migration is deployed.

## P1 — Owner evidence and operational decisions

4. **Owner — supply legal seller identity evidence.** Provide official registration records for AJAY GENERAL and corroborate legal name, proprietor/authorized person, registered address and business status. Reconcile the active seller-table row with the business-profile setting; the candidate `gbx...` data conflict. A database `verified` flag or populated field is not evidence.
5. **Owner + CA — establish invoice issuer status.** Provide current GST registration certificate/GSTIN or written, legally reviewed non-registration status where relevant; registered address; legal issuer name; invoice number series/prefix and financial-year reset; all mandatory particulars; correction/credit-note method. A signed authority should identify who approves and issues invoices.
6. **Owner — verify grievance and support operations.** Confirm the named grievance officer, designation, correct postal address, monitored email/phone, response schedule, escalation owner and supporting records. Populate/keep published contact details only after the person and process are verified.
7. **Owner — document how orders actually work.** Confirm stock ownership, order acceptance, delivery, COD custody/reconciliation, Coins, cancellations, return/refund decisions, complaints and customer communications. Do not describe seller attestation as platform receipt or tax invoice.
8. **Owner — confirm live inventory and service area.** Reconcile active catalogue to physical stock, exclude zero-stock packs, confirm product/category eligibility and verify deliverable PINs, delivery charges and promised times. The two candidate databases disagree: one has no products and 23 zero-fee pins; the other has products but no active delivery pins.
9. **Owner — approve data retention schedule with counsel.** Identify retention/deletion period and legal basis per account, order, invoice, payment, grievance, support, audit and analytics data; confirm vendor roles and escalation for deletion/legal hold. Preserve records that must remain; do not purge historic records as a readiness shortcut.

## P1 — Chartered Accountant sign-off (written and dated)

10. **CA — product tax determination.** Produce a dated SKU/product-category schedule: HSN, applicable tax classification/rate, effective date and source/assumptions. Resolve all missing HSN mappings. Review tax-inclusive pricing arithmetic, discounts/Coins, rounding, order snapshots, state/place-of-supply handling and correction of historical records. Do not invent or infer rates from names or current fields.
11. **CA — written TCS determination.** Analyze actual legal roles, own-stock/single-seller facts, direct customer payment, platform functions and any relevant third-party transactions. State applicability, rate, effective date, who collects/deposits/files, ledger/reporting requirements and implementation controls. A configuration value or reference field is not an opinion. Do not deduct or claim non-applicability until signed advice is received.
12. **CA — approve invoice controls.** Review issuer identity, numbering, mandatory invoice fields, tax lines, customer GSTIN treatment if applicable, state-based tax split, cancellation/correction, credit/debit notes, output documents and retention. Confirm whether any e-invoice/IRN obligation applies; do not represent an IRN/QR integration that does not exist.

## P1 — Indian legal counsel sign-off

13. **Lawyer — review consumer/e-commerce policies and disclosures.** Confirm seller/platform roles, legal name/address, prices/taxes/charges, order acceptance, delivery, cancellations, returns/refunds, grievance disclosures, promotional claims and any mandatory marketplace/e-commerce disclosures against actual operations and applicable current law.
14. **Lawyer — review privacy and data governance.** Review notices, purposes, lawful bases/consent where applicable, processors/vendors, analytics, rights requests, security/incident response, cross-border/hosting considerations, retention and grievance processes against law in force on activation date.
15. **Lawyer + Owner — approve text before publication.** The `gbx...` candidate had six published policy snapshots whose review marker was `owner_review_pending`. The published GST/invoice snapshot still matched obsolete assertions about rates and invoice availability. Review and approve replacement copy, then use the approved publication workflow only after the production project is proven. No policy was published in this audit.

## P2 — Developer implementation and test evidence

16. **Developer — resolve data and safety gaps after approvals.** Validate every active product’s CA-approved HSN/rate and seller sourcing; reconcile price/tax fields and readiness controls; preserve historical rows. Keep seller marketplace, payment gateway, invoice and TCS routes disabled unless separately approved and tested.
17. **Developer — web/PWA staging tests.** Against an approved staging project only, test login, catalogue/inventory, cart, tax disclosure, quote, blocked readiness behavior, successful order only after approved gate, replay/cancellation, COD/Coins disclosure, notification/confirmation and unavailable invoice response. Verify no unintended order, stock, ledger or payment side effect when readiness is missing.
18. **Developer — Android checks.** Android testing was not run because no JDK was available. Run Gradle unit tests, lint and build in JDK-enabled CI; then device/emulator test login, cart/checkout, readiness block, order confirmation, payment attestation, and invoice-unavailable screen/API behavior.
19. **Developer — verify customer copy on the actual deployment.** Local branch changes now mark tax fields unverified and remove invoice availability promises; they have not been deployed. Audit website, PWA, Android, support/FAQ, legal snapshots, email/push and other marketing surfaces after linkage is established. No deployment is authorized by this report.
20. **Developer — rerun final checks after any approved changes.** Current web suite: 4,064 passed, 0 failed, 0 pending; typecheck, lint and build passed. These do not prove production readiness. Investigate the test helper’s missing `origin/arena/894aeffa-maharani-mart` reference separately. Build also reports a middleware-to-proxy deprecation warning.

## Evidence needed to close this action list

- Verified runtime-to-Supabase project linkage and read-only reconciliation.
- Owner’s official identity, seller, GST/non-registration, issuer, invoice series, grievance/contact, operational, inventory and service-area records.
- Signed CA product-tax/HSN and TCS determinations.
- Lawyer and Owner policy/privacy approval, followed by authorized publication only after review.
- Verified readiness gate and migration state on the proven project, approved staging E2E coverage for web/PWA/Android, plus Android Gradle results.
- Fresh evidence register/audit with each requirement reclassified and explicit, written activation approval.

No item here authorizes deployment, migration application, production writes, publication, or transaction/invoice enablement. **Until every applicable blocker is closed and the audit is updated, the answer remains NO.**