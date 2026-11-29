'use client';

import { BannerSlot } from '@/components/retailer/banner-slot';
import type { BannerLayout } from '@/lib/storefront/banner-design';
import type { BannerCountdown } from '@/lib/storefront/banner-schedule';

export interface PromoBannerData {
  id: string;
  title: string;
  image_url: string;
  /** Optional 4:3 mobile rendition; the desktop artwork is the fallback. */
  image_url_mobile?: string | null;
  /**
   * Optional PWA-specific artwork (0115). When set it replaces the breakpoint
   * pair entirely, because an operator who supplies one browser rendition means
   * "use this in the browser" — not "use it below 768px".
   */
  image_url_pwa?: string | null;
  link_url: string | null;
  subtitle?: string | null;
  description?: string | null;
  badge_text?: string | null;
  alt_text?: string | null;
  cta_label?: string | null;
  /** Design controls parsed by the server (0113). Omitted for a legacy row. */
  layout?: BannerLayout | null;
  bg_color?: string | null;
  text_color?: string | null;
  gradient_from?: string | null;
  gradient_to?: string | null;
  overlay_opacity?: number | null;
  countdown?: BannerCountdown | null;
  placement?: string;
}

/**
 * Swipeable banner carousel — the stable entry point for the home hero.
 *
 * Behaviour is unchanged from the component this replaces (same cell for every
 * slide so the tallest slide reserves the height, invisible and untabbable
 * inactive slides, swipe + arrows + dots, pausable auto-rotation that respects
 * reduced motion and tab visibility, and NOTHING rendered when no banner is
 * live). The mechanics now live in `BannerSlot`, shared with every other
 * placement, so the web hero, the category slot, the Deals rail and the native
 * payload cannot drift apart.
 */
export function PromoCarousel({
  banners,
  surface = 'web',
  placement = 'homepage_hero',
  compact = false,
}: {
  banners: PromoBannerData[];
  surface?: 'web' | 'pwa';
  placement?: string;
  compact?: boolean;
}) {
  return (
    <BannerSlot
      compact={compact}
      surface={surface}
      banners={banners.map((banner) => ({
        id: banner.id,
        title: banner.title,
        subtitle: banner.subtitle ?? null,
        description: banner.description ?? null,
        badgeText: banner.badge_text ?? null,
        altText: banner.alt_text ?? null,
        imageUrl: banner.image_url_pwa ?? banner.image_url,
        imageUrlMobile: banner.image_url_pwa ?? banner.image_url_mobile ?? null,
        linkUrl: banner.link_url,
        ctaLabel: banner.cta_label ?? null,
        layout: banner.layout ?? null,
        bgColor: banner.bg_color ?? null,
        textColor: banner.text_color ?? null,
        gradientFrom: banner.gradient_from ?? null,
        gradientTo: banner.gradient_to ?? null,
        overlayOpacity: banner.overlay_opacity ?? null,
        countdown: banner.countdown ?? null,
        placement: banner.placement ?? placement,
      }))}
    />
  );
}
