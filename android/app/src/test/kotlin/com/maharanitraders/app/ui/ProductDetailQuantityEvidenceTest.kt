package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Insets
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextReplacement
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogCategory
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.PriceTier
import com.maharanitraders.core.model.ProductDetail
import com.maharanitraders.core.model.ProductPackDetail
import com.maharanitraders.feature.catalog.CatalogUiState
import com.maharanitraders.feature.catalog.ProductDetailUiState
import com.maharanitraders.feature.catalog.ui.CatalogContent
import com.maharanitraders.feature.catalog.ui.CatalogHeaderTags
import com.maharanitraders.feature.catalog.ui.ProductDetailContent
import com.maharanitraders.feature.catalog.ui.ProductDetailTags
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorTags
import com.maharanitraders.feature.orders.CartCheckoutUiState
import com.maharanitraders.feature.orders.CartLine
import com.maharanitraders.feature.orders.CartSnapshot
import com.maharanitraders.feature.orders.CartTier
import com.maharanitraders.feature.orders.ui.CartContent
import com.maharanitraders.feature.orders.ui.CartUiActions
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowDialog

/**
 * The rendered evidence for product-detail quantity selection, and the one thing
 * that cannot be proven without insets: that the catalogue header really does sit
 * under the status bar.
 *
 * The sheet is a `ModalBottomSheet`, so it draws into its OWN window — capturing
 * the activity's decorView would photograph the product behind the sheet and call
 * it "the sheet". The capture below takes the dialog's window when there is one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProductDetailQuantityEvidenceTest {
  @get:Rule val compose = createEmptyComposeRule()

  private val widths = listOf(360, 393, 412)

  /** 36dp at the xhdpi these tests render at. */
  private val statusBarPx = 72

  private var addedQuantity: Int? = null

  private val pack = ProductPackDetail(
    packId = "pack-p1",
    packName = "1 kg pouch",
    unitsPerCase = 12,
    moq = 6,
    allowLoosePieces = true,
    unitPricePaise = 12500,
    lineTotalAtMoqPaise = 75000,
    gstPercent = 5.0,
    mrpPaise = 15000,
    derivedCasePricePaise = 150000,
    tiers = listOf(
      PriceTier(6, 11, 12500),
      PriceTier(12, 23, 11800),
      PriceTier(24, null, 11200),
    ),
    availability = PackAvailability.IN_STOCK,
    selected = true,
    images = emptyList(),
    message = null,
  )

  private val detail = ProductDetail(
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
    packs = listOf(pack),
  )

  @Composable
  private fun Detail() {
    ProductDetailContent(
      state = ProductDetailUiState(loading = false, detail = detail),
      onRetry = {},
      onSelectPack = {},
      onBack = {},
      onAddToCart = { _, quantity -> addedQuantity = quantity },
      canAddToCart = true,
      onBuyNow = { _, _ -> },
    )
  }

  // ---------------------------------------------------------------------------
  // capture plumbing
  // ---------------------------------------------------------------------------

  private fun draw(view: View): Bitmap {
    val bitmap = Bitmap.createBitmap(
      view.width.coerceAtLeast(1),
      view.height.coerceAtLeast(1),
      Bitmap.Config.ARGB_8888,
    )
    view.draw(Canvas(bitmap))
    return bitmap
  }

  private fun assertNotBlank(bitmap: Bitmap) {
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
  }

  private fun write(bitmap: Bitmap, name: String) {
    assertNotBlank(bitmap)
    val dir = File("build/visual-evidence").apply { mkdirs() }
    File(dir, name).outputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    }
  }

  /** The sheet's own window when it has one, the activity's otherwise. */
  private fun sheetView(activity: ComponentActivity): View {
    val dialogView = ShadowDialog.getLatestDialog()?.window?.decorView
    return if (dialogView != null && dialogView.width > 0 && dialogView.height > 0) {
      dialogView
    } else {
      activity.window.decorView
    }
  }

  private fun <T> withDetail(width: Int, block: (ComponentActivity) -> T): T {
    RuntimeEnvironment.setQualifiers("w${width}dp-h852dp-xhdpi")
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    try {
      val activity = controller.get()
      activity.setContent { MaharaniTheme(darkTheme = false) { Detail() } }
      compose.waitForIdle()
      return block(activity)
    } finally {
      controller.pause().stop().destroy()
    }
  }

  @Test
  fun `product details before the sheet`() {
    widths.forEach { width ->
      withDetail(width) { activity ->
        write(draw(activity.window.decorView), "w$width-product-detail.png")
      }
    }
  }

  @Test
  fun `the quantity sheet opened from product details`() {
    widths.forEach { width ->
      withDetail(width) { activity ->
        compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(QuantitySelectorTags.SHEET).assertIsDisplayed()
        write(draw(sheetView(activity)), "w$width-product-detail-sheet.png")
      }
    }
  }

  @Test
  fun `the sheet after typing twelve`() {
    widths.forEach { width ->
      withDetail(width) { activity ->
        compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).performClick()
        compose.waitForIdle()
        compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
        compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
        compose.waitForIdle()
        write(draw(sheetView(activity)), "w$width-product-detail-quantity-12.png")
      }
    }
  }

  @Test
  fun `the cart after confirming twelve`() {
    widths.forEach { width ->
      RuntimeEnvironment.setQualifiers("w${width}dp-h852dp-xhdpi")
      val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
      try {
        val activity = controller.get()
        activity.setContent {
          MaharaniTheme(darkTheme = false) {
            Box(Modifier.fillMaxSize()) {
              CartContent(
                state = CartCheckoutUiState(
                  cartLoading = false,
                  cart = CartSnapshot(listOf(confirmedLine), null, false, 1, 12),
                  quote = null,
                ),
                actions = CartUiActions(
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
                ),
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
        compose.waitForIdle()
        write(draw(activity.window.decorView), "w$width-cart-after-quantity-12.png")
      } finally {
        controller.pause().stop().destroy()
      }
    }
  }

  /**
   * The line the sheet's confirmation produces: 12 pieces at the ₹118 slab the
   * ladder showed. The cart screen is fed this line because this test has no
   * server; it proves the rendering, not the round trip.
   */
  private val confirmedLine = CartLine(
    id = "line-p1",
    packId = "pack-p1",
    productId = "p1",
    productName = "Basmati Rice premium long grain",
    brandName = "Maharani",
    imageUrl = null,
    packName = "1 kg pouch",
    quantity = 12,
    quantityUnit = "pieces",
    quantityIncrement = 1,
    moq = 6,
    unitsPerCase = 12,
    unitPricePaise = 11800,
    lineTotalPaise = 141600,
    gstPercent = 5.0,
    availability = "in_stock",
    orderable = true,
    message = null,
    mrpPaise = 15000,
    discountPercent = 21,
    casePricePaise = 141600,
    appliedTierMinQuantity = 12,
    tiers = listOf(CartTier(minQuantity = 24, unitPricePaise = 11200)),
  )

  // ---------------------------------------------------------------------------
  // the inset the phone adds
  // ---------------------------------------------------------------------------

  @Test
  fun `the catalogue gradient takes the system status bar inset`() {
    RuntimeEnvironment.setQualifiers("w393dp-h852dp-xhdpi")
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    try {
      val activity = controller.get()
      activity.setContent {
        MaharaniTheme(darkTheme = false) {
          CatalogContent(
            state = catalogState(),
            onSearchChange = {},
            onDirectoryFilterChange = {},
            onRetryDirectories = {},
            onSelectTab = {},
            onSelectCategory = {},
            onSelectSuggestedProduct = {},
            onSelectSuggestedCategory = {},
            onDismissSuggestions = {},
            onSelectSort = {},
            onToggleInStock = {},
            onClearBrand = {},
            onClearFilters = {},
            onRetry = {},
            onLoadMore = {},
            onOpenProduct = {},
          )
        }
      }
      compose.waitForIdle()
      val before = compose.onNodeWithTag(CatalogHeaderTags.BRAND_TITLE)
        .getBoundsInRoot().top.value

      // A real system-bar inset, dispatched the way the framework does it.
      val insets = WindowInsetsCompat.Builder()
        .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, statusBarPx, 0, 0))
        .build()
      ViewCompat.dispatchApplyWindowInsets(activity.window.decorView, insets)
      compose.waitForIdle()

      val after = compose.onNodeWithTag(CatalogHeaderTags.BRAND_TITLE)
        .getBoundsInRoot().top.value

      // The title moved down by the inset: the gradient is behind the status bar,
      // not below it, and the pinned tabs follow it down.
      // 72px at xhdpi is 36dp; a pixel of layout rounding is allowed for.
      assertThat(after - before).isAtLeast(34f)
      write(draw(activity.window.decorView), "w393-catalog-status-insets.png")
    } finally {
      controller.pause().stop().destroy()
    }
  }

  private fun catalogState() = CatalogUiState(
    products = (1..6).map { index ->
      CatalogProduct(
        id = "p$index",
        name = "Premium grocery item $index",
        brandName = "Test Supplier",
        imageUrl = null,
        isNewLaunch = false,
        categoryId = "c1",
        brandId = "b1",
        hasOffer = true,
        isFavorite = false,
        pack = CatalogPack(
          packId = "pack$index",
          packName = "1 kg pouch",
          unitsPerCase = 12,
          moq = 6,
          unitPricePaise = 12500,
          mrpPaise = 15000,
          derivedCasePricePaise = 150000,
          tiers = emptyList(),
          availability = PackAvailability.IN_STOCK,
        ),
      )
    },
    categories = listOf(
      CatalogCategory(
        id = "c1",
        name = "Rice",
        imageUrl = null,
        productCount = 6,
      ),
    ),
    loading = false,
    resultCount = 6,
  )
}
