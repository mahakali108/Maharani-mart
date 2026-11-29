package com.maharanitraders.core.designsystem

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import com.maharanitraders.core.designsystem.components.discountLabel
import com.maharanitraders.core.designsystem.components.discountPercent
import com.maharanitraders.core.designsystem.components.lowestEligibleRate
import com.maharanitraders.core.designsystem.components.lowestRateLabel
import com.maharanitraders.core.model.PriceTier
import org.junit.Test

/**
 * The two money claims a product card makes: "this is the lowest rate" and
 * "this much is off".
 *
 * Both are claims about a seller's prices, so the tests are written as the ways
 * each one could be wrong rather than as a happy path: a rate that no slab
 * supports, a rate that takes fewer pieces than the MOQ, a discount against a
 * missing MRP, a "discount" that is really a price rise.
 */
class PriceFactsTest {

  private fun tier(min: Int, price: Long, max: Int? = null) =
    PriceTier(minQuantity = min, maxQuantity = max, unitPricePaise = price)

  private fun assertPercent(expected: Int, mrp: Long?, sell: Long?) =
    assertEquals("mrp=$mrp sell=$sell", Integer.valueOf(expected), discountPercent(mrp, sell))

  private fun assertNoPercent(mrp: Long?, sell: Long?) =
    assertNull("mrp=$mrp sell=$sell", discountPercent(mrp, sell))

  private fun assertNoLowest(tiers: List<PriceTier>, base: Long?, moq: Int?) =
    assertNull("base=$base moq=$moq", lowestEligibleRate(tiers, base, moq))

  // ---------------------------------------------------------------- lowest rate

  @Test
  fun `reports the cheapest published slab with the quantity that unlocks it`() {
    val tiers = listOf(tier(1, 120), tier(12, 112), tier(24, 105), tier(48, 101))
    val lowest = lowestEligibleRate(tiers, basePricePaise = 120, moq = 1)

    assertNotNull(lowest)
    assertEquals(101L, lowest!!.unitPricePaise)
    assertEquals(48, lowest.minQuantity)
  }

  @Test
  fun `ignores a slab the shopper already qualifies for at MOQ`() {
    // MOQ 24 and a 24-piece slab: that IS the price on the card, not a saving.
    val tiers = listOf(tier(24, 105), tier(48, 101))
    val lowest = lowestEligibleRate(tiers, basePricePaise = 105, moq = 24)

    assertEquals(101L, lowest!!.unitPricePaise)
    assertEquals(48, lowest.minQuantity)
  }

  @Test
  fun `says nothing when no slab is cheaper than the price shown`() {
    // A ladder that is flat or rises: configuration, not an offer.
    assertNoLowest(listOf(tier(12, 120), tier(24, 130)), 120, 1)
    assertNoLowest(listOf(tier(24, 120)), 120, 1)
    assertNoLowest(emptyList(), 120, 1)
  }

  @Test
  fun `says nothing when the pack has no price at all`() {
    // No rate means no claim: a null base price must never produce a saving.
    assertNoLowest(listOf(tier(24, 105)), null, 1)
    assertNoLowest(listOf(tier(24, 105)), 0, 1)
  }

  @Test
  fun `prefers the cheaper-to-reach slab when two slabs share a rate`() {
    val tiers = listOf(tier(24, 105), tier(48, 105))
    val lowest = lowestEligibleRate(tiers, basePricePaise = 120, moq = 1)

    assertEquals(24, lowest!!.minQuantity)
  }

  @Test
  fun `the label never prints the price without its quantity`() {
    // Real money: 10500 paise is ₹105. (105 paise is ₹1.05 — the formatter is
    // right to keep the paise, which is why the fixture has to use rupees.)
    val label = lowestRateLabel(listOf(tier(12, 11200), tier(24, 10500)), 12000, 1)

    assertEquals("Lowest ₹105/pc at 24+ pcs", label)
    // Both facts in one string is the point: no layout can show half of it.
    assertTrue(label!!.contains("24+"))
  }

  @Test
  fun `the label is absent when there is no lower rate`() {
    assertNull(lowestRateLabel(listOf(tier(24, 13000)), 12000, 1))
    assertNull(lowestRateLabel(emptyList(), 12000, 1))
  }

  // ------------------------------------------------------------------- discount

  @Test
  fun `computes the discount from a real MRP and the same selling price`() {
    // ₹300 MRP, ₹240 selling = 20% off.
    assertPercent(20, 30000, 24000)
    assertEquals("20% OFF", discountLabel(30000, 24000))
  }

  @Test
  fun `rounds to the nearest whole percent`() {
    // 100 → 66 = 34%; 1000 → 667 = 33.3% → 33.
    assertPercent(34, 10000, 6600)
    assertPercent(33, 100000, 66700)
  }

  @Test
  fun `shows nothing without an MRP`() {
    assertNoPercent(null, 24000)
    assertNull(discountLabel(null, 24000))
  }

  @Test
  fun `shows nothing when the price equals or exceeds the MRP`() {
    assertNoPercent(24000, 24000)
    // A price RISE is not an offer, and must never print as one.
    assertNoPercent(24000, 30000)
  }

  @Test
  fun `shows nothing for a saving that rounds to zero`() {
    // 0.4% is not a badge.
    assertNoPercent(100000, 99600)
  }

  @Test
  fun `refuses an implausible discount instead of shouting it`() {
    // 95% usually means an MRP entered per case against a per-piece rate.
    assertNoPercent(100000, 5000)
    // 90% is the loudest a genuine badge is allowed to be.
    assertPercent(90, 100000, 10000)
    assertPercent(80, 100000, 20000)
  }

  @Test
  fun `ignores zero and negative inputs`() {
    assertNoPercent(0, 24000)
    assertNoPercent(-100, 24000)
    assertNoPercent(30000, 0)
    assertNoPercent(30000, -1)
  }
}
