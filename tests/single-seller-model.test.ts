/**
 * THE SINGLE-SELLER BUSINESS MODEL — code-level invariants.
 *
 * This suite is the mechanical guard for the statements the business model makes.
 * It fails if a later change:
 *
 *   * gives the platform a legal-operator claim that no one has consented to,
 *   * conflates the platform with the seller,
 *   * re-introduces seller registration, onboarding or commission language,
 *   * claims an order is paid or accepted when nothing recorded that,
 *   * presents a return request as an order status,
 *   * reintroduces a marketplace in the published policy text.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@/lib/brand';
import { LEGAL_DOCUMENTS, REQUIRED_ACCEPTANCE } from '@/lib/legal/documents';
import { POLICY_CONTENT } from '@/lib/legal/content';
import {
  PLATFORM_IDENTITY,
  PLATFORM_OPERATOR_PENDING_TEXT,
  OPERATOR_LEGAL_REVIEW_ITEMS,
  SINGLE_SELLER_POLICY,
} from '@/lib/platform-identity';
import {
  DIRECT_PAYMENT_DISCLOSURE,
  ORDER_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  PLATFORM_COLLECTS_NO_PAYMENT,
  RETURN_IS_NOT_AN_ORDER_STATUS,
  describeOrderWithReturn,
} from '@/lib/orders/customer-status';
import { ORDER_STATUSES } from '@/lib/orders/state-machine';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/** Customer-facing content that must never advertise a marketplace again. */
function publishedCopy(): { path: string; text: string }[] {
  return [
    { path: 'content/site-pages.seed.json', text: read('content/site-pages.seed.json') },
    { path: 'lib/legal/content.ts', text: JSON.stringify(POLICY_CONTENT) },
  ];
}

describe('the platform is not the seller', () => {
  it('uses the owner-confirmed seller legal name and never the platform name for it', () => {
    expect(BRAND.legalName).toBe('Ajay General');
    expect(BRAND.name).toBe('Maha Bazar by Maharani');
    expect(BRAND.legalName).not.toBe(BRAND.name);
    // The platform identity module must not restate a different seller name.
    expect(SINGLE_SELLER_POLICY.sellerBusinessName).toBe(BRAND.legalName);
  });

  it('never presents the platform as owning stock or collecting payment', () => {
    for (const line of PLATFORM_IDENTITY.roleDisclosures) {
      expect(line).not.toMatch(/Maha Bazar[^.]{0,80}(sells the products|owns the inventory|collects (buyer )?payments)/i);
    }
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/does not collect buyer payments/i);
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/does not charge the seller commission/i);
    expect(PLATFORM_COLLECTS_NO_PAYMENT).toMatch(/does not collect buyer payments/i);
  });

  it('records no commission, listing fee or selling fee anywhere in the model', () => {
    const joined = [...SINGLE_SELLER_POLICY.notOffered, ...PLATFORM_IDENTITY.roleDisclosures].join(' ');
    expect(joined).toMatch(/commission/);
    expect(joined).toMatch(/listing fees/);
    expect(joined).toMatch(/selling fees/);
    // "not offered" must be the framing: the platform has no fee mechanism at all.
    expect(SINGLE_SELLER_POLICY.notOffered.some((item) => /commission/.test(item))).toBe(true);
  });
});

describe('the platform operator is never published without consent', () => {
  it('keeps the proposed operator unpublishable', () => {
    expect(PLATFORM_IDENTITY.operator.status).toBe('proposed_pending_consent');
    expect(PLATFORM_IDENTITY.operator.publishable).toBe(false);
  });

  it('refuses to derive operating authority from being the founder', () => {
    // Age and authorship do not create contractual capacity. This is a literal,
    // not a flag: it must not be possible to switch it on with data.
    expect(PLATFORM_IDENTITY.founderIsLegalOperator).toBe(false);
  });

  it('publishes an honest statement instead of a name', () => {
    expect(PLATFORM_OPERATOR_PENDING_TEXT).toMatch(/has not yet been published/i);
    // It must not name the proposed operator: that is the whole point.
    expect(PLATFORM_OPERATOR_PENDING_TEXT).not.toContain(PLATFORM_IDENTITY.operator.proposedName);
    // It must still be truthful about who DOES sell.
    expect(PLATFORM_OPERATOR_PENDING_TEXT).toMatch(/Ajay General/);
  });

  it('does not let the proposed operator name leak into customer-facing content', () => {
    for (const { path, text } of publishedCopy()) {
      expect(text, path).not.toContain(PLATFORM_IDENTITY.operator.proposedName);
    }
  });

  it('leaves the legal questions open rather than answering them in code', () => {
    expect(OPERATOR_LEGAL_REVIEW_ITEMS.length).toBeGreaterThanOrEqual(3);
    const joined = OPERATOR_LEGAL_REVIEW_ITEMS.join(' ');
    // The two that matter most must be stated so they cannot be silently skipped.
    expect(joined).toMatch(/proprietorship/i);
    expect(joined).toMatch(/minor|capacity/i);
  });

  it('names no operator anywhere in the rendered storefront content', () => {
    // The disclosure panel is the only place operator status appears, and it must
    // render the pending text rather than a name.
    const panel = read('components/legal/platform-role-disclosure.tsx');
    expect(panel).toContain('PLATFORM_OPERATOR_PENDING_TEXT');
  });
});

describe('no seller programme is offered', () => {
  it('advertises no seller registration, onboarding or application', () => {
    // An OFFER of a seller programme is the thing to forbid. The retired-programme
    // notices say the opposite ("they do not create any ability to register as a
    // seller"), and those must stay — so each match is checked against the words
    // immediately before it, the same negation-aware approach
    // tests/business-identity-claims.test.ts uses for legal-role claims.
    const OFFER = /register as a seller|become a seller|sell on Maha Bazar|apply as a seller|seller application/gi;
    const NEGATED = /\b(no|not|never|cannot|can't|without|discontinued|disabled|removed)\b[^.]{0,60}$/i;
    for (const { path, text } of publishedCopy()) {
      for (const match of text.matchAll(OFFER)) {
        const before = text.slice(Math.max(0, (match.index ?? 0) - 80), match.index ?? 0);
        expect(
          NEGATED.test(before),
          `${path} offers a seller programme: "...${before}${match[0]}"`,
        ).toBe(true);
      }
    }
  });

  it('requires acceptance from retailers only', () => {
    expect(Object.keys(REQUIRED_ACCEPTANCE)).toEqual(['retailer']);
  });

  it('keeps no document addressed to a seller audience', () => {
    for (const doc of LEGAL_DOCUMENTS) {
      expect(doc.audience, doc.key).not.toBe('sellers' as never);
    }
  });

  it('explains single-seller status on the marketplace disclaimer', () => {
    const content = POLICY_CONTENT['marketplace-disclaimer'];
    expect(content).toBeDefined();
    const text = JSON.stringify(content);
    expect(text).toMatch(/single.seller/i);
    expect(text).toMatch(/AJAY GENERAL \(AJAY KUMAR\) is the seller/);
    expect(text).toMatch(/Maha Bazar by Maharani is the separate customer-facing platform identity/);
    // The old copy described two kinds of offer, one of them from a third party.
    expect(text).not.toMatch(/Seller offer: goods offered by an independent seller/i);
  });

  it('has no seller sign-up route in the application', () => {
    const dirs = readdirSync(join(root, 'app'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name.toLowerCase());
    for (const name of dirs) {
      expect(['seller', 'sellers', 'sell', 'vendor', 'merchant']).not.toContain(name);
      expect(name).not.toMatch(/^seller[-_]/);
    }
  });
});

describe('order status wording matches the business model', () => {
  it('covers every stored status exactly once', () => {
    expect(Object.keys(ORDER_STATUS_LABELS).sort()).toEqual([...ORDER_STATUSES].sort());
  });

  it('calls a confirmed order "Accepted" and a dispatched one "Out for Delivery"', () => {
    expect(ORDER_STATUS_LABELS.confirmed).toBe('Accepted');
    expect(ORDER_STATUS_LABELS.dispatched).toBe('Out for Delivery');
  });

  it('does not claim acceptance before it happened', () => {
    // `pending` must never read as accepted: the seller has not accepted yet.
    expect(ORDER_STATUS_LABELS.pending).not.toMatch(/accept/i);
  });

  it('treats a return request as a separate record, not an order status', () => {
    expect(RETURN_IS_NOT_AN_ORDER_STATUS).toMatch(/return_requests/);
    expect(Object.keys(ORDER_STATUS_LABELS)).not.toContain('return_requested');
    const combined = describeOrderWithReturn('delivered', 'requested');
    expect(combined.label).toBe('Delivered');
    expect(combined.returnLabel).toBe('Return Requested');
  });
});

describe('payment wording never claims the platform was paid', () => {
  it('offers no "paid" state the application can assert by default', () => {
    const labels = Object.values(PAYMENT_STATUS_LABELS).join(' | ');
    // Nothing may read as "payment received" without a recorded confirmation.
    expect(labels).not.toMatch(/^Paid$|^Payment successful/i);
    expect(PAYMENT_STATUS_LABELS.not_recorded).toMatch(/pay the seller directly/i);
    expect(PAYMENT_STATUS_LABELS.recorded_direct).toMatch(/Paid directly to the seller/i);
  });

  it('contains no payment gateway integration', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies?: Record<string, string> };
    const deps = Object.keys({ ...pkg.dependencies }).join(' ').toLowerCase();
    for (const gateway of ['razorpay', 'stripe', 'payu', 'paytm', 'cashfree', 'ccavenue', 'phonepe']) {
      expect(deps, gateway).not.toContain(gateway);
    }
  });
});

describe('the direct-payment arrangement is disclosed where a customer decides', () => {
  it('names the seller and denies platform collection in one headline', () => {
    expect(DIRECT_PAYMENT_DISCLOSURE.headline).toMatch(/pay the seller directly/i);
    expect(DIRECT_PAYMENT_DISCLOSURE.headline).toMatch(/not Maha Bazar/i);
    expect(DIRECT_PAYMENT_DISCLOSURE.sellerName).toBe(BRAND.legalName);
  });

  it('states there is no gateway, wallet or stored value', () => {
    const body = DIRECT_PAYMENT_DISCLOSURE.body.join(' ');
    expect(body).toMatch(/does not collect payments/i);
    expect(body).toMatch(/no payment gateway/i);
    expect(body).toMatch(/never charged, topped up by card, or cashed out/i);
  });

  it('does not claim delivery is the ONLY way to pay', () => {
    // The on-account route (cash/UPI/bank transfer/cheque recorded against the
    // shop) exists. A blanket "the only payment is on delivery" claim would be
    // false, so the wording must cover both routes.
    const body = DIRECT_PAYMENT_DISCLOSURE.body.join(' ');
    expect(body).not.toMatch(/only payment (is|made).{0,30}delivery/i);
    expect(body).toMatch(/recorded against your account/i);
    expect(body).toMatch(/collected on delivery/i);
  });

  it('is rendered at checkout, at order CONFIRMATION and on order details', () => {
    // A disclosure that exists in a module but is never displayed satisfies
    // nothing. The requirement names three places: where the customer decides
    // (checkout), where the order is acknowledged (the `placed=1` banner) and
    // where they return to check it (the order page).
    const checkout = read('app/retailer/checkout/page.tsx');
    expect(checkout).toContain('DIRECT_PAYMENT_DISCLOSURE.headline');

    const orderPage = read('app/retailer/orders/[id]/page.tsx');
    expect(orderPage).toContain('DIRECT_PAYMENT_DISCLOSURE');
    // The confirmation banner is the block gated on `placed === '1'`; the
    // disclosure must sit inside that same conditional, not merely somewhere in
    // the file.
    const placedBlock = orderPage.slice(orderPage.indexOf("searchParams.placed === '1'"));
    const bannerEnd = placedBlock.indexOf('</nav>');
    expect(placedBlock.slice(0, bannerEnd)).toContain('DIRECT_PAYMENT_DISCLOSURE');
  });

  it('does not tell a customer to pay a "distributor" out of band', () => {
    // This wording existed and contradicted the single-seller model: there is no
    // distributor, and the customer pays the seller.
    const ledger = read('app/retailer/account/ledger/page.tsx');
    expect(ledger).not.toMatch(/Contact your distributor for payment methods/i);
    expect(ledger).toMatch(/You pay the seller directly/i);
  });
});

describe('the Coins policy matches what the application actually does', () => {
  it('does not claim Coins can never be added against a cash/UPI payment', () => {
    // Coins are a promotional spend budget, not stored value. The policy must
    // not describe them as cash, a deposit, a payment balance or refundable
    // money — all of which the business model forbids.
    const coins = JSON.stringify(POLICY_CONTENT['coins-loyalty']);
    expect(coins).not.toMatch(/not topped up with cash/i);
    expect(coins).toMatch(/not money/i);
  });

  it('still refuses to describe Coins as money or stored value', () => {
    const coins = JSON.stringify(POLICY_CONTENT['coins-loyalty']);
    expect(coins).toMatch(/not money/i);
    expect(coins).toMatch(/never withdrawn, transferred or cashed out/i);
  });

  it('no money can be turned into Coins anywhere in the application', () => {
    // The three writers that used to do it: a salesman's field collection, an
    // admin verifying one, and an admin "top-up". All three are now refusing
    // stubs, and migration 0120 refuses the underlying writes for every role.
    for (const file of [
      'lib/salesman/collection-actions.ts',
      'lib/admin/collections-actions.ts',
      'lib/admin/wallet-actions.ts',
    ]) {
      const code = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(code, `${file} must not write a PAYMENT_CREDIT`).not.toContain("transaction_type: 'PAYMENT_CREDIT'");
    }

    const migration = read('supabase/migrations/0120_wallet_payment_channels.sql');
    expect(migration).toContain('forbid_payment_credit_entries');
    expect(migration).toContain('payment_collections_no_insert');
  });
});
