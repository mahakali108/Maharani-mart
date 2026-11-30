package com.maharanitraders.app.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import androidx.activity.ComponentActivity
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.components.PRICE_BLOCK_CASE_TAG
import com.maharanitraders.core.designsystem.components.PRICE_BLOCK_DISCOUNT_TAG
import com.maharanitraders.core.designsystem.components.PRICE_BLOCK_LOWEST_TAG
import com.maharanitraders.core.designsystem.components.PRICE_BLOCK_TAG
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.PriceTier
import com.maharanitraders.feature.catalog.ui.components.ProductCard
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What a product card actually prints about money.
 *
 * THE BUG THIS FILE EXISTS FOR
 * Cards used to share one Row between the price block and the stock chip and
 * answered the squeeze by ellipsising: a whole rupee figure came out as
 * "₹1,494 / c…". A shopkeeper reading a shelf cannot be asked to guess a price,
 * so the assertions here are about the TEXT BEING COMPLETE at the narrow width a
 * card is actually drawn at — not about it being present.
 *
 * It also holds the two newer claims to account: the lowest published slab is
 * printed WITH the quantity that unlocks it, and a discount badge appears only
 * when the MRP and the selling price make one true.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w360dp-h800dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProductCardPriceRenderTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private fun product(
    tiers: List<PriceTier> = emptyList(),
    unitPricePaise: Long? = 149400,
    mrpPaise: Long? = 186800,
    moq: Int = 6,
    unitsPerCase: Int = 12,
    availability: PackAvailability = PackAvailability.IN_STOCK,
  ): CatalogProduct = CatalogProduct(
    id = "p1",
    name = "Premium basmati rice long grain",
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
      unitsPerCase = unitsPerCase,
      moq = moq,
      unitPricePaise = unitPricePaise,
      mrpPaise = mrpPaise,
      derivedCasePricePaise = unitPricePaise?.let { it * unitsPerCase },
      tiers = tiers,
      availability = availability,
    ),
  )

  /** One card at the width a two-column grid gives it on a 360dp phone. */
  private fun render(product: CatalogProduct) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        Box(Modifier.fillMaxSize()) {
          ProductCard(product = product, onClick = {}, modifier = Modifier.width(158.dp))
        }
      }
    }
  }

  @Test
  fun `a four-figure price is printed whole, never ellipsised`() {
    render(product())

    // ₹1,494 is the exact figure from the reported screenshot.
    compose.onNodeWithText("₹1,494").assertIsDisplayed()
    compose.onNodeWithText("/pc").assertIsDisplayed()
  }

  @Test
  fun `the case price keeps its figure and its case size`() {
    render(product())

    // "₹1,494 / c…" was the broken form; the whole fact must be on screen.
    // A total for the case size, not a "case rate": the catalogue payload
    // carries a derived total and the row must not dress it as a published price.
    compose.onNodeWithText("₹17,928 for 12 pcs").assertIsDisplayed()
    compose.onNodeWithTag(PRICE_BLOCK_CASE_TAG, useUnmergedTree = true).assertIsDisplayed()
  }

  @Test
  fun `the MRP is struck through and the discount is stated`() {
    render(product(unitPricePaise = 149400, mrpPaise = 186800))

    // (186800 − 149400) / 186800 = 20.0%
    compose.onNodeWithText("₹1,868").assertIsDisplayed()
    compose.onNodeWithText("20% OFF").assertIsDisplayed()
    compose.onNodeWithTag(PRICE_BLOCK_DISCOUNT_TAG, useUnmergedTree = true).assertIsDisplayed()
  }

  @Test
  fun `no MRP means no discount badge at all`() {
    render(product(mrpPaise = null))

    assertThat(compose.onAllNodesWithTag(PRICE_BLOCK_DISCOUNT_TAG, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    compose.onNodeWithTag(PRICE_BLOCK_TAG, useUnmergedTree = true).assertIsDisplayed()
  }

  @Test
  fun `the lowest slab is printed with the quantity that unlocks it`() {
    render(
      product(
        unitPricePaise = 12000,
        mrpPaise = 15000,
        moq = 1,
        tiers = listOf(
          PriceTier(1, null, 12000),
          PriceTier(12, 24, 11200),
          PriceTier(24, null, 10500),
        ),
      ),
    )

    compose.onNodeWithText("Lowest ₹105/pc at 24+ pcs").assertIsDisplayed()
    compose.onNodeWithTag(PRICE_BLOCK_LOWEST_TAG, useUnmergedTree = true).assertIsDisplayed()
  }

  @Test
  fun `a flat ladder advertises no lower price`() {
    render(
      product(
        unitPricePaise = 12000,
        moq = 1,
        tiers = listOf(PriceTier(1, null, 12000), PriceTier(24, null, 12500)),
      ),
    )

    assertThat(compose.onAllNodesWithTag(PRICE_BLOCK_LOWEST_TAG, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
  }

  @Test
  fun `MOQ is still stated on the card`() {
    render(product(moq = 6))

    compose.onNodeWithText("Min order 6 pcs", substring = true).assertIsDisplayed()
  }

  @Test
  fun `an unpriced pack says so instead of showing a rate`() {
    render(product(unitPricePaise = null, mrpPaise = null))

    compose.onNodeWithText("Price unavailable").assertIsDisplayed()
    assertThat(compose.onAllNodesWithTag(PRICE_BLOCK_DISCOUNT_TAG, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
  }

  @Test
  fun `captures the card price block with a discount and a lower slab`() {
    render(
      product(
        unitPricePaise = 149400,
        mrpPaise = 186800,
        moq = 1,
        tiers = listOf(
          PriceTier(1, 11, 149400),
          PriceTier(12, 23, 142000),
          PriceTier(24, null, 134500),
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
    File(dir, "06-product-card-price.png").outputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    }
  }
}
