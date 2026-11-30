package com.maharanitraders.core.designsystem.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.theme.MaharaniPalette
import com.maharanitraders.core.designsystem.labels.label
import com.maharanitraders.core.designsystem.theme.MaharaniDimens
import com.maharanitraders.core.designsystem.theme.MaharaniThemeTokens
import com.maharanitraders.core.model.PackAvailability

/** Test tag shared by every stock badge, for Compose UI tests. */
const val STOCK_BADGE_TAG = "stock_badge"

/**
 * The two-state stock badge, with a status dot so the state is visible before
 * it is read.
 *
 * The server's vocabulary has exactly three customer-facing values (in stock,
 * out of stock, and "we could not confirm"), and [PackAvailability.UNKNOWN] is
 * deliberately NOT styled as in stock: an unconfirmed pack gets the warning
 * tone and the honest words.
 */
@Composable
fun StockBadge(
  availability: PackAvailability,
  modifier: Modifier = Modifier,
  compact: Boolean = false,
) {
  val tokens = MaharaniThemeTokens.colors
  val container: androidx.compose.ui.graphics.Color
  val content: androidx.compose.ui.graphics.Color
  when (availability) {
    PackAvailability.IN_STOCK -> {
      container = tokens.inStockSurface
      content = tokens.inStock
    }
    PackAvailability.OUT_OF_STOCK -> {
      container = tokens.outOfStockSurface
      content = tokens.outOfStock
    }
    PackAvailability.UNKNOWN -> {
      container = tokens.warningSurface
      content = tokens.warning
    }
  }

  Surface(
    color = container,
    contentColor = content,
    shape = RoundedCornerShape(percent = 50),
    modifier = modifier
      .testTag(STOCK_BADGE_TAG)
      .semantics { contentDescription = availability.label() },
  ) {
    Row(
      modifier = Modifier.padding(
        horizontal = if (compact) 8.dp else 10.dp,
        vertical = if (compact) 3.dp else 5.dp,
      ),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
      Box(
        modifier = Modifier
          .size(if (compact) 6.dp else 8.dp)
          .clip(CircleShape)
          .background(content),
      )
      Text(
        text = availability.label(),
        style = if (compact) {
          MaterialTheme.typography.labelSmall
        } else {
          MaterialTheme.typography.labelMedium
        },
        maxLines = 1,
      )
    }
  }
}

/** Neutral wholesale-fact chip: pack size, MOQ, units per case. */
@Composable
fun FactChip(
  text: String,
  modifier: Modifier = Modifier,
  accent: Boolean = false,
) {
  val tokens = MaharaniThemeTokens.colors
  Surface(
    color = if (accent) tokens.peachSurface else MaterialTheme.colorScheme.surfaceVariant,
    contentColor = if (accent) tokens.onPeachSurface else MaterialTheme.colorScheme.onSurfaceVariant,
    shape = RoundedCornerShape(MaharaniDimens.radiusChip),
    modifier = modifier,
  ) {
    Text(
      text = text,
      style = MaterialTheme.typography.labelMedium,
      // A pack fact is what a shopkeeper buys by, so it wraps to a second line
      // instead of ellipsising: "1 kg pou…" told them nothing, and the rendered
      // card at 158dp produced exactly that.
      maxLines = 2,
      softWrap = true,
      modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
    )
  }
}

/**
 * The discount badge: "20% OFF" in the approved gold, on the surface's own ink.
 *
 * Gold is used here and nowhere else in the price block so a saving reads as an
 * accent rather than as a second body colour. The text is the caller's — this
 * component never computes a percentage, because a badge that invented one would
 * be a money claim dressed as decoration.
 */
@Composable
fun DiscountTag(
  text: String,
  modifier: Modifier = Modifier,
) {
  val tokens = MaharaniThemeTokens.colors
  Surface(
    color = tokens.accentGold,
    // The approved Dark ink (#160D20) on the approved Gold (#FFD84D): 13.65:1,
    // so the badge is legible at the small size it is printed at.
    contentColor = MaharaniPalette.Violet950,
    shape = RoundedCornerShape(MaharaniDimens.radiusChip),
    modifier = modifier,
  ) {
    Text(
      text = text,
      style = MaterialTheme.typography.labelSmall,
      fontWeight = FontWeight.Bold,
      maxLines = 1,
      modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
    )
  }
}
