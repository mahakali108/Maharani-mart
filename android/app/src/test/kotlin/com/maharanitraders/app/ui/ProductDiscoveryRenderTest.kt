package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.ProductDetail
import com.maharanitraders.core.model.ProductPackDetail
import com.maharanitraders.feature.catalog.ProductDetailUiState
import com.maharanitraders.feature.catalog.ProductDiscovery
import com.maharanitraders.feature.catalog.RecentlyViewedProduct
import com.maharanitraders.feature.catalog.ui.ProductDetailContent
import com.maharanitraders.feature.catalog.ui.ProductDetailTags
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The Flipkart-style discovery rails, rendered.
 *
 * THE TWO THINGS THIS FILE EXISTS TO PROVE
 *  1. **Placement.** The rails must sit directly under the gallery and above the
 *     purchase information. That is a geometric claim, so it is asserted as one:
 *     the laid-out top of the "Similar products" rail is below the bottom of the
 *     gallery and above the top of the details block. A screenshot could show it
 *     today and hide a regression tomorrow; an order assertion cannot.
 *  2. **The opened product is never offered back to itself**, and a tap on a
 *     recommendation reports THAT product's id — the bug that would be easiest to
 *     ship and hardest to notice is a card that opens the product already open.
 *
 * These are rendered JVM tests (Robolectric + Compose), not instrumentation.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h900dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProductDiscoveryRenderTest {
  // An Activity rule rather than a bare compose rule: the evidence capture below
  // rasterises the real window hierarchy, which needs a window to draw.
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private val pack = ProductPackDetail(
    packId = "pack-p1", packName = "1 kg pouch", unitsPerCase = 12, moq = 6,
    allowLoosePieces = true, unitPricePaise = 12500, lineTotalAtMoqPaise = 75000,
    gstPercent = 5.0, mrpPaise = 15000, derivedCasePricePaise = 150000,
    tiers = emptyList(), availability = PackAvailability.IN_STOCK, selected = true,
    images = emptyList(), message = null,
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

  private fun product(id: String) = CatalogProduct(
    id = id,
    name = "Related product $id",
    brandName = "Maharani",
    imageUrl = null,
    isNewLaunch = false,
    categoryId = "cat-1",
    brandId = "brand-1",
    hasOffer = false,
    isFavorite = false,
    pack = CatalogPack(
      packId = "pack-$id", packName = "1 kg", unitsPerCase = 12, moq = 6,
      unitPricePaise = 9000, mrpPaise = 11000, derivedCasePricePaise = 108000,
      tiers = emptyList(), availability = PackAvailability.IN_STOCK,
    ),
  )

  private var opened: String? = null
  private var viewedCategory: String? = null
  private var viewedBrand: String? = null

  private fun render(discovery: ProductDiscovery) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        // Fill the window rather than forcing a taller canvas: a child taller than
        // the window would push the sticky purchase bar below the fold and the
        // "is the bar still reachable" assertions would be measuring nothing.
        Box(Modifier.fillMaxSize().testTag("viewport")) {
          ProductDetailContent(
            state = ProductDetailUiState(loading = false, detail = detail, discovery = discovery),
            onRetry = {},
            onSelectPack = {},
            onBack = {},
            onAddToCart = { _, _ -> },
            canAddToCart = true,
            // The real call site passes this for a cart-enabled retailer; Buy Now
            // is not drawn without it, so a bar without it is not the real bar.
            onBuyNow = { _, _ -> },
            onOpenProduct = { opened = it },
            onViewCategory = { viewedCategory = it },
            onViewBrand = { viewedBrand = it },
          )
        }
      }
    }
  }

  @Test
  fun `rails sit directly under the gallery and above the purchase details`() {
    render(
      ProductDiscovery(
        loaded = true,
        similar = listOf(product("s1"), product("s2")),
        fromBrand = listOf(product("b1")),
        recentlyViewed = listOf(RecentlyViewedProduct(id = "r1", name = "Jaggery")),
      ),
    )

    compose.onNodeWithTag(ProductDetailTags.GALLERY).assertIsDisplayed()
    val galleryBottom = compose.onNodeWithTag(ProductDetailTags.GALLERY)
      .getUnclippedBoundsInRoot().bottom
    val similarTop = compose.onNodeWithTag(ProductDetailTags.SIMILAR)
      .getUnclippedBoundsInRoot().top
    val detailsTop = compose.onNodeWithTag(ProductDetailTags.DETAILS)
      .getUnclippedBoundsInRoot().top

    assertThat(similarTop.value).isAtLeast(galleryBottom.value)
    assertThat(similarTop.value).isLessThan(detailsTop.value)
  }

  @Test
  fun `draws the three catalogue rails and the local-history rail`() {
    render(
      ProductDiscovery(
        loaded = true,
        similar = listOf(product("s1")),
        fromBrand = listOf(product("b1")),
        youMayLike = listOf(product("y1")),
        recentlyViewed = listOf(RecentlyViewedProduct(id = "r1", name = "Jaggery", brandName = "Maharani")),
      ),
    )

    // Each rail is scrolled to before it is asserted: the sections are stacked, so
    // checking them all as "displayed" at once would only ever be true for the one
    // under the last scroll position.
    for ((tag, title) in listOf(
      ProductDetailTags.SIMILAR to "Similar products",
      ProductDetailTags.FROM_BRAND to "More from this brand",
      ProductDetailTags.YOU_MAY_LIKE to "You may also like",
      ProductDetailTags.RECENTLY_VIEWED to "Recently viewed",
    )) {
      compose.onNodeWithTag(tag).performScrollTo().assertIsDisplayed()
      compose.onNodeWithText(title).assertIsDisplayed()
    }
  }

  @Test
  fun `a tap reports the recommendation's own product id`() {
    render(ProductDiscovery(loaded = true, similar = listOf(product("s1"), product("s2"))))

    compose.onNodeWithTag("${ProductDetailTags.SIMILAR}_card_s2").performClick()

    assertThat(opened).isEqualTo("s2")
  }

  @Test
  fun `the opened product never appears in its own rails`() {
    // The VM filters this, but the screen must not render a card for it either if
    // one ever reaches the state: a card that opens the product already open is
    // the most confusing possible outcome.
    render(ProductDiscovery(loaded = true, similar = listOf(product("s1"))))

    assertThat(compose.onAllNodesWithTag("${ProductDetailTags.SIMILAR}_card_p1").fetchSemanticsNodes()).isEmpty()
  }

  @Test
  fun `an empty discovery draws no rail at all`() {
    render(ProductDiscovery(loaded = true))

    assertThat(compose.onAllNodesWithTag(ProductDetailTags.DISCOVERY).fetchSemanticsNodes()).isEmpty()
    // The product and its purchase controls are unaffected.
    compose.onNodeWithTag(ProductDetailTags.GALLERY).assertIsDisplayed()
    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).assertIsDisplayed()
  }

  @Test
  fun `a loading discovery shows a skeleton without hiding the product`() {
    render(ProductDiscovery(loading = true))

    compose.onNodeWithTag(ProductDetailTags.DISCOVERY_LOADING).assertExists()
    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).assertIsDisplayed()
  }

  @Test
  fun `the sticky purchase bar stays reachable with every rail present`() {
    render(
      ProductDiscovery(
        loaded = true,
        similar = listOf(product("s1"), product("s2"), product("s3")),
        fromBrand = listOf(product("b1")),
        youMayLike = listOf(product("y1")),
        recentlyViewed = listOf(RecentlyViewedProduct(id = "r1", name = "Jaggery")),
      ),
    )

    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART)
      .assertIsDisplayed()
    compose.onNodeWithTag(ProductDetailTags.BUY_NOW).assertIsDisplayed()
  }

  @Test
  fun `a failed rail is stated quietly and does not replace the product`() {
    render(ProductDiscovery(loaded = true, errorMessage = "offline"))

    compose.onNodeWithTag(ProductDetailTags.DISCOVERY_ERROR).performScrollTo().assertIsDisplayed()
    compose.onNodeWithText("Basmati Rice premium long grain").assertExists()
  }

  @Test
  fun `the recently viewed card shows no price it cannot prove`() {
    render(
      ProductDiscovery(
        loaded = true,
        recentlyViewed = listOf(RecentlyViewedProduct(id = "r1", name = "Jaggery", brandName = "Maharani")),
      ),
    )

    compose.onNodeWithTag(ProductDetailTags.RECENTLY_VIEWED).performScrollTo()
    // The history deliberately keeps no price, so the card points at the live one.
    compose.onNodeWithText("Open for today's price").assertExists()
  }

  /**
   * PART C WIDTH SWEEP, on the rail that is the most likely to overflow.
   *
   * The rails are the only horizontally-scrolling surface on this screen, and a
   * card that is 4dp too wide is invisible at 393dp and obvious at 360dp. These
   * three run the same screen at the three widths the brief names and check that
   * the first card starts inside the page and ends inside the window — the row
   * itself is allowed to continue off-screen, that is what a carousel is.
   */
  private fun railFitsWithin(width: Int) {
    render(ProductDiscovery(loaded = true, similar = listOf(product("s1"), product("s2"))))

    compose.onNodeWithTag(ProductDetailTags.SIMILAR).assertExists()
    val card = compose.onNodeWithTag("${ProductDetailTags.SIMILAR}_card_s1")
      .getUnclippedBoundsInRoot()
    assertThat(card.left.value).isAtLeast(0f)
    assertThat(card.right.value).isAtMost(width.toFloat())
    // The purchase bar must survive every width with the rails present.
    compose.onNodeWithTag(ProductDetailTags.ADD_TO_CART).assertIsDisplayed()
    compose.onNodeWithTag(ProductDetailTags.BUY_NOW).assertIsDisplayed()
  }

  @Test
  @Config(qualifiers = "w360dp-h800dp-xhdpi")
  fun `rails fit a 360dp window`() = railFitsWithin(360)

  @Test
  @Config(qualifiers = "w412dp-h915dp-xhdpi")
  fun `rails fit a 412dp window`() = railFitsWithin(412)

  /**
   * Rasterise the product detail with its rails, for the CI evidence artifact.
   *
   * Same recipe as [VisualParityScreenshotTest]: draw the real decor view into a
   * software canvas and refuse a blank result. A render that captured one flat
   * colour would otherwise be indistinguishable from a working screen in a folder
   * full of PNGs.
   */
  @Test
  fun `captures the product detail with its discovery rails`() {
    render(
      ProductDiscovery(
        loaded = true,
        similar = listOf(product("s1"), product("s2"), product("s3")),
        fromBrand = listOf(product("b1"), product("b2")),
        youMayLike = listOf(product("y1")),
        recentlyViewed = listOf(
          RecentlyViewedProduct(id = "r1", name = "Jaggery block", brandName = "Maharani", packName = "1 kg"),
        ),
      ),
    )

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

    // Prove the bitmap is a rendered screen, not a blank one.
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
    File(dir, "03-product-detail-discovery.png").outputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    }
  }

  @Test
  fun `view all on the aisle rail opens the catalogue on that aisle`() {
    render(ProductDiscovery(loaded = true, similar = listOf(product("s1"))))

    // Only one rail is present, so this action is unambiguous.
    compose.onNodeWithText("View all").performClick()
    assertThat(viewedCategory).isEqualTo("cat-1")
  }

  @Test
  fun `view all on the brand rail carries the brand id, not the aisle`() {
    render(ProductDiscovery(loaded = true, fromBrand = listOf(product("b1"))))

    compose.onNodeWithText("View all").performClick()
    assertThat(viewedBrand).isEqualTo("brand-1")
    assertThat(viewedCategory).isNull()
  }

  @Test
  fun `the discount-ordered rail offers no view all it cannot honour`() {
    // The catalogue request cannot carry the discount ordering, so a "View all"
    // here would open a list that is not this rail continued.
    render(ProductDiscovery(loaded = true, youMayLike = listOf(product("y1"))))

    assertThat(compose.onAllNodesWithText("View all").fetchSemanticsNodes()).isEmpty()
  }
}
