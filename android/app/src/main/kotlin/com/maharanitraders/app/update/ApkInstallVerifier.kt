package com.maharanitraders.app.update

import android.content.Context
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import java.security.MessageDigest
import javax.inject.Inject
import javax.inject.Singleton

/**
 * On-device gate between a downloaded APK and Android's package installer.
 *
 * A SHA-256 proves the bytes are the ones the server described. This class
 * proves the APK is also the RIGHT application and signed by the SAME identity
 * as the installed app. Android itself enforces signature continuity for an
 * update; checking it here first gives the customer a clear error instead of a
 * system parse failure, and refuses a first-time install from the update flow
 * unless the release row carries the expected public certificate fingerprint.
 */
@Singleton
class ApkInstallVerifier @Inject constructor(
  @ApplicationContext private val context: Context,
) {

  sealed interface Result {
    data object Ok : Result
    data class Rejected(val reason: String) : Result
  }

  fun verify(apk: File, release: AppReleaseInfo): Result {
    val archive = readArchive(apk) ?: return Result.Rejected("The downloaded file is not a readable Android package.")
    if (archive.packageName != context.packageName) {
      return Result.Rejected("Package mismatch: this APK is not ${context.packageName}.")
    }
    val archiveCode = versionCode(archive)
    if (archiveCode != release.versionCode.toLong()) {
      return Result.Rejected("Version mismatch: expected build ${release.versionCode}, found $archiveCode.")
    }
    val installed = readInstalled() ?: return Result.Rejected("The installed app identity could not be read.")
    val installedCode = versionCode(installed)
    if (archiveCode <= installedCode) {
      return Result.Rejected("This APK is not newer than the installed build. Downgrades are not allowed.")
    }
    if (archive.versionName != release.versionName) {
      return Result.Rejected("Version name mismatch: expected ${release.versionName}, found ${archive.versionName}.")
    }

    val expectedCertificate = AppUpdatePolicy.normalizeFingerprint(release.signingCertificateSha256)
      ?: return Result.Rejected("The release has no valid signing certificate fingerprint.")
    val archiveCertificate = signingCertificateSha256(archive)
      ?: return Result.Rejected("The APK signing certificate could not be read.")
    val installedCertificate = signingCertificateSha256(installed)
      ?: return Result.Rejected("The installed app's signing certificate could not be read.")

    if (archiveCertificate != installedCertificate) {
      return Result.Rejected("The APK is signed with a different key than the installed app. It was not installed.")
    }
    if (archiveCertificate != expectedCertificate) {
      return Result.Rejected("The APK signing certificate does not match the published fingerprint.")
    }
    return Result.Ok
  }

  @Suppress("DEPRECATION")
  private fun readArchive(apk: File): PackageInfo? {
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    return if (Build.VERSION.SDK_INT >= 33) {
      context.packageManager.getPackageArchiveInfo(apk.absolutePath, PackageManager.PackageInfoFlags.of(flags.toLong()))
    } else {
      context.packageManager.getPackageArchiveInfo(apk.absolutePath, flags)
    }
  }

  /** True when the package manager already has at least this version. */
  fun isInstalledVersionAtLeast(versionCode: Int): Boolean {
    val installed = readInstalled() ?: return false
    return versionCode(installed) >= versionCode.toLong()
  }

  @Suppress("DEPRECATION")
  private fun readInstalled(): PackageInfo? {
    val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
    return try {
      if (Build.VERSION.SDK_INT >= 33) {
        context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(flags.toLong()))
      } else {
        context.packageManager.getPackageInfo(context.packageName, flags)
      }
    } catch (_: PackageManager.NameNotFoundException) {
      null
    }
  }

  @Suppress("DEPRECATION")
  private fun versionCode(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

  @Suppress("DEPRECATION")
  private fun signingCertificateSha256(info: PackageInfo): String? {
    val signatures: Array<Signature> = if (Build.VERSION.SDK_INT >= 28) {
      val signing = info.signingInfo ?: return null
      if (signing.hasMultipleSigners()) signing.signingCertificateHistory else signing.apkContentsSigners
    } else {
      info.signatures
    } ?: return null
    val certificate = signatures.firstOrNull()?.toByteArray() ?: return null
    return MessageDigest.getInstance("SHA-256")
      .digest(certificate)
      .joinToString("") { byte -> "%02x".format(byte) }
  }
}