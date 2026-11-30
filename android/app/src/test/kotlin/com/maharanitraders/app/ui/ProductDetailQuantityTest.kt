package com.maharanitraders.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.PriceTier
import com.maharanitraders.core.model.ProductDetail
import com.maharanitraders.core.model.ProductPackDetail
import com.maharanitraders.feature.catalog.ProductDetailUiState
import com.maharanitraders.feature.catalog.ui.ProductDetailContent
import com.maharanitraders.feature.catalog.ui.ProductDetailTags
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorTags
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog

/**
 * Product details no longer adds on the shopper's behalf.
 *
 * The bar used to send `pack.moq` the moment it was tapped, which made the detail
 * screen the one place in the app where a shopkeeper could not say how many pieces
 * they wanted. It now opens the same sheet the catalogue cards open, on the pack the
 * bar is showing — and nothing reaches the cart until the shopper confirms.
 *
 * These are rendered JVM tests: the sheet is opened, typed into and confirmed, so
 * the thing being asserted is the behaviour the shopkeeper gets, not a description
 * of it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProductDetailQuantityTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private var addedPackId: String? = null
  private var addedQuantity: Int? = null
  private var boughtQuantity: Int? = null

  private fun pack(
    packId: String = "pack-p1",
    packName: String = "1 kg pouch",
    moq: Int = 6,
    unitsPerCase: Int = 12,
    unitPricePaise: Long? = 12500,
    availability: PackAvailability = PackAvailability.IN_STOCK,
    tiers: List<PriceTier> = listOf(
      PriceTier(6, 11, 12500),
      PriceTier(12, 23, 11800),
      PriceTier(24, null, 11200),
    ),
    selected: Boolean = true,
  ) = ProductPackDetail(
    packId = packId,
    packName = packName,
    unitsPerCase = unitsPerCase,
    moq = moq,
    allowLoosePieces = true,
    unitPricePaise = unitPricePaise,
    lineTotalAtMoqPaise = unitPricePaise?.times(moq.toLong()),
    gstPercent = 5.0,
    mrpPaise = 15000,
    derivedCasePricePaise = unitsPerCase.toLong() * (unitPricePaise ?: 0),
    tiers = tiers,
    availability = availability,
    selected = selected,
    images = emptyList(),
    message = null,
  )

  private fun detail(vararg packs: ProductPackDetail) = ProductDetail(
    id = "p1",
    name = "Basmati Rice premium long grain",
    brandName = "Maharani",
    brandId = "brand-1",
    categoryId = "cat-1",
    categoryName = "Rice",
    unit = "kg",
    hsnCode = "1006",
    gstPercent = 5.0,
    leadTimeDays = 2,
    isNewLaunch = false,
    isFavorite = false,
    hasOffer = true,
    images = emptyList(),
    packs = if (packs.isEmpty()) listOf(pack()) else packs.toList(),
  )

  private fun open(
    product: ProductDetail = detail(),
    canAddToCart: Boolean = true,
    onSelectPack: (String) -> Unit = {},
    onBack: () -> Unit = {},
  ) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        ProductDetailContent(
          state = ProductDetailUiState(loading = false, detail = product),
          onRetry = {},
          onSelectPack = onSelectPack,
          onBack = onBack,
          onAddToCart = { packId, quantity ->
            addedPackId = packId
            addedQuantity = quantity
          },
          canAddToCart = canAddToCart,
          onBuyNow = { _, quantity -> boughtQuantity = quantity },
        )
      }
    }
  }

  @Test
  fun `the add action opens the sheet instead of adding`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.SHEET).assertIsDisplayed()
    // Nothing was added by opening it.
    assertThat(addedQuantity).isNull()
  }

  @Test
  fun `typing twelve in the product sheet sends twelve, not the MOQ`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    assertThat(addedPackId).isEqualTo("pack-p1")
    assertThat(addedQuantity).isEqualTo(12)
  }

  @Test
  fun `the sheet prices the quantity the shopper typed`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
    compose.waitForIdle()

    // 12 pieces at the 12–23 slab (₹118.00/pc) = ₹1,416.00.
    compose.onNodeWithTag(QuantitySelectorTags.TOTAL)
      .assertTextContains("1,416.00", substring = true)
    compose.onNodeWithTag(QuantitySelectorTags.SLAB_NOTE)
      .assertTextContains("from 12 pcs", substring = true)
  }

  @Test
  fun `a quantity below this pack's MOQ cannot be added`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("3")
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.ADD).assertIsNotEnabled()
    compose.onNodeWithTag(QuantitySelectorTags.VALIDATION)
      .assertTextContains("Minimum order for this pack is 6 pieces.", substring = true)
  }

  @Test
  fun `an out-of-stock pack cannot be added from the bar at all`() {
    open(detail(pack(availability = PackAvailability.OUT_OF_STOCK)))

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).assertIsNotEnabled()
    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()

    // And opening it was never possible, so nothing is in flight.
    assertThat(addedQuantity).isNull()
  }

  @Test
  fun `the sheet uses THIS pack's MOQ, not a default`() {
    // A pack sold in whole cases of 24: the sheet must open at 24, not at 6.
    open(detail(pack(packId = "pack-case", moq = 24, unitsPerCase = 24)))

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()

    // The chip is a container; its label is the child text.
    compose.onNode(hasText("MOQ 24 pcs", substring = true)).assertIsDisplayed()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD)
      .assertTextContains("24", substring = true)
  }

  @Test
  fun `buy now asks for the quantity too`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.BUY_NOW).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    assertThat(boughtQuantity).isEqualTo(12)
    // It did not also add to the cart behind the shopper's back.
    assertThat(addedQuantity).isNull()
  }

  @Test
  fun `closing the sheet leaves the product exactly where it was`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.SHEET).assertIsDisplayed()

    // A back press reaches the sheet's own window, which is where the system
    // dispatches it before the activity sees it.
    compose.runOnUiThread { ShadowDialog.getLatestDialog()?.onBackPressed() }
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.SHEET).assertDoesNotExist()
    compose.onNodeWithTag(ProductDetailTags.DETAILS).assertIsDisplayed()
    assertThat(addedQuantity).isNull()
  }

  @Test
  fun `the sticky bar stays on screen while the details scroll`() {
    open()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).assertIsDisplayed()
    compose.onNodeWithTag(ProductDetailTags.DETAILS).performScrollTo()
    compose.waitForIdle()

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).assertIsDisplayed()
  }
}
