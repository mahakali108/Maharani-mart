package com.maharanitraders.core.designsystem.components

import com.maharanitraders.core.designsystem.MoneyFormat
import com.maharanitraders.core.model.PriceTier

/**
 * The genuinely cheapest rate a seller published, and the quantity it takes to get it.
 *
 * [unitPricePaise] is a server rate (GST-inclusive, per piece), never something
 * derived from it: the app may say "buy 24 to pay ₹105" only if the pricing
 * engine itself published a 24-piece slab at ₹105.
 */
data class LowestRate(
  val unitPricePaise: Long,
  val minQuantity: Int,
)

/**
 * The lowest eligible per-piece rate for a pack, or `null` when there is no
 * cheaper slab to advertise.
 *
 * RULES, AND WHY EACH EXISTS:
 *
 *  - **Only slabs the seller configured.** The tiers come from the same pack row
 *    the cart prices with, so a rate shown here is a rate checkout will honour.
 *  - **Only a rate strictly below the rate at MOQ.** A ladder whose higher slabs
 *    are not cheaper is a configuration, not an offer; advertising it would
 *    promise a saving that does not exist.
 *  - **Only a slab whose minimum the shopper can actually reach**, i.e. one whose
 *    `minQuantity` is above the MOQ. A "24+ pcs" rate on a pack whose MOQ is 24 is
 *    the price the shopper already sees, not a discount, and printing it would
 *    make the card contradict itself.
 *  - **The quantity condition always travels with the price.** This function
 *    returns them together and the UI has no way to draw one without the other,
 *    because a lower price with no minimum beside it reads as a lie.
 *
 * @param tiers slabs exactly as the server serialised them (exclusive upper bound).
 * @param basePricePaise the per-piece rate already shown on the card (at MOQ).
 * @param moq the pack's minimum order quantity, when the server published one.
 */
fun lowestEligibleRate(
  tiers: List<PriceTier>,
  basePricePaise: Long?,
  moq: Int?,
): LowestRate? {
  if (basePricePaise == null || basePricePaise <= 0) return null
  val floor = (moq ?: 1).coerceAtLeast(1)
  return tiers
    .asSequence()
    .filter { it.minQuantity > floor }
    .filter { it.unitPricePaise in 1 until basePricePaise }
    .minByOrNull { it.unitPricePaise }
    ?.let { LowestRate(unitPricePaise = it.unitPricePaise, minQuantity = it.minQuantity) }
    // Two slabs at the same price are one offer, and the cheaper-to-reach one wins.
    ?.let { candidate ->
      tiers
        .asSequence()
        .filter { it.unitPricePaise == candidate.unitPricePaise && it.minQuantity > floor }
        .minByOrNull { it.minQuantity }
        ?.let { LowestRate(unitPricePaise = it.unitPricePaise, minQuantity = it.minQuantity) }
        ?: candidate
    }
}

/**
 * The discount percentage to print on a card, or `null` when there is nothing
 * truthful to print.
 *
 * `((MRP − selling price) / MRP) × 100`, rounded to the nearest whole number.
 *
 * Returns null when:
 *  - either figure is missing or not positive (no MRP ⇒ no discount, ever);
 *  - the MRP is not above the selling price — a "0% OFF" badge is noise and a
 *    negative one is a price increase dressed as an offer;
 *  - the result rounds to 0 (a 0.4% saving is not a discount badge).
 *
 * The cap at 90 is a sanity rail, not a business rule: a 95% "discount" almost
 * always means an MRP was entered per case against a per-piece price, and a
 * badge that loud would mislead a shopkeeper far more than showing nothing.
 */
fun discountPercent(mrpPaise: Long?, sellingPricePaise: Long?): Int? {
  if (mrpPaise == null || sellingPricePaise == null) return null
  if (mrpPaise <= 0 || sellingPricePaise <= 0) return null
  if (mrpPaise <= sellingPricePaise) return null
  val difference = mrpPaise - sellingPricePaise
  // Integer arithmetic with half-up rounding; no floating point near money.
  val percent = ((difference * 200) + mrpPaise) / (mrpPaise * 2)
  return percent.toInt().takeIf { it in 1..90 }
}

/** "20% OFF", or null when [discountPercent] found nothing to claim. */
fun discountLabel(mrpPaise: Long?, sellingPricePaise: Long?): String? =
  discountPercent(mrpPaise, sellingPricePaise)?.let { "$it% OFF" }

/**
 * The lowest rate phrased for a card: "Lowest ₹105/pc at 24+ pcs".
 *
 * The quantity clause is part of the same string so it cannot be dropped in a
 * layout change, and the unit is spelled out so a per-piece figure is never
 * mistaken for a case price.
 */
fun lowestRateLabel(tiers: List<PriceTier>, basePricePaise: Long?, moq: Int?): String? {
  val lowest = lowestEligibleRate(tiers, basePricePaise, moq) ?: return null
  return "Lowest ${MoneyFormat.formatPaiseShort(lowest.unitPricePaise)}/pc at " +
    "${lowest.minQuantity}+ pcs"
}
