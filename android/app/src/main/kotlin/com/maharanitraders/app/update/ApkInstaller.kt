package com.maharanitraders.app.update

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Opens Android's OFFICIAL package installer.
 *
 * There is no silent-install path and no attempt to bypass the platform's
 * "install unknown apps" consent. On Android 8+ the customer is sent to the
 * system screen for this app, and on every version the final Install/Cancel
 * decision belongs to the customer in the system UI.
 */
@Singleton
class ApkInstaller @Inject constructor(
  @ApplicationContext private val context: Context,
) {

  sealed interface Result {
    data object Launched : Result
    data object NeedsPermission : Result
    data class Failed(val message: String) : Result
  }

  fun canRequestInstall(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

  fun launchInstaller(activity: Activity, apk: File): Result {
    if (!canRequestInstall()) {
      openInstallPermissionSettings(activity)
      return Result.NeedsPermission
    }
    val uri = try {
      FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk)
    } catch (_: IllegalArgumentException) {
      return Result.Failed("The verified APK could not be shared with the installer.")
    }
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(uri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    return try {
      activity.startActivity(intent)
      Result.Launched
    } catch (_: ActivityNotFoundException) {
      Result.Failed("No Android package installer is available on this device.")
    } catch (_: SecurityException) {
      Result.Failed("Android refused to open the installer. Please try again.")
    }
  }

  fun openInstallPermissionSettings(activity: Activity) {
    val packageUri = Uri.parse("package:${activity.packageName}")
    try {
      activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, packageUri))
    } catch (_: ActivityNotFoundException) {
      activity.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
    }
  }
}