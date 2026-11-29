// Generated from design/tokens.json. Do not edit by hand.
package com.maharanitraders.core.designsystem.theme

import androidx.compose.ui.graphics.Color

/** Shared web/native colour registry. Semantic aliases below are the preferred UI API. */
object MaharaniPalette {
  // Primary interaction and Maha Bazar Theme 8 Royal-to-Deep Purple identity. Use the deep core for buttons, selected navigation, links, and prices; reserve light stops for quiet selected surfaces and 900/950 for dark mode.
  val Violet50 = Color(0xFFFFF0F8)
  val Violet100 = Color(0xFFFCE4F3)
  val Violet200 = Color(0xFFF5C6E8)
  val Violet300 = Color(0xFFE59DF2)
  val Violet400 = Color(0xFFC35DE8)
  val Violet500 = Color(0xFF9B1FD4)
  val Violet600 = Color(0xFF7900B8)
  val Violet700 = Color(0xFF610894)
  val Violet800 = Color(0xFF4B126F)
  val Violet900 = Color(0xFF24152F)
  val Violet950 = Color(0xFF160D20)

  // Maha Bazar identity magenta (#E6008D). Mirrors the approved Theme 8 `berry` ramp in design/marketing-tokens.json verbatim, so the native gradient and the marketing surfaces cannot drift apart. Use 500 for the hero gradient start and the brand accent; use the light stops for pink surfaces behind dark plum text. Never use it for error states.
  val Magenta50 = Color(0xFFFFF0F8)
  val Magenta100 = Color(0xFFFCE4F3)
  val Magenta200 = Color(0xFFF9C6E5)
  val Magenta300 = Color(0xFFF581C8)
  val Magenta400 = Color(0xFFF04DB0)
  val Magenta500 = Color(0xFFE6008D)
  val Magenta600 = Color(0xFFC40078)
  val Magenta700 = Color(0xFF7900B8)
  val Magenta800 = Color(0xFF4B126F)
  val Magenta900 = Color(0xFF24152F)
  val Magenta950 = Color(0xFF160D20)

  // Low-chroma supporting surfaces for selected rows, calm error notices, account shortcuts, and premium merchandising. Dark stops are reserved for contrast, not large decorative fills.
  val Lavender50 = Color(0xFFFBFAFF)
  val Lavender100 = Color(0xFFF3F0FF)
  val Lavender200 = Color(0xFFE9E2FF)
  val Lavender300 = Color(0xFFD6CCFA)
  val Lavender400 = Color(0xFFB9A9E8)
  val Lavender500 = Color(0xFF9A88D3)
  val Lavender600 = Color(0xFF7867B4)
  val Lavender700 = Color(0xFF5C4F8D)
  val Lavender800 = Color(0xFF473D6E)
  val Lavender900 = Color(0xFF332C50)
  val Lavender950 = Color(0xFF201B34)

  // High-contrast text, headings, operational data, and the Theme 8 dark application shell. The 500 stop is the preferred secondary-text colour on light surfaces.
  val Navy50 = Color(0xFFF8F4FC)
  val Navy100 = Color(0xFFEFE8F6)
  val Navy200 = Color(0xFFDCD1E8)
  val Navy300 = Color(0xFFB9A9CC)
  val Navy400 = Color(0xFF87779B)
  val Navy500 = Color(0xFF5E5270)
  val Navy600 = Color(0xFF4A3F5C)
  val Navy700 = Color(0xFF372C49)
  val Navy800 = Color(0xFF2B1E3B)
  val Navy900 = Color(0xFF24152F)
  val Navy950 = Color(0xFF160D20)

  // Cool, quiet interface neutrals for separators, table bands, disabled controls, and low-emphasis supporting content.
  val Slate50 = Color(0xFFFCFBFE)
  val Slate100 = Color(0xFFF6F5FA)
  val Slate200 = Color(0xFFE8E5F0)
  val Slate300 = Color(0xFFD3D0DF)
  val Slate400 = Color(0xFF8B91A5)
  val Slate500 = Color(0xFF69738A)
  val Slate600 = Color(0xFF525D74)
  val Slate700 = Color(0xFF3C4760)
  val Slate800 = Color(0xFF2A354D)
  val Slate900 = Color(0xFF1B263E)
  val Slate950 = Color(0xFF10192C)

  // Warm page backgrounds and calm merchandising surfaces. Ivory is a background family; use navy or slate for text rather than the darker decorative stops.
  val Ivory50 = Color(0xFFFFFEFB)
  val Ivory100 = Color(0xFFFFFBF4)
  val Ivory200 = Color(0xFFF9F3E8)
  val Ivory300 = Color(0xFFF0E7D7)
  val Ivory400 = Color(0xFFE5D8C2)
  val Ivory500 = Color(0xFFCFBD9F)
  val Ivory600 = Color(0xFFB49E7A)
  val Ivory700 = Color(0xFF927958)
  val Ivory800 = Color(0xFF6C593F)
  val Ivory900 = Color(0xFF4D402F)
  val Ivory950 = Color(0xFF2E261C)

  // Positive, in-stock, completed, and verified states. Use dark mint for text/icons and pale mint for status containers; always retain a visible label or icon.
  val Mint50 = Color(0xFFF3FBF6)
  val Mint100 = Color(0xFFE8F7EE)
  val Mint200 = Color(0xFFDDF4E7)
  val Mint300 = Color(0xFFBFE9D2)
  val Mint400 = Color(0xFF91D6B0)
  val Mint500 = Color(0xFF63BA8D)
  val Mint600 = Color(0xFF3B986C)
  val Mint700 = Color(0xFF287552)
  val Mint800 = Color(0xFF1D5A3F)
  val Mint900 = Color(0xFF143E2C)
  val Mint950 = Color(0xFF0B271C)

  // Informational and delivery context, such as service-area notes, schedules, and neutral progress. It is not the primary action colour.
  val Sky50 = Color(0xFFF3F9FE)
  val Sky100 = Color(0xFFE7F3FD)
  val Sky200 = Color(0xFFDCEEFF)
  val Sky300 = Color(0xFFBADDF5)
  val Sky400 = Color(0xFF8BC6E8)
  val Sky500 = Color(0xFF5BA5D1)
  val Sky600 = Color(0xFF3584B4)
  val Sky700 = Color(0xFF286B94)
  val Sky800 = Color(0xFF205475)
  val Sky900 = Color(0xFF173D56)
  val Sky950 = Color(0xFF0E2638)

  // Soft merchandising and campaign surfaces. Pair its pale stops with dark navy text; the darker stops support small offer labels and icons.
  val Peach50 = Color(0xFFFFF9F4)
  val Peach100 = Color(0xFFFFF1E6)
  val Peach200 = Color(0xFFFFE8D6)
  val Peach300 = Color(0xFFFFD7BB)
  val Peach400 = Color(0xFFF5B98F)
  val Peach500 = Color(0xFFE59862)
  val Peach600 = Color(0xFFCA743C)
  val Peach700 = Color(0xFFA85C2A)
  val Peach800 = Color(0xFF7F4725)
  val Peach900 = Color(0xFF58341F)
  val Peach950 = Color(0xFF342014)

  // Accent Gold (#FFD84D at 300), warnings, time-sensitive notices, and configured offers. Amber is distinct from the primary action family and should be accompanied by plain-language status text.
  val Amber50 = Color(0xFFFFFBF0)
  val Amber100 = Color(0xFFFFF4D6)
  val Amber200 = Color(0xFFFFE89E)
  val Amber300 = Color(0xFFFFD84D)
  val Amber400 = Color(0xFFF5B840)
  val Amber500 = Color(0xFFD99617)
  val Amber600 = Color(0xFFAF760A)
  val Amber700 = Color(0xFF8A5A05)
  val Amber800 = Color(0xFF684300)
  val Amber900 = Color(0xFF483000)
  val Amber950 = Color(0xFF2B1C00)

  // Utility neutral scale for quiet dividers, empty states, outlines, and monochrome iconography. Do not use its light stops for small text.
  val Stone50 = Color(0xFFFBFBFC)
  val Stone100 = Color(0xFFF1F2F4)
  val Stone200 = Color(0xFFE1E4E9)
  val Stone300 = Color(0xFFC8CFD8)
  val Stone400 = Color(0xFFA1AAB8)
  val Stone500 = Color(0xFF7B8797)
  val Stone600 = Color(0xFF626D7C)
  val Stone700 = Color(0xFF4C5665)
  val Stone800 = Color(0xFF38414E)
  val Stone900 = Color(0xFF252D39)
  val Stone950 = Color(0xFF131A24)

  // Theme 8 soft pink (#FFF0F8) accents for beauty/personal-care categories and occasional lifestyle surfaces. Every stop is a light background; pair with high-contrast purple or dark plum text.
  val PastelPink50 = Color(0xFFFFFAFD)
  val PastelPink100 = Color(0xFFFFF0F8)
  val PastelPink200 = Color(0xFFFBE0F0)
  val PastelPink300 = Color(0xFFF3CFE6)
  val PastelPink400 = Color(0xFFE8C6DF)

  // Essential surface and overlay values used sparingly by the system.
  val FoundationWhite = Color(0xFFFFFFFF)
  val FoundationBlack = Color(0xFF000000)

  // Semantic aliases shared with web CSS custom properties.
  /** Default primary button, price emphasis, and selected control. */
  val ActionPrimary = Violet600
  /** Hover/pressed primary action. */
  val ActionHover = Violet700
  /** Visible keyboard focus ring. */
  val ActionFocus = Violet500
  /** Text and icons on primary violet actions. */
  val ActionOnPrimary = FoundationWhite
  /** Storefront and operational workspace page background. */
  val SurfacePage = Ivory100
  /** Card, dialog, and table body surface. */
  val SurfaceCard = FoundationWhite
  /** Quiet warm inset surface. */
  val SurfaceSubtle = Ivory50
  /** Selected row or secondary selection surface. */
  val SurfaceSelected = Lavender100
  /** Default card and form border. */
  val SurfaceBorder = Slate200
  /** Optional beauty and personal-care category tile surface. */
  val SurfaceBeauty = PastelPink100
  /** Primary headings, labels, and body content. */
  val TextPrimary = Navy900
  /** Secondary body copy on white/ivory surfaces. */
  val TextSecondary = Navy500
  /** Low-emphasis but readable supporting text. */
  val TextMuted = Navy600
  /** Text on dark or saturated controls. */
  val TextInverse = FoundationWhite
  /** In-stock, completed, and verified state text. */
  val StatusSuccessText = Mint800
  /** Positive status container. */
  val StatusSuccessSurface = Mint50
  /** Positive status outline. */
  val StatusSuccessBorder = Mint200
  /** Warning state text and icons. */
  val StatusWarningText = Amber800
  /** Warning state container. */
  val StatusWarningSurface = Amber50
  /** Warning state outline. */
  val StatusWarningBorder = Amber200
  /** Informational and delivery state text. */
  val StatusInfoText = Sky800
  /** Informational state container. */
  val StatusInfoSurface = Sky50
  /** Informational state outline. */
  val StatusInfoBorder = Sky200
  /** Error/validation text. Pair with an explicit label or icon; not colour alone. */
  val StatusErrorText = Navy800
  /** Neutral lavender validation and failure surface. */
  val StatusErrorSurface = Lavender50
  /** Neutral lavender validation outline. */
  val StatusErrorBorder = Lavender300
  /** Error icon colour, intentionally non-red. */
  val StatusErrorIcon = Navy700
  /** Out-of-stock label; always shown as text. */
  val StatusOutOfStockText = Navy700
  /** Neutral out-of-stock container. */
  val StatusOutOfStockSurface = Slate100
  /** Neutral out-of-stock outline. */
  val StatusOutOfStockBorder = Slate300
  /** Offer label text on pale peach. */
  val OfferText = Peach800
  /** Offer and merchandising surface. */
  val OfferSurface = Peach100
  /** Primary operational chart series. */
  val ChartPrimary = Violet600
  /** Positive operational chart series. */
  val ChartSuccess = Mint700
  /** Threshold or warning chart series. */
  val ChartWarning = Amber700
  /** Chart guides and neutral tracks. */
  val ChartNeutral = Slate300
  /** High-visibility keyboard focus outline. */
  val FocusOutline = Violet600
  /** Disabled control text; disabled state also uses shape/opacity and remains legible. */
  val DisabledText = Slate600
  /** Disabled control surface. */
  val DisabledSurface = Slate100
  /** Maha Bazar identity magenta — hero gradient start and brand accent. Pair with white or violet.600. */
  val BrandMagenta = Magenta500
}
