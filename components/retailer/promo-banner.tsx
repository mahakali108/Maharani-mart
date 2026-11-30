'use client';

import { StudioBanner } from '@/components/retailer/studio-banner';
import type { BannerLayout } from '@/lib/storefront/banner-design';

/**
 * The storefront banner.
 *
 * The rendering moved to `StudioBanner` (0113) so the Super Admin's design
 * controls — focal point, aspect ratio, typography, CTA shape, overlay, badge,
 * countdown and extra CTAs — apply on every surface, not only the hero. This
 * component remains the stable, documented entry point for the columns a banner
 * has always had (`title`, `image_url`, `link_url`, `cta_label`), so existing
 * callers and tests keep working unchanged: with no layout supplied the
 * documented defaults reproduce the previous 3:1 artwork exactly.
 *
 * Artwork standards (unchanged):
 *   - desktop 1080 × 360 px (3:1), always cropped with object-fit: cover;
 *   - mobile  1200 × 900 px (4:3), optional. When no mobile rendition exists the
 *     desktop image is used at 3:1.
 *
 * `<picture>` picks ONE rendition at the viewport level, so a phone never
 * downloads the desktop artwork as well.
 */
export function PromoBanner({
  title,
  subtitle,
  description,
  badgeText,
  altText,
  imageUrl,
  imageUrlMobile,
  linkUrl,
  ctaLabel,
  layout,
  bgColor,
  textColor,
  overlayOpacity,
  countdown,
  priority = false,
  placement = 'homepage_hero',
}: {
  title: string;
  subtitle?: string | null;
  description?: string | null;
  badgeText?: string | null;
  altText?: string | null;
  imageUrl: string;
  imageUrlMobile?: string | null;
  linkUrl?: string | null;
  ctaLabel?: string | null;
  /** Parsed design controls; omitted for a legacy row (defaults apply). */
  layout?: BannerLayout | null;
  bgColor?: string | null;
  textColor?: string | null;
  overlayOpacity?: number | null;
  countdown?: React.ComponentProps<typeof StudioBanner>['banner']['countdown'];
  priority?: boolean;
  placement?: string;
}) {
  return (
    <StudioBanner
      priority={priority}
      banner={{
        id: `promo-${placement}-${title}`,
        title,
        subtitle,
        description,
        badgeText,
        altText,
        imageUrl,
        imageUrlMobile,
        linkUrl,
        ctaLabel,
        layout,
        bgColor,
        textColor,
        overlayOpacity,
        countdown,
        placement,
      }}
    />
  );
}
