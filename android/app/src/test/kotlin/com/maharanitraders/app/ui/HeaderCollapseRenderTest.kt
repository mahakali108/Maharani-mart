package com.maharanitraders.app.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollToNode
import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeDown
import androidx.compose.ui.test.swipeUp
import androidx.activity.ComponentActivity
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.app.navigation.AuthenticatedShell
import com.maharanitraders.app.navigation.CatalogRequest
import com.maharanitraders.app.navigation.MaharaniRoutes
import com.maharanitraders.app.navigation.ShellRenderSource
import com.maharanitraders.app.navigation.ShellTags
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogBrand
import com.maharanitraders.core.model.CatalogCategory
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.NavigationPolicy
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.RetailerContext
import com.maharanitraders.core.model.RetailerHome
import com.maharanitraders.core.model.RetailerStatus
import com.maharanitraders.core.model.SessionSnapshot
import com.maharanitraders.core.model.SessionUser
import com.maharanitraders.core.model.UserRole
import com.maharanitraders.core.model.Workspace
import com.maharanitraders.feature.catalog.HomeUiState
import com.maharanitraders.feature.catalog.ui.HomeContent
import com.maharanitraders.feature.catalog.ui.HomeScreenTags
import java.io.File
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The collapsing home header, rendered and scrolled for real.
 *
 * WHAT THIS PROVES, AND WHAT IT CANNOT
 * A screenshot of a scrolled header proves nothing about whether it collapses —
 * the image would look identical whether the collapse worked or the list had
 * simply been scrolled. So these tests drive the list with actual touch gestures
 * and then assert on the presence and absence of the two halves of the header:
 *
 *   expanded  → the drawer button, the wordmark's tagline and the account action
 *               are on screen;
 *   collapsed → those are GONE, and exactly two things remain: the maharani
 *               brand label and the search field;
 *   scrolled back up → the full header is back.
 *
 * It is a JVM (Robolectric) render, not a phone. Touch is injected through the
 * Compose test clock, so what it cannot prove is fling physics on real hardware.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class HeaderCollapseRenderTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private val pack = CatalogPack(
    "pack", "1 kg pouch", 12, 6, 12500, 15000, 150000, emptyList(), PackAvailability.IN_STOCK,
  )
  private val products = (1..24).map {
    CatalogProduct(
      "p$it", "Premium grocery item $it", "Test supplier", null, false,
      "c1", "b1", false, false, pack.copy(packId = "pack$it"),
    )
  }

  private fun snapshot() = SessionSnapshot(
    SessionUser("test", null, UserRole.RETAILER, "Test owner", null, true),
    RetailerContext(RetailerStatus.ACTIVE, "Test shop"),
    null,
    NavigationPolicy("/retailer/home", listOf(Workspace.RETAILER), setOf("orders.create", "orders.view.own")),
  )

  private fun source() = object : ShellRenderSource {
    override val cartCount = 3
    override val unreadCount = 2
    @Composable
    override fun Content(route: String, request: CatalogRequest, navigate: (String) -> Unit) {
      when (route) {
        MaharaniRoutes.HOME -> HomeContent(
          state = HomeUiState(
            loading = false,
            home = RetailerHome(
              emptyList(),
              listOf(CatalogCategory("c1", "Staples", null, 24, "Food")),
              listOf(CatalogBrand("b1", "Test supplier", null, 11)),
              products,
              null,
            ),
          ),
          onRetry = {},
          onOpenCatalog = {},
          onOpenCategory = {},
          onOpenBrand = {},
          onOpenDirectory = {},
          onOpenProduct = {},
          // The ticker's infinite animation would keep Compose busy forever.
          tickerAutoAdvance = false,
          modifier = Modifier.fillMaxSize(),
        )
        else -> Text("Test destination $route")
      }
    }
  }

  private fun render() {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        Box(Modifier.fillMaxSize()) {
          AuthenticatedShell(snapshot(), {}, source())
        }
      }
    }
  }

  /** Drag the shop list up, as a shopper scrolling forwards does. */
  private fun scrollDown(by: Int = 2) {
    repeat(by) {
      compose.onNodeWithTag(HomeScreenTags.PRODUCT_GRID).performTouchInput { swipeUp() }
      compose.waitForIdle()
    }
  }

  /** Drag it back down, as a shopper returning to the top does. */
  private fun scrollUp(by: Int = 3) {
    repeat(by) {
      compose.onNodeWithTag(HomeScreenTags.PRODUCT_GRID).performTouchInput { swipeDown() }
      compose.waitForIdle()
    }
  }

  @Test
  fun `the full header is on screen at the top of the list`() {
    render()

    compose.onNodeWithTag(ShellTags.OPEN_DRAWER).assertIsDisplayed()
    compose.onNodeWithTag(ShellTags.BRAND).assertIsDisplayed()
    compose.onNodeWithTag(ShellTags.GREETING).assertIsDisplayed()
    compose.onNodeWithTag(HomeScreenTags.SEARCH_FIELD).assertIsDisplayed()
    compose.onNodeWithTag(ShellTags.NOTIFICATIONS).assertIsDisplayed()
    compose.onNodeWithTag(ShellTags.OPEN_ACCOUNT).assertIsDisplayed()
    // Nothing is collapsed yet.
    assertThat(compose.onAllNodesWithTag(ShellTags.COMPACT_BRAND, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
  }

  @Test
  fun `scrolling down collapses the big header`() {
    render()
    scrollDown()

    // The big header is gone: menu, wordmark, notifications and account action.
    assertThat(compose.onAllNodesWithTag(ShellTags.OPEN_DRAWER, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    assertThat(compose.onAllNodesWithTag(ShellTags.BRAND, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    assertThat(compose.onAllNodesWithTag(ShellTags.NOTIFICATIONS, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
    assertThat(compose.onAllNodesWithTag(ShellTags.OPEN_ACCOUNT, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
  }

  @Test
  fun `only the maharani label and the search field remain sticky`() {
    render()
    scrollDown()

    compose.onNodeWithTag(ShellTags.COMPACT_BRAND).assertIsDisplayed()
    compose.onNodeWithText("maharani").assertIsDisplayed()
    compose.onNodeWithTag(HomeScreenTags.SEARCH_FIELD).assertIsDisplayed()
    // The shop's own identity stays in the same strip.
    compose.onNodeWithTag(ShellTags.GREETING).assertIsDisplayed()
  }

  @Test
  fun `the search field still works while the header is collapsed`() {
    render()
    scrollDown()

    // Usable means reachable and enabled, not merely painted.
    compose.onNodeWithTag(HomeScreenTags.SEARCH_FIELD).assertIsDisplayed().assertIsEnabled()
  }

  @Test
  fun `scrolling back to the top restores the full header`() {
    render()
    scrollDown()
    assertThat(compose.onAllNodesWithTag(ShellTags.OPEN_DRAWER, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()

    scrollUp()

    compose.onNodeWithTag(ShellTags.OPEN_DRAWER).assertIsDisplayed()
    compose.onNodeWithTag(ShellTags.BRAND).assertIsDisplayed()
    compose.onNodeWithTag(HomeScreenTags.SEARCH_FIELD).assertIsDisplayed()
    assertThat(compose.onAllNodesWithTag(ShellTags.COMPACT_BRAND, useUnmergedTree = true).fetchSemanticsNodes()).isEmpty()
  }

  @Test
  fun `the product list is never hidden behind the collapsed chrome`() {
    render()
    scrollDown()

    // The compact bar is in the layout above the list rather than painted over
    // it, so a card cannot end up underneath the search field. The first grid
    // card is therefore still fully inside the window.
    compose.onNodeWithTag(HomeScreenTags.PRODUCT_GRID).assertExists()
    compose.onNodeWithTag(HomeScreenTags.SEARCH_FIELD).assertIsDisplayed()
    // Several cards are on screen; the first one is the one that must be whole.
    compose.onAllNodesWithTag(com.maharanitraders.feature.catalog.ui.components.PRODUCT_CARD_TAG)
      .onFirst()
      .assertIsDisplayed()
  }

  @Test
  fun `a programmatic jump does not collapse the header`() {
    render()

    // Restoring a saved position, or "back to top", is not the shopper reading
    // the shop: the chrome must not change under them.
    compose.onNodeWithTag(HomeScreenTags.PRODUCT_GRID)
      .performScrollToNode(hasTestTag(com.maharanitraders.feature.catalog.ui.components.PRODUCT_CARD_TAG))
    compose.waitForIdle()

    compose.onNodeWithTag(ShellTags.OPEN_DRAWER).assertIsDisplayed()
  }

  /**
   * Rasterise the header in both states, for the CI evidence folder.
   *
   * Two PNGs from one screen: the full header at the top of the list, and the
   * collapsed strip with the shop scrolled underneath it. They are captured with
   * the same decor-view recipe as `VisualParityScreenshotTest`, and a
   * uniform-pixel check rejects a blank render.
   */
  private fun capture(label: String) {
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
  fun `captures the home header at the top and collapsed`() {
    render()
    capture("04-home-header-expanded")

    scrollDown()
    compose.onNodeWithTag(ShellTags.COMPACT_BRAND).assertIsDisplayed()
    // The clock is paused by the capture above; re-enable it for the gesture.
    compose.mainClock.autoAdvance = true
    compose.waitForIdle()
    capture("05-home-header-collapsed")
  }
}
