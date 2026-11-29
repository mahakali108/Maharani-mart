package com.maharanitraders.app.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.components.APP_BAR_SURFACE_TAG
import com.maharanitraders.core.designsystem.components.MahaBazarAppBarSurface
import com.maharanitraders.core.designsystem.theme.MaharaniPalette
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import java.io.File
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * What the app bar behind every screen actually looks like.
 *
 * WHY A PIXEL TEST AND NOT JUST "IT COMPILES"
 * The redesign's whole complaint about the old screens was that they were
 * Material defaults sitting next to branded ones: a flat `primary` fill on the
 * cart, a gradient on the home header. A `containerColor` assertion in source
 * cannot tell the two apart from the outside — it says what was asked for, not
 * what was drawn. So this renders the bar and reads the pixels: a ramp must run
 * left to right, and white must stay legible everywhere on it.
 *
 * The contrast floor is 4.5:1 (WCAG AA for normal text) because the bar carries
 * screen titles and icons at 22dp, not display type.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [35], qualifiers = "w393dp-h852dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AppBarChromeRenderTest {
  @get:Rule val compose = createAndroidComposeRule<ComponentActivity>()

  /** WCAG relative luminance of an opaque pixel. */
  private fun luminance(color: Int): Double {
    fun channel(value: Int): Double {
      val c = value / 255.0
      return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
    }
    val r = channel((color shr 16) and 0xFF)
    val g = channel((color shr 8) and 0xFF)
    val b = channel(color and 0xFF)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  /** Contrast of white on [color], the worst case for the bar's content. */
  private fun whiteContrast(color: Int): Double = 1.05 / (luminance(color) + 0.05)

  private fun draw(): Bitmap {
    compose.mainClock.autoAdvance = false
    compose.mainClock.advanceTimeByFrame()
    compose.mainClock.advanceTimeByFrame()
    val view = compose.activity.window.decorView
    val bitmap = Bitmap.createBitmap(
      max(view.width, 1),
      max(view.height, 1),
      Bitmap.Config.ARGB_8888,
    )
    view.draw(Canvas(bitmap))
    return bitmap
  }

  @Test
  fun `the app bar paints the identity ramp and keeps white legible`() {
    compose.setContent {
      MaharaniTheme {
        MahaBazarAppBarSurface(modifier = Modifier.fillMaxWidth()) {
          Box(modifier = Modifier.fillMaxWidth().height(56.dp)) {
            Text("Cart", color = MaharaniPalette.FoundationWhite)
          }
        }
      }
    }

    compose.onNodeWithTag(APP_BAR_SURFACE_TAG, useUnmergedTree = true).assertExists()
    compose.onNodeWithText("Cart").assertIsDisplayed()

    val bitmap = draw()
    // 56dp at xhdpi is 112px; sample just inside the bottom edge, below the
    // title's cap height, so no glyph pixel is mistaken for the background.
    val y = min(bitmap.height - 1, 108)
    val samples = mutableListOf<Int>()
    var x = 2
    while (x < bitmap.width - 2) {
      samples += bitmap.getPixel(x, y)
      x += 8
    }
    assertThat(samples.size).isAtLeast(8)

    // A ramp, not a fill: the two ends of the bar must differ visibly.
    val left = samples.first()
    val right = samples.last()
    val distance = kotlin.math.abs(Color(left).red - Color(right).red) +
      kotlin.math.abs(Color(left).green - Color(right).green) +
      kotlin.math.abs(Color(left).blue - Color(right).blue)
    assertThat(distance.toDouble()).isGreaterThan(0.2)

    // And white must survive at every point on that ramp.
    samples.forEach { pixel ->
      assertThat(whiteContrast(pixel)).isAtLeast(4.5)
    }

    val dir = File("build/visual-evidence").apply { mkdirs() }
    File(dir, "13-app-bar-gradient.png").outputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
    }
  }

  @Test
  fun `the ramp runs magenta to deep purple, not the other way round`() {
    compose.setContent {
      MaharaniTheme {
        MahaBazarAppBarSurface(modifier = Modifier.fillMaxWidth()) {
          Box(modifier = Modifier.fillMaxWidth().height(56.dp))
        }
      }
    }

    val bitmap = draw()
    val y = min(bitmap.height - 1, 108)
    // Magenta has more red than blue; deep purple has more blue than red. The
    // gradient must begin on the magenta end, which is the approved identity.
    val start = bitmap.getPixel(4, y)
    val end = bitmap.getPixel(bitmap.width - 5, y)
    assertThat(Color(start).red).isGreaterThan(Color(start).blue)
    assertThat(Color(end).blue).isGreaterThan(Color(end).red)
  }
}
