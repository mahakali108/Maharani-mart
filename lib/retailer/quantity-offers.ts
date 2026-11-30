import { resolveLooseTierSet, type PricingTier } from '@/lib/retailer/case-pricing';
import {
  calculateRetailerPiecePrice,
  pickRetailerPieceTier,
  type RetailerPiecePricing,
} from '@/lib/retailer/retailer-pricing';

/**
 * QUANTITY-FIRST OFFERS — the presentation layer of the existing tier engine.
 *
 * One job: turn the booking quantities (`product_pricing_tiers`) an admin
 * already configured into a table a shopkeeper can read *before* adding
 * anything to the cart, plus the live "add N more to unlock X" hint.
 *
 * THE HARD RULES
 *   - no discount percentage, price or saving is ever invented: a row exists only
 *     when a real tier exists, and every figure is computed from the two real
 *     per-piece rates the canonical engine returns;
 *   - `calculateRetailerPiecePrice` stays the ONLY source of a price. This module
 *     calls it and never re-derives a rate;
 *   - a pack with one tier, or with no tiers, gets the honest presentation for
 *     that fact — not a fabricated ladder;
 *   - GST is inclusive throughout, so the "payable" here is the amount the
 *     server will bill for that quantity. Checkout still re-quotes.
 */

/** One row of the customer-facing offer table. */
export interface QuantityOfferRow {
  /** `product_pricing_tiers.id`; also the key for an operator label. */
  tierId: string | null;
  /** Inclusive lower bound, in pieces. */
  minQuantity: number;
  /** Inclusive upper bound, in pieces; `null` when the top slab is unbounded. */
  maxQuantity: number | null;
  /** Operator-configured label for this slab, when one exists. */
  label: string | null;
  /** GST-inclusive rate per piece in this slab. */
  unitPrice: number;
  /** Departure rate: the previous (smaller) slab's rate, if there is one. */
  previousUnitPrice: number | null;
  /** Whole-percent saving per piece versus the departure rate; `null` when none. */
  discountPercent: number | null;
  /** Money saved per piece versus the departure rate. */
  savingsPerPiece: number;
  /** True when the selected quantity is priced by this slab. */
  isCurrent: boolean;
}

export interface QuantityOfferProgress {
  /** The slab the selected quantity is priced at, if the engine found one. */
  current: QuantityOfferRow | null;
  /** The next cheaper slab, when the quantity has not reached the top yet. */
  next: QuantityOfferRow | null;
  /** How many more pieces are needed to reach `next`. */
  piecesToNext: number | null;
  /** The exact copy rendered under the selector, or null when there is nothing to say. */
  hint: string | null;
  /** The exact copy shown when the quantity is already at the best price. */
  bestHint: string | null;
}

export interface QuantityOfferSummary {
  rows: QuantityOfferRow[];
  progress: QuantityOfferProgress;
  /** The pricing result for the selected quantity (canonical engine output). */
  pricing: RetailerPiecePricing;
  /** Saved on this line versus the smallest slab's rate; `null` when nothing is saved. */
  totalSavings: number | null;
  /** GST-inclusive amount payable for the selected quantity. */
  payable: number;
  /** Versus printed MRP; `null` when the pack has no MRP or nothing is saved. */
  savingsVersusMrp: number | null;
  /** True when the pack has more than one slab — i.e. quantity actually matters. */
  hasTiers: boolean;
  /** What one unit is called for this pack. */
  unitLabel: string;
}

export interface QuantityOfferInput {
  quantity: number;
  tiers?: PricingTier[] | null;
  unitsPerCase: number;
  derivedPiecePrice: number;
  gstPercent?: number;
  moq?: number;
  /** Printed MRP per piece, used only for the "versus MRP" saving. */
  mrp?: number | null;
  /** Optional labels keyed by tier id. */
  labels?: Map<string, string> | null;
}

/** `1 – 6`, `21 +`, in the unit a shopkeeper reads. */
export function quantityRangeLabel(minQuantity: number, maxQuantity: number | null): string {
  if (maxQuantity === null) return `${minQuantity}+`;
  if (maxQuantity <= minQuantity) return `${minQuantity}`;
  return `${minQuantity}–${maxQuantity}`;
}

function percent(from: number, to: number): number | null {
  if (!(from > 0) || !(to >= 0) || to >= from) return null;
  return Math.round(((from - to) / from) * 100);
}

/**
 * The active selling slabs the engine will actually use, in range order.
 *
 * `resolveLooseTierSet` is the authoritative list — it is the SAME list
 * `retailerTierTable` hands to `pickRetailerPieceTier`, so a row here is a rate
 * the cart can really charge. Nothing may be added to it: a slab that starts at
 * or above one case prices no loose remainder and the engine does not use it,
 * so showing it would advertise a discount the customer is never given.
 */
export function offerTiers(tiers: PricingTier[] | null | undefined, unitsPerCase: number): PricingTier[] {
  return resolveLooseTierSet(tiers ?? [], unitsPerCase).tiers;
}

/**
 * Build the sellable ladder, with the current slab flagged.
 *
 * Non-uniform tiers are preserved: if an admin configured only 20+ and 50+, the
 * table says exactly that instead of inventing 1–19 or 21–49 rows.
 */
export function buildQuantityOfferRows(input: QuantityOfferInput): QuantityOfferRow[] {
  const quantity = Math.max(0, Math.floor(input.quantity || 0));
  const sorted = offerTiers(input.tiers, input.unitsPerCase);
  if (sorted.length === 0) return [];

  const rows: QuantityOfferRow[] = [];
  let previous: PricingTier | null = null;

  for (const tier of sorted) {
    // The engine extends the LAST slab without bound, so a stored exclusive
    // `max_quantity` becomes the inclusive display bound.
    const isLast = tier === sorted[sorted.length - 1];
    const maxQuantity = isLast ? null : tier.max_quantity === null ? null : tier.max_quantity - 1;
    const previousUnitPrice = previous ? previous.price_per_piece : null;
    rows.push({
      tierId: tier.id ?? null,
      minQuantity: tier.min_quantity,
      maxQuantity,
      label: (tier.id ? input.labels?.get(tier.id) : null) ?? tier.label ?? null,
      unitPrice: tier.price_per_piece,
      previousUnitPrice,
      discountPercent: previousUnitPrice === null ? null : percent(previousUnitPrice, tier.price_per_piece),
      savingsPerPiece:
        previousUnitPrice === null ? 0 : Math.max(0, Math.round((previousUnitPrice - tier.price_per_piece) * 100) / 100),
      isCurrent: quantity >= tier.min_quantity && (maxQuantity === null || quantity <= maxQuantity),
    });
    previous = tier;
  }
  return rows;
}

/**
 * The "add N more" hint.
 *
 * Only the NEXT real slab is announced, and only when it is genuinely cheaper:
 * this is what stops the UI from saying "add 5 more to unlock 0% off".
 */
export function quantityOfferProgress(rows: QuantityOfferRow[], quantity: number): QuantityOfferProgress {
  const current = rows.find((row) => row.isCurrent) ?? null;
  const currentIndex = current ? rows.indexOf(current) : -1;
  const next = currentIndex >= 0 ? rows[currentIndex + 1] ?? null : null;

  if (!next || next.discountPercent === null) {
    return {
      current,
      next: null,
      piecesToNext: null,
      hint: null,
      bestHint:
        current && rows.length > 1 && currentIndex === rows.length - 1
          ? 'You are on the best quantity price for this pack.'
          : null,
    };
  }

  const piecesToNext = Math.max(0, next.minQuantity - quantity);
  const discount = next.discountPercent;
  return {
    current,
    next,
    piecesToNext: piecesToNext > 0 ? piecesToNext : null,
    hint:
      piecesToNext > 0
        ? `Add ${piecesToNext} more piece${piecesToNext === 1 ? '' : 's'} to unlock ${discount}% OFF.`
        : `This quantity qualifies for ${discount}% OFF.`,
    bestHint: null,
  };
}

/** Everything the quantity panel needs, from one call. */
export function buildQuantityOfferSummary(input: QuantityOfferInput): QuantityOfferSummary {
  const quantity = Math.max(0, Math.floor(input.quantity || 0));
  const tiers = offerTiers(input.tiers, input.unitsPerCase);
  const pricing = calculateRetailerPiecePrice({
    quantity,
    unitsPerCase: input.unitsPerCase,
    // The internal case price is deliberately 0: `derivedPiecePrice` is the
    // server-resolved fallback, so the browser never receives an internal figure.
    casePrice: 0,
    tiers,
    gstPercent: input.gstPercent,
    moq: input.moq,
    derivedPiecePrice: input.derivedPiecePrice,
  });

  const rows = buildQuantityOfferRows({ ...input, quantity });
  const firstRate = rows[0]?.unitPrice ?? null;
  const savedPerPiece =
    firstRate === null || !pricing.orderable ? 0 : Math.max(0, Math.round((firstRate - pricing.unitPrice) * 100) / 100);
  const totalSavings = savedPerPiece > 0 ? Math.round(savedPerPiece * quantity * 100) / 100 : null;

  const mrp = input.mrp ?? null;
  const savingsVersusMrp =
    mrp !== null && mrp > pricing.unitPrice && pricing.orderable
      ? Math.round((mrp - pricing.unitPrice) * quantity * 100) / 100
      : null;

  return {
    rows,
    progress: quantityOfferProgress(rows, quantity),
    pricing,
    totalSavings,
    payable: pricing.lineTotal,
    savingsVersusMrp,
    hasTiers: rows.length > 1,
    unitLabel: 'pieces',
  };
}

/** The slab the engine prices `quantity` at — used by the cart row too. */
export function currentTierFor(tiers: PricingTier[] | null | undefined, quantity: number): PricingTier | null {
  return pickRetailerPieceTier(tiers, quantity);
}

/** The app-wide ceiling, identical on web and native (`CartQuantityRules`). */
export const MAX_ORDER_QUANTITY = 9999;

/**
 * The highest legitimate quantity for the selector.
 *
 * Known server stock is a hard ceiling; an UNKNOWN count is not a licence to
 * invent one, so the customer may type a quantity and the cart validates. Never
 * returns less than `moq`, so a stock figure can never make an item unorderable.
 */
export function maxSelectableQuantity(options: {
  moq: number;
  /** `null` when the server published no numeric count. */
  stockAvailable?: number | null;
  hardCap?: number;
}): number {
  const cap = options.hardCap ?? MAX_ORDER_QUANTITY;
  const moq = Math.max(1, Math.floor(options.moq || 1));
  if (options.stockAvailable === null || options.stockAvailable === undefined) return cap;
  return Math.max(moq, Math.min(cap, Math.floor(options.stockAvailable)));
}

/**
 * Validation for a typed quantity.
 *
 * The copy is identical to the native client's `CartQuantityRules` so the two
 * platforms refuse the same values with the same words. The server still
 * re-validates on every cart write; this only saves a round trip.
 */
export function validateQuantity(options: {
  quantity: number;
  moq: number;
  step?: number;
  stockAvailable?: number | null;
  hardCap?: number;
}): { ok: boolean; message: string | null } {
  const quantity = Math.floor(options.quantity);
  const moq = Math.max(1, Math.floor(options.moq || 1));
  const step = Math.max(1, Math.floor(options.step ?? 1));
  if (!Number.isFinite(quantity) || quantity <= 0) return { ok: false, message: 'Choose how many pieces you want.' };
  if (quantity < moq) return { ok: false, message: `Minimum order quantity is ${moq} pcs.` };
  if (step > 1 && quantity % step !== 0) return { ok: false, message: `This pack sells in steps of ${step} pcs.` };
  if (options.stockAvailable !== null && options.stockAvailable !== undefined && quantity > options.stockAvailable) {
    return { ok: false, message: `Only ${options.stockAvailable} pieces are available right now.` };
  }
  const cap = maxSelectableQuantity({ moq, hardCap: options.hardCap });
  if (quantity > cap) return { ok: false, message: `The most you can order here is ${cap} pcs.` };
  return { ok: true, message: null };
}
