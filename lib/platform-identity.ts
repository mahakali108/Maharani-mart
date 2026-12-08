/**
 * THE PLATFORM IDENTITY — SINGLE-SELLER, OWN-INVENTORY MODEL.
 *
 * Maha Bazar by Maharani is the customer-facing store of AJAY GENERAL
 * (proprietorship), which trades under the brand Maharani Traders:
 *
 *   - AJAY GENERAL purchases the goods from suppliers, owns and stocks them,
 *     prices them, sells them, fulfils them and issues every invoice. It is
 *     the legal seller and invoice issuer for every order — see lib/brand.ts
 *     (legalName: 'Ajay General') and lib/legal/issuer.ts (verified issuer
 *     particulars, fail-closed until the owner supplies them).
 *   - Suppliers sell TO AJAY GENERAL. They are vendors, not marketplace
 *     sellers, and supplier records stay separate from seller identity.
 *   - There are NO independent sellers: no seller registration, no seller
 *     dashboard, no seller offers, no marketplace, no split-seller checkout,
 *     no seller commissions, no seller settlements.
 *   - Product scope: cosmetics and non-food FMCG only. Food products remain
 *     prohibited; no product approvals, licences, HSN codes or tax rates are
 *     claimed here — lib/legal/issuer.ts stays fail-closed until verified.
 *
 * The platform itself never pretends to be a different business from the
 * seller: it is the storefront of AJAY GENERAL's own-stock retail. The founder
 * (Ayush Kumar) is recorded as a minor, so authorship never confers operating
 * authority; `founderIsLegalOperator` is a hard `false` literal.
 */

export type OperatorPublicationStatus = 'appointed_published';

export interface PlatformOperator {
  /** Confirmed by the owner: the proprietorship operates the store directly. */
  readonly proposedName: string;
  /** The proprietorship operates the store directly; no separate operator is pending consent. */
  readonly status: 'appointed_published';
  /** True: the owner has confirmed AJAY GENERAL as operator and seller. */
  readonly publishable: true;
  /**
   * Verified issuer particulars (GSTIN, registered address, support phone,
   * grievance officer) are recorded separately in lib/legal/issuer.ts and
   * remain pending until the owner supplies them — this module never invents
   * them. Invoice publication remains gated on statutoryBlockIsComplete().
   */
  readonly prerequisites: readonly string[];
}

export interface PlatformIdentity {
  /** Customer-facing website and app name. Never the seller's legal name. */
  readonly platformName: string;
  /** Who created the platform. A fact about authorship, not legal authority. */
  readonly founder: string;
  /**
   * Whether the founder is the legal operator. Always false: age and authorship
   * do not confer contractual capacity. Deliberately not configurable.
   */
  readonly founderIsLegalOperator: false;
  readonly operator: PlatformOperator;
  /** One-line statements the storefront may publish about the platform's role. */
  readonly roleDisclosures: readonly string[];
}

export const PLATFORM_IDENTITY: PlatformIdentity = {
  platformName: 'Maha Bazar by Maharani',
  founder: 'Ayush Kumar',
  founderIsLegalOperator: false,
  operator: {
    proposedName: 'Ajay General (proprietorship), trading as Maharani Traders',
    status: 'appointed_published',
    publishable: true,
    prerequisites: [
      'Verified GST registration and GSTIN recorded for AJAY GENERAL before any tax invoice is issued.',
      'CA-confirmed HSN-wise tax-rate mapping and invoice numbering before invoice publication.',
      'CA determination on Section 52 TCS applicability for the own-inventory model — not assumed.',
      'Registered address, support phone and grievance officer for the invoice and statutory blocks.',
    ],
  },
  roleDisclosures: [
    'Maha Bazar by Maharani is the customer-facing store of AJAY GENERAL (proprietorship), which trades under the brand Maharani Traders.',
    'AJAY GENERAL buys, owns and stocks the goods and is the seller and invoice issuer for every order.',
    'There are no independent sellers: no seller registration, no seller dashboard, no seller offers, no marketplace and no split-seller checkout.',
    'Maha Bazar by Maharani charges no seller commission, listing fee or selling fee — it sells its own stock.',
    'Only cosmetics and non-food FMCG products may be sold. Food products are prohibited.',
  ],
};

/**
 * THE SINGLE-SELLER MODEL — AJAY GENERAL is the only legal seller.
 *
 * This is a *statement of the business model*, enforced in code and by
 * migration 0127 (single-seller cardinality at the database, retired seller
 * capability, pack-only checkout). It is not a source of truth for any
 * independent seller's legal name: there is none.
 */
export interface SingleSellerPolicy {
  /** Always false: exactly one seller trades. */
  readonly multipleSellers: false;
  /** The one legal seller: AJAY GENERAL (proprietorship). */
  readonly sellerBusinessName: 'Ajay General';
  readonly legalForm: 'proprietorship';
  /** The brand the proprietorship trades under. Not a separate legal entity. */
  readonly tradingStyle: 'Maharani Traders';
  /** One-sentence statement of the model. */
  readonly reason: string;
  /** What may be sold: cosmetics and non-food FMCG only; food prohibited. */
  readonly productScope: string;
  /** Capabilities this single-seller store deliberately does not have. */
  readonly notOffered: readonly string[];
}

export const SINGLE_SELLER_POLICY: SingleSellerPolicy = {
  multipleSellers: false,
  sellerBusinessName: 'Ajay General',
  legalForm: 'proprietorship',
  tradingStyle: 'Maharani Traders',
  reason:
    'Maha Bazar by Maharani operates as a single-seller, own-inventory store. AJAY GENERAL (proprietorship) buys, owns and stocks the goods and is the seller and invoice issuer for every order. There are no independent sellers and no marketplace.',
  productScope:
    'Cosmetics and non-food FMCG only. Food products are prohibited.',
  notOffered: [
    'independent seller registration or self-onboarding — there is no seller signup at all',
    'seller dashboards, seller offers and seller-owned stock',
    'seller commissions, listing fees or selling fees',
    'seller settlements and split-seller checkout',
    'third-party seller invoices — AJAY GENERAL issues every invoice',
  ],
} as const;

/**
 * Questions this module refuses to answer itself. Each one changes who owes a
 * statutory duty, so none is guessed at; they are tracked for a qualified
 * reviewer (CA/advocate) and for the production activation checklist.
 */
export const OPERATOR_LEGAL_REVIEW_ITEMS: readonly string[] = [
  'Confirm AJAY GENERAL’s GST registration and GSTIN, and record them (owner-supplied only) before any tax invoice is issued.',
  'Confirm the HSN-wise tax-rate mapping and invoice-numbering rule with a CA before invoice publication.',
  'Confirm Section 52 TCS applicability for this own-inventory model with a CA; do not assume TCS is or is not applicable.',
  'Confirm the correct structure for a proprietorship that both operates the store and sells its own stock, and whether any separate platform operator is needed at all.',
  'Confirm product-scope compliance: cosmetics and non-food FMCG only, with any required product approvals or licences on file before sale.',
];

/** Text published on the operator panel: the confirmed seller and what is still pending. */
export const PLATFORM_OPERATOR_STATEMENT =
  'Maha Bazar by Maharani is operated by Ajay General (proprietorship), trading as Maharani Traders. Ajay General is the legal seller and invoice issuer for every order. Verified GSTIN, registered address, support phone and grievance contact are on file with the owner and are published only once verified.';
