package com.maharanitraders.core.designsystem.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniPalette

/**
 * The Maha Bazar chrome: the gradient identity, the wordmark and the premium
 * navigation shell.
 *
 * WHY THESE GRADIENTS ARE HERE AND NOT AT THE CALL SITE
 * The approved palette is a three-stop identity — magenta `#E6008D` into royal
 * purple `#7900B8` into deep purple `#4B126F`. When each screen spells its own
 * `Brush.linearGradient(listOf(...))`, the stops drift: one screen ends on
 * `violet600`, another on `violet800`, and a third hardcodes the hex again. The
 * panel then looks like three different brands. Every stop below is a generated
 * palette token, so the magenta cannot regress to a literal and the web
 * `--color-brand-magenta` variable and this file cannot disagree.
 */
object MahaBazarGradients {
  /**
   * The identity ramp, light stop first. Every approved gradient is a window on it.
   *
   * `BrandMagenta` (#E6008D) is the approved accent and is correct behind a fill
   * or a large logo — but it carries white at only **4.42:1**, just under the
   * 4.5:1 AA floor, and 86%-white at ~3.25:1. So the *decorative* ramp keeps it,
   * and any gradient that sits behind body text starts one step deeper.
   */
  val identity: List<Color> = listOf(
    MaharaniPalette.BrandMagenta,
    MaharaniPalette.Violet600,
    MaharaniPalette.Violet800,
  )

  /**
   * Header wash: magenta at the top-left, deepening toward the bottom-right.
   *
   * Starts at `magenta.600` (#C40078), also an approved Theme 8 value, because
   * the wordmark and tagline are drawn on this surface: white on #C40078 is
   * **5.80:1** and 86%-white is 4.50:1, where #E6008D gives 4.42:1 and 3.25:1.
   * The difference is invisible at a glance and is the whole difference between
   * passing AA and failing it.
   */
  val hero: Brush = Brush.linearGradient(
    listOf(
      MaharaniPalette.Magenta600,
      MaharaniPalette.Violet600,
      MaharaniPalette.Violet800,
    ),
  )

  /** Selected navigation pill: the same ramp, foreshortened so it stays legible behind a glyph. */
  val navSelected: Brush = Brush.linearGradient(
    listOf(MaharaniPalette.BrandMagenta, MaharaniPalette.Violet600),
  )

  /** Quiet gold ribbon for coins and other earned-value chips. */
  val gold: Brush = Brush.horizontalGradient(
    listOf(MaharaniPalette.Amber300, MaharaniPalette.Amber200),
  )
}

/**
 * Test tag for [MahaBazarAppBarSurface]; one name shared by every screen that
 * wears the app bar so a rendered test can find it without knowing the route.
 */
const val APP_BAR_SURFACE_TAG: String = "app_bar_surface"

/**
 * The identity gradient behind an app bar.
 *
 * WHY A SURFACE AND NOT JUST A `containerColor`
 * Material 3's app bar takes a flat `Color`, so the only way to put the brand
 * ramp behind it is to draw the brush in the parent and let the bar itself be
 * transparent. Doing that inline in the navigation shell worked for the bar but
 * left the status-bar strip behind it — and every future bar — unpainted; a
 * screen that forgot the wrapper silently fell back to a flat fill, which is
 * exactly the "old Material screen" the redesign is meant to remove. This is
 * the one place the ramp is applied, so a screen opts in by wrapping and cannot
 * half-opt-in.
 *
 * The container deliberately ALSO paints `windowInsetsPadding`-free: the caller's
 * app bar owns the inset padding, so the gradient runs under the status bar and
 * there is no seam above it.
 */
@Composable
fun MahaBazarAppBarSurface(
  modifier: Modifier = Modifier,
  content: @Composable () -> Unit,
) {
  Box(
    modifier = modifier
      .background(MahaBazarGradients.hero)
      .testTag(APP_BAR_SURFACE_TAG),
  ) {
    content()
  }
}

/**
 * The Maha Bazar wordmark with its tagline.
 *
 * `onDark = true` inverts the type for the gradient header. The name and the
 * tagline come from the shared bilingual string table, so the Hindi locale
 * reads "महा बाज़ार / स्मार्ट खरीदारी। बेहतर ज़िंदगी।" without a second
 * composable. The tagline is set in one line and never wrapped: it is a brand
 * line, and a two-line tagline collides with the search field on a 360dp phone.
 */
@Composable
fun MahaBazarWordmark(
  modifier: Modifier = Modifier,
  onDark: Boolean = true,
  showTagline: Boolean = true,
) {
  val titleColor = if (onDark) MaharaniPalette.FoundationWhite else MaharaniPalette.TextPrimary
  val subColor = if (onDark) {
    MaharaniPalette.FoundationWhite.copy(alpha = 0.86f)
  } else {
    MaharaniPalette.TextSecondary
  }

  Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceXxs)) {
    Text(
      text = MaharaniText.current.shortName.uppercase(),
      style = MaterialTheme.typography.titleMedium,
      fontWeight = FontWeight.ExtraBold,
      color = titleColor,
      maxLines = 1,
      softWrap = false,
      overflow = TextOverflow.Ellipsis,
    )
    if (showTagline) {
      Text(
        text = MaharaniText.current.tagline,
        style = MaterialTheme.typography.labelSmall,
        color = subColor,
        maxLines = 1,
        softWrap = false,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

/**
 * A small round avatar-or-mark button for the gradient header.
 *
 * Kept as a slot rather than a painted glyph so the caller decides the icon and
 * the semantics; this only owns the 40dp translucent disc that makes a white
 * glyph read against magenta.
 */
@Composable
fun HeaderIconButton(
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  testTag: String? = null,
  content: @Composable () -> Unit,
) {
  Box(
    modifier = modifier
      .size(40.dp)
      .clip(CircleShape)
      .background(MaharaniPalette.FoundationWhite.copy(alpha = 0.18f))
      .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
      .selectable(selected = false, onClick = onClick, role = Role.Button),
    contentAlignment = Alignment.Center,
  ) {
    content()
  }
}

/**
 * The premium bottom bar.
 *
 * Deliberately NOT `NavigationBar`: M3's bar draws a flat container with a
 * tonal indicator, which is the one surface that made the redesigned screens
 * still read as a stock Material app. This lifts the bar on a rounded, softly
 * shadowed surface and marks the selected tab with the identity gradient.
 *
 * It keeps the semantics M3's bar provided, because the shell's rendered tests
 * rely on them: the container carries `selectableGroup`, and each item is a
 * `Role.Tab` selectable whose selected state is what `assertIsSelected()` reads.
 */
@Composable
fun MahaBazarBottomBar(
  modifier: Modifier = Modifier,
  testTag: String? = null,
  /**
   * `RowScope` on purpose: five tabs at 360dp only fit if each one takes an
   * equal share of the row. A fixed-width tab made the longest label ("Orders")
   * push its neighbours and the bar overflowed the viewport at 360dp.
   */
  content: @Composable RowScope.() -> Unit,
) {
  Surface(
    modifier = modifier
      .fillMaxWidth()
      .shadow(elevation = 16.dp, clip = false)
      .then(if (testTag != null) Modifier.testTag(testTag) else Modifier),
    color = MaterialTheme.colorScheme.surface,
    shape = RoundedCornerShape(topStart = MaharaniDimens.radiusHero, topEnd = MaharaniDimens.radiusHero),
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Bottom))
        .padding(horizontal = MaharaniDimens.spaceSm, vertical = MaharaniDimens.spaceXs)
        .height(MaharaniDimens.bottomBarHeight)
        .selectableGroup(),
      horizontalArrangement = Arrangement.SpaceEvenly,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      content()
    }
  }
}

/** One tab of [MahaBazarBottomBar]: a gradient pill when selected, a quiet glyph when not. */
@Composable
fun MahaBazarBottomBarItem(
  selected: Boolean,
  onClick: () -> Unit,
  label: String,
  modifier: Modifier = Modifier,
  testTag: String? = null,
  icon: @Composable () -> Unit,
) {
  val shape = RoundedCornerShape(MaharaniDimens.radiusCard)
  Column(
    modifier = modifier
      .height(MaharaniDimens.touchTarget)
      .clip(shape)
      .then(if (selected) Modifier.background(MahaBazarGradients.navSelected) else Modifier)
      .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
      .selectable(selected = selected, onClick = onClick, role = Role.Tab)
      .padding(horizontal = MaharaniDimens.spaceMd, vertical = MaharaniDimens.spaceXs),
    horizontalAlignment = Alignment.CenterHorizontally,
    verticalArrangement = Arrangement.Center,
  ) {
    Box(contentAlignment = Alignment.Center) { icon() }
    Text(
      text = label,
      style = MaterialTheme.typography.labelSmall,
      color = if (selected) {
        MaharaniPalette.FoundationWhite
      } else {
        MaterialTheme.colorScheme.onSurfaceVariant
      },
      maxLines = 1,
      textAlign = TextAlign.Center,
    )
  }
}
