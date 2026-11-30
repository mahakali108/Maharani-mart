# Maha Bazar by Maharani — Theme 8 visual system

This document describes the shared design tokens in [`design/tokens.json`](../design/tokens.json) and [`design/marketing-tokens.json`](../design/marketing-tokens.json). Run `node scripts/generate-design-tokens.mjs` and `node scripts/generate-marketing-tokens.mjs` after changing them to regenerate the web custom properties and Android Compose palette. The parity test verifies that generated outputs match the registries.

## Visual language (Approved Theme 8 — Pink + Purple Gradient)

Maha Bazar by Maharani ("Shop Smart. Live Better.") uses **Theme 8 (Pink + Purple Gradient)**:
- Primary Magenta / Pink: `#E6008D`
- Royal Purple: `#7900B8`
- Deep Purple: `#4B126F`
- Soft Pink Surface: `#FFF0F8`
- White Surface: `#FFFFFF`
- Dark Background: `#160D20`
- Dark Surface: `#24152F`
- Accent Gold: `#FFD84D`

Neutral ivory and crisp white surfaces remain the default page and card canvas in Light Mode (`#160D20` background and `#24152F` card surface in Dark Mode) so the storefront stays balanced, clean, modern, and trustworthy rather than excessively pink. Crimson, scarlet, and red alert hues remain prohibited across code and raster assets.

## Theme modes and bilingual typography

- **Theme modes**: `Light`, `Dark`, and `System Default` are supported across Web PWA, Desktop, and Native Android with persistent user preference storage and WCAG-compliant contrast in both Light and Dark palettes.
- **Languages**: Full `English` (`en`) and `हिन्दी` (`hi`) localisation is supported with Devanagari-safe line heights (`1.62` body, `1.38` headings) and offline-safe system/self-hosted font stacks.
- **Brand mark**: Shopping Bag Option 2 — clean modern shopping bag icon with a 3-point Accent Gold (`#FFD84D`) Maharani crown emblem on the Pink-to-Purple gradient tile.

## Palette families

The registry contains **128 documented palette tokens across 13 coherent families** plus **40 semantic role aliases**. The scales are options for components, not a palette to display all at once.

| Family | Purpose | Common use |
| --- | --- | --- |
| `violet` | Primary identity and interaction | `violet.600` actions; `violet.700` hover; `violet.500` focus |
| `lavender` | Quiet violet surfaces | Selection, account shortcuts, neutral validation/error containers |
| `navy` | Readable text and dark chrome | `navy.900` primary text; `navy.500` secondary text |
| `slate` | Borders and cool UI neutrals | `slate.200` borders; subtle table surfaces |
| `ivory` | Warm page surfaces | `ivory.100` page canvas; cards stay white |
| `mint` | Positive/in-stock statuses | Dark text/icons on a pale mint surface |
| `sky` | Information and delivery | Delivery area notes, schedule facts, neutral progress |
| `peach` | Merchandising | Pale campaign surfaces and offer labels |
| `amber` | Warnings and configured offers | Explicit warning/expiry states with a text label |
| `stone` | Utility neutrals | Quiet outlines, empty states, monochrome icons |
| `pastelPink` | Soft pastel category accents only | Light beauty/personal-care tiles; never body text or actions |
| `foundation` | White and black | Card surfaces and image/scrim compositing |

Each palette token has a family-level use note next to its value in `design/tokens.json`; generated CSS and Kotlin preserve that documentation.

## Semantic aliases

Prefer semantic aliases over raw palette values: `action.primary`, `surface.page`, `surface.card`, `text.primary`, `text.secondary`, `status.success.*`, `status.warning.*`, `status.info.*`, `status.error.*`, `status.outOfStock.*`, `offer.*`, `chart.*`, and `focus.outline`. Tailwind's `primary`, `action`, `mint`, `sky`, `peach`, `amber`, `lavender`, `ivory`, `slate`, and `ink` scales are compatibility-friendly views of the same registry.

## Marketing palette (web only)

The retailer home hero, the promotional banner card and its carousel chrome use a **berry** palette that is intentionally outside the platform registry:

| Token | Value | Use |
| --- | --- | --- |
| `marketing.surface` | `#FFF1F7` | Hero / marketing band background |
| `marketing.surface-accent` | `#FCE7F3` | Berry tile and quiet highlight |
| `marketing.action` | `#BE185D` | Marketing call to action |
| `marketing.action-hover` | `#9D174D` | Hover/pressed call to action |
| `marketing.heading` | `#831843` | Marketing headings |
| `marketing.text` | `#27272A` | Body text on marketing surfaces |
| `marketing.text-secondary` | `#52525B` | Supporting copy |
| `marketing.success` | `#047857` | Assurance icon/text |

Rules:

- These values live in `design/marketing-tokens.json` and are generated into `app/marketing-tokens.generated.css` by `node scripts/generate-marketing-tokens.mjs`. **Never** hand-edit the generated file.
- They are **not** part of the shared 117-token registry and are never written to the Compose `Color.kt`, because the native app is outside this work and the platform palette intentionally excludes saturated pink/red branding.
- `marketing-*` Tailwind utilities are restricted by `tests/design-system-contract.test.ts` to `components/retailer/home-content.tsx`, `promo-banner.tsx` and `promo-carousel.tsx`. Operational surfaces (catalogue, cart, checkout, orders, admin, seller) keep the violet semantic system.
- The generated marketing CSS is the single, exact-filename exception to the prohibited-colour audit; every other source file remains fully audited.

## Accessibility and responsive rules

- Automated WCAG contrast tests enforce 4.5:1 for normal text and 3:1 for the focus outline; primary text on the page is held to 7:1. Large icon/illustration areas are not treated as text.
- Keyboard focus uses a 3px violet outline with offset. Components may provide an equally visible Tailwind focus ring.
- Buttons and compact controls preserve minimum 44px web targets; Compose navigation and actions use the existing 48dp sizing contract.
- Storefront content must remain usable at 320, 360, 390, 768, 1024, and 1440 CSS pixels. Product imagery always has a labelled fallback; actual product, brand, category, promotion, price, stock, pack, and MOQ content is backend-owned.
- Four mobile category shortcuts use separate pastel surfaces; other category rows rotate only through the same approved family set.
- No decorative gradients or banners may imply a live offer. The promotional carousel renders only actual active and published server-provided banners.
- Banner artwork: 1080 × 360 px (3:1) desktop, optional 1200 × 900 px (4:3) mobile rendition; both are cropped with `object-fit: cover`, never stretched.

## Native mapping

Jetpack Compose maps Material `primary` and selected navigation to violet, warm ivory to the page, navy to text, mint/sky/amber to their semantic states, and neutral lavender/slate to errors and out-of-stock labels. Native screens remain Kotlin + Compose and keep the existing API, authentication/session, cart, order, account, RLS, and business-rule flows intact.
