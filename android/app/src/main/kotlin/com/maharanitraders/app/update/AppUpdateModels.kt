package com.maharanitraders.app.update

/** Update behaviour selected by the Super Admin for a published release. */
enum class UpdateMode {
  OPTIONAL,
  RECOMMENDED,
  MANDATORY,
  ;

  companion object {
    fun parse(raw: String?): UpdateMode = when (raw?.lowercase()) {
      "mandatory" -> MANDATORY
      "recommended" -> RECOMMENDED
      else -> OPTIONAL
    }
  }
}

/** Validated release facts. The app never installs from an unvalidated row. */
data class AppReleaseInfo(
  val id: String,
  val versionName: String,
  val versionCode: Int,
  val releaseTitle: String,
  val releaseNotes: String,
  val minSupportedVersionCode: Int,
  val minSupportedVersionName: String,
  val updateMode: UpdateMode,
  val fileSizeBytes: Long,
  val sha256: String,
  val signingCertificateSha256: String,
  val publishedAt: String?,
  /** Absolute stable download URL on the SAME host as the API. */
  val downloadUrl: String,
)

enum class UpdateReason {
  /** A newer release is available. */
  NEW_RELEASE,

  /** The installed build is older than the release's minimum supported version. */
  BELOW_MINIMUM_SUPPORTED,
}

data class UpdateOffer(
  val release: AppReleaseInfo,
  val mandatory: Boolean,
  val reason: UpdateReason,
)

/** Everything the root-level update surface can render. */
sealed interface AppUpdateState {
  data object Idle : AppUpdateState

  data class Prompt(
    val offer: UpdateOffer,
    val currentVersionName: String,
    val currentVersionCode: Int,
  ) : AppUpdateState

  data class Downloading(
    val offer: UpdateOffer,
    /** 0..100, or -1 when the server did not send a length. */
    val progressPercent: Int,
  ) : AppUpdateState

  data class Verifying(val offer: UpdateOffer) : AppUpdateState

  data class ReadyToInstall(
    val offer: UpdateOffer,
    val apkPath: String,
    val needsUnknownSourcesPermission: Boolean,
  ) : AppUpdateState

  data class Installing(val offer: UpdateOffer) : AppUpdateState

  data class Failed(
    val offer: UpdateOffer?,
    val message: String,
  ) : AppUpdateState
}