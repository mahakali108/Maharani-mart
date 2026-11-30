package com.maharanitraders.feature.catalog

import com.maharanitraders.core.model.PriceTier
import com.maharanitraders.feature.catalog.ui.components.QuantityOfferRow
import com.maharanitraders.feature.catalog.ui.components.QuantityOfferTable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Android quantity ladder, pinned against the SAME fixtures the TypeScript
 * suite uses (`tests/quantity-first-offers.test.ts`).
 *
 * The two platforms must agree about what a slab costs, which slab is current
 * and how many more pieces unlock the next discount — otherwise a shopkeeper
 * would see one price on the phone and another in the installed PWA.
 */
class QuantityOfferTableTest {

  private fun tier(min: Int, max: Int?, paise: Long) =
    PriceTier(minQuantity = min, maxQuantity = max, unitPricePaise = paise)

  // 1–6 ₹30, 7–20 ₹28, 21+ ₹26 (80 pieces per case).
  private val tiers = listOf(tier(1, 7, 3_000), tier(7, 21, 2_800), tier(21, null, 2_600))

  @Test
  fun `prints the stored exclusive bounds as the inclusive ranges a customer reads`() {
    val rows = QuantityOfferTable.rows(tiers, quantity = 1)
    assertEquals(listOf("1–6", "7–20", "21+"), rows.map { it.rangeLabel })
  }

  @Test
  fun `rounds the discount the way the web team's engine does`() {
    // A parity guard on the rounding itself: 200/3000 is 6.666…%, and both
    // platforms must call that 7%.
    val row = QuantityOfferRow(
      minQuantity = 7,
      maxQuantity = 20,
      unitPricePaise = 2_800,
      previousUnitPricePaise = 3_000,
    )
    assertEquals(7, row.discountPercent)
    // One-paise movement in the rate must not flip the number for no reason.
    assertEquals(7, row.copy(unitPricePaise = 2_799).discountPercent)
  }

  @Test
  fun `derives the discount and the saving from the previous slab`() {
    val rows = QuantityOfferTable.rows(tiers, quantity = 1)
    // The first slab has nothing to compare against: no discount, no saving.
    assertNull(rows[0].discountPercent)
    assertEquals(0L, rows[0].savingsPerPiecePaise)
    // ₹30 → ₹28 is 6.67%, ROUNDED to 7 whole percent — the same figure
    // `lib/retailer/quantity-offers.ts` reports for this slab. The paise saving
    // is exact on both platforms.
    assertEquals(7, rows[1].discountPercent)
    assertEquals(200L, rows[1].savingsPerPiecePaise)
  }

  @Test
  fun `flags exactly one current slab and it is the one the cart charges`() {
    for (quantity in listOf(1, 6, 7, 20, 21, 55)) {
      val rows = QuantityOfferTable.rows(tiers, quantity)
      val current = rows.filter { it.covers(quantity) }
      assertEquals("quantity $quantity", 1, current.size)
    }
  }

  @Test
  fun `names the exact pieces and discount of the next real slab`() {
    val rows = QuantityOfferTable.rows(tiers, quantity = 1)
    val progress = QuantityOfferTable.progress(rows, quantity = 1)
    assertEquals(6, progress.piecesToNext)
    assertEquals("Add 6 more pieces to unlock 7% OFF.", progress.hint)
  }

  @Test
  fun `congratulates at the top instead of inventing another tier`() {
    val rows = QuantityOfferTable.rows(tiers, quantity = 21)
    val progress = QuantityOfferTable.progress(rows, quantity = 21)
    assertNull(progress.hint)
    assertNull(progress.next)
    assertEquals("You are on the best quantity price for this pack.", progress.bestHint)
  }

  @Test
  fun `says nothing when the pack has a single price`() {
    val single = listOf(tier(1, null, 2_500))
    val rows = QuantityOfferTable.rows(single, quantity = 3)
    assertEquals(1, rows.size)
    assertFalse(QuantityOfferTable.hasLadder(rows))
    val progress = QuantityOfferTable.progress(rows, quantity = 3)
    assertNull(progress.hint)
    assertNull(progress.bestHint)
  }

  @Test
  fun `never claims a price above the deepest slab the engine will use`() {
    // A slab that starts at one full case is NOT in the engine's list (the
    // mapper passes only the resolved slabs), and the table can therefore never
    // advertise a rate the cart will not charge. This asserts the display rule:
    // the deepest row is open-ended because the engine extends it.
    val rows = QuantityOfferTable.rows(tiers, quantity = 140)
    assertNull(rows.last().maxQuantity)
    assertTrue(rows.last().covers(140))
  }
}
