/**
 * THE SINGLE-SELLER BUSINESS MODEL — code-level invariants.
 *
 * Maha Bazar by Maharani is a single-seller, own-inventory store. AJAY GENERAL
 * (proprietorship), trading as Maharani Traders, buys, owns and stocks the
 * goods and is the only seller and invoice issuer for every order. There are
 * no independent sellers, no seller dashboards, no seller offers, no
 * marketplace, no seller commissions, no seller settlements and no
 * split-seller checkout.
 *
 * What this suite guards:
 *
 *   * the platform never pretends to be a different business from the seller —
 *     it is the storefront of Ajay General's own-stock retail;
 *   * the platform is never conflated with a seller, and no seller is
 *     presented as being "associated" with the platform;
 *   * no PUBLIC seller programme is advertised (there is no seller signup at
 *     all);
 *   * no commission, listing fee or selling fee exists;
 *   * no order is called paid or accepted unless something recorded that;
 *   * a return request is never an order status;
 *   * no payment gateway is claimed or integrated;
 *   * independent sellers cannot publish or sell;
 *   * AJAY GENERAL owns every new eligible sale;
 *   * suppliers are not treated as sellers;
 *   * zero coins does not block orders;
 *   * membership is not compulsory.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '@/lib/brand';
import { LEGAL_DOCUMENTS, REQUIRED_ACCEPTANCE } from '@/lib/legal/documents';
import { POLICY_CONTENT } from '@/lib/legal/content';
import {
  PLATFORM_IDENTITY,
  PLATFORM_OPERATOR_STATEMENT,
  SINGLE_SELLER_POLICY,
  OPERATOR_LEGAL_REVIEW_ITEMS,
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

/** Customer-facing content that must state the single-seller model. */
function publishedCopy(): { path: string; text: string }[] {
  return [
    { path: 'content/site-pages.seed.json', text: read('content/site-pages.seed.json') },
    { path: 'lib/legal/content.ts', text: JSON.stringify(POLICY_CONTENT) },
  ];
}

describe('the platform is the storefront of the single seller', () => {
  it('names AJAY GENERAL as THE seller of the platform', () => {
    expect(BRAND.name).toBe('Maha Bazar by Maharani');
    // The model states exactly one seller trades, and carries `sellerBusinessName`
    // so every page can publish the same seller name without inventing it.
    expect(SINGLE_SELLER_POLICY.multipleSellers).toBe(false);
    expect(SINGLE_SELLER_POLICY.sellerBusinessName).toBe('Ajay General');
    expect(SINGLE_SELLER_POLICY.legalForm).toBe('proprietorship');
    expect(SINGLE_SELLER_POLICY.tradingStyle).toBe('Maharani Traders');
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/Ajay General/i);
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/seller and invoice issuer for every order/);
  });

  it('never presents the platform as owning stock or collecting payment', () => {
    for (const line of PLATFORM_IDENTITY.roleDisclosures) {
      expect(line).not.toMatch(
        /Maha Bazar[^.]{0,80}(sells the products|owns the inventory|collects (buyer )?payments)/i,
      );
    }
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(
      /charges no seller commission/i,
    );
    expect(PLATFORM_COLLECTS_NO_PAYMENT).toMatch(/Ajay General/);
    expect(PLATFORM_COLLECTS_NO_PAYMENT).toMatch(/does not collect buyer payments/i);
  });

  it('records no commission, listing fee or selling fee anywhere in the model', () => {
    const joined = [...SINGLE_SELLER_POLICY.notOffered, ...PLATFORM_IDENTITY.roleDisclosures].join(' ');
    expect(joined).toMatch(/commission/);
    expect(joined).toMatch(/listing fees/);
    expect(joined).toMatch(/selling fees/);
    expect(
      SINGLE_SELLER_POLICY.notOffered.some((item) => /commission/.test(item)),
    ).toBe(true);
    expect(
      SINGLE_SELLER_POLICY.notOffered.some((item) => /split-seller/.test(item)),
    ).toBe(true);
    expect(
      SINGLE_SELLER_POLICY.notOffered.some((item) => /settlement/.test(item)),
    ).toBe(true);
  });

  it('states the product scope: cosmetics and non-food FMCG only, no food', () => {
    expect(SINGLE_SELLER_POLICY.productScope).toMatch(/cosmetics/i);
    expect(SINGLE_SELLER_POLICY.productScope).toMatch(/FMCG/i);
    expect(SINGLE_SELLER_POLICY.productScope).toMatch(/food/i);
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/non-food/i);
    expect(PLATFORM_IDENTITY.roleDisclosures.join(' ')).toMatch(/Food products are prohibited/i);
  });
});

describe('the single seller is published with consent', () => {
  it('publishes the operator as appointed and publishable', () => {
    expect(PLATFORM_IDENTITY.operator.status).toBe('appointed_published');
    expect(PLATFORM_IDENTITY.operator.publishable).toBe(true);
    expect(PLATFORM_IDENTITY.operator.proposedName).toMatch(/Ajay General/);
  });

  it('refuses to derive operating authority from being the founder', () => {
    // Age and authorship do not create contractual capacity. Hard false literal.
    expect(PLATFORM_IDENTITY.founderIsLegalOperator).toBe(false);
  });

  it('publishes the confirmed seller statement instead of pending text', () => {
    expect(PLATFORM_OPERATOR_STATEMENT).toMatch(/Ajay General/);
    expect(PLATFORM_OPERATOR_STATEMENT).toMatch(/legal seller/);
    expect(PLATFORM_OPERATOR_STATEMENT).toMatch(/invoice issuer/);
  });

  it('names the operator in customer-facing content', () => {
    for (const { path, text } of publishedCopy()) {
      expect(text, path).toContain('Ajay General');
    }
  });

  it('tracks legal questions for CA/advocate review rather than answering them in code', () => {
    expect(OPERATOR_LEGAL_REVIEW_ITEMS.length).toBeGreaterThanOrEqual(3);
    const joined = OPERATOR_LEGAL_REVIEW_ITEMS.join(' ');
    expect(joined).toMatch(/GSTIN/i);
    expect(joined).toMatch(/HSN/i);
    expect(joined).toMatch(/Section 52/i);
    expect(joined).toMatch(/TCS/i);
    expect(joined).toMatch(/proprietorship/i);
    expect(joined).toMatch(/invoice/i);
  });
});

describe('no seller programme is offered', () => {
  it('advertises no PUBLIC seller programme — only negated mentions remain', () => {
    // The single-seller content must be present.
    for (const { path, text } of publishedCopy()) {
      expect(text, path).toMatch(/Ajay General/i);
      expect(text, path).toMatch(/only seller/i);
      expect(text, path).toMatch(/no independent seller/i);
    }
    // No page may make a positive marketplace claim.
    const MARKETPLACE_CLAIM = /several independent sellers|independent sellers trade|become a seller|sell on Maha Bazar|apply as a seller/i;
    for (const { path, text } of publishedCopy()) {
      expect(text, `${path} must not make a positive marketplace claim`).not.toMatch(MARKETPLACE_CLAIM);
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

  it('describes Ajay General as the only seller on the marketplace disclaimer', () => {
    const content = POLICY_CONTENT['marketplace-disclaimer'];
    expect(content).toBeDefined();
    const text = JSON.stringify(content);
    // The disclaimer must claim a single seller (content uses "AJAY GENERAL").
    expect(text).toMatch(/Ajay General/i);
    expect(text).toMatch(/only seller/i);
    expect(text).toMatch(/no independent seller/i);
    // And it must keep the platform separate from the seller.
    expect(text).toMatch(/Maha Bazar by Maharani/i);
  });

  it('has no seller WORKSPACE directory and no seller sign-up route', () => {
    const dirs = readdirSync(join(root, 'app'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name.toLowerCase());
    // No seller workspace exists.
    expect(dirs).not.toContain('seller');
    for (const name of dirs) {
      expect(['register-seller', 'sellers', 'sell', 'vendor', 'merchant']).not.toContain(name);
      expect(name).not.toMatch(/^register[-_]seller/);
    }
    // The retired-prefix list must refuse both registration funnels AND the
    // seller workspace.
    expect(RETIRED_ROUTE_PREFIXES).toContain('/register-seller');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/register-supplier');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/seller');
    expect(RETIRED_ROUTE_PREFIXES).toContain('/admin/sellers');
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
    expect(labels).not.toMatch(/^Paid$|^Payment successful/i);
    expect(PAYMENT_STATUS_LABELS.not_recorded).toMatch(/pay the seller directly/i);
    expect(PAYMENT_STATUS_LABELS.recorded_direct).toMatch(/Paid directly to the seller/i);
  });

  it('contains no payment gateway integration', () => {
    const pkg = JSON.parse(read('package.json')) as {
      dependencies?: Record<string, string>;
    };
    const deps = Object.keys({ ...pkg.dependencies }).join(' ').toLowerCase();
    for (const gateway of [
      'razorpay',
      'stripe',
      'payu',
      'paytm',
      'cashfree',
      'ccavenue',
      'phonepe',
    ]) {
      expect(deps, gateway).not.toContain(gateway);
    }
  });
});

describe('the direct-payment arrangement is disclosed where a customer decides', () => {
  it('names Ajay General as the payment recipient', () => {
    expect(DIRECT_PAYMENT_DISCLOSURE.headline).toMatch(/Ajay General/);
    expect(DIRECT_PAYMENT_DISCLOSURE.headline).toMatch(/not Maha Bazar/);
    expect(DIRECT_PAYMENT_DISCLOSURE.sellerName).toBe('Ajay General');
  });

  it('tells the customer every order is Ajay General’s own sale', () => {
    const body = DIRECT_PAYMENT_DISCLOSURE.body.join(' ');
    expect(body).toMatch(/Ajay General/);
    expect(body).toMatch(/only seller/);
    expect(body).toMatch(/own sale/);
    expect(body).toMatch(/issues the tax invoice/);
  });

  it('states there is no gateway, wallet or stored value', () => {
    const body = DIRECT_PAYMENT_DISCLOSURE.body.join(' ');
    expect(body).toMatch(/does not collect payments/i);
    expect(body).toMatch(/no payment gateway/i);
    expect(body).toMatch(/never charged, topped up by card, or cashed out/i);
  });

  it('does not claim delivery is the ONLY way to pay', () => {
    const body = DIRECT_PAYMENT_DISCLOSURE.body.join(' ');
    expect(body).not.toMatch(/only payment (is|made).{0,30}delivery/i);
    expect(body).toMatch(/recorded against your account/i);
    expect(body).toMatch(/collected on delivery/i);
  });

  it('is rendered at checkout, at order CONFIRMATION and on order details', () => {
    const checkout = read('app/retailer/checkout/page.tsx');
    expect(checkout).toContain('DIRECT_PAYMENT_DISCLOSURE.headline');

    const orderPage = read('app/retailer/orders/[id]/page.tsx');
    expect(orderPage).toContain('DIRECT_PAYMENT_DISCLOSURE');
    const placedBlock = orderPage.slice(orderPage.indexOf("searchParams.placed === '1'"));
    const bannerEnd = placedBlock.indexOf('</nav>');
    expect(placedBlock.slice(0, bannerEnd)).toContain('DIRECT_PAYMENT_DISCLOSURE');
  });

  it('does not tell a customer to pay a "distributor" out of band', () => {
    const ledger = read('app/retailer/account/ledger/page.tsx');
    expect(ledger).not.toMatch(/Contact your distributor for payment methods/i);
    expect(ledger).toMatch(/You pay the seller directly/i);
  });
});

describe('the Coins policy matches what the application actually does', () => {
  it('does not claim Coins can never be added against a cash/UPI payment', () => {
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
    for (const file of [
      'lib/salesman/collection-actions.ts',
      'lib/admin/collections-actions.ts',
      'lib/admin/wallet-actions.ts',
    ]) {
      const code = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(code, `${file} must not write a PAYMENT_CREDIT`).not.toContain(
        "transaction_type: 'PAYMENT_CREDIT'",
      );
    }

    const migration = read('supabase/migrations/0120_wallet_payment_channels.sql');
    expect(migration).toContain('forbid_payment_credit_entries');
    expect(migration).toContain('payment_collections_no_insert');
  });

  it('zero coins does not block orders — Coins are optional', () => {
    const coins = JSON.stringify(POLICY_CONTENT['coins-loyalty']);
    expect(coins).not.toMatch(/compulsory/i);
    expect(coins).not.toMatch(/must have coins/i);
    expect(coins).not.toMatch(/zero coins/i);
  });
});

describe('membership is not compulsory', () => {
  it('does not require membership to place an order', () => {
    const coins = JSON.stringify(POLICY_CONTENT['coins-loyalty']);
    expect(coins).toMatch(/no paid membership/);
    expect(coins).not.toMatch(/compulsory/);
    expect(coins).not.toMatch(/mandatory/);
    expect(coins).not.toMatch(/required to order/);
  });
});
