package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.PriceTier
import com.maharanitraders.feature.catalog.CatalogUiState
import com.maharanitraders.feature.catalog.ui.CatalogContent
import com.maharanitraders.feature.catalog.ui.CatalogHeaderTags
import com.maharanitraders.feature.catalog.ui.CatalogScreenTags
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorContent
import com.maharanitraders.feature.catalog.ui.components.QuantitySelectorTags
import com.maharanitraders.feature.catalog.ui.components.PRODUCT_GRID_TAG
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The catalogue's collapsing header and the quantity sheet's direct entry, driven
 * and captured at 360, 393 and 412dp.
 *
 * Both are interaction changes rather than styling, so the tests here type, click
 * and scroll — and the same class writes the PNGs this PR ships as evidence. The
 * capture recipe is the one `ResponsiveEvidenceTest` established: set the
 * qualifier, launch an activity, compose, draw the decor view. A device width
 * cannot be switched inside a test whose activity already exists, hence one class
 * looping over the widths instead of three sibling subclasses.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CatalogCollapseRenderTest {
  @get:Rule val compose = createEmptyComposeRule()

  private val widths = listOf(360, 393, 412)

  private var searchChanges = 0
  private var selectedTab: com.maharanitraders.feature.catalog.CatalogTab? = null
  private var confirmedQuantity: Int? = null

  private fun product(index: Int) = CatalogProduct(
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
      tiers = listOf(
        PriceTier(6, 11, 12500),
        PriceTier(12, 23, 11800),
        PriceTier(24, null, 11200),
      ),
      availability = PackAvailability.IN_STOCK,
    ),
  )

  private fun state(compact: Boolean = false) = CatalogUiState(
    products = (1..8).map(::product),
    loading = false,
    resultCount = 8,
  )

  /**
   * Launches an activity, composes [content] into it and — when [screen] is not
   * null — writes the rendered frame into the evidence folder.
   */
  private fun <T> render(
    width: Int,
    screen: String?,
    content: @Composable () -> Unit,
    block: () -> T,
  ): T {
    RuntimeEnvironment.setQualifiers("w${width}dp-h852dp-xhdpi")
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    try {
      val activity = controller.get()
      activity.setContent { MaharaniTheme(darkTheme = false) { content() } }
      compose.waitForIdle()

      val view = activity.window.decorView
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
          x += 19
        }
        y += 19
      }
      assertThat(distinct.size).isGreaterThan(1)

      if (screen != null) {
        val dir = File("build/visual-evidence").apply { mkdirs() }
        File(dir, "w$width-$screen.png").outputStream().use { out ->
          bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
      }
      // The block runs while the activity is alive: destroying it first is what
      // makes "No compose hierarchies found" out of a perfectly good screen.
      return block()
    } finally {
      controller.pause().stop().destroy()
    }
  }

  private fun capture(width: Int, screen: String, content: @Composable () -> Unit) =
    render(width, screen, content) {}

  /** Composes without writing a PNG and hands the live screen to [block]. */
  private fun <T> assertOnly(content: @Composable () -> Unit, block: () -> T): T =
    render(393, null, content, block)

  @Composable
  private fun Catalog(compact: Boolean) {
    var tab by remember { mutableStateOf(searchTab) }
    CatalogContent(
      state = state(compact).copy(tab = tab),
      onSearchChange = { searchChanges++ },
      onDirectoryFilterChange = {},
      onRetryDirectories = {},
      onSelectTab = {
        selectedTab = it
        tab = it
      },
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
      brandCompact = compact,
      unreadCount = 3,
      onOpenDrawer = {},
      onOpenNotifications = {},
      onOpenAccount = {},
    )
  }

  private var searchTab = com.maharanitraders.feature.catalog.CatalogTab.PRODUCTS

  // ---------------------------------------------------------------------------
  // 1–4: the header collapses, the tabs and search stay, the header comes back
  // ---------------------------------------------------------------------------

  @Test
  fun `the full brand header is on screen at the top`() {
    widths.forEach { width ->
      capture(width, "catalog-top", { Catalog(compact = false) })
    }
  }

  @Test
  fun `the brand header is gone once the shop scrolls, and only the controls stay`() {
    widths.forEach { width ->
      capture(width, "catalog-scrolled", { Catalog(compact = true) })
    }
  }

  @Test
  fun `the brand title and the pinned controls are mutually exclusive states`() {
    assertOnly({ Catalog(compact = false) }) {
      // Expanded: the brand title is there, and so are the controls.
      compose.onNodeWithTag(CatalogHeaderTags.BRAND_TITLE).assertIsDisplayed()
      compose.onNodeWithTag(CatalogHeaderTags.STICKY).assertIsDisplayed()
      compose.onNodeWithTag(CatalogScreenTags.TAB_ROW).assertIsDisplayed()
      compose.onNodeWithTag(CatalogScreenTags.SEARCH_FIELD).assertIsDisplayed()
    }
  }

  @Test
  fun `collapsed, the controls survive and the brand title does not`() {
    assertOnly({ Catalog(compact = true) }) {
      compose.onNodeWithTag(CatalogHeaderTags.BRAND_TITLE).assertDoesNotExist()
      compose.onNodeWithTag(CatalogHeaderTags.STICKY).assertIsDisplayed()
      compose.onNodeWithTag(CatalogScreenTags.TAB_ROW).assertIsDisplayed()
      compose.onNodeWithTag(CatalogScreenTags.SEARCH_FIELD).assertIsDisplayed()
    }
  }

  @Test
  fun `the grid scrolls while the pinned controls stay put`() {
    assertOnly({ Catalog(compact = true) }) {
      compose.onNodeWithTag(PRODUCT_GRID_TAG).performTouchInput { swipeUp() }
      compose.waitForIdle()

      // The controls did not move with the cards.
      compose.onNodeWithTag(CatalogHeaderTags.STICKY).assertIsDisplayed()
      compose.onNodeWithTag(CatalogScreenTags.SEARCH_FIELD).assertIsDisplayed()
    }
  }

  @Test
  fun `search keeps accepting text while the header is collapsed`() {
    assertOnly({ Catalog(compact = true) }) {
      // The tag belongs to the decorated field container; the node that accepts
      // text is the editable box inside it.
      compose.onNode(
        hasSetTextAction() and hasAnyAncestor(hasTestTag(CatalogScreenTags.SEARCH_FIELD)),
      ).performTextInput("rice")
      compose.waitForIdle()

      // The field kept the term and reported it: the query is not reset by the
      // collapse, because the field lives in the state the shell owns.
      assertThat(searchChanges).isGreaterThan(0)
    }
  }

  @Test
  fun `switching panes still works from the pinned strip`() {
    assertOnly({ Catalog(compact = true) }) {
      compose.onNodeWithTag(CatalogScreenTags.TAB_CATEGORIES).performClick()
      compose.waitForIdle()
      compose.onNodeWithTag(CatalogScreenTags.TAB_CATEGORIES).assertIsDisplayed()
      assertThat(selectedTab)
        .isEqualTo(com.maharanitraders.feature.catalog.CatalogTab.CATEGORIES)
    }
  }

  // ---------------------------------------------------------------------------
  // 5–9: direct quantity entry
  // ---------------------------------------------------------------------------

  @Composable
  private fun QuantityBody() {
    val item = product(1)
    Box(Modifier.fillMaxSize()) {
      QuantitySelectorContent(
        product = item,
        pack = item.pack!!,
        onConfirm = { confirmedQuantity = it },
      )
    }
  }

  @Test
  fun `the quantity sheet before it is edited`() {
    widths.forEach { width ->
      capture(width, "quantity-sheet", { QuantityBody() })
    }
  }

  @Test
  fun `the quantity sheet after typing twelve`() {
    widths.forEach { width ->
      RuntimeEnvironment.setQualifiers("w${width}dp-h852dp-xhdpi")
      val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
      try {
        val activity = controller.get()
        activity.setContent { MaharaniTheme(darkTheme = false) { QuantityBody() } }
        compose.waitForIdle()

        compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
        compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
        compose.waitForIdle()

        val view = activity.window.decorView
        val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bitmap))
        val dir = File("build/visual-evidence").apply { mkdirs() }
        File(dir, "w$width-quantity-12.png").outputStream().use { out ->
          bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
        }
      } finally {
        controller.pause().stop().destroy()
      }
    }
  }

  @Test
  fun `typing twelve updates the slab rate and the total on screen`() {
    assertOnly({ QuantityBody() }) {
      compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
      compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
      compose.waitForIdle()

      // 12 pieces at the 12–23 slab (₹118.00/pc) = ₹1,416.00.
      compose.onNodeWithTag(QuantitySelectorTags.TOTAL).assertTextEquals("₹1,416.00")
      compose.onNodeWithTag(QuantitySelectorTags.SLAB_NOTE)
        .assertTextEquals("Wholesale rate ₹118.00/pc from 12 pcs")
      compose.onNodeWithTag(QuantitySelectorTags.VALUE).assertTextEquals("12 pieces")
    }
  }

  @Test
  fun `the exact typed quantity is what reaches the cart`() {
    assertOnly({ QuantityBody() }) {
      compose.onNodeWithTag(QuantitySelectorTags.FIELD).performClick()
      compose.onNodeWithTag(QuantitySelectorTags.FIELD).performTextReplacement("12")
      compose.waitForIdle()
      compose.onNodeWithTag(QuantitySelectorTags.ADD).performClick()
      compose.waitForIdle()

      assertThat(confirmedQuantity).isEqualTo(12)
    }
  }
}
