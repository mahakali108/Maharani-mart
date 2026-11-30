package com.maharanitraders.core.designsystem.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniPalette

/**
 * The form and card surfaces every remaining screen shares.
 *
 * WHY THESE EXIST
 * The header, the app bar and the product card had been brought onto the identity,
 * but the screens *between* them were still assembled from stock Material pieces:
 * `OutlinedTextField` with its hairline box, `Button` with its flat `primary` fill,
 * `FilterChip` with its tonal container. Those are the shapes that read as "an app
 * someone built", next to a header that reads as a brand. Rather than restyle each
 * screen — which is how six slightly different field styles appear — the three
 * pieces are defined once here and the screens compose them.
 *
 * Nothing here owns a colour literal: every value is a generated palette token or
 * a Material role that is itself token-backed (see `Theme.kt`).
 */
object PremiumTags {
  /** The gradient hero at the top of an auth screen. */
  const val AUTH_HERO = "auth_hero"

  /** The floating card that carries an auth form. */
  const val AUTH_CARD = "auth_card"

  /** Any `MahaCard`. */
  const val CARD = "maha_card"

  /** A `MahaGradientButton`. */
  const val GRADIENT_CTA = "maha_gradient_cta"
}

/**
 * A rounded, hairline-bordered card on the quiet surface — a neutral container for
 * arbitrary content.
 *
 * NOT A DUPLICATE OF [InfoCard]. `InfoCard` states one accented fact (a note, a
 * saving, a low-stock warning) and owns its title, message and glyph slots; this is
 * the empty card a screen groups its own rows into, with no accent and no opinion
 * about what goes inside. Reusing InfoCard for that would force every grouping into
 * an accent tone and give each one a fake headline.
 *
 * The border is not decoration: on the ivory background a `surfaceContainerLow`
 * card is only ~2 % lighter, so without a 1dp `outlineVariant` edge the grouping
 * disappears on a dim screen and the layout reads as one long paragraph.
 */
@Composable
fun MahaCard(
  modifier: Modifier = Modifier,
  testTag: String? = null,
  contentPadding: PaddingValues = PaddingValues(MaharaniDimens.spaceLg),
  content: @Composable ColumnScope.() -> Unit,
) {
  Surface(
    modifier = (if (testTag != null) modifier.testTag(testTag) else modifier).fillMaxWidth(),
    shape = RoundedCornerShape(MaharaniDimens.radiusHero),
    color = MaterialTheme.colorScheme.surfaceContainerLow,
    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    content = {
      Column(
        modifier = Modifier.padding(contentPadding),
        verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
        content = content,
      )
    },
  )
}

/**
 * The one primary call to action.
 *
 * A gradient fill rather than a flat `primary` container: the palette's identity
 * is a ramp, and a solid magenta button next to a ramped header looks like a
 * different product. White on every stop of [MahaBazarGradients.hero] clears
 * 4.5:1 (see `AppBarChromeRenderTest`), so the label is safe at 16sp.
 *
 * [loading] keeps the label in place and only dims it: a button that swaps its
 * text for a spinner reflows the screen under the finger that just tapped.
 */
@Composable
fun MahaGradientButton(
  text: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  loading: Boolean = false,
  testTag: String? = null,
) {
  val active = enabled && !loading
  Box(
    modifier = modifier
      .fillMaxWidth()
      .heightIn(min = 52.dp)
      .clip(RoundedCornerShape(MaharaniDimens.radiusCard))
      .background(
        if (active) {
          MahaBazarGradients.hero
        } else {
          // A quiet grey pill rather than the outline tint: the disabled label
          // still has to be legible (the cart's rendered capture showed it almost
          // vanishing into its own background).
          Brush.linearGradient(
            listOf(
              MaterialTheme.colorScheme.surfaceContainerHighest,
              MaterialTheme.colorScheme.surfaceContainerHighest,
            ),
          )
        },
      )
      .then(if (testTag != null) Modifier.testTag(testTag) else Modifier)
      .clickable(enabled = active, role = Role.Button, onClick = onClick)
      .padding(horizontal = MaharaniDimens.spaceXl, vertical = MaharaniDimens.spaceMd),
    contentAlignment = Alignment.Center,
  ) {
    Row(
      horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceSm),
      verticalAlignment = Alignment.CenterVertically,
    ) {
      if (loading) {
        CircularProgressIndicator(
          modifier = Modifier.size(18.dp),
          strokeWidth = 2.dp,
          color = if (active) {
            MaharaniPalette.FoundationWhite
          } else {
            MaterialTheme.colorScheme.onSurfaceVariant
          },
        )
      }
      Text(
        text = text,
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold,
        color = if (active) {
          MaharaniPalette.FoundationWhite
        } else {
          MaterialTheme.colorScheme.onSurfaceVariant
        },
        textAlign = TextAlign.Center,
        maxLines = 1,
      )
    }
  }
}

/**
 * A two-option switch drawn as one pill instead of two loose chips.
 *
 * A chip row reads as a filter — something that narrows a list — which is not what
 * "Password / Email OTP" means. One pill with a travelling highlight says "these
 * are the same question, answered one way or the other", and it cannot wrap onto
 * two lines at 360dp because it is a single row of equal-width halves.
 */
@Composable
fun MahaSegmentedToggle(
  options: List<String>,
  selectedIndex: Int,
  onSelect: (Int) -> Unit,
  modifier: Modifier = Modifier,
  enabled: Boolean = true,
  testTagFor: (Int) -> String? = { null },
) {
  Surface(
    modifier = modifier.fillMaxWidth(),
    shape = RoundedCornerShape(MaharaniDimens.radiusPill),
    color = MaterialTheme.colorScheme.surfaceContainerHigh,
  ) {
    Row(modifier = Modifier.padding(4.dp)) {
      options.forEachIndexed { index, label ->
        val selected = index == selectedIndex
        val tag = testTagFor(index)
        Box(
          modifier = Modifier
            .weight(1f)
            .clip(RoundedCornerShape(MaharaniDimens.radiusPill))
            .then(if (selected) Modifier.background(MahaBazarGradients.navSelected) else Modifier)
            .then(if (tag != null) Modifier.testTag(tag) else Modifier)
            .clickable(enabled = enabled, role = Role.Tab, onClick = { onSelect(index) })
            .heightIn(min = MaharaniDimens.touchTarget)
            .padding(horizontal = MaharaniDimens.spaceMd, vertical = MaharaniDimens.spaceSm),
          contentAlignment = Alignment.Center,
        ) {
          Text(
            text = label,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
            color = if (selected) {
              MaharaniPalette.FoundationWhite
            } else {
              MaterialTheme.colorScheme.onSurfaceVariant
            },
            maxLines = 1,
          )
        }
      }
    }
  }
}

/**
 * The frame the sign-in, registration and recovery screens share.
 *
 * A gradient hero — the mark, the wordmark, the tagline and the screen's own title
 * — with the form floating beneath it on the page surface. This is the same
 * arrangement as the home header, which is the point: moving from the header into
 * sign-in should not feel like leaving the brand.
 *
 * The content is scrollable as a whole, so a 360dp phone with the keyboard open can
 * still reach the submit button, and the hero scrolls away with it instead of
 * eating a third of a short screen.
 */
@Composable
fun MahaAuthScaffold(
  title: String,
  modifier: Modifier = Modifier,
  subtitle: String? = null,
  onBack: (() -> Unit)? = null,
  /** Kept so a screen's existing title test tag survives the move into the scaffold. */
  titleTestTag: String? = null,
  content: @Composable ColumnScope.() -> Unit,
) {
  Column(
    modifier = modifier
      .fillMaxWidth()
      .verticalScroll(rememberScrollState()),
  ) {
    Column(
      modifier = Modifier
        .fillMaxWidth()
        .background(MahaBazarGradients.hero)
        .testTag(PremiumTags.AUTH_HERO)
        .padding(horizontal = MaharaniDimens.spaceXl)
        .padding(top = MaharaniDimens.spaceXl, bottom = MaharaniDimens.spaceXxl),
      verticalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
    ) {
      if (onBack != null) {
        Text(
          text = "← Back",
          style = MaterialTheme.typography.labelLarge,
          color = MaharaniPalette.FoundationWhite,
          modifier = Modifier
            .clip(RoundedCornerShape(MaharaniDimens.radiusChip))
            .clickable(role = Role.Button, onClick = onBack)
            .padding(vertical = MaharaniDimens.spaceXs, horizontal = MaharaniDimens.spaceSm),
        )
      }
      Row(
        horizontalArrangement = Arrangement.spacedBy(MaharaniDimens.spaceMd),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Box(
          modifier = Modifier
            .size(44.dp)
            .clip(RoundedCornerShape(MaharaniDimens.radiusTile))
            .background(MaharaniPalette.FoundationWhite.copy(alpha = 0.18f)),
          contentAlignment = Alignment.Center,
        ) {
          ShoppingBagCrownGlyph(
            modifier = Modifier.size(26.dp),
            bagTint = MaharaniPalette.FoundationWhite,
            crownTint = MaharaniPalette.Amber300,
          )
        }
        MahaBazarWordmark(modifier = Modifier.weight(1f), onDark = true)
      }
      Text(
        text = title,
        style = MaterialTheme.typography.headlineSmall,
        fontWeight = FontWeight.Bold,
        color = MaharaniPalette.FoundationWhite,
        maxLines = 2,
        modifier = if (titleTestTag != null) Modifier.testTag(titleTestTag) else Modifier,
      )
      subtitle?.let {
        Text(
          text = it,
          style = MaterialTheme.typography.bodyMedium,
          color = MaharaniPalette.FoundationWhite.copy(alpha = 0.92f),
        )
      }
    }

    MahaCard(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = MaharaniDimens.pageGutter)
        .padding(top = MaharaniDimens.spaceLg, bottom = MaharaniDimens.spaceXl),
      testTag = PremiumTags.AUTH_CARD,
      contentPadding = PaddingValues(
        horizontal = MaharaniDimens.spaceLg,
        vertical = MaharaniDimens.spaceLg,
      ),
    ) {
      content()
    }
  }
}

/**
 * The field shape the forms share.
 *
 * Soft-filled with a rounded outline that only appears on focus: the stock
 * `OutlinedTextField` draws a hard 1dp box in every state, which at four fields a
 * screen becomes a spreadsheet. Callers pass this to `colors =`; the tag under test
 * and the accessibility label are unchanged.
 */
@Composable
fun mahaFieldColors() = OutlinedTextFieldDefaults.colors(
  focusedBorderColor = MaharaniPalette.BrandMagenta,
  unfocusedBorderColor = MaterialTheme.colorScheme.outlineVariant,
  focusedContainerColor = MaterialTheme.colorScheme.surface,
  unfocusedContainerColor = MaterialTheme.colorScheme.surface,
  errorContainerColor = MaterialTheme.colorScheme.errorContainer,
  focusedLabelColor = MaharaniPalette.BrandMagenta,
  cursorColor = MaharaniPalette.BrandMagenta,
)

/** The field shape itself, so `shape =` and `colors =` cannot drift apart. */
@Composable
fun mahaFieldShape() = RoundedCornerShape(MaharaniDimens.radiusCard)

/** A single quiet mark used where a Material divider used to be. */
@Composable
fun MahaDot(modifier: Modifier = Modifier) {
  Box(
    modifier = modifier
      .size(6.dp)
      .clip(CircleShape)
      .background(MaterialTheme.colorScheme.outlineVariant),
  )
}
