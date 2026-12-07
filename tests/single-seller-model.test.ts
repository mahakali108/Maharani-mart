/**
 * THE MARKETPLACE BUSINESS MODEL — code-level invariants.
 *
 * FORMERLY "THE SINGLE-SELLER BUSINESS MODEL". The owner reversed that model on
 * 6 December 2026 (migration 0126 restored the multi-seller marketplace), so this
 * suite now guards the MULTI-SELLER statement instead. What survives unchanged is
 * every invariant that was never about the cardinality of sellers:
 *
 *   * the platform never claims a legal-operator role no one has consented to,
 *   * the platform is never conflated with a seller, and no seller is presented
 *     as being "associated" with the platform,
 *   * no PUBLIC seller programme is advertised (accounts are invitation-only),
 *   * no commission, listing fee or selling fee exists,
 *   * no order is called paid or accepted unless something recorded that,
 *   * a return request is never an order status,
 *   * no payment gateway is claimed or integrated.
 *
 * The single-seller-specific assertions were REPLACED, not deleted, and the new
 * ones fail if a future change re-introduces a one-seller claim while the
 * database allows many.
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
  MARKETPLACE_SELLER_POLICY,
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
import { RETIRED_ROUTE_PREFIXES } from '@/lib/auth/roles';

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
  it('never restates a single seller name as THE seller of the platform', () => {
    expect(BRAND.name).toBe('Maha Bazar by Maharani');
    // The model must state that more than one seller trades, and must not carry a
    // `sellerBusinessName` field — such a field is exactly what would let a
    // future page publish one seller as the seller of everything.
    expect(MARKETPLACE_SELLER_POLICY.multipleSellers).toBe(true);
    expect('sellerBusinessName' in MARKETPLACE_SELLER_POLICY).toBe(false);
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/more than one independent seller/i);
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
    const joined = [...MARKETPLACE_SELLER_POLICY.notOffered, ...PLATFORM_IDENTITY.roleDisclosures].join(' ');
    expect(joined).toMatch(/commission/);
    expect(joined).toMatch(/listing fees/);
    expect(joined).toMatch(/selling fees/);
    // "not offered" must be the framing: the platform has no fee mechanism at all.
    expect(MARKETPLACE_SELLER_POLICY.notOffered.some((item) => /commission/.test(item))).toBe(true);
  });

  it('requires each seller to hold its own verification, and forbids inheriting another\'s', () => {
    const requirements = MARKETPLACE_SELLER_POLICY.sellerRequirements.join(' ');
    expect(requirements).toMatch(/its own approved and unexpired compliance review/i);
    expect(requirements).toMatch(/its own accepted Seller Agreement/i);
    expect(requirements).toMatch(/an approved product compliance review for each product/i);
    // Migration 0126 enforces this inside the split checkout writer.
    const migration = read('supabase/migrations/0126_restore_multi_seller_marketplace.sql');
    expect(migration).toMatch(/not public\.seller_is_trade_eligible\(v_offer_seller\)/);
    expect(migration).toMatch(/not public\.product_is_sale_eligible\(v_offer_product\)/);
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
    // It must still be truthful about who DOES sell. In a marketplace with
    // several sellers, the honest statement points at the named seller on the
    // order rather than at one business name.
    expect(PLATFORM_OPERATOR_PENDING_TEXT).toMatch(/seller named against it/i);
    expect(PLATFORM_OPERATOR_PENDING_TEXT).not.toMatch(/is sold by Ajay General/i);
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
  it('advertises no PUBLIC seller registration, onboarding or application', () => {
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

  it('describes several independent sellers on the marketplace disclaimer', () => {
    const content = POLICY_CONTENT['marketplace-disclaimer'];
    expect(content).toBeDefined();
    const text = JSON.stringify(content);
    // A marketplace disclaimer must not claim a single seller any more.
    expect(text).not.toMatch(/single.seller/i);
    expect(text).not.toMatch(/exactly one seller/i);
    // And it must still keep the platform separate from whoever sells.
    expect(text).toMatch(/Maha Bazar by Maharani/i);
  });

  it('has a seller WORKSPACE but still no public seller sign-up route', () => {
    const dirs = readdirSync(join(root, 'app'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name.toLowerCase());
    // The workspace is live again (0126). Registration is not: a seller account
    // exists only by Super Admin invitation.
    expect(dirs).toContain('seller');
    for (const name of dirs) {
      expect(['register-seller', 'sellers', 'sell', 'vendor', 'merchant']).not.toContain(name);
      expect(name).not.toMatch(/^register[-_]seller/);
    }
    // The retired-prefix list must still refuse both registration funnels.
    expect(RETIRED_ROUTE_PREFIXES).toContain('/register-seller');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/register-supplier');
    // …and must NOT refuse the seller workspace.
    expect(RETIRED_ROUTE_PREFIXES).not.toContain('/seller');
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
  it('denies platform collection in one headline without naming one seller', () => {
    expect(DIRECT_PAYMENT_DISCLOSURE.headline).toMatch(/pay the seller directly/i);
    expect(DIRECT_PAYMENT_DISCLOSURE.headline).toMatch(/not Maha Bazar/i);
    // There is no longer a single seller to name, and naming one would be false
    // on a basket that contains two sellers' goods.
    expect(DIRECT_PAYMENT_DISCLOSURE.sellerName).toBeNull();
  });

  it('tells the customer an order can contain several sellers’ goods', () => {
    const body = DIRECT_PAYMENT_DISCLOSURE.body.join(' ');
    expect(body).toMatch(/more than one seller/i);
    expect(body).toMatch(/seller named against each line/i);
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
