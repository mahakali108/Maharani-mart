package com.maharanitraders.feature.catalog.ui.components

import com.maharanitraders.core.model.PriceTier

/**
 * The Android twin of `lib/retailer/quantity-offers.ts`.
 *
 * One job: turn the server's selling slabs into rows a shopkeeper can read
 * BEFORE adding anything to the cart, plus the "add N more to unlock X" hint.
 *
 * THE RULES (identical to the web, because they are the same rules)
 *   - a row exists only for a REAL configured slab — nothing is interpolated,
 *     and a single-tier pack shows one row and no hint;
 *   - the discount is derived from the previous slab's own rate, never from a
 *     hard-coded table;
 *   - a saving is only claimed when the previous rate is genuinely higher, so
 *     the app can never say "add 5 more to unlock 0% off";
 *   - the prices are the SERVER's paise, formatted for display only. This file
 *     does no money arithmetic beyond subtraction of two rates the server sent.
 *
 * The Kotlin unit tests pin these against the same fixtures the TypeScript
 * suite uses, so the two platforms cannot drift.
 */
data class QuantityOfferRow(
  /** Inclusive lower bound, in pieces. */
  val minQuantity: Int,
  /** Inclusive upper bound, in pieces; null when the deepest slab is open-ended. */
  val maxQuantity: Int?,
  val unitPricePaise: Long,
  /** The previous (smaller) slab's rate, or null for the first row. */
  val previousUnitPricePaise: Long?,
) {
  /**
   * Whole-percent saving versus the departure slab; null when there is none.
   *
   * ROUNDED, not truncated, because `lib/retailer/quantity-offers.ts` rounds:
   * ₹30 → ₹28 is 6.67%, which the web says is 7% off. Truncating here would make
   * the installed app advertise one point less than the browser for the same
   * slab — the kind of silent disagreement this parity work exists to prevent.
   */
  val discountPercent: Int?
    get() {
      val previous = previousUnitPricePaise ?: return null
      if (previous <= 0L || unitPricePaise >= previous) return null
      return Math.round(((previous - unitPricePaise).toDouble() / previous.toDouble()) * 100.0).toInt()
    }

  /** Money saved per piece versus the departure slab; zero when there is none. */
  val savingsPerPiecePaise: Long
    get() {
      val previous = previousUnitPricePaise ?: return 0L
      return (previous - unitPricePaise).coerceAtLeast(0L)
    }

  /** True when `quantity` is priced by this slab. */
  fun covers(quantity: Int): Boolean =
    quantity >= minQuantity && (maxQuantity == null || quantity <= maxQuantity)

  /** `1–4`, `21+`. */
  val rangeLabel: String
    get() = when {
      maxQuantity == null -> "$minQuantity+"
      maxQuantity!! <= minQuantity -> "$minQuantity"
      else -> "$minQuantity–${maxQuantity}"
    }
}

data class QuantityOfferProgress(
  val current: QuantityOfferRow?,
  val next: QuantityOfferRow?,
  val piecesToNext: Int?,
  /** The exact line under the selector, or null when there is nothing to say. */
  val hint: String?,
  /** Shown when the selected quantity already has the best rate. */
  val bestHint: String?,
)

object QuantityOfferTable {

  /**
   * Build the ladder, with the slab that prices `quantity` flagged by
   * [QuantityOfferRow.covers].
   *
   * `tiers` must be the engine's own list (the mapper already resolved it), so
   * a row is always a rate the cart will charge.
   */
  fun rows(tiers: List<PriceTier>, quantity: Int): List<QuantityOfferRow> {
    val sorted = tiers
      .filter { it.minQuantity >= 1 }
      .sortedBy { it.minQuantity }
    if (sorted.isEmpty()) return emptyList()
    val rows = mutableListOf<QuantityOfferRow>()
    var previous: PriceTier? = null
    sorted.forEachIndexed { index, tier ->
      val isLast = index == sorted.lastIndex
      rows += QuantityOfferRow(
        minQuantity = tier.minQuantity,
        // The stored bound is EXCLUSIVE; the customer reads the inclusive end.
        // The deepest slab is displayed open-ended because the engine extends it.
        maxQuantity = if (isLast) null else tier.maxQuantity?.let { it - 1 },
        unitPricePaise = tier.unitPricePaise,
        previousUnitPricePaise = previous?.unitPricePaise,
      )
      previous = tier
    }
    return rows
  }

  /** The "add N more" hint for the NEXT real, genuinely cheaper slab. */
  fun progress(rows: List<QuantityOfferRow>, quantity: Int): QuantityOfferProgress {
    val currentIndex = rows.indexOfFirst { it.covers(quantity) }
    if (currentIndex < 0) return QuantityOfferProgress(null, null, null, null, null)
    val current = rows[currentIndex]
    val next = rows.getOrNull(currentIndex + 1)
    val discount = next?.discountPercent
    if (next == null || discount == null) {
      return QuantityOfferProgress(
        current = current,
        next = null,
        piecesToNext = null,
        hint = null,
        bestHint = if (rows.size > 1 && currentIndex == rows.lastIndex) {
          "You are on the best quantity price for this pack."
        } else {
          null
        },
      )
    }
    val piecesToNext = (next.minQuantity - quantity).coerceAtLeast(0)
    return QuantityOfferProgress(
      current = current,
      next = next,
      piecesToNext = piecesToNext.takeIf { it > 0 },
      hint = if (piecesToNext > 0) {
        "Add $piecesToNext more piece${if (piecesToNext == 1) "" else "s"} to unlock $discount% OFF."
      } else {
        "This quantity qualifies for $discount% OFF."
      },
      bestHint = null,
    )
  }

  /** True when quantity actually changes the price for this pack. */
  fun hasLadder(rows: List<QuantityOfferRow>): Boolean = rows.size > 1
}
