package com.maharanitraders.app.ui

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.components.ShoppingBagCrownGlyph
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import com.maharanitraders.core.designsystem.theme.MaharaniPalette

/** Test tag for the restore-in-progress surface. */
const val BRAND_SPLASH_TAG = "brand_splash"

/**
 * Animated Theme 8 Pink + Purple continuation of the system splash: displays
 * the official Shopping Bag + Gold Crown mark, `Maha Bazar by Maharani`, and
 * `Shop Smart. Live Better.` while stored credentials are verified with the
 * server. Shows zero account data until the server confirms the session.
 */
@Composable
fun BrandSplash() {
  val text = MaharaniText.current
  val pulse = rememberInfiniteTransition(label = "splash_pulse")
  val badgeScale by pulse.animateFloat(
    initialValue = 0.97f,
    targetValue = 1.04f,
    animationSpec = infiniteRepeatable(
      animation = tween(durationMillis = 1200),
      repeatMode = RepeatMode.Reverse,
    ),
    label = "badge_scale",
  )

  Box(
    modifier = Modifier
      .fillMaxSize()
      .background(
        Brush.verticalGradient(
          colors = listOf(
            MaharaniPalette.BrandMagenta,
            MaharaniPalette.ActionPrimary,
            MaharaniPalette.Violet800,
          ),
        ),
      )
      .testTag(BRAND_SPLASH_TAG),
  ) {
    Column(
      modifier = Modifier
        .fillMaxSize()
        .padding(32.dp),
      verticalArrangement = Arrangement.Center,
      horizontalAlignment = Alignment.CenterHorizontally,
    ) {
      Surface(
        modifier = Modifier
          .size(84.dp)
          .scale(badgeScale),
        shape = RoundedCornerShape(24.dp),
        color = Color.White.copy(alpha = 0.16f),
      ) {
        Box(contentAlignment = Alignment.Center) {
          ShoppingBagCrownGlyph(
            modifier = Modifier.size(48.dp),
            bagTint = MaharaniPalette.FoundationWhite,
            crownTint = MaharaniPalette.Amber300,
          )
        }
      }

      Text(
        text = text.appName,
        style = MaterialTheme.typography.headlineMedium,
        fontWeight = FontWeight.Bold,
        color = MaharaniPalette.FoundationWhite,
        textAlign = TextAlign.Center,
        modifier = Modifier.padding(top = 20.dp),
      )
      Text(
        text = text.tagline,
        style = MaterialTheme.typography.titleSmall,
        color = MaharaniPalette.Amber300,
        textAlign = TextAlign.Center,
        modifier = Modifier.padding(top = 6.dp),
      )
      CircularProgressIndicator(
        modifier = Modifier
          .padding(top = 32.dp)
          .size(28.dp),
        color = MaharaniPalette.FoundationWhite,
      )
      Text(
        text = text.splashLoading,
        style = MaterialTheme.typography.bodySmall,
        color = MaharaniPalette.FoundationWhite.copy(alpha = 0.90f),
        textAlign = TextAlign.Center,
        modifier = Modifier.padding(top = 12.dp),
      )
    }
  }
}
