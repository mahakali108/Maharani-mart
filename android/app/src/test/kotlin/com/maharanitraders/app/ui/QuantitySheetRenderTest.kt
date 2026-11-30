package com.maharanitraders.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.PriceTier
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorContent
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorSheet
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorTags
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The quantity sheet that now stands between every card and the cart.
 *
 * The rules being held here are the ones a shopkeeper would be angry about if
 * they broke: the sheet opens at the MOQ (never lower), the minus button cannot
 * walk the quantity under the MOQ, the ladder it shows is the server's, and the
 * confirm sends the EXACT quantity on screen — no default, no rounding.
 *
 * It is a rendered JVM test: the sheet is composed and clicked, so the state
 * machine is exercised rather than described.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class QuantitySheetRenderTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private var confirmedPackId: String? = null
  private var confirmedQuantity: Int? = null
  private var dismissed = false

  private fun product(
    moq: Int = 6,
    tiers: List<PriceTier> = listOf(
      PriceTier(6, 11, 12000),
      PriceTier(12, 23, 11200),
      PriceTier(24, null, 10500),
    ),
  ) = CatalogProduct(
    id = "p1",
    name = "Premium basmati rice",
    brandName = "Maharani",
    imageUrl = null,
    isNewLaunch = false,
    categoryId = "c1",
    brandId = "b1",
    hasOffer = false,
    isFavorite = false,
    pack = CatalogPack(
      packId = "pack1",
      packName = "1 kg pouch",
      unitsPerCase = 12,
      moq = moq,
      unitPricePaise = 12000,
      mrpPaise = 15000,
      derivedCasePricePaise = 144000,
      tiers = tiers,
      availability = PackAvailability.IN_STOCK,
    ),
  )

  private fun open(product: CatalogProduct) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        Box(Modifier.fillMaxSize()) {
          QuantitySelectorSheet(
            product = product,
            onDismiss = { dismissed = true },
            onConfirm = { packId, quantity ->
              confirmedPackId = packId
              confirmedQuantity = quantity
            },
          )
        }
      }
    }
  }

  @Test
  fun `opens at the MOQ, not at one piece`() {
    open(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.SHEET).assertIsDisplayed()
    compose.onNodeWithTag(QuantitySelectorTags.VALUE).assertIsDisplayed()

    // Confirming immediately must send the MOQ, not a quantity the shopper never
    // chose — the strongest available proof of what the sheet opened at.
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()
    assertThat(confirmedQuantity).isEqualTo(6)
  }

  @Test
  fun `the minus button cannot walk the quantity below the MOQ`() {
    open(product(moq = 6))

    // 6 → 5 would be an order the cart refuses, so the control is inert and the
    // confirm still sends 6.
    compose.onNodeWithTag(QuantitySelectorTags.DECREMENT).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    assertThat(confirmedQuantity).isEqualTo(6)
  }

  @Test
  fun `increasing the quantity shows the ladder the cart will charge`() {
    open(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.INCREMENT).performClick()
    compose.waitForIdle()

    // The offer table is the server's tiers, with the current slab reachable.
    compose.onNodeWithTag(QuantitySelectorTags.OFFER_TABLE).assertIsDisplayed()
  }

  @Test
  fun `confirming sends the exact quantity on screen`() {
    open(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.INCREMENT).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    assertThat(confirmedPackId).isEqualTo("pack1")
    assertThat(confirmedQuantity).isEqualTo(7)
  }

  @Test
  fun `the sheet states the MOQ the server published`() {
    open(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.MINIMUM).assertIsDisplayed()
  }

  @Test
  fun `an out-of-stock pack cannot be confirmed`() {
    val outOfStock = product(moq = 6).let { p ->
      p.copy(pack = p.pack!!.copy(availability = PackAvailability.OUT_OF_STOCK))
    }
    open(outOfStock)

    compose.onNodeWithTag(QuantitySelectorTags.ADD).assertIsNotEnabled()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    // Nothing reached the cart.
    assertThat(confirmedQuantity).isNull()
  }

  @Test
  fun `opening the sheet adds nothing until the shopper confirms`() {
    open(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.SHEET).assertIsDisplayed()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).assertIsDisplayed()
    assertThat(confirmedQuantity).isNull()
    assertThat(dismissed).isFalse()
  }

  // ---------------------------------------------------------------------------
  // DIRECT ENTRY
  //
  // A shopkeeper ordering 12 pieces must not tap `+` eleven times. These compose
  // the sheet's body inline rather than inside the ModalBottomSheet, because a
  // dialog draws into its own window: typing works the same way, and the node
  // tree is the one the shopper actually sees.
  // ---------------------------------------------------------------------------

  private fun openBody(product: CatalogProduct) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        Box(Modifier.fillMaxSize()) {
          QuantitySelectorContent(
            product = product,
            pack = product.pack!!,
            onConfirm = { quantity -> confirmedQuantity = quantity },
          )
        }
      }
    }
  }

  @Test
  fun `typing twelve sends twelve, not the default`() {
    openBody(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    assertThat(confirmedQuantity).isEqualTo(12)
  }

  @Test
  fun `a typed quantity below the MOQ cannot be added`() {
    openBody(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("3")
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.ADD).assertIsNotEnabled()
    // And the reason is on screen, in the server's own MOQ.
    compose.onNodeWithTag(QuantitySelectorTags.VALIDATION).assertIsDisplayed()
    compose.onNodeWithTag(QuantitySelectorTags.VALIDATION)
      .assertTextContains("Minimum order for this pack is 6 pieces.", substring = true)
  }

  @Test
  fun `typing a number moves the rate and the total to the slab it earns`() {
    openBody(product(moq = 6))

    // The tier table is 6–11 @ ₹120, 12–23 @ ₹112, 24+ @ ₹105.
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
    compose.waitForIdle()

    // 12 pieces at the ₹112 slab = ₹1,344.00, and the condition is named.
    compose.onNodeWithTag(QuantitySelectorTags.TOTAL).assertTextContains("1,344.00", substring = true)
    compose.onNodeWithTag(QuantitySelectorTags.SLAB_NOTE)
      .assertTextContains("from 12 pcs", substring = true)
  }

  @Test
  fun `the total follows the quantity up the ladder`() {
    openBody(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("24")
    compose.waitForIdle()

    // 24 pieces at ₹105 = ₹2,520.00.
    compose.onNodeWithTag(QuantitySelectorTags.TOTAL).assertTextContains("2,520.00", substring = true)
    compose.onNodeWithTag(QuantitySelectorTags.SLAB_NOTE)
      .assertTextContains("from 24 pcs", substring = true)
  }

  @Test
  fun `an emptied field cannot be added and says why`() {
    openBody(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("")
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.ADD).assertIsNotEnabled()
    compose.onNodeWithTag(QuantitySelectorTags.VALIDATION).assertIsDisplayed()
  }

  @Test
  fun `typing a quantity is the same as stepping to it`() {
    openBody(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
    compose.waitForIdle()

    // One more step from the typed value proves the two controls share one state.
    compose.onNodeWithTag(QuantitySelectorTags.INCREMENT).performClick()
    compose.waitForIdle()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).assertIsEnabled()
    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()

    assertThat(confirmedQuantity).isEqualTo(13)
  }

  @Test
  fun `letters never reach the quantity`() {
    openBody(product(moq = 6))

    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
    compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("1a2b")
    compose.waitForIdle()

    compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
    compose.waitForIdle()
    assertThat(confirmedQuantity).isEqualTo(12)
  }
}
