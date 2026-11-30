import { toPaise } from '@/lib/retailer/case-pricing';
import { calcDiscountPercent } from '@/lib/retailer/format';
import { resolvePackCasePrice } from '@/lib/retailer/effective-price';
import type { CatalogPack, CatalogPricingData } from '@/lib/retailer/catalog';
import type { RetailerPiecePricing } from '@/lib/retailer/retailer-pricing';

/**
 * The price FACTS a cart line is allowed to print, and nothing else.
 *
 * WHY THIS IS A SEPARATE, PURE FUNCTION
 * The cart row used to be able to show only the per-unit rate, because the cart
 * payload carried nothing else — so a shopper comparing two bags of rice could
 * not see the MRP they were saving against, the slab their rate came from, or
 * what a whole case costs. Those three facts already existed in the pricing
 * engine that priced the line; they were simply thrown away on the way out.
 *
 * Every field below is either a value the engine USED or `null`:
 *
 *  - `mrpPaise` is `product_packs.mrp`;
 *  - `discountPercent` is computed by the same helper the catalogue card uses,
 *    and is `null` when there is no MRP, when the rate is not below it, or when
 *    the line is not orderable (an expired pack must not advertise a saving);
 *  - `casePricePaise` is the real per-case price fed into the engine — never
 *    `unitPrice × unitsPerCase`, which would invent a figure;
 *  - `tiers` is the published slab table, so the cart can say "24+ pcs ₹105/pc";
 *  - `appliedTierMinQuantity` is the slab that actually produced this rate.
 *
 * Being pure makes it testable without a database: `cart-price-facts.test.ts`
 * prices a synthetic pack and asserts both what is present and what must be null.
 */
export interface CartPriceFacts {
  mrpPaise: number | null;
  discountPercent: number | null;
  casePricePaise: number | null;
  appliedTierMinQuantity: number | null;
  tiers: Array<{ minQuantity: number; unitPricePaise: number }>;
}

/** Nothing is known about an unpriceable line. */
export const EMPTY_CART_PRICE_FACTS: CartPriceFacts = {
  mrpPaise: null,
  discountPercent: null,
  casePricePaise: null,
  appliedTierMinQuantity: null,
  tiers: [],
};

export function cartPriceFacts(
  pack: CatalogPack,
  productId: string,
  data: CatalogPricingData,
  pricing: RetailerPiecePricing
): CartPriceFacts {
  const priced = pricing.orderable === true && Number.isFinite(pricing.unitPrice);
  return {
    mrpPaise: pack.mrp != null ? toPaise(pack.mrp) : null,
    discountPercent: priced ? calcDiscountPercent(pack.mrp ?? null, pricing.unitPrice) || null : null,
    casePricePaise: toPaise(resolvePackCasePrice(pack, data.overrides.get(productId) ?? null)),
    appliedTierMinQuantity: pricing.tier?.min_quantity ?? null,
    tiers: (pricing.tiers ?? []).map((tier) => ({
      minQuantity: tier.min_quantity,
      unitPricePaise: toPaise(tier.price_per_piece),
    })),
  };
}
