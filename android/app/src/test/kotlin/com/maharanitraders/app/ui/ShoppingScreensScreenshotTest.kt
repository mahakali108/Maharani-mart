package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogBrand
import com.maharanitraders.core.model.CatalogCategory
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.feature.auth.LoginScreen
import com.maharanitraders.feature.auth.LoginUiState
import com.maharanitraders.feature.auth.RegisterScreen
import com.maharanitraders.feature.auth.RegisterUiState
import com.maharanitraders.feature.catalog.CatalogTab
import com.maharanitraders.feature.catalog.CatalogUiState
import com.maharanitraders.feature.catalog.ui.CatalogContent
import com.maharanitraders.feature.orders.CartCheckoutUiState
import com.maharanitraders.feature.orders.CartLine
import com.maharanitraders.feature.orders.CartSnapshot
import com.maharanitraders.feature.orders.ui.CartUiActions
import com.maharanitraders.feature.orders.CheckoutQuote
import com.maharanitraders.feature.orders.DeliveryAddress
import com.maharanitraders.feature.orders.OrderHistoryUiState
import com.maharanitraders.feature.orders.RetailerOrder
import com.maharanitraders.feature.orders.OrderItem
import com.maharanitraders.feature.orders.ui.CartContent
import com.maharanitraders.feature.orders.ui.OrderHistoryContent
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Screenshots of the shopping screens, rasterised from the real composables.
 *
 * THESE ARE NOT DEVICE SCREENSHOTS. They are the Android graphics stack drawing
 * the actual layouts on the JVM, so they show what the code produces — not what a
 * phone with its own fonts, insets and notch produces. They exist so a reviewer
 * can see the cart, checkout, auth and directory surfaces instead of reading a
 * description of them, and the CI job uploads the folder as an artifact.
 *
 * Each capture refuses a blank bitmap: a uniform render is a failure, not
 * evidence, because an empty PNG in an evidence folder is worse than none.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ShoppingScreensScreenshotTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private val address = DeliveryAddress("address", "Test shop", "Test road", null, null, true)

  private val cartLine = CartLine(
    "line", "pack", "p1", "Long grocery product name for compact shopping",
    "Test supplier", null, "1 kg pouch", 7, "pieces", 1, 6, 12, 12500, 87500, 5.0,
    "in_stock", true, null,
  )

  private val order = RetailerOrder(
    "order", "TEST-2026-001", "confirmed", 87500, 4375, 1000, 90875,
    "2026-10-08T10:00:00Z", "2026-10-08T10:00:00Z", null, null,
    listOf(
      OrderItem(
        "item", "p1", "pack", "Test grocery product", "1 kg pouch", 7, "pieces",
        7, 12, 12500, 5.0, 87500,
      ),
    ),
    500, 90375,
  )

  private val pack = CatalogPack(
    "pack", "1 kg pouch", 12, 6, 12500, 15000, 150000, emptyList(), PackAvailability.IN_STOCK,
  )
  private val products = (1..4).map {
    CatalogProduct(
      "p$it", "Premium grocery item $it", "Test supplier", null, false,
      "c1", "b1", false, false, pack.copy(packId = "pack$it"),
    )
  }
  private val categories = listOf(CatalogCategory("c1", "Staples", null, 24, "Food"))
  private val brands = listOf(CatalogBrand("b1", "Test supplier", null, 11))

  private fun cartActions() = CartUiActions(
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

  private fun capture(label: String, content: @Composable () -> Unit) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        Box(Modifier.fillMaxSize()) { content() }
      }
    }
    compose.waitForIdle()
    compose.mainClock.autoAdvance = false
    compose.mainClock.advanceTimeByFrame()
    compose.mainClock.advanceTimeByFrame()

    val view = compose.activity.window.decorView
    val bitmap = Bitmap.createBitmap(
      view.width.coerceAtLeast(1),
      view.height.coerceAtLeast(1),
      Bitmap.Config.ARGB_8888,
    )
    view.draw(Canvas(bitmap))

    val distinct = mutableSetOf<Int>()
    var y = 0
    while (y < bitmap.height) {
      var x = 0
      while (x < bitmap.width) {
        distinct += bitmap.getPixel(x, y)
        x += 17
      }
      y += 17
    }
    assertThat(distinct.size).isGreaterThan(1)

    val dir = File("build/visual-evidence").apply { mkdirs() }
    File(dir, "$label.png").outputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    }
  }

  @Test
  fun `captures login`() {
    capture("07-login") {
      LoginScreen(
        state = LoginUiState(),
        onIdentifierChange = {},
        onPasswordChange = {},
        onSubmit = {},
        onOpenRegister = {},
        onOpenForgotPassword = {},
      )
    }
  }

  @Test
  fun `captures registration`() {
    capture("08-register") {
      RegisterScreen(
        state = RegisterUiState(),
        onFullNameChange = {},
        onShopNameChange = {},
        onPhoneChange = {},
        onEmailChange = {},
        onAddressChange = {},
        onPasswordChange = {},
        onConfirmPasswordChange = {},
        onAreaChange = {},
        onRetryAreas = {},
        onSubmit = {},
        onBack = {},
      )
    }
  }

  @Test
  fun `captures the cart`() {
    capture("09-cart") {
      CartContent(
        state = CartCheckoutUiState(
          cartLoading = false,
          cart = CartSnapshot(listOf(cartLine), null, false, 1, 7),
        ),
        actions = cartActions(),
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

  @Test
  fun `captures checkout with a server quote`() {
    capture("10-checkout") {
      CartContent(
        state = CartCheckoutUiState(
          cartLoading = false,
          cart = CartSnapshot(listOf(cartLine), null, false, 1, 7),
          checkoutOpen = true,
          addresses = listOf(address),
          selectedAddressId = address.id,
          hasAddressSelection = true,
          quote = CheckoutQuote(
            lines = emptyList(),
            subtotalPaise = 87500,
            gstTotalPaise = 4375,
            discountTotalPaise = 1000,
            grandTotalPaise = 90875,
            coinsBalancePaise = 5000,
            coinsUsedPaise = 500,
            balanceAfterCoinsPaise = 4500,
            couponCode = null,
            address = address,
          ),
        ),
        actions = cartActions(),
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

  @Test
  fun `captures order history`() {
    capture("11-orders") {
      // (state, onRefresh, onLoadMore, onOpenOrder) — the order's own reorder
      // action lives on the row, not in this signature.
      OrderHistoryContent(
        state = OrderHistoryUiState(loading = false, orders = listOf(order)),
        onRefresh = {},
        onLoadMore = {},
        onOpenOrder = {},
      )
    }
  }

  @Test
  fun `captures the brand directory`() {
    capture("12-brands") {
      CatalogContent(
        state = CatalogUiState(
          loading = false,
          products = products,
          categories = categories,
          brands = brands,
          categoriesLoaded = true,
          brandsLoaded = true,
          tab = CatalogTab.BRANDS,
        ),
        // The shelf is only half of the brand proof: the directory pane is what
        // the brief calls the brand showcase.
        onSearchChange = {},
        onSelectCategory = {},
        onSelectSort = {},
        onToggleInStock = {},
        onClearBrand = {},
        onClearFilters = {},
        onRetry = {},
        onLoadMore = {},
        onOpenProduct = {},
        onQuickAddToCart = { _, _ -> },
      )
    }
  }
}
