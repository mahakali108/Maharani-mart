package com.maharanitraders.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.activity.viewModels
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import com.maharanitraders.app.ui.MaharaniApp
import com.maharanitraders.app.update.AppUpdateViewModel
import com.maharanitraders.core.auth.SessionController
import com.maharanitraders.core.datastore.AppPreferences
import dagger.hilt.android.AndroidEntryPoint
import javax.inject.Inject
import kotlinx.coroutines.launch

/**
 * The app's only Activity.
 *
 * Installs the native Theme 8 splash, hydrates persisted UI preferences
 * (Light/Dark/System theme, English/Hindi language, and first-launch onboarding
 * state) from DataStore, observes the session state lifecycle-aware, and
 * forwards user intents.
 */
@AndroidEntryPoint
class MainActivity : ComponentActivity() {

  @Inject
  lateinit var session: SessionController

  @Inject
  lateinit var preferences: AppPreferences

  private val updateViewModel: AppUpdateViewModel by viewModels()

  override fun onResume() {
    super.onResume()
    // Returning from the system installer: do not claim success, but make the
    // verified release's prompt available again so the customer can finish.
    // `by viewModels()` is lazy, so accessing it here is safe and initializes it
    // only when the activity is already past onCreate().
    updateViewModel.onInstallerReturned()
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    installSplashScreen()
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()

    setContent {
      LaunchedEffect(Unit) {
        preferences.hydrateUiPreferences()
        // The lifecycle observer in MaharaniApp performs the launch check and
        // every later foreground check (both throttled by the view model).
      }

      val state by session.state.collectAsStateWithLifecycle()
      val themeMode by preferences.themeMode.collectAsStateWithLifecycle()
      val languageCode by preferences.languageCode.collectAsStateWithLifecycle()
      val onboardingCompleted by preferences.onboardingCompleted.collectAsStateWithLifecycle()
      val updateState by updateViewModel.state.collectAsStateWithLifecycle()

      MaharaniApp(
        sessionState = state,
        onRetrySession = { lifecycleScope.launch { session.restore() } },
        onSignOut = { lifecycleScope.launch { session.signOut() } },
        themeMode = themeMode,
        languageCode = languageCode,
        showWelcome = !onboardingCompleted,
        onChangeThemeMode = { mode -> lifecycleScope.launch { preferences.setThemeMode(mode) } },
        onChangeLanguage = { code -> lifecycleScope.launch { preferences.setLanguageCode(code) } },
        onCompleteWelcome = { lifecycleScope.launch { preferences.setOnboardingCompleted(true) } },
        updateState = updateState,
        onAppForegrounded = { updateViewModel.onAppForegrounded() },
        onUpdateNow = updateViewModel::onUpdateNow,
        onUpdateLater = updateViewModel::onLater,
        onInstallUpdate = { updateViewModel.onInstall(this@MainActivity) },
        onOpenInstallSettings = { updateViewModel.onOpenInstallSettings(this@MainActivity) },
        onRetryUpdate = updateViewModel::retry,
        onDismissUpdateFailure = updateViewModel::dismissFailure,
      )
    }
  }
}
