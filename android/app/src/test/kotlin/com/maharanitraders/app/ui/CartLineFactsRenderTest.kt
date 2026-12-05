package com.maharanitraders.app.ui

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.feature.orders.CartCheckoutUiState
import com.maharanitraders.feature.orders.CartLine
import com.maharanitraders.feature.orders.CartSnapshot
import com.maharanitraders.feature.orders.CartTier
import com.maharanitraders.feature.orders.ui.CartContent
import com.maharanitraders.feature.orders.ui.CartUiActions
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What a cart row tells a shopkeeper before they pay.
 *
 * WHY THIS FILE EXISTS
 * The cart is the last screen where a line can still be checked against the shelf.
 * Part 6 of the brief asks it to show the pack, the quantity, the minimum, the
 * per-unit rate, the case size, GST and the line amount. Every one of those is a
 * fact the SERVER sent for this line; the row is not allowed to compute a price of
 * its own, and it never quotes a case price or a slab because the cart payload
 * carries neither. So the assertions below are of two kinds: the facts that must
 * be printed, and the claims that must NOT be printed.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CartLineFactsRenderTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private val line = CartLine(
    id = "line-1",
    packId = "pack-1",
    productId = "p1",
    productName = "Premium basmati rice",
    brandName = "Maharani",
    imageUrl = null,
    packName = "5 kg pouch",
    quantity = 12,
    // Deliberately plural: the row must repeat the server's unit verbatim rather
    // than hardcode "piece" and be wrong for a case-counted pack.
    quantityUnit = "pieces",
    quantityIncrement = 2,
    moq = 6,
    unitsPerCase = 12,
    unitPricePaise = 125000,
    lineTotalPaise = 1500000,
    gstPercent = 5.0,
    availability = "in_stock",
    orderable = true,
    message = null,
    // Server-published price facts (see lib/mobile/cart-price-facts.ts): an MRP,
    // the discount computed off it, the real per-case price, and one cheaper slab.
    mrpPaise = 150000,
    discountPercent = 93,
    casePricePaise = 120000,
    appliedTierMinQuantity = 1,
    tiers = listOf(CartTier(minQuantity = 24, unitPricePaise = 10500)),
  )

  private fun actions() = CartUiActions(
    applyCoupon = {},
    beginCheckout = {},
    checkPendingOrder = {},
    clearCart = {},
    clearMessage = {},
    clearSelection = {},
    consumeBulkMessage = {},
    decrement = { _ -> },
    dismissNotices = {},
    increment = { _ -> },
    moveSelectedToFavourites = {},
    refreshCart = {},
    removeCartLine = { _ -> },
    removeCoupon = {},
    removeSelected = {},
    selectAllOrderable = {},
    setCouponInput = { _ -> },
    toggleLineSelection = { _ -> },
  )

  private fun renderCart() {
    compose.setContent {
      MaharaniTheme {
        CartContent(
          state = CartCheckoutUiState(
            cartLoading = false,
            cart = CartSnapshot(listOf(line), null, false, 1, 12),
          ),
          actions = actions(),
          onBrowseCatalog = {},
          onSaveForLater = {},
          saveForLaterBusy = false,
          saveForLaterMessage = null,
          saveForLaterError = null,
          saveCartName = "",
          onSaveCartNameChange = {},
          onSaveCart = {},
          saveCartBusy = false,
        )
      }
    }
  }

  // NOTE ON `assertExists` RATHER THAN `assertIsDisplayed`
  // The cart is one long scrolling column, so on an 852dp window the lower half of
  // a row is composed but below the fold. Existence is the honest claim here: the
  // row prints these facts. Whether they are on screen at a given scroll position
  // is what the cart screenshot artefact is for.
  @Test
  fun `the row names the product, the pack and the brand`() {
    renderCart()
    compose.onNodeWithText("Premium basmati rice").assertExists()
    compose.onNodeWithText("MAHARANI").assertExists()
    compose.onNodeWithText("5 kg pouch").assertExists()
  }

  @Test
  fun `the row prints the server's per-unit rate with its unit`() {
    renderCart()
    // ₹1,250.00 per piece, and the unit is the payload's, not a literal.
    compose.onNodeWithText("₹1,250.00 / piece").assertExists()
  }

  @Test
  fun `the row prints minimum, step, case size, unverified tax and line amount`() {
    renderCart()
    compose.onNodeWithText("MOQ 6 pcs · increment 2").assertExists()
    // The case price is the server's, printed beside the case size.
    compose.onNodeWithText("Case of 12 pieces · ₹1,200.00 per case").assertExists()
    compose.onNodeWithText("Stored tax field 5% · unverified").assertExists()
    compose.onNodeWithText("Current line amount ₹15,000.00").assertExists()
    compose.onNodeWithText("12 pieces").assertExists()
  }

  @Test
  fun `the row prints the MRP, the server's discount and the next cheaper slab`() {
    renderCart()
    compose.onNodeWithText("MRP ₹1,500.00").assertExists()
    compose.onNodeWithText("93% OFF").assertExists()
    // The slab above the current 12 pieces, priced from the payload, WITH the
    // quantity that unlocks it.
    compose.onNodeWithText("24+ pcs: ₹105.00/pc").assertExists()
  }

  @Test
  fun `a line with no MRP and no tiers claims neither`() {
    compose.setContent {
      MaharaniTheme {
        CartContent(
          state = CartCheckoutUiState(
            cartLoading = false,
            cart = CartSnapshot(
              listOf(
                line.copy(
                  mrpPaise = null,
                  discountPercent = null,
                  casePricePaise = null,
                  appliedTierMinQuantity = null,
                  tiers = emptyList(),
                ),
              ),
              null,
              false,
              1,
              12,
            ),
          ),
          actions = actions(),
          onBrowseCatalog = {},
          onSaveForLater = {},
          saveForLaterBusy = false,
          saveForLaterMessage = null,
          saveForLaterError = null,
          saveCartName = "",
          onSaveCartNameChange = {},
          onSaveCart = {},
          saveCartBusy = false,
        )
      }
    }
    for (claim in listOf("MRP", "OFF", "+ pcs:", "per case")) {
      assertThat(compose.onAllNodesWithText(claim, substring = true).fetchSemanticsNodes()).isEmpty()
    }
    // The case SIZE is still stated even when no case price is published.
    compose.onNodeWithText("Case of 12 pieces").assertExists()
  }

  @Test
  fun `the row never labels anything the cart does not price`() {
    renderCart()
    // The cart does not price savings per line and does not quote a "/case"
    // rate, so those two shapes of claim must not appear even on a line whose
    // payload carries an MRP, a discount and a case price. (What DOES appear when
    // the payload carries it is asserted above; that the row stays silent when it
    // does not is asserted by `a line with no MRP and no tiers claims neither`.)
    for (claim in listOf("Save ₹", "You save", "/case", "Lowest")) {
      val found = compose.onAllNodesWithText(claim, substring = true).fetchSemanticsNodes()
      assertThat(found).isEmpty()
    }
  }
}
