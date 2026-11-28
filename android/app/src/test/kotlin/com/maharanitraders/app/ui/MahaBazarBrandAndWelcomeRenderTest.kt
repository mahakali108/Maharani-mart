package com.maharanitraders.app.ui

import android.app.Application
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.assertHeightIsAtLeast
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.maharanitraders.core.designsystem.i18n.AppUiPreferencesState
import com.maharanitraders.core.designsystem.i18n.MaharaniStrings
import com.maharanitraders.core.designsystem.i18n.MaharaniText
import com.maharanitraders.core.designsystem.theme.MaharaniTheme
import com.maharanitraders.core.model.NavigationPolicy
import com.maharanitraders.core.model.RetailerContext
import com.maharanitraders.core.model.RetailerStatus
import com.maharanitraders.core.model.SessionSnapshot
import com.maharanitraders.core.model.SessionUser
import com.maharanitraders.core.model.UserRole
import com.maharanitraders.core.model.Workspace
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Rendered Robolectric Compose layout & bilingual/theme tests on Android SDK 35
 * across narrow (360dp) and standard (412dp) phone viewports.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], qualifiers = "w412dp-h900dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class MahaBazarBrandAndWelcomeRenderTest {

  @get:Rule
  val compose = createComposeRule()

  @Test
  fun brandSplashRendersInDarkModeAt360dp() {
    compose.setContent {
      MaharaniTheme(darkTheme = true) {
        Box(Modifier.requiredSize(360.dp, 800.dp).testTag("viewport")) {
          BrandSplash()
        }
      }
    }
    compose.onNodeWithTag(BRAND_SPLASH_TAG).assertIsDisplayed()
    compose.onNodeWithText("Maha Bazar by Maharani").assertIsDisplayed()
    compose.onNodeWithText("Shop Smart. Live Better.").assertIsDisplayed()
  }

  @Test
  fun welcomeScreenRendersHindiAndFiresGetStartedAt360dp() {
    var started = false
    var selectedLang = "hi"
    var selectedTheme = "dark"

    compose.setContent {
      CompositionLocalProvider(
        MaharaniText.LocalStrings provides MaharaniStrings.Hindi,
        MaharaniText.LocalUiPreferences provides AppUiPreferencesState(
          themeMode = selectedTheme,
          languageCode = selectedLang,
          onThemeModeChange = { selectedTheme = it },
          onLanguageChange = { selectedLang = it },
        ),
      ) {
        MaharaniTheme(darkTheme = true) {
          Box(Modifier.requiredSize(360.dp, 800.dp).testTag("viewport")) {
            WelcomeScreen(onGetStarted = { started = true })
          }
        }
      }
    }

    compose.onNodeWithTag(WelcomeScreenTags.ROOT).assertIsDisplayed()
    compose.onNodeWithText(MaharaniStrings.Hindi.welcomeTitle).assertIsDisplayed()
    compose.onNodeWithTag(WelcomeScreenTags.GET_STARTED)
      .performScrollTo()
      .assertIsDisplayed()
      .assertHeightIsAtLeast(48.dp)
      .performClick()
    assertThat(started).isTrue()
  }

  @Test
  fun accountScreenExposesLanguageAndThemeControls() {
    var chosenLang = "en"
    var chosenTheme = "system"
    val snapshot = SessionSnapshot(
      user = SessionUser("u1", "shop@example.com", UserRole.RETAILER, "Maharani Store", "9876543210", true),
      retailer = RetailerContext(RetailerStatus.ACTIVE, "Maharani Store"),
      access = null,
      navigation = NavigationPolicy("/retailer/home", listOf(Workspace.RETAILER), setOf("orders.create")),
    )

    compose.setContent {
      CompositionLocalProvider(
        MaharaniText.LocalStrings provides MaharaniStrings.English,
        MaharaniText.LocalUiPreferences provides AppUiPreferencesState(
          themeMode = chosenTheme,
          languageCode = chosenLang,
          onThemeModeChange = { chosenTheme = it },
          onLanguageChange = { chosenLang = it },
        ),
      ) {
        MaharaniTheme(darkTheme = false) {
          Box(Modifier.requiredSize(412.dp, 900.dp)) {
            AccountScreen(
              snapshot = snapshot,
              onSignOut = {},
            )
          }
        }
      }
    }

    compose.onNodeWithText("shop@example.com").assertIsDisplayed()
    compose.onNodeWithTag(AccountScreenTags.PROFILE).performScrollToNode(hasTestTag(AccountScreenTags.APPEARANCE))
    compose.onNodeWithTag(AccountScreenTags.APPEARANCE).assertIsDisplayed()
    compose.onNodeWithText("हिन्दी").assertIsDisplayed().performClick()
    assertThat(chosenLang).isEqualTo("hi")
  }
}
