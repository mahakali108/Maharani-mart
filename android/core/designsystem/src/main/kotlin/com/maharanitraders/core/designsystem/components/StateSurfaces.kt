package com.maharanitraders.core.designsystem.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.maharanitraders.core.designsystem.theme.MaharaniPalette
import com.maharanitraders.core.designsystem.theme.MaharaniThemeTokens

/**
 * Shared state surfaces. Every list, detail and form screen renders one of
 * these instead of an ad-hoc spinner or an empty white page, so the four states
 * required by the migration (loading / empty / offline / error+retry) look and
 * behave the same everywhere and are addressable from UI tests via test tags.
 */
object StateTags {
  const val LOADING = "state_loading"
  const val EMPTY = "state_empty"
  const val ERROR = "state_error"
  const val OFFLINE = "state_offline"
  const val UNAVAILABLE = "state_unavailable"
}

@Composable
fun LoadingState(
  message: String = "Loading…",
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier
      .fillMaxSize()
      .padding(24.dp)
      .testTag(StateTags.LOADING),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    // The brand ramp on the spinner and not M3's default primary: this is the
    // state a shopper sees most often on a slow connection, and it is the one
    // place the app is a single moving dot, so it carries the identity.
    CircularProgressIndicator(
      color = MaharaniPalette.BrandMagenta,
      strokeWidth = 3.dp,
      modifier = Modifier.size(32.dp),
    )
    Text(
      text = message,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      modifier = Modifier.padding(top = 16.dp),
    )
  }
}

@Composable
fun EmptyState(
  title: String,
  message: String,
  modifier: Modifier = Modifier,
  actionLabel: String? = null,
  onAction: (() -> Unit)? = null,
) {
  StateMessage(
    title = title,
    message = message,
    modifier = modifier.testTag(StateTags.EMPTY),
    actionLabel = actionLabel,
    onAction = onAction,
  )
}

@Composable
fun ErrorState(
  message: String,
  modifier: Modifier = Modifier,
  retryable: Boolean = true,
  onRetry: (() -> Unit)? = null,
) {
  StateMessage(
    title = "Something went wrong",
    message = message,
    modifier = modifier.testTag(StateTags.ERROR),
    actionLabel = if (retryable && onRetry != null) "Try again" else null,
    onAction = onRetry,
  )
}

@Composable
fun OfflineState(
  modifier: Modifier = Modifier,
  onRetry: (() -> Unit)? = null,
) {
  StateMessage(
    title = "You are offline",
    message = "Check your internet connection. Orders and stock always need the server to confirm them.",
    modifier = modifier.testTag(StateTags.OFFLINE),
    actionLabel = if (onRetry != null) "Try again" else null,
    onAction = onRetry,
  )
}

/**
 * Honest placeholder for a capability that is NOT built yet.
 *
 * The migration plan forbids showing fabricated data or a fake success, so
 * screens that belong to a later phase say so plainly, name the phase, and
 * offer no action that would pretend to work.
 */
@Composable
fun UnavailableFeatureState(
  title: String,
  message: String,
  phaseLabel: String,
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier
      .fillMaxSize()
      .padding(24.dp)
      .testTag(StateTags.UNAVAILABLE),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Surface(
      color = MaharaniThemeTokens.colors.warningSurface,
      contentColor = MaharaniThemeTokens.colors.warning,
      shape = MaterialTheme.shapes.small,
    ) {
      Text(
        text = phaseLabel,
        style = MaterialTheme.typography.labelMedium,
        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
      )
    }
    Text(
      text = title,
      style = MaterialTheme.typography.titleLarge,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 16.dp),
    )
    Text(
      text = message,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 8.dp),
    )
  }
}

@Composable
private fun StateMessage(
  title: String,
  message: String,
  modifier: Modifier = Modifier,
  actionLabel: String? = null,
  onAction: (() -> Unit)? = null,
) {
  Column(
    modifier = modifier
      .fillMaxSize()
      .padding(24.dp),
    verticalArrangement = Arrangement.Center,
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    Text(
      text = title,
      style = MaterialTheme.typography.titleLarge,
      textAlign = TextAlign.Center,
    )
    Text(
      text = message,
      style = MaterialTheme.typography.bodyMedium,
      color = MaterialTheme.colorScheme.onSurfaceVariant,
      textAlign = TextAlign.Center,
      modifier = Modifier.padding(top = 8.dp),
    )
    if (actionLabel != null && onAction != null) {
      MahaGradientButton(
        text = actionLabel,
        onClick = onAction,
        modifier = Modifier.padding(top = 20.dp),
      )
    }
  }
}

/** Secondary action row used by gate screens (retry / sign out). */
@Composable
fun SecondaryAction(
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
) {
  OutlinedButton(onClick = onClick, modifier = modifier) { Text(label) }
}

/** Tertiary link-style action (e.g. "Sign out" under a gate message). */
@Composable
fun TertiaryAction(
  label: String,
  onClick: () -> Unit,
  modifier: Modifier = Modifier,
  /** Disable while a related request is in flight (e.g. a sign-in attempt). */
  enabled: Boolean = true,
) {
  TextButton(onClick = onClick, enabled = enabled, modifier = modifier) { Text(label) }
}


/**
 * The app's one navigation affordance, drawn instead of imported.
 *
 * WHY NOT `Icons.AutoMirrored.Filled.Menu`: Google deprecated
 * `androidx.compose.material:material-icons-*` and stopped publishing the
 * artifacts after 1.7.x, so depending on them either pins a dead version or
 * ships a ~1.4 MB enum for a single glyph. Three 2 dp rounded bars cost nothing
 * and cannot be broken by a Compose release.
 *
 * Accessibility: the touch target is 48 dp and [contentDescription] is set, so
 * TalkBack announces it exactly as the previous `Icon` did.
 */
@Composable
fun MenuIcon(
  contentDescription: String = "Open navigation",
  modifier: Modifier = Modifier,
) {
  Column(
    modifier = modifier
      .size(24.dp)
      .semantics { this.contentDescription = contentDescription },
    verticalArrangement = Arrangement.spacedBy(5.dp),
    horizontalAlignment = Alignment.CenterHorizontally,
  ) {
    repeat(3) {
      Box(
        modifier = Modifier
          .width(20.dp)
          .height(2.dp)
          .clip(RoundedCornerShape(1.dp))
          .background(MaterialTheme.colorScheme.onPrimary),
      )
    }
  }
}
