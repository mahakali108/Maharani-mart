# India Compliance Completion Plan — 15 days from the launch instruction

**Authorization:** owner instruction of **6 December 2026** — start eligible customer ordering now, complete the remaining India compliance work within 15 days.
**Register window:** **6 December 2026 → 20 December 2026**.
**Status of this document:** engineering + business register. It is **not** a legal opinion, a CA determination, or a claim of compliance. Rows marked BLOCKER mean a specific transaction type must stay off until the named evidence exists.

> **How to read this.** Each row has the requirement, what is true today (verified where marked), the required action, who owns it, the deadline, the evidence that closes it, and whether it blocks a transaction type. “Blocks: none” means the row is a platform-configuration/hygiene item that must not stop an eligible order. “Blocks: <transaction>” means that specific path is refused until the row closes — **not** the whole marketplace.

---

## 1. What changed on 6 December 2026

| Before | After |
| --- | --- |
| Every order refused unless a 7-area “ordering launch readiness” record was all-approved | Ordering is governed by per-object facts: verified seller identity + publishable grievance contacts (seller-wide), and per-product category classification + approved review (per item) |
| “The selected category could not be verified for compliance.” | The exact missing column is named (e.g. `categories.compliance_scope_reason`) and the Super Admin can fix it in the category edit screen |
| Readiness dashboard in the console, control-center card, nav entry | Removed; route redirects to the catalogue. Historical records retained |
| Zero-coin customer could be blocked by coin infrastructure | Coins are opt-in; a zero balance pays ₹0 coins and proceeds |
| GST rate allowlist offered the abolished 12% and 28% slabs | Allowlist matches GST 2.0 slabs (0 / 0.25 / 3 / 5 / 18 / 40) |

---

## 2. Register

### 2.1 Platform operator identity and disclosures

| # | Requirement | Current status (verified where stated) | Required action | Responsible | Deadline | Evidence to file | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C01 | Consumer Protection (E-Commerce) Rules 2020, Rule 4(2): prominently display legal name of the e-commerce entity, principal geographic address of headquarters and branches, website details, customer-care and grievance-officer contact details. | Seller-of-record identity (`business_profile`) exists in production `gbxhmffsbshrfuwurx` with `verificationStatus = verified`, GSTIN and PAN present (read-only check 6 Dec 2026). **Platform operator is deliberately unpublished** (`lib/platform-identity.ts`): the proposed operator has not consented and the structure has not been legally confirmed. Public pages show an honest “not yet published” statement. | Decide the operator structure (see C02). Until then keep the honest statement — do not name anyone. | Owner + CA/advocate | 12 Dec 2026 (structure) | Signed operator arrangement **or** recorded decision to trade as the seller’s own single-seller store; updated disclosure text | Platform-name disclosure only. **Blocks: none** for catalogue orders (seller is identified) |
| C02 | A proprietorship (Ajay General) is a natural person trading under a name; it cannot simply be “operated by” another adult without an instrument. | Open legal question recorded in `OPERATOR_LEGAL_REVIEW_ITEMS`. Founder is recorded as a minor. | Written CA/advocate view on (a) who the legal operator is, (b) which adult may contract, (c) whether the single-seller store is the correct structure. | Owner + advocate | 12 Dec 2026 | Written opinion on file (not committed to the repo) | **Blocks: publishing an operator name.** Not ordering |
| C03 | Do not misrepresent platform identity as seller identity. | Enforced in code: `lib/platform-identity.ts` states the platform does not own stock, does not sell, does not collect buyer payments, and that each product is sold by the independent seller named against it. Seed copy in `content/site-pages.seed.json` states the separation and that a seller is a separate, independently verified business. | Re-publish the corrected seed copy in production and re-read every public page for a merged identity. | Owner (content) + Developer | 9 Dec 2026 | Published-page screenshots with URL + date | Misrepresentation risk. **Blocks: invoice display naming the platform as supplier** |

### 2.2 Seller onboarding and verification

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C04 | Only a verified seller may take orders; unverified sellers must not be activated. | Enforced twice: `lib/compliance/ordering-readiness.ts` requires `business_profile.verificationStatus === 'verified'` before any order work; 0086 refuses `status='active'` without an approved, unexpired `seller_compliance_reviews` row, and 0126 keeps that per-seller gate while removing 0118's one-active-seller constraint. | Keep the gate. Record who verified Ajay General, when, and against which document. | Owner | 8 Dec 2026 | Verification record: document type, number (masked), verifier, date | **Blocks: ALL orders** if identity is not verified (intentional) |
| C05 | ~~Single-seller model retained; no third-party onboarding.~~ **Reversed 6 Dec 2026: several sellers may trade, but only through invitation and per-seller verification.** | Migration 0126 reverses 0110/0118: no single-active-seller constraint, `seller` is a supported role again with `/seller/*` and `/admin/sellers`. Still true: no public seller sign-up route exists, a seller account is created only by a Super Admin invitation bound to a one-use nonce, and a seller can only go `active` when its own `seller_compliance_reviews` row is approved and unexpired. | Before any second seller trades: (a) confirm 0126 is applied, (b) record that seller's own identity/settlement/agreement evidence, (c) approve its compliance review, (d) keep the owner+CA marketplace launch gate closed until both references are recorded. | Developer + Owner | 10 Dec 2026 | Migration output plus one approved `seller_compliance_reviews` row per seller | **Blocks: a second seller trading** until that seller's own evidence and review exist. Not the first seller's orders |
| C06 | Seller GST registration must be active (not merely on file). | GSTIN recorded; **portal status is not verified in this pass**. | Check the GSTIN on the GST portal, record active status + date, and file the screenshot outside the repo. | Owner / CA | 10 Dec 2026 | Portal status capture (not committed) | **Blocks: GST tax invoice issuance** (not the order itself) |

### 2.3 Seller product information (Legal Metrology / Cosmetics)

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C07 | Legal Metrology (Packaged Commodities) Rules: manufacturer/packer name, country of origin, net quantity, MRP inclusive of taxes, consumer-care details displayed. | Fields exist on `product_compliance_reviews` (`manufacturer_or_importer`, `country_of_origin`, `net_quantity`, `mrp`, `consumer_care_details`, `warnings`). Approval is refused by `assert_product_compliance_approvable` when required ones are blank. | Complete these fields for **every product before it is approved**, not after. Approve products only against a real pack/label photo. | Owner | Rolling; all live SKUs by 15 Dec 2026 | Per-product review rows with evidence reference | **Blocks: that product’s publication** |
| C08 | Cosmetics Rules 2020: manufacturing/import licence reference; no unsubstantiated medical claims. | `manufacturing_licence_reference` / `import_registration_reference` fields exist. | Record the licence for each cosmetics SKU; reject “whitening/cure” style claims. | Owner | 15 Dec 2026 | Licence number recorded in the review row | **Blocks: that cosmetics product** |
| C09 | Food is out of scope and must not be sellable. | `compliance_scope = 'food_blocked'` is refused by the app gate and the 0086 trigger; a category classified cosmetics/FMCG cannot contain a food word in its name. | Nothing to change. Confirm no `food_blocked` category holds active products. | Developer | 8 Dec 2026 | Query output | **Blocks: any food SKU** (by design) |

### 2.4 GST and seller invoice obligations

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C10 | CGST Act s.31/34: tax invoice with supplier GSTIN, HSN, rate-wise breakup; credit notes for returns. | Invoice issuance is **fail-closed** (`lib/retailer/tax-invoice-readiness.ts` returns `ready:false`; Android disables the document). No invoice is falsely issued. | Approve issuer particulars, invoice series, and HSN-wise rates, then enable in a reviewed change. | CA + Developer | 16 Dec 2026 | CA-signed invoice template + numbering scheme | **Blocks: GST tax invoice.** Order confirmation/receipt is unaffected |
| C11 | Correct current GST slabs. | Allowlist corrected on 6 Dec 2026 to 0 / 0.25 / 3 / 5 / 18 / 40 (GST 2.0, effective 22 Sep 2025). The abolished 12% and 28% are no longer selectable for new/edited products; historical stored values are untouched. | Map each HSN to its current rate. **Do not invent a rate.** Re-check every live SKU’s recorded rate against the current rate notification. | CA + Owner | 16 Dec 2026 | HSN → rate schedule signed by the CA | **Blocks: invoice correctness.** Checkout totals use the recorded rate, so a wrong rate misprices the order |
| C12 | Discount/coupon GST treatment (s.15(3)). | Coupons are applied as rupee discounts on the GST-inclusive total. No written determination on file. | CA determination on pre- vs post-supply discount and GSTR-1 treatment. | CA | 16 Dec 2026 | Written determination | **Blocks: claiming the discount treatment in a GST return.** Not checkout |

### 2.5 Marketplace TCS and the actual payment flow

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C13 | CGST Act s.52 (TCS): an e-commerce operator that **collects the consideration** must collect TCS on the net value of taxable supplies made by *other suppliers*, deposit it within 10 days of month-end, and file GSTR-8. Rate since 10 Jul 2024: **0.5%** (0.25% CGST + 0.25% SGST, or 0.5% IGST) — notified by 15/2024-Central Tax. s.24(x) registration applies where TCS is collectible; s.52 has no turnover threshold. | **The platform does not collect buyer payment.** Migration 0120 closed every money→platform channel; payment is made directly to the seller and recorded as a seller attestation in `order_payment_confirmations` (0121). `tcsDeductionPercent = 1` exists in `platform_settings` as a **configuration value only** — no checkout deduction, no GSTR-8 implementation, and no legal conclusion is drawn from it. | Get the written CA determination: on the actual flow (buyer → seller directly, platform never touches consideration) state whether s.52 applies. **If any future flow routes money through the platform, s.52 applies and the rate is 0.5%, not 1%** — record that decision before changing the architecture. Correct the stale 1% configuration value only with the CA note attached. | CA + Owner | 11 Dec 2026 | Written TCS determination referencing the actual payment architecture | **Blocks: any platform-collected payment flow.** Direct-to-seller orders are unaffected by this row, pending the determination |
| C14 | Payment collection and seller settlement: platform must not hold or settle money it is not authorised to hold. | No gateway, no wallet, no settlement table (`0120`). `/api/webhooks` is an architecture stub with a shared-secret check that explicitly does not claim a payment integration. | Keep it that way until a verified gateway exists. Do **not** present the webhook stub as a payment gateway. | Developer | Ongoing | Architecture note | **Blocks: online payment.** COD/direct-to-seller only |

### 2.6 Consumer protection and grievance handling

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C15 | Rules 2020 Rule 4(4)–(5): grievance officer named on the platform; acknowledge within **48 hours**; redress within **one month**. | `contact_grievance` has `isConfigured = true` in production with officer name present; the order gate refuses to accept orders if any required contact field is blank (defence in depth: `isConfigured` is ignored if a field is empty). | Publish the officer name, designation and contacts on the public grievance page; run one test complaint end-to-end and measure the 48h acknowledgement. | Owner | 9 Dec 2026 | Published page + test ticket showing acknowledgement timestamp | **Blocks: ALL orders** if contacts are incomplete (intentional) |
| C16 | Rules 2020 (Amendment) 2026 — **in force 1 January 2027**: consolidated disclosures (Rule 4(4)); 48h acknowledgement / one-month redressal restated (Rule 4(5)); **new Rule 5(6)** — a marketplace entity may not use consumer data to sell under a common brand, or project a seller as “associated” with it, without express affirmative consent. | Production code today keeps the platform and the single seller distinct and does not co-brand the independent seller. | Re-read every public page for implied association between “Maha Bazar by Maharani” and the seller before 1 Jan 2027. Add the Rule 5(6) consent position to the privacy notice. | Owner + Developer | 18 Dec 2026 (ahead of 1 Jan 2027) | Amended policy text + page snapshot dated before 1 Jan 2027 | **Blocks: continued trading after 1 Jan 2027** if disclosure/consent position is unaddressed |
| C17 | Consumer Protection Act 2019: no misleading claims, fake discounts, deceptive pricing. | MRP/PTR/pricing tiers are admin-controlled; banners are moderated. | Spot-check live catalogue for MRP ≥ selling price and for unsupported claims. | Owner | 13 Dec 2026 | Sample audit sheet | Misleading-advertising exposure. Not a technical block |

### 2.7 Privacy and customer data

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C18 | DPDP Act 2023 + DPDP Rules 2025 (G.S.R. 846(E), notified 13 Nov 2025). Phases: 13 Nov 2025 (Board), **13 Nov 2026** (Consent Managers), **13 May 2027** (notice, consent, security safeguards, 72-hour breach reporting, rights, retention). Current IT Act s.43A / SPDI Rules 2011 remain in force until the May 2027 phase. | Privacy page exists with consent/retention language; consent notices are not yet itemised per Rule 3; no recorded DPO/grievance route for data requests. | (a) Today: keep the current notice accurate, publish a data-request route, log retention ≥ 1 year. (b) Before 13 May 2027: itemised standalone consent notice, 72-hour breach runbook, erasure workflow. | Owner + Developer | **19 Dec 2026** for (a); 31 Mar 2027 for (b) | Updated privacy notice + a tested data-request route | **Blocks: none today** under the phased commencement. Becomes a compliance breach after 13 May 2027 |

### 2.8 Cancellation, refund and returns

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C19 | Rules 2020 Rule 6(3): a seller must not refuse to take back defective/deficient/spurious goods or refuse refund; publish return/refund/exchange terms. | Returns and cancellations are implemented atomically (0097/0100/0101), coin refunds are linked and idempotent (0088/0092/0093). Public returns policy is seeded content. | Verify the published policy matches the implemented windows and the direct-payment reality (the seller refunds, not the platform). | Owner | 12 Dec 2026 | Published policy + one rehearsal cancellation/refund | **Blocks: claiming a refund the platform cannot pay** |

### 2.9 Product/category-specific restrictions

| # | Requirement | Current status | Required action | Responsible | Deadline | Evidence | Blocks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C20 | Only owner-classified cosmetics/non-food FMCG categories may hold saleable products. | **Configuration capability added 6 Dec 2026**: the Super Admin classification form at `/admin/catalog/categories/[id]` (previously missing — this is why every category stayed `unapproved` and product creation reported “could not be verified”). The 0086 trigger remains the authority. | Classify each live category, recording a reason. **Production `gbx…` currently has no `compliance_scope` column at all** — the 0086 migration is not applied there, and `fhrmsrumsraprvutrpeo` has zero products/sellers. Do not classify a database that is not proven to be production. | Owner + Developer | 10 Dec 2026 | Category list with scope + reason + reviewer | **Blocks: product creation/publishing in an unclassified category** — never the whole catalogue |
| C21 | Restricted/prohibited goods must not be listed. | Food is refused; drugs/medical claims have no gate of their own. | Confirm the catalogue contains no drug, tobacco, or restricted item; keep the cosmetics claims rule (C08). | Owner | 14 Dec 2026 | Catalogue review sheet | **Blocks: that product** |

### 2.10 December 2026 / January 2027 changes to plan around

| Change | Applies from | What it requires here | Owner | Register deadline |
| --- | --- | --- | --- | --- |
| Consumer Protection (E-Commerce) **Amendment Rules 2026** | **1 Jan 2027** | Consolidated disclosures; 48h/one-month redressal restated; **new Rule 5(6)** restriction on using consumer data to sell under a common brand or project a seller as associated with the platform without express consent | Owner + Developer | 18 Dec 2026 (C16) |
| **DPDP Rules 2025 — phase 2** | 13 Nov 2026 | Consent Manager registration conditions (only relevant if acting as a Consent Manager — not planned) | — | No action |
| **DPDP Rules 2025 — phase 3** | **13 May 2027** | Itemised consent notice, security safeguards incl. ≥1-year logs, breach reporting (initial without delay, detailed within 72h), erasure, data-principal rights, ≤90-day grievance resolution | Owner + Developer | Plan by 31 Mar 2027 (C18) |
| **GST 2.0 rate structure** | 22 Sep 2025 (already in force) | Only 0/0.25/3/5/18/40 exist; 12% and 28% abolished. Code allowlist corrected 6 Dec 2026 | CA + Owner | 16 Dec 2026 (C11) |
| **TCS rate 0.5%** | 10 Jul 2024 (already in force) | If TCS ever becomes collectible, the rate is 0.5%, **not** the 1% stored as configuration | CA | 11 Dec 2026 (C13) |
| GST returns / GSTR-8 cadence | Monthly | GSTR-8 by the 10th of the following month **if** the operator collects consideration | CA | Only on a collected-payment flow |

---

## 3. Dated schedule (6 → 20 December 2026)

| Date | Day | Work | Owner |
| --- | --- | --- | --- |
| 6 Dec | D0 | Authorization recorded; readiness dashboard removed; per-object gate deployed to the branch; category classification UI added; zero-coin regression suite; GST slab allowlist corrected | Developer |
| 7 Dec | D1 | Review this register + the PR; decide whether the seller is the operator; list live categories needing classification | Owner + Developer |
| 8 Dec | D2 | Verify seller identity evidence and the production single-seller constraint (read-only); confirm no food category holds products | Owner + Developer |
| 9 Dec | D3 | Publish grievance officer + contacts; run one test complaint; re-publish corrected identity copy (C03, C15) | Owner |
| 10 Dec | D4 | GSTIN portal status check (C06); classify every live category with a recorded reason (C20) | Owner / CA |
| 11 Dec | D5 | Written TCS determination against the actual direct-to-seller flow (C13) | CA |
| 12 Dec | D6 | Operator structure decision + written opinion (C01, C02); confirm published return/refund policy (C19) | Owner + Advocate |
| 13 Dec | D7 | Catalogue spot-audit for misleading claims and MRP sanity (C17); finish product-information fields for live SKUs (C07) | Owner |
| 14 Dec | D8 | Restricted-products review (C21) | Owner |
| 15 Dec | D9 | Cosmetics licence references recorded for every cosmetics SKU (C08) | Owner |
| 16 Dec | D10 | CA-signed invoice template, numbering, HSN→rate schedule (C10, C11, C12) | CA |
| 17 Dec | D11 | Enable invoice issuance **only** after C06/C10/C11 evidence; re-run invoice safeguards tests | Developer |
| 18 Dec | D12 | Consumer Protection Amendment Rules 2026 readiness: disclosures, Rule 5(6) consent position (C16) | Owner + Developer |
| 19 Dec | D13 | Privacy notice update + data-request route live; retention ≥1 year (C18 phase a) | Owner + Developer |
| 20 Dec | D14 | Close-out review: which blockers cleared, which transactions may switch on, updated evidence register | Owner + Developer |

---

## 4. What each blocker actually blocks

| Blocker | Blocks | Does **not** block |
| --- | --- | --- |
| C04 seller identity unverified | Every order | — |
| C15 grievance contacts incomplete | Every order | — |
| C06 GSTIN portal status unverified | GST tax **invoice** | Order confirmation and delivery |
| C10/C11/C12 invoice + rate determination | GST tax **invoice** and GST-return claims | Checkout at the recorded rate |
| C13 TCS determination | Any **platform-collected** payment flow | Direct-to-seller (COD/account) orders |
| C14 no gateway | **Online payment** | COD / direct-to-seller |
| C20 unclassified category | Products **in that category** | Other classified categories |
| C07/C08/C21 product information or scope | **That product** | The rest of the catalogue |
| C16 Amendment Rules 2026 | Trading **after 1 Jan 2027** if unaddressed | Orders before that date |
| C18 DPDP phase 3 | Post-**13 May 2027** processing obligations | Orders today |

---

## 5. Honest limitations of this register

- Production attribution is unresolved. Two Supabase projects are connected: `gbxhmffsbshrfuwurx` (products, retailers, 5 orders, settings, but **no** `categories.compliance_scope` column and no per-product compliance tables — migrations 0086+ are not applied) and `fhrmsrumsraprvutrpeo` (migration ledger through 0122, but **zero** products, sellers, retailers). `maharanitraders.vercel.app` is deployed from `main@7c8cf82`, and the Vercel integration stores its Supabase values as sensitive integration secrets that cannot be read back here. **Neither candidate is proven to be the live production database.**
- No order, payment, invoice, migration, or setting was written by this work. All production checks were read-only.
- Deadlines above are the owner’s 15-day window, not statutory deadlines; they are written to be achievable, not to claim the law requires them on these dates.
- Legal citations were checked against public sources on 6 December 2026 and are recorded with their effective dates. They are pointers for the CA/advocate, not substitutes for their opinion.
