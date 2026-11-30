import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  MAX_ORDER_QUANTITY,
  buildQuantityOfferRows,
  buildQuantityOfferSummary,
  maxSelectableQuantity,
  offerTiers,
  quantityRangeLabel,
  validateQuantity,
} from '@/lib/retailer/quantity-offers';
import { calculateRetailerPiecePrice } from '@/lib/retailer/retailer-pricing';
import type { PricingTier } from '@/lib/retailer/case-pricing';

/**
 * QUANTITY-FIRST ADDITION — the arithmetic and the copy.
 *
 * The brief's example ladder (1–4 regular, 5–9 5%, 10–19 10%, 20–49 15%, 50+ 20%)
 * is ILLUSTRATIVE; these tests use configured slabs and assert that the panel
 * reports exactly what the pricing engine charges. Nothing here invents a
 * percentage: every figure in a row is compared against
 * `calculateRetailerPiecePrice` for the same quantity.
 */

function tier(min: number, max: number | null, price: number): PricingTier {
  return { id: randomUUID(), min_quantity: min, max_quantity: max, price_per_piece: price, rule_type: 'loose', is_active: true };
}

/** The engine each row must agree with. */
function engineUnitPrice(tiers: PricingTier[], quantity: number, unitsPerCase: number, derived: number): number {
  return calculateRetailerPiecePrice({
    quantity,
    unitsPerCase,
    casePrice: 0,
    tiers,
    gstPercent: 0,
    moq: 1,
    derivedPiecePrice: derived,
  }).unitPrice;
}

describe('quantity offer rows', () => {
  // 80 pieces per case: every slab below is a real loose slab.
  const unitsPerCase = 80;
  const tiers = [tier(1, 7, 30), tier(7, 21, 28), tier(21, null, 26)];

  it('prints the stored half-open ranges as the inclusive ranges a customer reads', () => {
    const rows = buildQuantityOfferRows({ quantity: 1, tiers, unitsPerCase, derivedPiecePrice: 30 });
    expect(rows.map((row) => quantityRangeLabel(row.minQuantity, row.maxQuantity))).toEqual(['1–6', '7–20', '21+']);
  });

  it('never disagrees with the engine about the rate in a slab', () => {
    const rows = buildQuantityOfferRows({ quantity: 1, tiers, unitsPerCase, derivedPiecePrice: 30 });
    for (const row of rows) {
      // The MIDDLE of the row's own range is the quantity the row is claiming.
      const probe = row.maxQuantity === null ? row.minQuantity + 10 : Math.floor((row.minQuantity + row.maxQuantity) / 2);
      expect(row.unitPrice, `row ${row.minQuantity}-${row.maxQuantity}`).toBe(
        engineUnitPrice(tiers, probe, unitsPerCase, 30)
      );
    }
  });

  it('derives discount and saving from the previous slab, never from a fixed table', () => {
    const rows = buildQuantityOfferRows({ quantity: 1, tiers, unitsPerCase, derivedPiecePrice: 30 });
    // First slab has no departure rate, so it can claim neither a discount nor a
    // saving — 0% is not "0% off", it is "nothing to compare against".
    expect(rows[0]!.discountPercent).toBeNull();
    expect(rows[0]!.savingsPerPiece).toBe(0);
    // 30 → 28 is 7% (rounded) and ₹2 per piece.
    expect(rows[1]!.discountPercent).toBe(7);
    expect(rows[1]!.savingsPerPiece).toBe(2);
    // 28 → 26 is 7% and ₹2 again — derived, not copied from the row above.
    expect(rows[2]!.discountPercent).toBe(7);
    expect(rows[2]!.savingsPerPiece).toBe(2);
  });

  it('flags exactly one current slab and it is the one the engine prices', () => {
    for (const quantity of [1, 6, 7, 20, 21, 55]) {
      const rows = buildQuantityOfferRows({ quantity, tiers, unitsPerCase, derivedPiecePrice: 30 });
      expect(rows.filter((row) => row.isCurrent)).toHaveLength(1);
      const current = rows.find((row) => row.isCurrent)!;
      expect(current.unitPrice).toBe(engineUnitPrice(tiers, quantity, unitsPerCase, 30));
    }
  });

  it('keeps a non-uniform configuration honest instead of inventing the missing ranges', () => {
    const sparse = [tier(20, null, 25)];
    const rows = buildQuantityOfferRows({ quantity: 20, tiers: sparse, unitsPerCase, derivedPiecePrice: 30 });
    // One real slab: no 1–19 row is fabricated for it.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.minQuantity).toBe(20);
  });

  it('omits a slab the engine will not charge, so no row promises a fake discount', () => {
    // 20 pieces per case with slabs 1–4 / 5–19 / "20+ = ₹26". The per-piece
    // engine only walks `resolveLooseTierSet`, which drops the case-spanning
    // slab — so from 20 pieces it charges ₹28 (the deepest usable slab). A table
    // that showed "20+ ₹26" would advertise a price the cart never bills.
    const caseTiers = [tier(1, 5, 30), tier(5, 20, 28), tier(20, null, 26)];
    expect(offerTiers(caseTiers, 20).map((row) => row.min_quantity)).toEqual([1, 5]);
    expect(engineUnitPrice(caseTiers, 20, 20, 30)).toBe(28);
    expect(engineUnitPrice(caseTiers, 140, 20, 30)).toBe(28);

    const rows = buildQuantityOfferRows({ quantity: 20, tiers: caseTiers, unitsPerCase: 20, derivedPiecePrice: 30 });
    expect(rows.map((row) => row.unitPrice)).toEqual([30, 28]);
    // The last usable slab is displayed open-ended, because the engine extends it
    // above every configured bound — the row's own ceiling, not an invented one.
    expect(rows[rows.length - 1]!.maxQuantity).toBeNull();
    expect(rows.find((row) => row.isCurrent)!.unitPrice).toBe(28);
  });

  it('reports a single-tier pack as having no ladder at all', () => {
    const single = [tier(1, null, 25)];
    const rows = buildQuantityOfferRows({ quantity: 3, tiers: single, unitsPerCase, derivedPiecePrice: 25 });
    expect(rows).toHaveLength(1);
  });
});

describe('the unlock hint', () => {
  const unitsPerCase = 80;
  const tiers = [tier(1, 7, 30), tier(7, 21, 28), tier(21, null, 26)];

  function summary(quantity: number) {
    return buildQuantityOfferSummary({ quantity, tiers, unitsPerCase, derivedPiecePrice: 30, gstPercent: 0, moq: 1 });
  }

  it('names the exact number of pieces and the exact discount of the next real slab', () => {
    expect(summary(1).progress.hint).toBe('Add 6 more pieces to unlock 7% OFF.');
    expect(summary(6).progress.hint).toBe('Add 1 more piece to unlock 7% OFF.');
  });

  it('says the next slab is reached rather than hiding the discount', () => {
    // At 7 the customer is IN the second slab; the next is 21+.
    expect(summary(7).progress.hint).toBe('Add 14 more pieces to unlock 7% OFF.');
  });

  it('congratulates instead of inventing a further tier at the top', () => {
    const atTop = summary(21);
    expect(atTop.progress.hint).toBeNull();
    expect(atTop.progress.bestHint).toBe('You are on the best quantity price for this pack.');
    expect(atTop.progress.next).toBeNull();
  });

  it('says nothing when the pack has a single price', () => {
    const single = buildQuantityOfferSummary({
      quantity: 3,
      tiers: [tier(1, null, 25)],
      unitsPerCase,
      derivedPiecePrice: 25,
      gstPercent: 0,
      moq: 1,
    });
    expect(single.progress.hint).toBeNull();
    expect(single.progress.bestHint).toBeNull();
    expect(single.hasTiers).toBe(false);
  });
});

describe('totals and savings', () => {
  const unitsPerCase = 80;
  const tiers = [tier(1, 7, 30), tier(7, 21, 28), tier(21, null, 26)];

  it('computes the payable with the same function checkout will use', () => {
    for (const quantity of [1, 6, 7, 21, 60]) {
      const summary = buildQuantityOfferSummary({
        quantity,
        tiers,
        unitsPerCase,
        derivedPiecePrice: 30,
        gstPercent: 5,
        moq: 1,
      });
      const engine = calculateRetailerPiecePrice({
        quantity,
        unitsPerCase,
        casePrice: 0,
        tiers,
        gstPercent: 5,
        moq: 1,
        derivedPiecePrice: 30,
      });
      expect(summary.payable).toBe(engine.lineTotal);
      expect(summary.pricing.unitPrice).toBe(engine.unitPrice);
    }
  });

  it('measures quantity savings against the FIRST slab, not against MRP', () => {
    const summary = buildQuantityOfferSummary({
      quantity: 21,
      tiers,
      unitsPerCase,
      derivedPiecePrice: 30,
      gstPercent: 0,
      moq: 1,
      mrp: 40,
    });
    // (30 − 26) × 21 = 84
    expect(summary.totalSavings).toBe(84);
    // (40 − 26) × 21 = 294, a different number and a different claim.
    expect(summary.savingsVersusMrp).toBe(294);
  });

  it('claims no saving when the chosen slab is the departure slab', () => {
    const summary = buildQuantityOfferSummary({
      quantity: 3,
      tiers,
      unitsPerCase,
      derivedPiecePrice: 30,
      gstPercent: 0,
      moq: 1,
      mrp: 40,
    });
    expect(summary.totalSavings).toBeNull();
  });

  it('claims no MRP saving for a pack with no MRP', () => {
    const summary = buildQuantityOfferSummary({
      quantity: 21,
      tiers,
      unitsPerCase,
      derivedPiecePrice: 30,
      gstPercent: 0,
      moq: 1,
      mrp: null,
    });
    expect(summary.savingsVersusMrp).toBeNull();
  });
});

describe('quantity validation mirrors the server', () => {
  it('refuses a quantity below MOQ with the cart’s own wording', () => {
    expect(validateQuantity({ quantity: 2, moq: 5 }).message).toBe('Minimum order quantity is 5 pcs.');
    expect(validateQuantity({ quantity: 5, moq: 5 }).ok).toBe(true);
  });

  it('refuses a quantity beyond known stock, and allows one when stock is unknown', () => {
    expect(validateQuantity({ quantity: 40, moq: 1, stockAvailable: 12 }).message).toBe(
      'Only 12 pieces are available right now.'
    );
    // `null` stock is "not published", not zero: it must not block an order the
    // server itself will validate.
    expect(validateQuantity({ quantity: 40, moq: 1, stockAvailable: null }).ok).toBe(true);
  });

  it('caps the selector at the app-wide ceiling when nothing narrower is known', () => {
    expect(maxSelectableQuantity({ moq: 1 })).toBe(MAX_ORDER_QUANTITY);
    expect(maxSelectableQuantity({ moq: 1, stockAvailable: 12 })).toBe(12);
    // A stock figure below the MOQ must never make the pack unorderable.
    expect(maxSelectableQuantity({ moq: 10, stockAvailable: 4 })).toBe(10);
  });

  it('refuses zero and non-integers in words a shopkeeper can act on', () => {
    expect(validateQuantity({ quantity: 0, moq: 1 }).message).toBe('Choose how many pieces you want.');
    expect(validateQuantity({ quantity: 7.5, moq: 1, step: 2 }).message).toBe('This pack sells in steps of 2 pcs.');
  });
});
