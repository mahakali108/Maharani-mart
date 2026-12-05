package com.maharanitraders.app.update

import java.net.URI

/**
 * Pure update rules, shared by the controller and JVM tests.
 *
 * The two non-negotiable rules are:
 *   - a release is offered only when its versionCode is STRICTLY greater than
 *     the installed one, so a rollback can never downgrade a device;
 *   - a device below the release's minimum supported version is forced to
 *     update even when the release is otherwise optional/recommended.
 */
object AppUpdatePolicy {

  /** Six hours: launch/foreground checks stay fresh without polling. */
  const val CHECK_INTERVAL_MS: Long = 6L * 60L * 60L * 1000L

  fun decide(installedVersionCode: Int, release: AppReleaseInfo?): UpdateOffer? {
    if (release == null) return null
    if (installedVersionCode < 0 || release.versionCode <= installedVersionCode) return null
    val belowMinimum = installedVersionCode < release.minSupportedVersionCode
    return UpdateOffer(
      release = release,
      mandatory = belowMinimum || release.updateMode == UpdateMode.MANDATORY,
      reason = if (belowMinimum) UpdateReason.BELOW_MINIMUM_SUPPORTED else UpdateReason.NEW_RELEASE,
    )
  }

  fun shouldCheck(
    nowEpochMillis: Long,
    lastCheckEpochMillis: Long?,
    force: Boolean,
  ): Boolean {
    if (force) return true
    if (lastCheckEpochMillis == null) return true
    // A clock that moved backwards must not suppress checks for days.
    if (nowEpochMillis < lastCheckEpochMillis) return true
    return nowEpochMillis - lastCheckEpochMillis >= CHECK_INTERVAL_MS
  }

  /**
   * Optional/recommended prompts appear at most once per version. Mandatory
   * prompts are a blocking gate, not a notification, and stay until updated.
   */
  fun shouldShowPrompt(
    offer: UpdateOffer,
    dismissedVersionCode: Int?,
    lastPromptedVersionCode: Int?,
  ): Boolean {
    if (offer.mandatory) return true
    if (dismissedVersionCode == offer.release.versionCode) return false
    return lastPromptedVersionCode != offer.release.versionCode
  }

  /**
   * The APK URL must be HTTPS and on the SAME host as the API. A compromised
   * release row therefore cannot redirect the app to an arbitrary host, and
   * the request never carries the customer's bearer token (the downloader uses
   * a separate, interceptor-free OkHttp client).
   */
  fun isTrustedApkEndpoint(
    url: String,
    apiBaseUrl: String,
    allowInsecureLocal: Boolean,
  ): Boolean {
    val target = runCatching { URI(url) }.getOrNull() ?: return false
    val base = runCatching { URI(apiBaseUrl) }.getOrNull() ?: return false
    val targetHost = target.host ?: return false
    val baseHost = base.host ?: return false
    if (!targetHost.equals(baseHost, ignoreCase = true)) return false
    if (target.scheme.equals("https", ignoreCase = true)) return true
    if (!allowInsecureLocal) return false
    val local = targetHost.equals("localhost", true) ||
      targetHost == "127.0.0.1" ||
      targetHost == "10.0.2.2"
    return local && target.scheme.equals("http", ignoreCase = true)
  }

  /**
   * A valid mandatory Prompt is the only hard gate. A Failed state is never a
   * hard gate: a broken/unreachable release must not brick the installed app.
   */
  fun isBlockingGate(state: AppUpdateState): Boolean = when (state) {
    is AppUpdateState.Prompt -> state.offer.mandatory
    is AppUpdateState.Downloading -> state.offer.mandatory
    is AppUpdateState.Verifying -> state.offer.mandatory
    is AppUpdateState.ReadyToInstall -> state.offer.mandatory
    is AppUpdateState.Installing -> state.offer.mandatory
    is AppUpdateState.Failed -> false
    AppUpdateState.Idle -> false
  }

  /**
   * True when an incoming feed must replace the current Prompt/Failed surface.
   * Download/verify/install states are never touched by a feed refresh.
   */
  fun shouldReplaceInactivePrompt(current: AppUpdateState, next: UpdateOffer?): Boolean {
    val currentOffer = when (current) {
      is AppUpdateState.Prompt -> current.offer
      is AppUpdateState.Failed -> current.offer
      else -> return false
    }
    if (next == null) return true
    if (current is AppUpdateState.Failed) return true
    return currentOffer == null || currentOffer != next
  }

  fun isValidSha256(value: String): Boolean =
    value.length == 64 && value.all { it in '0'..'9' || it in 'a'..'f' }

  /** Accepts `AA:BB:…` or bare hex and returns lowercase hex, or null. */
  fun normalizeFingerprint(value: String?): String? {
    if (value == null) return null
    val normalized = value.replace(":", "").replace(" ", "").replace("-", "").lowercase()
    return normalized.takeIf(::isValidSha256)
  }
}