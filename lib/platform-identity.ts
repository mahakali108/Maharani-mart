/**
 * THE PLATFORM IDENTITY, AND WHY IT IS NOT THE SELLER IDENTITY.
 *
 * Maha Bazar has TWO identities that must never be merged, in code, in the
 * database, on an invoice, or in a policy page:
 *
 *   1. THE PLATFORM  - "Maha Bazar by Maharani". It provides the website, the
 *                      catalogue and the order-request facility. It does not
 *                      own stock and does not collect buyer payments.
 *   2. THE SELLER    - "Ajay General" (proprietorship), trading as Maharani
 *                      Traders. It owns the goods, sells them, and fulfils them.
 *                      This is the legal seller and invoice issuer —
 *                      see `lib/brand.ts` and `lib/legal/issuer.ts`.
 *
 * `lib/brand.ts` remains the ONLY source of the seller's legal name. Nothing
 * here may restate it as the platform operator, and nothing here may turn the
 * platform into the seller.
 *
 * ---------------------------------------------------------------------------
 * WHY THE OPERATOR IS `pending`, AND MUST STAY `pending` UNTIL IT IS TRUE
 * ---------------------------------------------------------------------------
 * The owner has named a PROPOSED operator (Shivani Kumari) who has not yet
 * consented, and whose legally valid arrangement with the business has not been
 * made. The platform's founder/creator is recorded as a minor.
 *
 * Two things follow, and both are enforced by this module rather than by a
 * comment someone can ignore:
 *
 *   * A proposal is NOT an appointment. Publishing "operated by X" before X has
 *     consented is a false statement to every customer who reads it, and it
 *     exposes a private individual to duties she never accepted. `operator`
 *     therefore carries `status: 'proposed_pending_consent'` and
 *     `publishable: false`.
 *   * Minority does not create operating authority. No code path here may
 *     present the founder as the legal operator on the strength of being the
 *     founder. `founderIsLegalOperator` is a hard `false` literal, not a
 *     configuration flag, so it cannot be flipped by data.
 *
 * The customer-facing consequence is deliberate: the public Contact page keeps
 * publishing `PLATFORM_OPERATOR_PENDING_TEXT` — an honest "not yet published"
 * statement — instead of naming anyone. Turning the name on is an owner act
 * that requires the consent and the arrangement to exist first.
 *
 * A note on what this module does NOT do: it does not decide whether the
 * proposed arrangement is legally sound. A proprietorship cannot simply be
 * handed to another person, and a minor cannot be a contracting party in their
 * own name. Both questions are flagged in `OPERATOR_LEGAL_REVIEW_ITEMS` for a
 * qualified reviewer, and neither is answered here.
 */

/** Whether a proposed operator may be named publicly. Only one true value exists. */
export type OperatorPublicationStatus = 'proposed_pending_consent' | 'appointed_published';

export interface PlatformOperator {
  /** Proposed legal operator's name, kept private until consented and publishable. */
  readonly proposedName: string;
  /**
   * A proposal is never an appointment. This literal type makes
   * `'appointed_published'` unreachable from this module: naming an operator
   * publicly requires a deliberate code change reviewed in a pull request, not
   * a value someone can pass in.
   */
  readonly status: 'proposed_pending_consent';
  /** False while the proposal is unconsented. Nothing may publish the name. */
  readonly publishable: false;
  /** What the owner must complete before the name can be published. */
  readonly prerequisites: readonly string[];
}

export interface PlatformIdentity {
  /** Customer-facing platform name. Never the seller's legal name. */
  readonly platformName: string;
  /** Who created the platform. A fact about authorship, not about legal duties. */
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
    proposedName: 'Shivani Kumari',
    status: 'proposed_pending_consent',
    publishable: false,
    prerequisites: [
      'The proposed operator gives explicit, recorded consent to act as legal operator.',
      'The legal arrangement is executed and reviewed: a proprietorship (Ajay General) is a natural person, so it cannot simply be transferred to another person. A qualified reviewer must confirm the correct structure.',
      'Contractual capacity is confirmed. A minor cannot be a party to a contract in their own name, and the platform’s founder is recorded as a minor.',
      'The operator’s real contact and grievance address are supplied by the owner.',
    ],
  },
  roleDisclosures: [
    'Maha Bazar by Maharani provides the website, the catalogue, the shopping interface and the order-request facility.',
    'Maha Bazar by Maharani does not purchase or own product inventory and does not independently sell products.',
    'Maha Bazar by Maharani does not collect buyer payments. Payment is made directly to the seller of the goods, who is named on the order.',
    'Maha Bazar by Maharani does not charge the seller commission, listing fees or selling fees.',
    'More than one independent seller trades on this platform. Each seller is named on the goods it supplies, verifies its own identity and evidence separately, and is responsible for its own goods, fulfilment and tax obligations.',
    'A seller is not an agent, branch or employee of Maha Bazar by Maharani, and being listed here does not make one seller responsible for another seller’s goods.',
  ],
};

/**
 * THE MARKETPLACE MODEL.
 *
 * REPLACES `SINGLE_SELLER_POLICY`, which described a single-seller store and was
 * enforced in the database by migration 0118. The owner reversed that model on
 * 6 December 2026; migration 0126 restored the multi-seller marketplace and
 * dropped 0118's cardinality rule. Nothing here should be read as restoring a
 * *public* seller programme — see `notOffered`.
 *
 * This is a *statement of the business model*, not a source of truth for any
 * seller's legal name. There is no longer a single seller name to hold: the
 * seller of record comes from the order snapshot, per line.
 */
export const MARKETPLACE_SELLER_POLICY = {
  /** How many sellers may trade at once. Enforced by the absence of a cardinality rule. */
  multipleSellers: true,
  /** Why the marketplace exists in this shape. */
  reason:
    'Maha Bazar by Maharani operates as a multi-seller marketplace. Each seller is an independent business, verified separately, with its own identity, products, stock and tax position.',
  /**
   * What a seller MUST have before its goods can be sold. These are enforced in
   * the database (0086/0087 triggers plus the 0126 per-seller check inside
   * `create_order_atomic_v2`), so this list describes the machine, not a hope.
   */
  sellerRequirements: [
    'its own approved and unexpired compliance review',
    'its own accepted Seller Agreement',
    'business identity, address and contact evidence',
    'product-source evidence for the goods it lists',
    'an approved product compliance review for each product it sells',
    'a moderated offer above the platform price floor for each pack',
  ],
  /** Capabilities this platform deliberately does not have, even as a marketplace. */
  notOffered: [
    'public seller registration or self-onboarding — a seller account exists only by invitation',
    'seller subscriptions or seller plans',
    'seller commission, listing fees or selling fees',
    'transferring one seller’s verification, tax approval or stock to another seller',
  ],
} as const;

/** Text published while the operator is unnamed. Honest, and not a placeholder. */
export const PLATFORM_OPERATOR_PENDING_TEXT =
  'The legal operator of this platform has not yet been published. The business is completing the consent and legal arrangements required before an operator can be named publicly, so no individual is presented here as the operator in the meantime. This affects the identity of the platform operator only: each product on this website is sold by the seller named against it, and that seller remains solely responsible for its own goods and their fulfilment.';

/**
 * Questions this module refuses to answer itself.
 *
 * These are the items that must not be guessed at, because each one changes who
 * owes a statutory duty. They are surfaced in the release documentation rather
 * than silently resolved.
 */
export const OPERATOR_LEGAL_REVIEW_ITEMS: readonly string[] = [
  'A proprietorship is a natural person trading under a name. Confirm with a CA/advocate whether it can lawfully be "operated by" another adult while remaining the seller and invoice issuer, and what instrument records that.',
  'Confirm the contractual capacity position for the platform’s founder, who is recorded as a minor, and the correct adult structure for the platform side of the business.',
  'Confirm which e-commerce and consumer-protection duties attach to the platform operator once named, and whether the current disclosure set satisfies them before the name is published.',
  'Confirm that no GST, TCS or TDS obligation arises on the platform side merely because the platform hosts a catalogue. Do not assume GST is unnecessary because no payment is collected.',
];
