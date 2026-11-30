package com.maharanitraders.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.datastore.AppPreferences
import com.maharanitraders.core.designsystem.components.ShoppingBagCrownGlyph
import com.maharanitraders.core.designsystem.components.SparkleGlyph
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniPalette

object WelcomeScreenTags {
  const val ROOT = "welcome_root"
  const val GET_STARTED = "welcome_get_started"
  const val LANG_EN = "welcome_lang_en"
  const val LANG_HI = "welcome_lang_hi"
}

/**
 * Welcome / Onboarding screen for Maha Bazar by Maharani.
 *
 * Lets the shopper pick English or हिन्दी and Light / Dark / System theme right
 * on first launch, presents key shopping highlights, and continues to Login or
 * Registration.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun WelcomeScreen(
  onGetStarted: () -> Unit,
  modifier: Modifier = Modifier,
) {
  val text = MaharaniText.current
  val prefs = MaharaniText.uiPreferences

  Column(
    modifier = modifier
      .fillMaxSize()
      .verticalScroll(rememberScrollState())
      .padding(MaharaniDimens.pageGutter)
      .testTag(WelcomeScreenTags.ROOT),
    verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
  ) {
    // Theme 8 Hero Banner
    Surface(
      shape = RoundedCornerShape(MaharaniDimens.radiusHero),
      modifier = Modifier
        .fillMaxWidth()
        .padding(top = MaharaniDimens.spaceMd),
    ) {
      Column(
        modifier = Modifier
          .background(
            Brush.linearGradient(
              colors = listOf(
                MaharaniPalette.BrandMagenta,
                MaharaniPalette.ActionPrimary,
                MaharaniPalette.Violet800,
              ),
            ),
          )
          .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
      ) {
        Row(
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
          Surface(
            shape = RoundedCornerShape(16.dp),
            color = Color.White.copy(alpha = 0.16f),
            modifier = Modifier.size(52.dp),
          ) {
            Box(contentAlignment = Alignment.Center) {
              ShoppingBagCrownGlyph(
                modifier = Modifier.size(30.dp),
                bagTint = MaharaniPalette.FoundationWhite,
                crownTint = MaharaniPalette.Amber300,
              )
            }
          }
          Column {
            Text(
              text = text.welcomeEyebrow,
              style = MaterialTheme.typography.labelMedium,
              color = MaharaniPalette.Amber300,
            )
            Text(
              text = text.appName,
              style = MaterialTheme.typography.titleLarge,
              fontWeight = FontWeight.Bold,
              color = MaharaniPalette.FoundationWhite,
            )
          }
        }

        Text(
          text = text.welcomeTitle,
          style = MaterialTheme.typography.headlineSmall,
          fontWeight = FontWeight.Bold,
          color = MaharaniPalette.FoundationWhite,
        )
        Text(
          text = text.welcomeSubtitle,
          style = MaterialTheme.typography.bodyMedium,
          color = MaharaniPalette.FoundationWhite.copy(alpha = 0.92f),
        )
      }
    }

    // Language & Theme selector card
    Surface(
      shape = RoundedCornerShape(MaharaniDimens.radiusCard),
      color = MaterialTheme.colorScheme.surface,
      shadowElevation = MaharaniDimens.cardElevation,
      modifier = Modifier.fillMaxWidth(),
    ) {
      Column(
        modifier = Modifier.padding(MaharaniDimens.spaceLg),
        verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      ) {
        Text(
          text = text.chooseLanguage,
          style = MaterialTheme.typography.titleSmall,
          color = MaterialTheme.colorScheme.onSurface,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          FilterChip(
            selected = prefs.languageCode != AppPreferences.LANG_HI,
            onClick = { prefs.onLanguageChange(AppPreferences.LANG_EN) },
            label = { Text("English") },
            modifier = Modifier.testTag(WelcomeScreenTags.LANG_EN),
          )
          FilterChip(
            selected = prefs.languageCode == AppPreferences.LANG_HI,
            onClick = { prefs.onLanguageChange(AppPreferences.LANG_HI) },
            label = { Text("हिन्दी") },
            modifier = Modifier.testTag(WelcomeScreenTags.LANG_HI),
          )
        }

        Text(
          text = text.chooseTheme,
          style = MaterialTheme.typography.titleSmall,
          color = MaterialTheme.colorScheme.onSurface,
          modifier = Modifier.padding(top = 4.dp),
        )
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
          FilterChip(
            selected = prefs.themeMode == AppPreferences.THEME_LIGHT,
            onClick = { prefs.onThemeModeChange(AppPreferences.THEME_LIGHT) },
            label = { Text(text.themeLight) },
          )
          FilterChip(
            selected = prefs.themeMode == AppPreferences.THEME_DARK,
            onClick = { prefs.onThemeModeChange(AppPreferences.THEME_DARK) },
            label = { Text(text.themeDark) },
          )
          FilterChip(
            selected = prefs.themeMode == AppPreferences.THEME_SYSTEM,
            onClick = { prefs.onThemeModeChange(AppPreferences.THEME_SYSTEM) },
            label = { Text(text.themeSystem) },
          )
        }
      }
    }

    // Key Shopping Highlights
    HighlightCard(title = text.highlightOneTitle, body = text.highlightOneBody)
    HighlightCard(title = text.highlightTwoTitle, body = text.highlightTwoBody)
    HighlightCard(title = text.highlightThreeTitle, body = text.highlightThreeBody)

    Button(
      onClick = onGetStarted,
      shape = RoundedCornerShape(MaharaniDimens.radiusTile),
      modifier = Modifier
        .fillMaxWidth()
        .heightIn(min = MaharaniDimens.touchTarget)
        .testTag(WelcomeScreenTags.GET_STARTED),
    ) {
      Text(
        text = text.getStarted,
        style = MaterialTheme.typography.titleSmall,
      )
    }

    Text(
      text = text.legalNotice,
      style = MaterialTheme.typography.labelSmall,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.padding(bottom = MaharaniDimens.spaceLg),
    )
  }
}

@Composable
private fun HighlightCard(title: String, body: String) {
  Surface(
    shape = RoundedCornerShape(MaharaniDimens.radiusTile),
    color = MaterialTheme.colorScheme.surface,
    tonalElevation = 1.dp,
    modifier = Modifier.fillMaxWidth(),
  ) {
    Row(
      modifier = Modifier.padding(MaharaniDimens.spaceMd),
      horizontalArrangement = Arrangement.spacedBy(12.dp),
      verticalAlignment = Alignment.Top,
    ) {
      SparkleGlyph(
        modifier = Modifier
          .padding(top = 2.dp)
          .size(18.dp),
        tint = MaterialTheme.colorScheme.primary,
      )
      Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
          text = title,
          style = MaterialTheme.typography.titleSmall,
          color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
          text = body,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}
