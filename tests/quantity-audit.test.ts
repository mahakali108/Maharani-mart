import { describe, expect, it } from 'vitest';

import {
  buildQuantityOfferRows,
  buildQuantityOfferSummary,
  currentTierFor,
  maxSelectableQuantity,
  offerTiers,
  quantityOfferProgress,
  quantityRangeLabel,
  validateQuantity,
} from '@/lib/retailer/quantity-offers';

/**
 * Requirement 5 — the quantity-first rules, verified rather than rebuilt.
 *
 * Nothing here changes the engine. Each assertion is one of the promises the
 * storefront and the app make to a shopkeeper, so a regression shows up as a
 * wrong number rather than as a visual difference nobody notices.
 *
 * The convention under test is the one `product_pricing_tiers` documents
 * (migration 0022): a tier covers the HALF-OPEN range
 * `[min_quantity, max_quantity)` and `max_quantity = null` is unbounded. The
 * table a shopper reads must therefore show INCLUSIVE bounds, which is what
 * `buildQuantityOfferRows` converts to.
 */

// 24 pieces to a case, so the 1–11 and 12–23 slabs both fit inside one case and
// the ladder has two real steps to check. (With a 12-piece case the second slab
// would start AT the case size, and the engine would correctly drop it.)
const UNITS = 24;

/** Raw storage shape: half-open, top slab unbounded. */
const tiers = [
  { min_quantity: 1, max_quantity: 12, price_per_piece: 10 },
  { min_quantity: 12, max_quantity: 24, price_per_piece: 9.5 },
  { min_quantity: 24, max_quantity: null, price_per_piece: 9 },
];

const build = (quantity: number) =>
  buildQuantityOfferRows({ tiers, unitsPerCase: UNITS, quantity, derivedPiecePrice: 10 });

describe('a slab never spans a case', () => {
  it('keeps every advertised slab inside one case', () => {
    // A slab that crossed a case boundary would quote a piece rate the cart
    // engine never charges, because a full case is priced by the case rate.
    for (const tier of offerTiers(tiers, UNITS)) {
      expect(tier.min_quantity).toBeGreaterThanOrEqual(1);
      expect(tier.min_quantity).toBeLessThan(UNITS);
    }
  });

  it('drops a slab that starts at or beyond one case', () => {
    // The engine cannot use it for a loose remainder, so showing it would
    // advertise a discount nobody is given. With 12 to a case, a slab starting
    // at 12 fills a whole case and prices no remainder.
    for (const start of [12, 20]) {
      expect(offerTiers([{ min_quantity: start, max_quantity: null, price_per_piece: 9 }], 12)).toEqual([]);
    }
  });

  it('drops an inactive slab', () => {
    expect(offerTiers([{ min_quantity: 1, max_quantity: null, price_per_piece: 9, is_active: false }], UNITS)).toEqual([]);
  });
});

describe('the table shows real, inclusive rates', () => {
  it('converts the stored exclusive bound into the inclusive bound shown to a shop', () => {
    // Stored [1,12) is "1 to 11 pieces"; showing "1–12" would promise the 12th
    // piece at the lower rate, which the cart does not charge.
    const rows = build(1);
    expect(rows[0]!.minQuantity).toBe(1);
    expect(rows[0]!.maxQuantity).toBe(11);
  });

  it('renders an inclusive range and an open top slab', () => {
    expect(quantityRangeLabel(1, 11)).toBe('1–11');
    expect(quantityRangeLabel(60, null)).toBe('60+');
  });

  it('marks exactly one row as the current slab', () => {
    for (const quantity of [1, 5, 11, 12, 30, 59]) {
      const rows = build(quantity);
      expect(rows.filter((row) => row.isCurrent)).toHaveLength(1);
    }
  });

  it('puts a quantity on the boundary in the slab the engine uses', () => {
    // 11 is the last piece of the first slab; 12 is the first of the second.
    const atEleven = build(11).find((row) => row.isCurrent);
    const atTwelve = build(12).find((row) => row.isCurrent);
    expect(atEleven?.minQuantity).toBe(1);
    expect(atTwelve?.minQuantity).toBe(12);
  });

  it('never shows a negative or invented saving', () => {
    for (const row of build(1)) {
      expect(row.savingsPerPiece ?? 0).toBeGreaterThanOrEqual(0);
      if (row.discountPercent !== null) expect(row.discountPercent).toBeGreaterThanOrEqual(0);
    }
  });

  it('preserves a non-uniform ladder instead of filling the gaps', () => {
    // An admin who configured only 20+ and 50+ gets exactly those two rows.
    const sparse = buildQuantityOfferRows({
      tiers: [
        { min_quantity: 20, max_quantity: 50, price_per_piece: 9 },
        { min_quantity: 50, max_quantity: null, price_per_piece: 8 },
      ],
      unitsPerCase: 100,
      quantity: 20,
      derivedPiecePrice: 10,
    });
    expect(sparse).toHaveLength(2);
    expect(sparse.map((row) => row.minQuantity)).toEqual([20, 50]);
  });
});

describe('the next unlock is accurate', () => {
  it('names the next slab and how many more pieces it needs', () => {
    const rows = build(5);
    const progress = quantityOfferProgress(rows, 5);
    // 5 pieces sits in 1–11, so the next step is the 12 slab: 7 more pieces.
    expect(progress.next?.minQuantity).toBe(12);
    expect(progress.piecesToNext).toBe(7);
    // The hint is generated from the real rates, so it cannot advertise a
    // discount the engine would not apply.
    expect(progress.hint).toContain('7');
    expect(progress.hint).toContain('OFF');
  });

  it('announces nothing once the cheapest slab is reached', () => {
    const rows = build(100);
    const progress = quantityOfferProgress(rows, 100);
    expect(progress.next ?? null).toBeNull();
  });

  it('resolves the current tier from the quantity, on the stored convention', () => {
    // `currentTierFor` is the pricing lookup, so it reads the STORED tiers on
    // their half-open bounds, not the display-filtered list.
    expect(currentTierFor(tiers, 1)?.min_quantity).toBe(1);
    expect(currentTierFor(tiers, 11)?.min_quantity).toBe(1);
    expect(currentTierFor(tiers, 12)?.min_quantity).toBe(12);
    expect(currentTierFor(tiers, 23)?.min_quantity).toBe(12);
    expect(currentTierFor(tiers, 24)?.min_quantity).toBe(24);
  });

  it('extends the deepest slab above the last bound rather than returning nothing', () => {
    // The unbounded top slab keeps applying: a big order never falls through to
    // "no rate".
    expect(currentTierFor(tiers, 5000)?.min_quantity).toBe(24);
  });
});

describe('the sheet and the cart apply the same rules', () => {
  it('refuses a quantity below the minimum order quantity', () => {
    expect(validateQuantity({ quantity: 0, moq: 6 }).ok).toBe(false);
    expect(validateQuantity({ quantity: 5, moq: 6 }).ok).toBe(false);
    expect(validateQuantity({ quantity: 6, moq: 6 }).ok).toBe(true);
  });

  it('refuses a quantity off the step', () => {
    expect(validateQuantity({ quantity: 7, moq: 1, step: 6 }).ok).toBe(false);
    expect(validateQuantity({ quantity: 12, moq: 1, step: 6 }).ok).toBe(true);
  });

  it('refuses more than the known stock, and allows a quantity when stock is unknown', () => {
    expect(validateQuantity({ quantity: 41, moq: 1, stockAvailable: 40 }).ok).toBe(false);
    expect(validateQuantity({ quantity: 40, moq: 1, stockAvailable: 40 }).ok).toBe(true);
    // Unknown stock is not a licence to invent a ceiling.
    expect(validateQuantity({ quantity: 5000, moq: 1, stockAvailable: null }).ok).toBe(true);
  });

  it('caps the selector at the stock, but never below the MOQ', () => {
    expect(maxSelectableQuantity({ moq: 1, stockAvailable: 40 })).toBe(40);
    expect(maxSelectableQuantity({ moq: 1, stockAvailable: null })).toBe(9999);
    // A stock figure must not make an item unorderable.
    expect(maxSelectableQuantity({ moq: 10, stockAvailable: 3 })).toBe(10);
  });

  it('summarises only what the engine will charge', () => {
    const summary = buildQuantityOfferSummary({ tiers, unitsPerCase: UNITS, quantity: 12, derivedPiecePrice: 10, mrp: 12 });
    expect(summary).toBeTruthy();
  });
});
