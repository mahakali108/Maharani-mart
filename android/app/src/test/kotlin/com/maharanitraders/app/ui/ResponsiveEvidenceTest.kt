package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.unit.dp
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
import com.maharanitraders.feature.orders.CartTier
import com.maharanitraders.feature.orders.CheckoutQuote
import com.maharanitraders.feature.orders.DeliveryAddress
import com.maharanitraders.feature.orders.ui.CartContent
import com.maharanitraders.feature.orders.ui.CartUiActions
import com.maharanitraders.feature.orders.ui.QuoteTotals
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The redesigned auth and commerce screens, rendered at 360, 393 and 412dp.
 *
 * WHY ONE CLASS AND A PER-CAPTURE QUALIFIER
 * A device width cannot be switched inside a test whose activity already exists —
 * Robolectric applies `@Config(qualifiers = …)` per class and the window is measured
 * when the activity is created. Three sibling subclasses of one base was the first
 * attempt, and CI published only the 412dp set: with `createAndroidComposeRule` the
 * activity (and therefore the configuration) is created by the rule, before the class
 * can distinguish itself. Launching an activity per capture with Robolectric's
 * controller *after* setting the qualifier makes each width explicit and
 * deterministic.
 *
 * These PNGs are the evidence this PR ships. GitHub redirects artifact and log
 * downloads to blob storage — unreachable from the review environment — so the CI
 * job commits them into `docs/evidence/android/`, where they can actually be opened.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ResponsiveEvidenceTest {
  @get:Rule val compose = createEmptyComposeRule()

  /** The three widths the acceptance pass names, narrowest first. */
  private val widths = listOf(360, 393, 412)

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
    mrpPaise = 150000,
    discountPercent = 17,
    casePricePaise = 1440000,
    appliedTierMinQuantity = 1,
    tiers = listOf(CartTier(minQuantity = 24, unitPricePaise = 118000)),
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

  private fun cartContent(quote: CheckoutQuote? = null): @Composable () -> Unit = {
    CartContent(
      state = CartCheckoutUiState(
        cartLoading = false,
        cart = CartSnapshot(listOf(line), null, false, 1, 12),
        quote = quote,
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

  private fun capture(screen: String, content: @Composable () -> Unit) {
    widths.forEach { width ->
      // The qualifier has to be set before an activity exists, which is why the
      // activity is launched here rather than by the rule.
      RuntimeEnvironment.setQualifiers("w${width}dp-h852dp-xhdpi")
      // Robolectric's own controller, not ActivityScenario: this keeps the capture
      // on the Robolectric runtime that already owns the qualifier, with no extra
      // androidx.test dependency on the unit-test classpath.
      val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
      try {
        val activity = controller.get()
        activity.setContent { MaharaniTheme { content() } }
        compose.waitForIdle()

        val view = activity.window.decorView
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
        File(dir, "w$width-$screen.png").outputStream().use { out ->
          bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
      } finally {
        controller.pause().stop().destroy()
      }
    }
  }

  @Test
  fun `captures sign in`() {
    capture("login") {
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
    capture("cart", cartContent())
  }

  @Test
  fun `captures the checkout totals card`() {
    // The checkout BODY is a private composable bound to the Hilt view model and
    // cannot be composed headlessly, so this captures the money component it uses,
    // fed the server quote — and says so, instead of filing a cart as "checkout".
    capture("checkout-totals") {
      Box(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        QuoteTotals(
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
        )
      }
    }
  }
}
