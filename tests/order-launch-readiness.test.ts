import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mocks = vi.hoisted(() => ({
  evaluateOrderGate: vi.fn(),
  findIneligibleOrderProducts: vi.fn(),
  createClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
  quoteOrderForRetailer: vi.fn(),
  resolveActiveWarehouse: vi.fn(),
  checkDeliveryTerms: vi.fn(),
}));

vi.mock('@/lib/compliance/ordering-readiness', () => ({
  evaluateOrderGate: mocks.evaluateOrderGate,
  findIneligibleOrderProducts: mocks.findIneligibleOrderProducts,
  ORDERING_NOT_ENABLED_MESSAGE:
    'Ordering is not enabled yet: the seller-of-record business identity and grievance contacts must be recorded and verified in Business settings.',
  PRODUCT_NOT_ELIGIBLE_MESSAGE:
    'One or more items in this order cannot be sold yet because the product review or its category classification is incomplete. Remove the item, or ask the Super Admin to complete that product’s review.',
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: mocks.createClient,
  createServiceRoleClient: mocks.createServiceRoleClient,
}));
vi.mock('@/lib/orders/quote-order', () => ({ quoteOrderForRetailer: mocks.quoteOrderForRetailer }));
vi.mock('@/lib/warehouse/resolver', () => ({ resolveActiveWarehouse: mocks.resolveActiveWarehouse }));
vi.mock('@/lib/config/delivery-serviceability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/config/delivery-serviceability')>()),
  checkDeliveryTerms: mocks.checkDeliveryTerms,
}));

import { createOrderForRetailer } from '@/lib/orders/create-order';

/**
 * Minimal chainable Supabase stub. The order service reads through
 * `from(table).select(...).eq(...).maybeSingle()`, whose exact filter depth
 * differs per call site, so the stub answers every filter chain and resolves
 * `null` (no existing order request) for every read.
 */
function nullReadClient() {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  Object.assign(chain, {
    select: self,
    eq: self,
    in: self,
    order: self,
    limit: self,
    maybeSingle: async () => ({ data: null, error: null }),
    single: async () => ({ data: null, error: null }),
    then: (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null }),
  });
  return {
    from: () => chain,
    rpc: async () => ({ data: true, error: null }),
  };
}

const input = {
  retailerId: '22222222-2222-4222-8222-222222222222',
  collectedBy: null,
  lines: [{ packId: '55555555-5555-4555-8555-555555555555', quantity: 6 }],
  notes: '',
  requestKey: '11111111-1111-4111-8111-111111111111',
  // Deliberately untyped, attacker-controlled data. The service API has no
  // readiness field and the server gate must ignore any client claim.
  orderingReadiness: { allApproved: true },
  scopeAllApproved: true,
};

const eligibleQuote = {
  quote: {
    retailerId: input.retailerId,
    subtotal: 100,
    gstTotal: 18,
    discountTotal: 0,
    grandTotal: 118,
    lines: [
      {
        productId: '66666666-6666-4666-8666-666666666666',
        productName: 'Test',
        categoryId: null,
        brandId: null,
        packId: input.lines[0]!.packId,
        packName: 'Case',
        quantity: 6,
        moq: 1,
        unitsPerCase: 6,
        pieces: 6,
        cases: 1,
        loosePieces: 0,
        piecePrice: 19.67,
        casePrice: 118,
        unitPrice: 19.67,
        gstPercent: 18,
        subtotal: 100,
        gst: 18,
        lineTotal: 118,
        looseUnitPrice: null,
        loosePriceSource: 'none',
        looseTier: null,
        items: [
          {
            quantity: 6,
            quantityUnit: 'pieces',
            quantityPieces: 6,
            unitsPerCase: 6,
            unitPrice: 19.67,
            lineTotal: 118,
            subtotal: 100,
            gst: 18,
          },
        ],
      },
    ],
    coins: {
      balancePaise: 0,
      orderTotalPaise: 11800,
      usedPaise: 0,
      remainingPaise: 11800,
      balanceAfterPaise: 0,
      partial: true,
    },
    coupon: null,
  },
};

describe('central order gate — seller-wide preconditions', () => {
  it('refuses before any order, stock, Coins, quote or delivery work when the seller identity is unverified', async () => {
    mocks.evaluateOrderGate.mockResolvedValue({
      sellerReady: false,
      message:
        'Ordering is not enabled yet: the seller-of-record business identity and grievance contacts must be recorded and verified in Business settings.',
    });
    const callerClient = { from: vi.fn(), rpc: vi.fn() };

    const result = await createOrderForRetailer({ ...input, supabase: callerClient as never } as never);

    expect(result).toEqual({
      error:
        'Ordering is not enabled yet: the seller-of-record business identity and grievance contacts must be recorded and verified in Business settings.',
      code: 'ordering_not_enabled',
    });
    expect(mocks.evaluateOrderGate).toHaveBeenCalledTimes(1);
    expect(callerClient.from).not.toHaveBeenCalled();
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.createServiceRoleClient).not.toHaveBeenCalled();
    expect(mocks.checkDeliveryTerms).not.toHaveBeenCalled();
    expect(mocks.quoteOrderForRetailer).not.toHaveBeenCalled();
    expect(mocks.resolveActiveWarehouse).not.toHaveBeenCalled();
  });

  it('places an eligible order with a ZERO coin balance (Coins optional)', async () => {
    mocks.evaluateOrderGate.mockResolvedValue({ sellerReady: true, message: null });
    mocks.findIneligibleOrderProducts.mockResolvedValue({ ok: true });
    mocks.quoteOrderForRetailer.mockResolvedValue(eligibleQuote);
    mocks.checkDeliveryTerms.mockResolvedValue({
      ok: true,
      areaId: 'area-1',
      minimumOrderPaise: 0,
      deliveryFeePaise: 0,
    });
    mocks.createClient.mockResolvedValue({ from: vi.fn(), rpc: vi.fn() });
    const rpc = vi.fn().mockResolvedValue({
      data: {
        id: '99999999-9999-4999-8999-999999999999',
        orderNumber: 'MT-1',
        status: 'pending',
        grandTotalPaise: 11800,
        coinsUsedPaise: 0,
        coinsBalanceAfterPaise: null,
        placedAt: '2026-12-06T00:00:00.000Z',
        replayed: false,
      },
      error: null,
    });
    mocks.createServiceRoleClient.mockReturnValue({ rpc });
    mocks.resolveActiveWarehouse.mockResolvedValue({ ok: true, warehouseId: '33333333-3333-4333-8333-333333333333' });
    const orderClient = nullReadClient();

    const result = await createOrderForRetailer({
      ...input,
      shippingAddress: { line: 'x', district: 'Gaya', state: 'Bihar', pincode: '823001' },
      useCoins: false,
      supabase: orderClient as never,
    } as never);

    // The order must go through, and the coin fields must show that no coin
    // balance existed and none was needed.
    expect('order' in result).toBe(true);
    if ('order' in result) {
      expect(result.order.coinsUsed).toBe(0);
      expect(result.order.grandTotal).toBe(118);
    }
    expect(rpc.mock.calls[0]?.[1]).toMatchObject({ p_expected_coins_used_paise: 0 });
  });

  it('refuses only the affected product when it is not sale-eligible', async () => {
    mocks.evaluateOrderGate.mockResolvedValue({ sellerReady: true, message: null });
    mocks.findIneligibleOrderProducts.mockResolvedValue({
      ok: false,
      productIds: ['66666666-6666-4666-8666-666666666666'],
    });
    mocks.quoteOrderForRetailer.mockResolvedValue(eligibleQuote);
    mocks.checkDeliveryTerms.mockResolvedValue({
      ok: true,
      areaId: 'area-1',
      minimumOrderPaise: 0,
      deliveryFeePaise: 0,
    });
    mocks.createClient.mockResolvedValue({ from: vi.fn(), rpc: vi.fn() });
    mocks.createServiceRoleClient.mockReturnValue({ rpc: vi.fn() });

    const result = await createOrderForRetailer({
      ...input,
      shippingAddress: { line: 'x', district: 'Gaya', state: 'Bihar', pincode: '823001' },
      supabase: nullReadClient() as never,
    } as never);

    expect(result).toMatchObject({ code: 'product_not_eligible' });
    expect(mocks.resolveActiveWarehouse).not.toHaveBeenCalled();
  });

  it('does not call the retired readiness record as a gate anywhere in the order path', () => {
    const root = join(__dirname, '..');
    const read = (path: string) => readFileSync(join(root, path), 'utf8');
    const gate = read('lib/compliance/ordering-readiness.ts');

    expect(gate).toContain('evaluateOrderGate');
    expect(gate).not.toContain("ORDERING_READINESS_SETTING_KEY");
    // The retired key may only appear in the explanatory header comment — the
    // module must never read it. Assert on code, not documentation.
    const codeOnly = gate.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(codeOnly).not.toContain('ordering_launch_readiness');
    // The whole-platform readiness schema must not be imported by the gate.
    expect(gate).not.toContain('orderingReadinessConfigSchema');
    expect(gate).not.toContain('readinessAllowsOrdering');

    const central = read('lib/orders/create-order.ts');
    const gateCall = central.indexOf('evaluateOrderGate()');
    expect(gateCall).toBeGreaterThan(-1);
    // Seller gate first, then per-product eligibility after the quote.
    expect(gateCall).toBeLessThan(central.indexOf('const previous = await findOrderRequest('));
    const eligibility = central.indexOf('findIneligibleOrderProducts(');
    expect(eligibility).toBeGreaterThan(-1);
    expect(eligibility).toBeLessThan(central.indexOf('resolveActiveWarehouse('));

    for (const path of [
      'lib/retailer/checkout-actions.ts',
      'app/api/mobile/v1/orders/route.ts',
      'lib/salesman/order-creation-actions.ts',
    ]) {
      expect(read(path)).toContain('createOrderForRetailer');
    }
  });
});
