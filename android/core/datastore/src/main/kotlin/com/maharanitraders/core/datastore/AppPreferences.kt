package com.maharanitraders.core.datastore

import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Narrow key/value contract so preferences logic stays pure and testable.
 * The production implementation is DataStore ([DataStorePreferenceStore]).
 */
interface PreferenceStore {
  suspend fun getString(key: String): String?

  suspend fun putString(key: String, value: String)

  suspend fun getBoolean(key: String): Boolean?

  suspend fun putBoolean(key: String, value: Boolean)

  suspend fun getLong(key: String): Long?

  suspend fun putLong(key: String, value: Long)

  suspend fun remove(key: String)
}

/**
 * NON-SENSITIVE preferences only.
 *
 * Hard rule from the migration contract: tokens, credentials, phone numbers or
 * any customer/payment data never live here — tokens are Keystore-encrypted
 * (`core:auth`) and everything else belongs on the server.
 */
@Singleton
class AppPreferences @Inject constructor(
  private val store: PreferenceStore,
) {
  private val pendingOrderRequestKeyMutex = Mutex()
  private val _themeMode = MutableStateFlow(THEME_SYSTEM)
  private val _languageCode = MutableStateFlow(LANG_EN)
  private val _onboardingCompleted = MutableStateFlow(false)

  val themeMode: StateFlow<String> = _themeMode.asStateFlow()
  val languageCode: StateFlow<String> = _languageCode.asStateFlow()
  val onboardingCompleted: StateFlow<Boolean> = _onboardingCompleted.asStateFlow()

  /** Hydrates UI preferences from persistent DataStore on app startup. */
  suspend fun hydrateUiPreferences() {
    val savedTheme = store.getString(KEY_THEME_MODE)
    if (savedTheme == THEME_LIGHT || savedTheme == THEME_DARK || savedTheme == THEME_SYSTEM) {
      _themeMode.value = savedTheme
    }
    val savedLang = store.getString(KEY_LANGUAGE_CODE)
    if (savedLang == LANG_EN || savedLang == LANG_HI) {
      _languageCode.value = savedLang
    }
    _onboardingCompleted.value = store.getBoolean(KEY_ONBOARDING_COMPLETED) == true
  }

  suspend fun currentThemeMode(): String {
    val raw = store.getString(KEY_THEME_MODE)
    return if (raw == THEME_LIGHT || raw == THEME_DARK || raw == THEME_SYSTEM) raw else THEME_SYSTEM
  }

  suspend fun setThemeMode(mode: String) {
    val normalized = when (mode) {
      THEME_LIGHT, THEME_DARK -> mode
      else -> THEME_SYSTEM
    }
    store.putString(KEY_THEME_MODE, normalized)
    _themeMode.value = normalized
  }

  suspend fun currentLanguageCode(): String {
    val raw = store.getString(KEY_LANGUAGE_CODE)
    return if (raw == LANG_HI) LANG_HI else LANG_EN
  }

  suspend fun setLanguageCode(code: String) {
    val normalized = if (code == LANG_HI) LANG_HI else LANG_EN
    store.putString(KEY_LANGUAGE_CODE, normalized)
    _languageCode.value = normalized
  }

  suspend fun hasCompletedOnboarding(): Boolean =
    store.getBoolean(KEY_ONBOARDING_COMPLETED) == true

  suspend fun setOnboardingCompleted(completed: Boolean = true) {
    store.putBoolean(KEY_ONBOARDING_COMPLETED, completed)
    _onboardingCompleted.value = completed
  }

  /** Epoch seconds of the last successful session bootstrap. */
  suspend fun lastSessionSyncAt(): Long? = store.getLong(KEY_LAST_SESSION_SYNC_AT)

  suspend fun recordSessionSync(atEpochSeconds: Long) {
    store.putLong(KEY_LAST_SESSION_SYNC_AT, atEpochSeconds)
  }

  /** Which workspace the user last entered (a route id, never a tenant id). */
  suspend fun selectedWorkspaceId(): String? = store.getString(KEY_SELECTED_WORKSPACE)

  suspend fun setSelectedWorkspace(workspaceId: String) {
    store.putString(KEY_SELECTED_WORKSPACE, workspaceId)
  }

  /**
   * Stable idempotency key for an order submission. It is persisted before the
   * first request and deliberately survives timeouts/process death so an
   * uncertain response can only replay the same logical order.
   */
  suspend fun pendingOrderRequestKey(): String? =
    store.getString(KEY_PENDING_ORDER_REQUEST)?.takeIf { it.isNotBlank() }

  suspend fun getOrCreatePendingOrderRequestKey(): String = pendingOrderRequestKeyMutex.withLock {
    store.getString(KEY_PENDING_ORDER_REQUEST)?.takeIf { it.isNotBlank() }
      ?: UUID.randomUUID().toString().also { store.putString(KEY_PENDING_ORDER_REQUEST, it) }
  }

  /** Called only after the server confirms success or the account signs out. */
  suspend fun clearPendingOrderRequestKey() {
    pendingOrderRequestKeyMutex.withLock { store.remove(KEY_PENDING_ORDER_REQUEST) }
  }

  /**
   * The notification permission prompt is offered once; after that the app only
   * links to system settings.
   */
  suspend fun shouldOfferNotificationPrompt(): Boolean =
    store.getBoolean(KEY_NOTIFICATION_PROMPT_SHOWN) != true

  suspend fun markNotificationPromptShown() {
    store.putBoolean(KEY_NOTIFICATION_PROMPT_SHOWN, true)
  }

  // -------------------------------------------------------------------------
  // App-update state (device-level, non-sensitive). Kept across sign-out:
  // an update is a property of the installed APK, not of the signed-in user.
  // -------------------------------------------------------------------------

  /** Epoch millis of the last successful update check (throttle). */
  suspend fun lastUpdateCheckAt(): Long? = store.getLong(KEY_LAST_UPDATE_CHECK_AT)

  suspend fun recordUpdateCheck(atEpochMillis: Long) {
    store.putLong(KEY_LAST_UPDATE_CHECK_AT, atEpochMillis)
  }

  /** Version the user explicitly dismissed with "Later" (optional/recommended). */
  suspend fun dismissedUpdateVersion(): Int? =
    store.getLong(KEY_DISMISSED_UPDATE_VERSION)?.toInt()

  suspend fun dismissUpdateVersion(versionCode: Int) {
    store.putLong(KEY_DISMISSED_UPDATE_VERSION, versionCode.toLong())
  }

  /** Last version for which an update prompt was shown (no repeated prompts). */
  suspend fun lastPromptedUpdateVersion(): Int? =
    store.getLong(KEY_LAST_PROMPTED_UPDATE_VERSION)?.toInt()

  suspend fun recordUpdatePrompt(versionCode: Int) {
    store.putLong(KEY_LAST_PROMPTED_UPDATE_VERSION, versionCode.toLong())
  }

  /** Clears session-scoped state on sign-out or before accepting a fresh login. */
  suspend fun clearSessionScoped() {
    store.remove(KEY_LAST_SESSION_SYNC_AT)
    store.remove(KEY_SELECTED_WORKSPACE)
    clearPendingOrderRequestKey()
  }

  companion object {
    const val THEME_LIGHT = "light"
    const val THEME_DARK = "dark"
    const val THEME_SYSTEM = "system"
    const val LANG_EN = "en"
    const val LANG_HI = "hi"

    private const val KEY_LAST_SESSION_SYNC_AT = "last_session_sync_at"
    private const val KEY_SELECTED_WORKSPACE = "selected_workspace"
    private const val KEY_NOTIFICATION_PROMPT_SHOWN = "notification_prompt_shown"
    private const val KEY_PENDING_ORDER_REQUEST = "pending_order_request"
    private const val KEY_THEME_MODE = "ui_theme_mode"
    private const val KEY_LANGUAGE_CODE = "ui_language_code"
    private const val KEY_ONBOARDING_COMPLETED = "ui_onboarding_completed"
    private const val KEY_LAST_UPDATE_CHECK_AT = "app_update_last_check_at"
    private const val KEY_DISMISSED_UPDATE_VERSION = "app_update_dismissed_version"
    private const val KEY_LAST_PROMPTED_UPDATE_VERSION = "app_update_last_prompted_version"
  }
}
