package com.maharanitraders.app.update

import android.app.Activity
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.maharanitraders.app.BuildConfig
import com.maharanitraders.core.common.di.IoDispatcher
import com.maharanitraders.core.common.AppResult
import com.maharanitraders.core.common.TimeSource
import com.maharanitraders.core.datastore.AppPreferences
import com.maharanitraders.core.network.di.ApiBaseUrl
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Owns the update surface for the whole app.
 *
 * Checks are triggered by Activity ON_START (launch + foreground return) and
 * throttled by [AppUpdatePolicy.CHECK_INTERVAL_MS]. Network failures are
 * silent: an offline customer is never blocked by an update check.
 */
@HiltViewModel
class AppUpdateViewModel @Inject constructor(
  private val repository: AppUpdateRepository,
  private val preferences: AppPreferences,
  private val downloader: ApkDownloader,
  private val verifier: ApkInstallVerifier,
  private val installer: ApkInstaller,
  private val timeSource: TimeSource,
  @ApiBaseUrl private val apiBaseUrl: String,
  @IoDispatcher private val ioDispatcher: CoroutineDispatcher,
) : ViewModel() {

  private val _state = MutableStateFlow<AppUpdateState>(AppUpdateState.Idle)
  val state: StateFlow<AppUpdateState> = _state.asStateFlow()

  private var activeOffer: UpdateOffer? = null
  private var checkInFlight = false

  val currentVersionName: String = BuildConfig.VERSION_NAME
  val currentVersionCode: Int = BuildConfig.VERSION_CODE

  /** Called on launch and every foreground return. */
  fun onAppForegrounded(force: Boolean = false) {
    if (checkInFlight) return
    viewModelScope.launch {
      val now = timeSource.nowEpochSeconds() * 1000
      val last = preferences.lastUpdateCheckAt()
      if (!AppUpdatePolicy.shouldCheck(now, last, force)) return@launch
      check(now)
    }
  }

  private suspend fun check(nowEpochMillis: Long) {
    checkInFlight = true
    try {
      when (val result = repository.fetchLatest()) {
        is AppResult.Success -> {
          // Record only a completed HTTP round-trip, not a failed one.
          preferences.recordUpdateCheck(nowEpochMillis)
          val offer = AppUpdatePolicy.decide(currentVersionCode, result.value.release)
          if (AppUpdatePolicy.shouldReplaceInactivePrompt(_state.value, offer)) {
            clearInactivePrompt()
          }
          if (offer == null) return
          val dismissed = preferences.dismissedUpdateVersion()
          val lastPrompted = preferences.lastPromptedUpdateVersion()
          if (!AppUpdatePolicy.shouldShowPrompt(offer, dismissed, lastPrompted)) {
            // A release that was mandatory may have been disabled or replaced
            // while this process was alive. Never leave its old gate behind.
            clearInactivePrompt()
            return
          }
          // Never clobber an in-flight download/verification/install. A check
          // only owns the Prompt/Failed surface.
          if (_state.value !is AppUpdateState.Idle &&
            _state.value !is AppUpdateState.Prompt &&
            _state.value !is AppUpdateState.Failed
          ) return
          if (!offer.mandatory) preferences.recordUpdatePrompt(offer.release.versionCode)
          activeOffer = offer
          _state.value = AppUpdateState.Prompt(
            offer = offer,
            currentVersionName = currentVersionName,
            currentVersionCode = currentVersionCode,
          )
        }
        // Offline / server errors are intentionally silent.
        is AppResult.Failure -> Unit
      }
    } finally {
      checkInFlight = false
    }
  }

  /** "Later": only available for optional/recommended releases. */
  fun onLater() {
    val offer = activeOffer ?: return
    if (offer.mandatory) return
    viewModelScope.launch {
      preferences.dismissUpdateVersion(offer.release.versionCode)
      activeOffer = null
      _state.value = AppUpdateState.Idle
    }
  }

  fun onUpdateNow() {
    val offer = activeOffer ?: return
    if (_state.value is AppUpdateState.Downloading) return
    viewModelScope.launch {
      val release = offer.release
      if (!AppUpdatePolicy.isTrustedApkEndpoint(
          url = release.downloadUrl,
          apiBaseUrl = apiBaseUrl,
          allowInsecureLocal = BuildConfig.DEBUG,
        )
      ) {
        _state.value = AppUpdateState.Failed(
          offer,
          "The download address is not trusted. Update was not started.",
        )
        return@launch
      }
      _state.value = AppUpdateState.Downloading(offer, 0)
      when (val result = withContext(ioDispatcher) {
        downloader.download(release) { percent ->
          _state.value = AppUpdateState.Downloading(offer, percent)
        }
      }) {
        is ApkDownloader.Result.Failure -> _state.value = AppUpdateState.Failed(offer, result.message)
        is ApkDownloader.Result.Success -> {
          _state.value = AppUpdateState.Verifying(offer)
          when (val verified = withContext(ioDispatcher) { verifier.verify(result.file, release) }) {
            is ApkInstallVerifier.Result.Rejected -> {
              result.file.delete()
              _state.value = AppUpdateState.Failed(offer, verified.reason)
            }
            ApkInstallVerifier.Result.Ok -> {
              _state.value = AppUpdateState.ReadyToInstall(
                offer = offer,
                apkPath = result.file.absolutePath,
                needsUnknownSourcesPermission = !installer.canRequestInstall(),
              )
            }
          }
        }
      }
    }
  }

  /**
   * Called by the UI. Requires the Activity because the system installer and
   * the "install unknown apps" settings screen are Activity surfaces.
   */
  fun onOpenInstallSettings(activity: Activity) {
    installer.openInstallPermissionSettings(activity)
  }

  fun onInstall(activity: Activity) {
    val state = _state.value as? AppUpdateState.ReadyToInstall ?: return
    when (val result = installer.launchInstaller(activity, java.io.File(state.apkPath))) {
      ApkInstaller.Result.Launched -> _state.value = AppUpdateState.Installing(state.offer)
      ApkInstaller.Result.NeedsPermission -> _state.value = state.copy(needsUnknownSourcesPermission = true)
      is ApkInstaller.Result.Failed -> _state.value = AppUpdateState.Failed(state.offer, result.message)
    }
  }

  fun onInstallerReturned() {
    val offer = activeOffer ?: return
    // Only re-open the prompt when returning from the system installer/settings.
    // A download or verification already in flight must not be clobbered.
    if (_state.value !is AppUpdateState.Installing) return
    // A successful install may have replaced the package while this process
    // stayed alive. Ask PackageManager instead of claiming the old build is
    // still installed; otherwise re-show the prompt so a cancelled install can
    // be retried.
    if (verifier.isInstalledVersionAtLeast(offer.release.versionCode)) {
      activeOffer = null
      _state.value = AppUpdateState.Idle
      return
    }
    _state.value = AppUpdateState.Prompt(
      offer = offer,
      currentVersionName = currentVersionName,
      currentVersionCode = currentVersionCode,
    )
  }

  /**
   * Failure is always escapable. A mandatory release is a hard gate only while
   * it is a valid, installable prompt; a failed download/verification/installer
   * handoff must never brick the installed app.
   */
  fun dismissFailure() {
    val failed = _state.value as? AppUpdateState.Failed ?: return
    if (AppUpdatePolicy.isBlockingGate(failed)) return
    activeOffer = null
    _state.value = AppUpdateState.Idle
  }

  /** Clear a stale Prompt/Failed left by a feed that no longer offers it. */
  private fun clearInactivePrompt() {
    when (_state.value) {
      is AppUpdateState.Prompt, is AppUpdateState.Failed -> {
        activeOffer = null
        _state.value = AppUpdateState.Idle
      }
      else -> Unit
    }
  }

  fun retry() {
    activeOffer = null
    _state.value = AppUpdateState.Idle
    onAppForegrounded(force = true)
  }
}