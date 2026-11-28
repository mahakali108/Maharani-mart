package com.maharanitraders.core.designsystem.i18n

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * Bilingual string dictionary (English + Hindi) for Maha Bazar by Maharani.
 * Defaults to [English] so unit and Robolectric tests run deterministically
 * unless Hindi (`hi`) is explicitly selected in user settings or onboarding.
 */
@Immutable
data class MaharaniStringTable(
  val code: String,
  val appName: String,
  val shortName: String,
  val tagline: String,
  val splashLoading: String,
  val welcomeEyebrow: String,
  val welcomeTitle: String,
  val welcomeSubtitle: String,
  val highlightOneTitle: String,
  val highlightOneBody: String,
  val highlightTwoTitle: String,
  val highlightTwoBody: String,
  val highlightThreeTitle: String,
  val highlightThreeBody: String,
  val chooseLanguage: String,
  val chooseTheme: String,
  val themeLight: String,
  val themeDark: String,
  val themeSystem: String,
  val getStarted: String,
  val signIn: String,
  val createAccount: String,
  val loginWithPassword: String,
  val loginWithEmailOtp: String,
  val sendOtp: String,
  val verifyOtp: String,
  val resendOtp: String,
  val emailLabel: String,
  val otpCodeLabel: String,
  val showPassword: String,
  val hidePassword: String,
  val acceptTermsLabel: String,
  val tabHome: String,
  val tabProducts: String,
  val tabCart: String,
  val tabOrders: String,
  val tabAccount: String,
  val beautyZoneTitle: String,
  val beautyZoneSubtitle: String,
  val exploreBeautyZone: String,
  val buyNow: String,
  val moveToCart: String,
  val settingsAppearanceTitle: String,
  val settingsAppearanceBody: String,
  val legalNotice: String,
)

object MaharaniStrings {
  val English = MaharaniStringTable(
    code = "en",
    appName = "Maha Bazar by Maharani",
    shortName = "Maha Bazar",
    tagline = "Shop Smart. Live Better.",
    splashLoading = "Preparing your storefront…",
    welcomeEyebrow = "Welcome to Maha Bazar",
    welcomeTitle = "Shop Smart. Live Better.",
    welcomeSubtitle = "Authentic cosmetics, beauty, personal care, home care, and everyday non-food essentials with transparent wholesale & retail pricing.",
    highlightOneTitle = "Verified Brands & Beauty Zone",
    highlightOneBody = "Curated makeup, skincare, personal care, and household products.",
    highlightTwoTitle = "Smart Pack & Slab Pricing",
    highlightTwoBody = "Clear MRP, MOQ, live stock status, and instant wholesale slab savings.",
    highlightThreeTitle = "Fast Cart & Tracked Orders",
    highlightThreeBody = "Live order timeline, easy reorder, and compliant tax invoices.",
    chooseLanguage = "Language",
    chooseTheme = "Theme",
    themeLight = "Light",
    themeDark = "Dark",
    themeSystem = "System",
    getStarted = "Get Started",
    signIn = "Sign in",
    createAccount = "Apply for an account",
    loginWithPassword = "Password",
    loginWithEmailOtp = "Email OTP",
    sendOtp = "Send 6-digit OTP",
    verifyOtp = "Verify & Sign in",
    resendOtp = "Resend code",
    emailLabel = "Email address",
    otpCodeLabel = "6-digit verification code",
    showPassword = "Show",
    hidePassword = "Hide",
    acceptTermsLabel = "I agree to the Terms & Conditions and Privacy Policy",
    tabHome = "Home",
    tabProducts = "Products",
    tabCart = "Cart",
    tabOrders = "Orders",
    tabAccount = "Account",
    beautyZoneTitle = "Beauty Zone",
    beautyZoneSubtitle = "Makeup, skincare, hair care & personal care picks",
    exploreBeautyZone = "Explore Beauty Zone",
    buyNow = "Buy now",
    moveToCart = "Move to cart",
    settingsAppearanceTitle = "Language & Theme",
    settingsAppearanceBody = "Switch between English & हिन्दी and Light, Dark, or System theme.",
    legalNotice = "Operated by Ajay General (proprietorship), trading as Maharani Traders.",
  )

  val Hindi = MaharaniStringTable(
    code = "hi",
    appName = "महा बाज़ार बाय महारानी",
    shortName = "महा बाज़ार",
    tagline = "स्मार्ट खरीदारी। बेहतर ज़िंदगी।",
    splashLoading = "आपका स्टोर तैयार हो रहा है…",
    welcomeEyebrow = "महा बाज़ार में आपका स्वागत है",
    welcomeTitle = "स्मार्ट खरीदारी। बेहतर ज़िंदगी।",
    welcomeSubtitle = "प्रामाणिक कॉस्मेटिक्स, ब्यूटी, पर्सनल केयर, होम केयर और दैनिक नॉन-फूड उत्पादों की पारदर्शी थोक व खुदरा खरीदारी।",
    highlightOneTitle = "प्रामाणिक ब्रांड्स और ब्यूटी ज़ोन",
    highlightOneBody = "मेकअप, स्किनकेयर, पर्सनल केयर और होम केयर का भरोसेमंद संग्रह।",
    highlightTwoTitle = "स्मार्ट पैक और थोक स्लैब मूल्य",
    highlightTwoBody = "स्पष्ट एमआरपी, न्यूनतम ऑर्डर मात्रा (MOQ), लाइव स्टॉक और स्लैब बचत।",
    highlightThreeTitle = "तेज़ कार्ट और लाइव ऑर्डर ट्रैकिंग",
    highlightThreeBody = "ऑर्डर टाइमलाइन, आसान री-ऑर्डर और GST चालान।",
    chooseLanguage = "भाषा",
    chooseTheme = "थीम",
    themeLight = "लाइट",
    themeDark = "डार्क",
    themeSystem = "सिस्टम",
    getStarted = "शुरू करें",
    signIn = "साइन इन करें",
    createAccount = "नया खाता खोलें",
    loginWithPassword = "पासवर्ड",
    loginWithEmailOtp = "ईमेल ओटीपी",
    sendOtp = "6-अंकों का ओटीपी भेजें",
    verifyOtp = "सत्यापित करें और लॉगिन करें",
    resendOtp = "कोड पुनः भेजें",
    emailLabel = "ईमेल पता",
    otpCodeLabel = "6-अंकों का सत्यापन कोड",
    showPassword = "दिखाएँ",
    hidePassword = "छिपाएँ",
    acceptTermsLabel = "मैं नियम व शर्तें और गोपनीयता नीति स्वीकार करता/करती हूँ",
    tabHome = "होम",
    tabProducts = "उत्पाद",
    tabCart = "कार्ट",
    tabOrders = "ऑर्डर",
    tabAccount = "खाता",
    beautyZoneTitle = "ब्यूटी ज़ोन",
    beautyZoneSubtitle = "मेकअप, स्किनकेयर, हेयर केयर और पर्सनल केयर संग्रह",
    exploreBeautyZone = "ब्यूटी ज़ोन देखें",
    buyNow = "अभी खरीदें",
    moveToCart = "कार्ट में डालें",
    settingsAppearanceTitle = "भाषा और थीम सेटिंग्स",
    settingsAppearanceBody = "अंग्रेज़ी या हिन्दी और लाइट, डार्क या सिस्टम थीम चुनें।",
    legalNotice = "अजय जनरल (प्रोप्राइटरशिप) द्वारा संचालित, व्यापारिक नाम महारानी ट्रेडर्स।",
  )

  fun forCode(code: String): MaharaniStringTable = if (code == "hi") Hindi else English
}

@Immutable
data class AppUiPreferencesState(
  val themeMode: String = "system",
  val languageCode: String = "en",
  val onThemeModeChange: (String) -> Unit = {},
  val onLanguageChange: (String) -> Unit = {},
)

object MaharaniText {
  val LocalStrings = staticCompositionLocalOf { MaharaniStrings.English }
  val LocalUiPreferences = staticCompositionLocalOf { AppUiPreferencesState() }

  val current: MaharaniStringTable
    @Composable
    @ReadOnlyComposable
    get() = LocalStrings.current

  val uiPreferences: AppUiPreferencesState
    @Composable
    @ReadOnlyComposable
    get() = LocalUiPreferences.current
}

