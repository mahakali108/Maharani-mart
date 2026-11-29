package com.maharanitraders.core.designsystem

import com.google.common.truth.Truth.assertThat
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

  // ---------------------------------------------------------------- lowest rate

  @Test
  fun `reports the cheapest published slab with the quantity that unlocks it`() {
    val tiers = listOf(tier(1, 120), tier(12, 112), tier(24, 105), tier(48, 101))
    val lowest = lowestEligibleRate(tiers, basePricePaise = 120, moq = 1)

    assertThat(lowest).isNotNull()
    assertThat(lowest!!.unitPricePaise).isEqualTo(101)
    assertThat(lowest.minQuantity).isEqualTo(48)
  }

  @Test
  fun `ignores a slab the shopper already qualifies for at MOQ`() {
    // MOQ 24 and a 24-piece slab: that IS the price on the card, not a saving.
    val tiers = listOf(tier(24, 105), tier(48, 101))
    val lowest = lowestEligibleRate(tiers, basePricePaise = 105, moq = 24)

    assertThat(lowest!!.unitPricePaise).isEqualTo(101)
    assertThat(lowest.minQuantity).isEqualTo(48)
  }

  @Test
  fun `says nothing when no slab is cheaper than the price shown`() {
    // A ladder that is flat or rises: configuration, not an offer.
    assertThat(lowestEligibleRate(listOf(tier(12, 120), tier(24, 130)), 120, 1)).isNull()
    assertThat(lowestEligibleRate(listOf(tier(24, 120)), 120, 1)).isNull()
    assertThat(lowestEligibleRate(emptyList(), 120, 1)).isNull()
  }

  @Test
  fun `says nothing when the pack has no price at all`() {
    // No rate means no claim: a null base price must never produce a saving.
    assertThat(lowestEligibleRate(listOf(tier(24, 105)), null, 1)).isNull()
    assertThat(lowestEligibleRate(listOf(tier(24, 105)), 0, 1)).isNull()
  }

  @Test
  fun `prefers the cheaper-to-reach slab when two slabs share a rate`() {
    val tiers = listOf(tier(24, 105), tier(48, 105))
    val lowest = lowestEligibleRate(tiers, basePricePaise = 120, moq = 1)

    assertThat(lowest!!.minQuantity).isEqualTo(24)
  }

  @Test
  fun `the label never prints the price without its quantity`() {
    val label = lowestRateLabel(listOf(tier(12, 112), tier(24, 105)), 120, 1)

    assertThat(label).isEqualTo("Lowest ₹105/pc at 24+ pcs")
    // Both facts in one string is the point: no layout can show half of it.
    assertThat(label).contains("24+")
  }

  @Test
  fun `the label is absent when there is no lower rate`() {
    assertThat(lowestRateLabel(listOf(tier(24, 130)), 120, 1)).isNull()
    assertThat(lowestRateLabel(emptyList(), 120, 1)).isNull()
  }

  // ------------------------------------------------------------------- discount

  @Test
  fun `computes the discount from a real MRP and the same selling price`() {
    // ₹300 MRP, ₹240 selling = 20% off.
    assertThat(discountPercent(30000, 24000)).isEqualTo(20)
    assertThat(discountLabel(30000, 24000)).isEqualTo("20% OFF")
  }

  @Test
  fun `rounds to the nearest whole percent`() {
    // 100 → 66 = 34%; 1000 → 667 = 33.3% → 33.
    assertThat(discountPercent(10000, 6600)).isEqualTo(34)
    assertThat(discountPercent(100000, 66700)).isEqualTo(33)
  }

  @Test
  fun `shows nothing without an MRP`() {
    assertThat(discountPercent(null, 24000)).isNull()
    assertThat(discountLabel(null, 24000)).isNull()
  }

  @Test
  fun `shows nothing when the price equals or exceeds the MRP`() {
    assertThat(discountPercent(24000, 24000)).isNull()
    // A price RISE is not an offer, and must never print as one.
    assertThat(discountPercent(24000, 30000)).isNull()
  }

  @Test
  fun `shows nothing for a saving that rounds to zero`() {
    // 0.4% is not a badge.
    assertThat(discountPercent(100000, 99600)).isNull()
  }

  @Test
  fun `refuses an implausible discount instead of shouting it`() {
    // 95% usually means an MRP entered per case against a per-piece rate.
    assertThat(discountPercent(100000, 5000)).isNull()
    // 90% is the loudest a genuine badge is allowed to be.
    assertThat(discountPercent(100000, 10000)).isEqualTo(90)
    assertThat(discountPercent(100000, 20000)).isEqualTo(80)
  }

  @Test
  fun `ignores zero and negative inputs`() {
    assertThat(discountPercent(0, 24000)).isNull()
    assertThat(discountPercent(-100, 24000)).isNull()
    assertThat(discountPercent(30000, 0)).isNull()
    assertThat(discountPercent(30000, -1)).isNull()
  }
}
