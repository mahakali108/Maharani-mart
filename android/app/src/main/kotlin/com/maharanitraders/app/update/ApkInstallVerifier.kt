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

/** Current and historical signer fingerprints, kept separate on purpose. */
internal data class SignerSnapshot(
  val current: Set<String>,
  val history: Set<String> = emptySet(),
)

/**
 * True only when both packages have the same non-empty CURRENT signer set.
 * `signingCertificateHistory` is deliberately not consulted.
 */
internal fun currentSignersMatch(installed: Set<String>, archive: Set<String>): Boolean =
  installed.isNotEmpty() && installed == archive

/**
 * Release policy: one pinned signing identity. Multi-signer archives are
 * rejected rather than guessing which certificate is the update identity.
 */
internal fun evaluateSignerGate(
  installed: SignerSnapshot,
  archive: SignerSnapshot,
  pinnedCertificateSha256: String,
): String? {
  if (!currentSignersMatch(installed.current, archive.current)) {
    return "The APK is signed with a different key than the installed app. It was not installed."
  }
  if (archive.current.size != 1) {
    return "This multi-signer APK is not supported for direct updates. It was not installed."
  }
  if (archive.current.single() != pinnedCertificateSha256) {
    return "The APK signing certificate does not match the published fingerprint."
  }
  return null
}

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

    val pinnedCertificate = AppUpdatePolicy.normalizeFingerprint(release.signingCertificateSha256)
      ?: return Result.Rejected("The release has no valid signing certificate fingerprint.")
    val archiveSigners = currentSignerSha256(archive)
      ?: return Result.Rejected("The APK signing certificate could not be read.")
    val installedSigners = currentSignerSha256(installed)
      ?: return Result.Rejected("The installed app's signing certificate could not be read.")

    val signerProblem = evaluateSignerGate(
      installed = SignerSnapshot(current = installedSigners),
      archive = SignerSnapshot(current = archiveSigners),
      pinnedCertificateSha256 = pinnedCertificate,
    )
    if (signerProblem != null) return Result.Rejected(signerProblem)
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

  /**
   * Current signers ONLY. `signingCertificateHistory` is intentionally not
   * consulted: it may contain rotated/previous certificates and is not proof
   * of the identity that signed this APK.
   */
  @Suppress("DEPRECATION")
  private fun currentSignerSha256(info: PackageInfo): Set<String>? {
    val signatures: Array<Signature> = if (Build.VERSION.SDK_INT >= 28) {
      info.signingInfo?.apkContentsSigners
    } else {
      info.signatures
    } ?: return null
    if (signatures.isEmpty()) return null
    return signatures.map { signature ->
      MessageDigest.getInstance("SHA-256")
        .digest(signature.toByteArray())
        .joinToString("") { byte -> "%02x".format(byte) }
    }.toSet()
  }
}
