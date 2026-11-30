package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.feature.auth.ForgotPasswordScreen
import com.maharanitraders.feature.auth.ForgotPasswordUiState
import com.maharanitraders.feature.auth.LoginScreen
import com.maharanitraders.feature.auth.LoginUiState
import com.maharanitraders.feature.auth.RegisterScreen
import com.maharanitraders.feature.auth.RegisterUiState
import com.maharanitraders.feature.orders.CartCheckoutUiState
import com.maharanitraders.feature.orders.CartLine
import com.maharanitraders.feature.orders.CartSnapshot
import com.maharanitraders.feature.orders.CheckoutQuote
import com.maharanitraders.feature.orders.DeliveryAddress
import com.maharanitraders.feature.orders.ui.CartContent
import com.maharanitraders.feature.orders.ui.CartUiActions
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The redesigned auth and commerce screens, rendered at all three phone widths.
 *
 * WHY ONE BASE CLASS AND THREE SUBCLASSES
 * Robolectric applies `@Config(qualifiers = …)` per test CLASS, not per method, and
 * the window is measured when the activity is created — so a width cannot be
 * switched inside a running test. Inheriting the same captures from one base and
 * pinning the width on each subclass keeps three widths honest without duplicating
 * the screen setup three times.
 *
 * These PNGs are the evidence this PR ships: the earlier attempt filed an artifact
 * that could not be downloaded from the review environment (GitHub redirects
 * artifact and log downloads to blob storage), so the CI job now commits them into
 * the branch where they can actually be looked at.
 */
abstract class ResponsiveEvidenceBase {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  /** 360, 393 or 412 — the width the subclass pinned. */
  abstract val widthLabel: String

  private val line = CartLine(
    id = "line",
    packId = "pack",
    productId = "p1",
    productName = "Premium basmati rice",
    brandName = "Maharani",
    imageUrl = null,
    packName = "5 kg pouch",
    quantity = 12,
    quantityUnit = "pieces",
    quantityIncrement = 1,
    moq = 6,
    unitsPerCase = 12,
    unitPricePaise = 125000,
    lineTotalPaise = 1500000,
    gstPercent = 5.0,
    availability = "in_stock",
    orderable = true,
    message = null,
  )

  private val address = DeliveryAddress(
    id = "addr",
    label = "Shop",
    line = "12 Gandhi Maidan, Patna, Bihar 800001",
    receiverName = "Ravi Kumar",
    phone = "9876543210",
    isDefault = true,
    line1 = "12 Gandhi Maidan",
    city = "Patna",
    district = "Patna",
    state = "Bihar",
    pincode = "800001",
  )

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

  private fun capture(screen: String, content: @Composable () -> Unit) {
    compose.setContent { MaharaniTheme { content() } }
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

    // A blank raster must never be filed as evidence.
    val distinct = mutableSetOf<Int>()
    var y = 0
    while (y < bitmap.height) {
      var x = 0
      while (x < bitmap.width) {
        distinct += bitmap.getPixel(x, y)
        x += 19
      }
      y += 19
    }
    assertThat(distinct.size).isGreaterThan(1)

    val dir = File("build/visual-evidence").apply { mkdirs() }
    File(dir, "$widthLabel-$screen.png").outputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    }
  }

  @Test
  fun `captures sign in`() {
    capture("login") { LoginScreen(state = LoginUiState(), onIdentifierChange = {}, onPasswordChange = {}, onSubmit = {}, onOpenRegister = {}, onOpenForgotPassword = {}) }
  }

  @Test
  fun `captures registration`() {
    capture("register") {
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
  fun `captures forgot password`() {
    capture("forgot-password") {
      ForgotPasswordScreen(
        state = ForgotPasswordUiState(),
        onEmailChange = {},
        onSubmit = {},
        onBackToLogin = {},
      )
    }
  }

  @Test
  fun `captures the cart`() {
    capture("cart") {
      CartContent(
        state = CartCheckoutUiState(
          cartLoading = false,
          cart = CartSnapshot(listOf(line), null, false, 1, 12),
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
    capture("checkout") {
      CartContent(
        state = CartCheckoutUiState(
          cartLoading = false,
          cart = CartSnapshot(listOf(line), null, false, 1, 12),
          checkoutOpen = true,
          addresses = listOf(address),
          selectedAddressId = address.id,
          hasAddressSelection = true,
          quote = CheckoutQuote(
            lines = emptyList(),
            subtotalPaise = 1500000,
            gstTotalPaise = 75000,
            discountTotalPaise = 0,
            grandTotalPaise = 1575000,
            coinsBalancePaise = 5000,
            coinsUsedPaise = 0,
            balanceAfterCoinsPaise = 5000,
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
}

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ResponsiveEvidence360Test : ResponsiveEvidenceBase() {
  override val widthLabel: String get() = "w360"
}

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ResponsiveEvidence393Test : ResponsiveEvidenceBase() {
  override val widthLabel: String get() = "w393"
}

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w412dp-h915dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ResponsiveEvidence412Test : ResponsiveEvidenceBase() {
  override val widthLabel: String get() = "w412"
}
