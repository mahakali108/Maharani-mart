/**
 * India legal-readiness checklist — DATA ONLY, no legal conclusions.
 *
 * Every item carries an explicit status taken from a closed set, and anything
 * the platform cannot verify is marked `owner_input_required` or routed to a
 * CA/lawyer. Nothing here asserts that the business "is compliant": the page
 * renders configuration readiness and unresolved inputs only.
 *
 * Sources are listed so a reviewer can check them. They were selected from
 * publicly known Indian instruments; the exact text, amendment status and
 * commencement of each item MUST be re-verified against the official source
 * before relying on it (the page states this too).
 */

export type ComplianceStatus =
  | 'verified_in_platform'
  | 'owner_input_required'
  | 'ca_review_required'
  | 'legal_review_required'
  | 'not_applicable';

export interface ComplianceItem {
  id: string;
  area: string;
  requirement: string;
  /** Which platform behaviour, if any, addresses the requirement today. */
  platformState: string;
  status: ComplianceStatus;
  /** Official source to verify (name + URL). Never a paraphrase of law. */
  sources: { label: string; url: string }[];
  /** Which configurable field must be filled, when applicable. */
  ownerInput?: string;
  notes?: string;
}

export const COMPLIANCE_STATUS_LABELS: Record<ComplianceStatus, string> = {
  verified_in_platform: 'Verified in platform',
  owner_input_required: 'Owner Input Required',
  ca_review_required: 'CA Review Required',
  legal_review_required: 'Legal Review Required',
  not_applicable: 'Not applicable',
};

const SOURCES = {
  ecommerceRules2020: {
    label: 'Consumer Protection (E-Commerce) Rules, 2020 — Department of Consumer Affairs',
    url: 'https://consumeraffairs.nic.in/',
  },
  consumerProtection2019: {
    label: 'Consumer Protection Act, 2019 — India Code',
    url: 'https://www.indiacode.nic.in/',
  },
  legalMetrology: {
    label: 'Legal Metrology (Packaged Commodities) Rules, 2011 — Department of Consumer Affairs',
    url: 'https://consumeraffairs.nic.in/',
  },
  cosmeticsRules: {
    label: 'Cosmetics Rules, 2020 — CDSCO',
    url: 'https://cdsco.gov.in/',
  },
  gst: {
    label: 'CGST Act, 2017 and rules — CBIC',
    url: 'https://cbic-gst.gov.in/',
  },
  tcs: {
    label: 'TCS on e-commerce supplies (Section 52 CGST Act / Rule 67A) — CBIC',
    url: 'https://cbic-gst.gov.in/',
  },
  dpdp: {
    label: 'Digital Personal Data Protection Act, 2023 — MeitY',
    url: 'https://www.meity.gov.in/',
  },
  itRules: {
    label: 'Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021 — MeitY',
    url: 'https://www.meity.gov.in/',
  },
} as const;

/**
 * The checklist. `owner_input_required` items are the ones the platform cannot
 * and must not invent (GSTIN, address, grievance officer, phone, email).
 */
export const COMPLIANCE_CHECKLIST: readonly ComplianceItem[] = [
  {
    id: 'entity-disclosure',
    area: 'Marketplace disclosure',
    requirement:
      'Publish the legal entity name, registered address and principal place of business of the marketplace operator, plus customer support contact details.',
    platformState:
      'The owner declares required business and contact details are on file. A candidate project contains populated contact settings, but the platform operator identity is not established in this record and no independent document review is evidenced. Do not invent or publish an operator legal name.',
    status: 'legal_review_required',
    sources: [SOURCES.ecommerceRules2020, SOURCES.consumerProtection2019],
    notes: 'Owner-confirmed availability is not independent evidence or approval. A reviewer must inspect applicable records and confirm the correct platform disclosure; this checklist does not request resubmission.'
  },
  {
    id: 'grievance-officer',
    area: 'Grievance redressal',
    requirement:
      'Appoint a Grievance Officer, publish their name and contact details, acknowledge complaints within the prescribed period and resolve them within the prescribed period.',
    platformState:
      'The owner declares grievance details/documents are on file; one candidate project contains populated grievance settings. The identity, authority, monitoring and public publication have not been independently verified.',
    status: 'legal_review_required',
    sources: [SOURCES.ecommerceRules2020, SOURCES.itRules],
    notes: 'Review the owner-held records and actual escalation process; do not ask the owner again whether details exist.'
  },
  {
    id: 'seller-identity',
    area: 'Marketplace sellers',
    requirement:
      'Before listing, obtain and display seller identity and contact details, and require sellers to confirm they comply with applicable law.',
    platformState:
      'No third-party marketplace operates. Migration 0110 removed the capability rather than only hiding the UI: the signup trigger refuses any account_type other than retailer, seller/supplier portal RPCs and marketplace RPCs have their grants revoked, and the seller/supplier routes were deleted. AJAY GENERAL (AJAY KUMAR) is the seller; Maha Bazar by Maharani remains a separate platform identity.',
    status: 'not_applicable',
    sources: [SOURCES.ecommerceRules2020],
    notes:
      'Not applicable because there are no third-party sellers to disclose. Re-open this item if a marketplace is ever reintroduced. This is a statement about the platform, not a legal opinion — a lawyer should confirm the own-stock model\'s own disclosure duties under the entity-disclosure item.',
  },
  {
    id: 'product-labeling-cosmetics',
    area: 'Product labeling (cosmetics)',
    requirement:
      'Cosmetics offered for sale must comply with labeling/authorisation requirements applicable to the product.',
    platformState:
      'The catalogue is restricted to cosmetics/FMCG, and a product cannot be published without an approved compliance review that records manufacturer/importer, country of origin, net contents, ingredients, warnings, batch and expiry, and the manufacturing-licence or import-registration reference, with label and supplier-invoice evidence uploaded to a private bucket (migrations 0086–0087; Super Admin review workflow in /admin/products/[id]). The platform verifies that these DECLARATIONS exist — it cannot verify that the physical label or a licence is genuine.',
    status: 'legal_review_required',
    sources: [SOURCES.cosmeticsRules],
    ownerInput:
      'Reviewer/operations step: compare each active SKU’s on-file label/licence evidence and manufacturer/importer declarations; record discrepancies for follow-up. Do not request duplicate copies of evidence already on file. Legal review of the declarations is still required.',
    notes:
      'Food products are deliberately not enabled on this platform. The platform gate is configuration, not a legal clearance.',
  },
  {
    id: 'legal-metrology',
    area: 'Packaged commodities',
    requirement:
      'Packaged goods declarations (net quantity, MRP, manufacturer/packer, consumer-care details) must be present on the package.',
    platformState:
      'Pack size and MRP are stored per pack, and an FMCG product cannot be published until its compliance review records MRP, selling price, net quantity, unit (UQC), pack size, manufacturer/importer and consumer-care details alongside label evidence (0086–0087). The platform cannot inspect physical packaging.',
    status: 'legal_review_required',
    sources: [SOURCES.legalMetrology],
    ownerInput:
      'Reviewer/operations step: compare physical packages with the net quantity, MRP and consumer-care declarations recorded in the platform; note any mismatch for correction.',
    notes: 'No physical packaging was inspected in this audit. This is an operational verification step, not a request for the owner to resupply documents.'
  },
  {
    id: 'gst-registration',
    area: 'Tax',
    requirement:
      'GST registration and correct tax invoices for taxable supplies; rates depend on the goods and the seller’s turnover.',
    platformState:
      'Owner declaration dated 2026-12-05 confirms active GST registration and supporting documents/details on file. The current registration status and product-wise rates are not independently verified here. Legacy product/order fields are not evidence of correct rates. Web, download and Android/PWA invoice paths fail closed; environment values or a syntactically plausible GSTIN do not enable issuance. No GSTN/e-invoice/IRP integration exists.',
    status: 'ca_review_required',
    sources: [SOURCES.gst],
    notes: 'Owner-confirmed document availability; no resubmission request. A CA/authorized reviewer must inspect the on-file registration, invoice series and SKU/category tax schedule and record conclusions.'
  },
  {
    id: 'marketplace-tcs',
    area: 'Tax (marketplace)',
    requirement:
      'Marketplace operators may be required to collect tax at source on certain supplies and file the prescribed statements.',
    platformState:
      'Owner declaration dated 2026-12-05 confirms TCS-related documents/decisions are on file. A configurable percentage exists in settings, but checkout does not deduct TCS; applicability is not determined by this checklist.',
    status: 'ca_review_required',
    sources: [SOURCES.tcs],
    notes: 'No resubmission request. A qualified CA must inspect the written decision and record applicability or non-applicability, rate/effective date and reporting responsibility. The field is configuration only; TCS is not deducted today.'
  },
  {
    id: 'seller-funded-discounts',
    area: 'Discounts & settlement',
    requirement:
      'Discounts on third-party-sold goods must be transparent and reconciled against the counterparty. Maharani Traders no longer sells third-party goods, so this requirement is recorded as satisfied-by-removal.',
    platformState:
      'Third-party sellers were removed from the platform, so there is no seller-funded discount or seller settlement to reconcile. Category pricing applies to centrally-owned own-stock lines only.',
    status: 'not_applicable',
    sources: [SOURCES.gst],
    ownerInput: 'None — the third-party marketplace was removed; retain only for historical orders.',
  },
  {
    id: 'membership-retirement',
    area: 'Advertising claims',
    requirement: 'Marketing claims must reflect what the platform actually offers.',
    platformState:
      'The paid membership system was retired (migration 0083): no plan, fee or discount claim remains in checkout or marketing surfaces.',
    status: 'verified_in_platform',
    sources: [SOURCES.consumerProtection2019],
  },
  {
    id: 'privacy-notice',
    area: 'Privacy & personal data',
    requirement:
      'Publish a privacy notice describing what personal data is collected, why, how long it is kept and how rights can be exercised.',
    platformState:
      'A privacy policy page exists and the AI-only 14-day retention rule is documented; general business retention is 90/120 days. The privacy notice must be reviewed against the current data-protection framework by counsel.',
    status: 'legal_review_required',
    sources: [SOURCES.dpdp],
    notes: 'Deletion of AI data does NOT extend to orders, invoices, payments or ledger records.',
  },
  {
    id: 'terms-and-policies',
    area: 'Terms & policies',
    requirement:
      'Terms of use, shipping, cancellation, return and refund policies must be published and consistent with the actual workflow.',
    platformState:
      'Policy pages and the return/delivery workflows exist in the app; consistency with actual operational practice and statutory timelines needs legal review.',
    status: 'legal_review_required',
    sources: [SOURCES.consumerProtection2019, SOURCES.ecommerceRules2020],
  },
  {
    id: 'food-products',
    area: 'Scope',
    requirement: 'Food product compliance (FSSAI) would apply only if food were sold.',
    platformState: 'The catalogue is restricted to cosmetics and FMCG; food products are not enabled.',
    status: 'not_applicable',
    sources: [],
    notes: 'Revisit immediately if the owner adds any food category.',
  },
] as const;

/** Counts per status for the summary strip. */
export function complianceSummary(items: readonly ComplianceItem[]): Record<ComplianceStatus, number> {
  const base: Record<ComplianceStatus, number> = {
    verified_in_platform: 0,
    owner_input_required: 0,
    ca_review_required: 0,
    legal_review_required: 0,
    not_applicable: 0,
  };
  for (const item of items) base[item.status] += 1;
  return base;
}
