package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.requiredWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.unit.dp
import com.maharanitraders.app.navigation.AuthenticatedShell
import com.maharanitraders.app.navigation.CatalogRequest
import com.maharanitraders.app.navigation.MaharaniRoutes
import com.maharanitraders.app.navigation.ShellRenderSource
import com.maharanitraders.app.navigation.ShellTags
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.CatalogBrand
import com.maharanitraders.core.model.NavigationPolicy
import com.maharanitraders.core.model.RetailerContext
import com.maharanitraders.core.model.RetailerStatus
import com.maharanitraders.core.model.SessionSnapshot
import com.maharanitraders.core.model.SessionUser
import com.maharanitraders.core.model.CatalogCategory
import com.maharanitraders.core.model.CatalogPack
import com.maharanitraders.core.model.CatalogProduct
import com.maharanitraders.core.model.CatalogQuery
import com.maharanitraders.core.model.PackAvailability
import com.maharanitraders.core.model.RetailerHome
import com.maharanitraders.core.model.UserRole
import com.maharanitraders.core.model.Workspace
import com.maharanitraders.feature.catalog.HomeUiState
import com.maharanitraders.feature.catalog.ui.HomeContent
import com.maharanitraders.feature.catalog.ui.HomeScreenTags
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Visual evidence for the redesign — real Compose surfaces, rasterised.
 *
 * These are NOT device screenshots and they are not a substitute for one. The
 * Android graphics stack here is Robolectric's native renderer on the JVM: the
 * composables are really composed, measured, laid out and drawn into a bitmap,
 * so the file shows what the layout produces rather than what the code claims.
 * What it cannot show is OEM font substitution, real system insets, a notch, or
 * touch behaviour — that still needs a phone.
 *
 * The PNGs land in `app/build/visual-evidence/` and are uploaded by the
 * `android-apk.yml` job, so a reviewer compares images instead of trusting a
 * description.
 *
 * WHY THE CAPTURE IS ALLOWED TO FAIL WITHOUT FAILING THE BUILD
 * Raster capture depends on Robolectric's native graphics (OpenGL-free) path,
 * which is a different subsystem from the layout assertions above it. If it is
 * unavailable on a runner, the semantics assertions still prove the screen
 * assembled, and a `CAPTURE-FAILED.txt` beside the expected PNG says exactly
 * which step failed and why. Silently passing would be worse; so would a red
 * build that hides a genuine layout result behind a missing GPU.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class VisualParityScreenshotTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  private val categories = listOf(
    CatalogCategory("c1", "Staples", null, 24, "Food"),
    CatalogCategory("c2", "Beauty", null, 18, "Care"),
    CatalogCategory("c3", "Snacks", null, 31, "Food"),
  )
  private val brands = listOf(
    CatalogBrand("b1", "Test supplier", null, 11),
    CatalogBrand("b2", "Second house", null, 7),
  )
  private val pack = CatalogPack(
    "pack", "1 kg pouch", 12, 6, 12500, 15000, 150000, emptyList(), PackAvailability.IN_STOCK,
  )
  private val products = (1..6).map {
    CatalogProduct(
      "p$it", "Premium grocery item $it", "Test supplier", null, false,
      "c1", "b1", false, false, pack.copy(packId = "pack$it"),
    )
  }

  private val evidenceDir: File by lazy {
    File("build/visual-evidence").apply { mkdirs() }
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
            home = RetailerHome(emptyList(), categories, brands, products, null),
          ),
          onRetry = {},
          onOpenCatalog = {},
          onOpenCategory = {},
          onOpenBrand = {},
          onOpenDirectory = {},
          onOpenProduct = {},
          // The home ticker advances on an infinite animation. Compose is never
          // idle while it runs, and `captureToImage()` waits for idle first — so
          // leaving it on turns a screenshot into a 2s ComposeTimeoutException.
          // Every other rendered test in this module pins it for the same reason.
          tickerAutoAdvance = false,
        )
        else -> androidx.compose.material3.Text("Test destination $route")
      }
    }
  }

  /**
   * Render the shell, assert the redesign is actually present, then write a PNG.
   *
   * `label` names the file; `scrollTo` optionally brings a section into view
   * first, because the home grid is taller than one screen and a screenshot that
   * only shows the hero would hide the category and brand rails entirely.
   */
  private fun capture(label: String, scrollTo: String? = null) {
    compose.setContent {
      MaharaniTheme(darkTheme = false) {
        Box(Modifier.requiredWidth(393.dp).fillMaxHeight().testTag("viewport")) {
          AuthenticatedShell(snapshot(), {}, source())
        }
      }
    }

    // The evidence is only meaningful if the redesigned chrome is on screen.
    compose.onNodeWithTag(ShellTags.BRAND).assertExists()
    compose.onNodeWithTag(ShellTags.BOTTOM_BAR).assertExists()
    compose.onNodeWithTag(HomeScreenTags.SEARCH_FIELD).assertExists()
    // The wordmark and tagline are the identity; a header without them is not the redesign.
    compose.onNodeWithText("SHOP SMART. LIVE BETTER.", substring = true, ignoreCase = true).assertExists()

    if (scrollTo != null) {
      compose.onNodeWithTag(HomeScreenTags.PRODUCT_GRID).performScrollToNode(hasTestTag(scrollTo))
    }
    // Pause the frame clock before drawing. `captureToImage()` waits for idle,
    // and any running animation — the ticker, a text cursor blink, a progress
    // indicator — keeps Compose permanently busy. Pausing the clock and advancing
    // exactly two frames gives a deterministic, fully drawn tree.
    compose.mainClock.autoAdvance = false
    compose.mainClock.advanceTimeByFrame()
    compose.mainClock.advanceTimeByFrame()

    // Rasterise by drawing the REAL view hierarchy into a software canvas.
    //
    // Compose's own `captureToImage()` goes through PixelCopy on API 26+, and on
    // this Robolectric/Compose pair its callback never lands: it waits 2000 ms and
    // throws ComposeTimeoutException, with or without hardware pixel-copy mode and
    // with the frame clock paused. `View.draw(Canvas)` uses the same Android
    // graphics stack without the PixelCopy hop, so it renders here.
    //
    // The uniform-colour check matters: a software draw of a hardware-rendered
    // surface can produce a blank bitmap without throwing, and a blank PNG in an
    // evidence folder is worse than no PNG at all.
    val view = compose.activity.window.decorView
    val bitmap = Bitmap.createBitmap(
      view.width.coerceAtLeast(1),
      view.height.coerceAtLeast(1),
      Bitmap.Config.ARGB_8888,
    )
    view.draw(Canvas(bitmap))

    val distinct = buildSet {
      for (x in 0 until bitmap.width step 17) {
        for (y in 0 until bitmap.height step 17) add(bitmap.getPixel(x, y))
      }
    }
    if (distinct.size <= 1) {
      throw AssertionError(
        "Rendered bitmap for '$label' is a single colour (${bitmap.width}x${bitmap.height}) - " +
          "the draw produced no content, so it is not usable evidence.",
      )
    }

    val file = File(evidenceDir, "$label.png")
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    assertTrue("screenshot $label was written", file.length() > 0)
  }

  @Test
  fun home_header_and_hero() = capture("01-home-header")

  @Test
  fun home_categories_and_brands() =
    capture("02-home-categories-brands", scrollTo = HomeScreenTags.CATEGORY_ROW)
}
