package com.maharanitraders.app.ui.update

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.maharanitraders.app.update.AppUpdatePolicy
import com.maharanitraders.app.update.AppUpdateState
import com.maharanitraders.app.update.UpdateReason
import com.maharanitraders.core.designsystem.components.MahaBazarGradients
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import java.util.Locale
import kotlin.math.roundToInt

private data class Copy(
  val badgeOptional: String,
  val badgeMandatory: String,
  val title: String,
  val current: String,
  val available: String,
  val whatsNew: String,
  val size: String,
  val updateNow: String,
  val later: String,
  val downloading: String,
  val verifying: String,
  val installTitle: String,
  val installBody: String,
  val installNow: String,
  val permissionTitle: String,
  val permissionBody: String,
  val openSettings: String,
  val retry: String,
  val continueCurrent: String,
  val failedTitle: String,
  val failureWarning: String,
  val mandatoryNote: String,
)

private val EnglishCopy = Copy(
  badgeOptional = "Update available",
  badgeMandatory = "Update required",
  title = "A newer Maha Bazar is ready",
  current = "Installed version",
  available = "New version",
  whatsNew = "What's new",
  size = "Download size",
  updateNow = "Update Now",
  later = "Later",
  downloading = "Downloading securely…",
  verifying = "Verifying the APK…",
  installTitle = "Ready to install",
  installBody = "Android will now ask you to confirm the update. Tap Install on the system screen. The app updates over your existing install — your account, cart and orders are preserved.",
  installNow = "Install update",
  permissionTitle = "Allow installs from this app",
  permissionBody = "To install the verified update, Android needs your permission. Tap Open Settings, allow \"Install unknown apps\" for Maha Bazar, then return here and tap Install update. Maha Bazar never installs anything without your confirmation.",
  openSettings = "Open Settings",
  retry = "Try again",
  continueCurrent = "Continue with installed version",
  failedTitle = "Update could not continue",
  failureWarning = "The update could not be installed safely. You can keep using the installed version for now; no app data was changed.",
  mandatoryNote = "This update is required to keep using Maha Bazar. Please update to continue.",
)

private val HindiCopy = Copy(
  badgeOptional = "अपडेट उपलब्ध",
  badgeMandatory = "अपडेट आवश्यक",
  title = "महा बाज़ार का नया संस्करण तैयार है",
  current = "इंस्टॉल किया संस्करण",
  available = "नया संस्करण",
  whatsNew = "नया क्या है",
  size = "डाउनलोड आकार",
  updateNow = "अभी अपडेट करें",
  later = "बाद में",
  downloading = "सुरक्षित डाउनलोड हो रहा है…",
  verifying = "APK की जाँच हो रही है…",
  installTitle = "इंस्टॉल करने के लिए तैयार",
  installBody = "Android अब आपसे अपडेट की पुष्टि करेगा। सिस्टम स्क्रीन पर Install दबाएँ। अपडेट मौजूदा ऐप के ऊपर होगा — आपका खाता, कार्ट और ऑर्डर सुरक्षित रहेंगे।",
  installNow = "अपडेट इंस्टॉल करें",
  permissionTitle = "इस ऐप से इंस्टॉल की अनुमति दें",
  permissionBody = "सत्यापित अपडेट इंस्टॉल करने के लिए Android को आपकी अनुमति चाहिए। Open Settings दबाकर Maha Bazar के लिए \"Install unknown apps\" अनुमति दें, फिर यहाँ लौटकर Install update दबाएँ। आपकी पुष्टि के बिना Maha Bazar कुछ भी इंस्टॉल नहीं करता।",
  openSettings = "सेटिंग्स खोलें",
  retry = "फिर कोशिश करें",
  continueCurrent = "इंस्टॉल किए संस्करण का उपयोग जारी रखें",
  failedTitle = "अपडेट जारी नहीं रह सका",
  failureWarning = "अपडेट सुरक्षित रूप से इंस्टॉल नहीं हो सका। आप अभी इंस्टॉल किए संस्करण का उपयोग जारी रख सकते हैं; ऐप डेटा नहीं बदला गया।",
  mandatoryNote = "Maha Bazar का उपयोग जारी रखने के लिए यह अपडेट आवश्यक है। कृपया अपडेट करें।",
)

private fun copyFor(languageCode: String): Copy =
  if (languageCode.equals("hi", true)) HindiCopy else EnglishCopy

private fun formatBytes(bytes: Long): String = when {
  bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
  bytes >= 1024L -> String.format(Locale.US, "%.0f KB", bytes / 1024.0)
  else -> "$bytes B"
}

/**
 * Root-level update surface. Optional/recommended updates can be dismissed with
 * "Later" and are never shown twice for the same release. A mandatory release
 * (or a device below minimum supported) renders a non-dismissible gate.
 */
@Composable
fun AppUpdateSurface(
  state: AppUpdateState,
  onUpdateNow: () -> Unit,
  onLater: () -> Unit,
  onInstall: () -> Unit,
  onOpenSettings: () -> Unit,
  onRetry: () -> Unit,
  onDismissFailure: () -> Unit,
) {
  val copy = copyFor(MaharaniText.LocalStrings.current.code)
  when (state) {
    AppUpdateState.Idle -> Unit

    is AppUpdateState.Prompt -> UpdateDialog(
      copy = copy,
      state = state,
      onUpdateNow = onUpdateNow,
      onLater = onLater,
    )

    is AppUpdateState.Downloading -> ProgressDialog(
      copy = copy,
      title = copy.downloading,
      detail = "${state.offer.release.versionName} · ${formatBytes(state.offer.release.fileSizeBytes)}",
      progress = state.progressPercent.takeIf { it in 0..100 }?.div(100f),
      mandatory = state.offer.mandatory,
    )

    is AppUpdateState.Verifying -> ProgressDialog(
      copy = copy,
      title = copy.verifying,
      detail = "SHA-256 · ${state.offer.release.sha256.take(12)}…",
      progress = null,
      mandatory = state.offer.mandatory,
    )

    is AppUpdateState.ReadyToInstall -> InstallDialog(
      copy = copy,
      state = state,
      onInstall = onInstall,
      onOpenSettings = onOpenSettings,
      onLater = onLater,
    )

    is AppUpdateState.Installing -> ProgressDialog(
      copy = copy,
      title = copy.installNow,
      detail = "${state.offer.release.versionName} · ${state.offer.release.releaseTitle}",
      progress = null,
      mandatory = state.offer.mandatory,
    )

    is AppUpdateState.Failed -> FailureDialog(
      copy = copy,
      message = state.message,
      blocking = AppUpdatePolicy.isBlockingGate(state),
      onRetry = onRetry,
      onDismiss = onDismissFailure,
    )
  }
}

@Composable
private fun UpdateDialog(
  copy: Copy,
  state: AppUpdateState.Prompt,
  onUpdateNow: () -> Unit,
  onLater: () -> Unit,
) {
  val mandatory = state.offer.mandatory
  Dialog(
    onDismissRequest = { if (!mandatory) onLater() },
    properties = DialogProperties(
      dismissOnBackPress = !mandatory,
      dismissOnClickOutside = !mandatory,
      usePlatformDefaultWidth = false,
    ),
  ) {
    Surface(
      modifier = Modifier
        .fillMaxWidth()
        .padding(20.dp),
      shape = RoundedCornerShape(28.dp),
      tonalElevation = 6.dp,
      shadowElevation = 12.dp,
    ) {
      Column(
        modifier = Modifier
          .verticalScroll(rememberScrollState())
          .padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        BrandBadge(mandatory = mandatory)
        Spacer(Modifier.height(16.dp))
        Text(
          text = if (mandatory) copy.badgeMandatory else copy.badgeOptional,
          style = MaterialTheme.typography.labelLarge,
          color = if (mandatory) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
          fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(6.dp))
        Text(
          text = state.offer.release.releaseTitle.ifBlank { copy.title },
          style = MaterialTheme.typography.headlineSmall,
          fontWeight = FontWeight.Bold,
          textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(16.dp))
        VersionCard(copy, state)
        if (state.offer.release.releaseNotes.isNotBlank()) {
          Spacer(Modifier.height(16.dp))
          Text(
            text = copy.whatsNew,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.fillMaxWidth(),
          )
          Spacer(Modifier.height(6.dp))
          ReleaseNotes(notes = state.offer.release.releaseNotes)
        }
        Spacer(Modifier.height(12.dp))
        Text(
          text = "${copy.size}: ${formatBytes(state.offer.release.fileSizeBytes)}",
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          modifier = Modifier.fillMaxWidth(),
        )
        if (mandatory && state.offer.reason == UpdateReason.BELOW_MINIMUM_SUPPORTED) {
          Spacer(Modifier.height(12.dp))
          Text(
            text = copy.mandatoryNote,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.error,
          )
        }
        Spacer(Modifier.height(20.dp))
        Button(
          onClick = onUpdateNow,
          modifier = Modifier
            .fillMaxWidth()
            .height(52.dp),
          shape = RoundedCornerShape(16.dp),
        ) {
          Text(copy.updateNow, fontWeight = FontWeight.Bold)
        }
        if (!mandatory) {
          Spacer(Modifier.height(8.dp))
          TextButton(onClick = onLater, modifier = Modifier.fillMaxWidth()) {
            Text(copy.later)
          }
        }
      }
    }
  }
}

@Composable
private fun BrandBadge(mandatory: Boolean) {
  val colors = MahaBazarGradients.identity
  Box(
    modifier = Modifier
      .size(76.dp)
      .clip(CircleShape)
      .background(Brush.linearGradient(colors)),
    contentAlignment = Alignment.Center,
  ) {
    Text(
      text = if (mandatory) "!" else "↑",
      style = MaterialTheme.typography.displaySmall,
      color = Color.White,
      fontWeight = FontWeight.Bold,
    )
  }
}

@Composable
private fun VersionCard(copy: Copy, state: AppUpdateState.Prompt) {
  Surface(
    modifier = Modifier.fillMaxWidth(),
    shape = RoundedCornerShape(18.dp),
    color = MaterialTheme.colorScheme.surfaceVariant,
  ) {
    Row(
      modifier = Modifier
        .fillMaxWidth()
        .padding(horizontal = 16.dp, vertical = 14.dp),
      horizontalArrangement = Arrangement.SpaceBetween,
      verticalAlignment = Alignment.CenterVertically,
    ) {
      Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(copy.current, style = MaterialTheme.typography.labelMedium)
        Text(
          text = state.currentVersionName,
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.Bold,
        )
        Text(
          text = "(${state.currentVersionCode})",
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
      Text("→", style = MaterialTheme.typography.headlineSmall)
      Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(copy.available, style = MaterialTheme.typography.labelMedium)
        Text(
          text = state.offer.release.versionName,
          style = MaterialTheme.typography.titleMedium,
          fontWeight = FontWeight.Bold,
          color = MaterialTheme.colorScheme.primary,
        )
        Text(
          text = "(${state.offer.release.versionCode})",
          style = MaterialTheme.typography.labelSmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
      }
    }
  }
}

@Composable
private fun ReleaseNotes(notes: String) {
  val lines = notes.lines().map { it.trim() }.filter { it.isNotEmpty() }
  Column(
    modifier = Modifier
      .fillMaxWidth()
      .heightIn(max = 180.dp)
      .verticalScroll(rememberScrollState()),
  ) {
    lines.forEach { line ->
      val bullet = line.removePrefix("-").removePrefix("*").trim()
      Row(modifier = Modifier.padding(vertical = 3.dp)) {
        Text("•", modifier = Modifier.padding(end = 8.dp), fontWeight = FontWeight.Bold)
        Text(bullet, style = MaterialTheme.typography.bodyMedium)
      }
    }
  }
}

@Composable
private fun ProgressDialog(
  copy: Copy,
  title: String,
  detail: String,
  progress: Float?,
  mandatory: Boolean,
) {
  Dialog(
    onDismissRequest = {},
    properties = DialogProperties(
      dismissOnBackPress = false,
      dismissOnClickOutside = false,
    ),
  ) {
    Surface(shape = RoundedCornerShape(24.dp), tonalElevation = 6.dp) {
      Column(
        modifier = Modifier
          .fillMaxWidth()
          .padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
      ) {
        CircularProgressIndicator()
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
          detail,
          style = MaterialTheme.typography.bodySmall,
          color = MaterialTheme.colorScheme.onSurfaceVariant,
          textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(16.dp))
        if (progress != null) {
          LinearProgressIndicator(
            progress = { progress },
            modifier = Modifier.fillMaxWidth(),
          )
          Spacer(Modifier.height(6.dp))
          Text(
            "${(progress * 100).roundToInt()}%",
            style = MaterialTheme.typography.labelMedium,
          )
        }
      }
    }
  }
}

@Composable
private fun InstallDialog(
  copy: Copy,
  state: AppUpdateState.ReadyToInstall,
  onInstall: () -> Unit,
  onOpenSettings: () -> Unit,
  onLater: () -> Unit,
) {
  val mandatory = state.offer.mandatory
  AlertDialog(
    onDismissRequest = { if (!mandatory) onLater() },
    title = {
      Text(
        text = if (state.needsUnknownSourcesPermission) copy.permissionTitle else copy.installTitle,
        fontWeight = FontWeight.Bold,
      )
    },
    text = {
      Column {
        Text(
          text = if (state.needsUnknownSourcesPermission) copy.permissionBody else copy.installBody,
          style = MaterialTheme.typography.bodyMedium,
        )
        Spacer(Modifier.height(10.dp))
        Text(
          text = "${state.offer.release.versionName} · ${formatBytes(state.offer.release.fileSizeBytes)}",
          style = MaterialTheme.typography.labelMedium,
          color = MaterialTheme.colorScheme.primary,
        )
      }
    },
    confirmButton = {
      Button(onClick = if (state.needsUnknownSourcesPermission) onOpenSettings else onInstall) {
        Text(if (state.needsUnknownSourcesPermission) copy.openSettings else copy.installNow)
      }
    },
    dismissButton = {
      if (state.needsUnknownSourcesPermission) {
        OutlinedButton(onClick = onInstall) { Text(copy.installNow) }
      } else if (!mandatory) {
        TextButton(onClick = onLater) { Text(copy.later) }
      }
    },
    properties = DialogProperties(
      dismissOnBackPress = !mandatory,
      dismissOnClickOutside = !mandatory,
    ),
  )
}

@Composable
private fun FailureDialog(
  copy: Copy,
  message: String,
  blocking: Boolean,
  onRetry: () -> Unit,
  onDismiss: () -> Unit,
) {
  AlertDialog(
    onDismissRequest = { if (!blocking) onDismiss() },
    title = { Text(copy.failedTitle, fontWeight = FontWeight.Bold) },
    text = {
      Column {
        Text(message, style = MaterialTheme.typography.bodyMedium)
        if (!blocking) {
          Spacer(Modifier.height(10.dp))
          Text(
            copy.failureWarning,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
          )
        }
      }
    },
    confirmButton = {
      Button(onClick = onRetry) { Text(copy.retry) }
    },
    dismissButton = {
      if (!blocking) {
        TextButton(onClick = onDismiss) { Text(copy.continueCurrent) }
      }
    },
    properties = DialogProperties(
      dismissOnBackPress = !blocking,
      dismissOnClickOutside = !blocking,
    ),
  )
}
