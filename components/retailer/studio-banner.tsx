'use client';

import { useEffect, useState } from 'react';
import { getImageProps } from 'next/image';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, ImageOff, Timer } from 'lucide-react';
import { resolveMediaUrl } from '@/lib/media/refs';
import { resolveBannerTarget } from '@/lib/retailer/banner-target';
import {
  bannerArtworkStyle,
  bannerFrameStyle,
  ctaClasses,
  parseBannerLayout,
  type BannerLayout,
} from '@/lib/storefront/banner-design';
import type { BannerCountdown } from '@/lib/storefront/banner-schedule';
import { DEFAULT_BANNER_LAYOUT } from '@/lib/storefront/banner-design';
import { cn } from '@/lib/utils/cn';

/** Legacy external URLs are served as-is; Supabase public URLs stay optimised. */
function isOptimizableImage(src: string): boolean {
  if (src.startsWith('/') && !src.startsWith('//')) return true;
  try {
    const url = new URL(src);
    return (
      url.protocol === 'https:' &&
      url.hostname.endsWith('.supabase.co') &&
      url.pathname.startsWith('/storage/v1/object/public/')
    );
  } catch {
    return false;
  }
}

/**
 * A banner ready to render.
 *
 * `layout` is OPTIONAL so a caller that has not been taught the design controls
 * (a legacy row, or a test fixture) still renders with the documented defaults
 * rather than failing. The home page always passes the parsed layout.
 */
export interface StudioBannerData {
  id: string;
  title: string;
  subtitle?: string | null;
  description?: string | null;
  badgeText?: string | null;
  altText?: string | null;
  imageUrl: string;
  imageUrlMobile?: string | null;
  linkUrl?: string | null;
  ctaLabel?: string | null;
  layout?: BannerLayout | null;
  bgColor?: string | null;
  textColor?: string | null;
  gradientFrom?: string | null;
  gradientTo?: string | null;
  overlayOpacity?: number | null;
  showCountdown?: boolean | null;
  countdown?: BannerCountdown | null;
  /** The slot this instance renders in; used for the analytics event. */
  placement: string;
}

type CountdownUnit = 'days' | 'hours' | 'minutes' | 'seconds';

const UNITS: { key: CountdownUnit; label: string }[] = [
  { key: 'days', label: 'days' },
  { key: 'hours', label: 'hrs' },
  { key: 'minutes', label: 'min' },
  { key: 'seconds', label: 'sec' },
];

const UNIT_SECONDS: Record<CountdownUnit, number> = { days: 86400, hours: 3600, minutes: 60, seconds: 1 };
const UNIT_MODULO: Record<CountdownUnit, number> = { days: 1000, hours: 24, minutes: 60, seconds: 60 };

/** One unit of a countdown, from the number of seconds still remaining. */
function countdownPart(remainingSeconds: number, unit: CountdownUnit): number {
  return Math.floor(remainingSeconds / UNIT_SECONDS[unit]) % UNIT_MODULO[unit];
}

/**
 * A published banner rendered with the Super Admin's design controls.
 *
 * Everything visual comes from the stored `layout` (parsed by the server with
 * `parseBannerLayout`), so what an operator previewed in the studio is what the
 * shop renders. Colours are inline styles built from validated `#rrggbb`
 * values, never from arbitrary stored CSS.
 *
 * The component degrades honestly:
 *   - no image → an explicit "Artwork unavailable" panel, not an empty box;
 *   - no safe link → no CTA at all;
 *   - a countdown with no end → no timer (the server returns `null`).
 */
/**
 * The artwork box.
 *
 * The ratio is a runtime value (an operator may pick any of the presets), so it
 * is applied as the CSS `aspect-ratio` property rather than a Tailwind class —
 * Tailwind cannot generate a class it never saw. `data-desktop-aspect` /
 * `data-mobile-aspect` expose the same numbers for design tests, and the
 * documented hero default (3:1) also carries its literal utility class so the
 * banner keeps the exact responsive treatment the storefront has always used.
 */
function artworkBoxClass(layout: BannerLayout, hasMobileArt: boolean): string {
  const base = 'relative w-full overflow-hidden';
  if (layout.desktopAspect !== DEFAULT_BANNER_LAYOUT.desktopAspect) return base;
  // Same responsive treatment as before: 4:3 below `sm` when the banner ships a
  // mobile rendition, 3:1 everywhere otherwise.
  return hasMobileArt ? `${base} aspect-[4/3] sm:aspect-[3/1]` : `${base} aspect-[3/1]`;
}

function withDefaults(banner: StudioBannerData): Required<Pick<StudioBannerData, 'layout'>> &
  Omit<StudioBannerData, 'layout'> & { layout: BannerLayout } {
  return { ...banner, layout: banner.layout ?? parseBannerLayout({}, 'homepage_hero').layout };
}

export function StudioBanner({ banner: raw, priority = false }: { banner: StudioBannerData; priority?: boolean }) {
  const banner = withDefaults(raw);
  const [errored, setErrored] = useState(false);
  const [remaining, setRemaining] = useState(banner.countdown?.secondsLeft ?? 0);
  const desktop = resolveMediaUrl(banner.imageUrl);
  const mobile = resolveMediaUrl(banner.imageUrlMobile);
  const hasMobileOverride = !!mobile && mobile !== desktop;

  useEffect(() => {
    if (!banner.countdown) return;
    if (remaining <= 0) return;
    const timer = window.setInterval(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [banner.countdown, remaining]);

  const target = resolveBannerTarget(banner.linkUrl);
  const primaryCtaLabel = banner.ctaLabel?.trim();
  const frameStyle = bannerFrameStyle(banner.layout, {
    bg: banner.bgColor,
    text: banner.textColor,
    gradientFrom: banner.gradientFrom,
    gradientTo: banner.gradientTo,
  });
  const artworkStyle = bannerArtworkStyle(banner.layout, 'desktop');

  let desktopProps: React.ImgHTMLAttributes<HTMLImageElement> | null = null;
  let mobileSrcSet: string | undefined;
  let mobileSizes: string | undefined;
  if (desktop && !errored) {
    const common = { alt: banner.altText || banner.title, sizes: '(max-width: 767px) 100vw, 1100px' };
    desktopProps = getImageProps({
      ...common,
      src: desktop,
      width: 1200,
      height: Math.round(1200 / Math.max(0.5, banner.layout.desktopAspect)),
      unoptimized: !isOptimizableImage(desktop),
    }).props;
    if (hasMobileOverride) {
      const mobileProps = getImageProps({
        ...common,
        src: mobile,
        width: 900,
        height: Math.round(900 / Math.max(0.5, banner.layout.mobileAspect)),
        unoptimized: !isOptimizableImage(mobile),
      }).props;
      mobileSrcSet = mobileProps.srcSet;
      mobileSizes = mobileProps.sizes;
    }
  }

  const textAlignClass =
    banner.layout.textAlign === 'center' ? 'text-center items-center' : banner.layout.textAlign === 'right' ? 'text-right items-end' : 'text-left items-start';
  const justifyClass =
    banner.layout.textVertical === 'top' ? 'justify-start' : banner.layout.textVertical === 'center' ? 'justify-center' : 'justify-end';
  const horizontalClass =
    banner.layout.textHorizontal === 'center' ? 'justify-center' : banner.layout.textHorizontal === 'right' ? 'justify-end' : 'justify-start';

  const ctaContent = (label: string, external: boolean) => (
    <>
      {label}
      {external ? <ArrowUpRight className="h-4 w-4" aria-hidden="true" /> : <ArrowRight className="h-4 w-4" aria-hidden="true" />}
    </>
  );

  return (
    <article
      className="group relative flex h-full min-w-0 flex-col overflow-hidden bg-marketing-surface"
      style={frameStyle}
      data-banner-id={banner.id}
      data-placement={banner.placement}
      data-desktop-aspect={banner.layout.desktopAspect}
      data-mobile-aspect={banner.layout.mobileAspect}
    >
      <div
        className={artworkBoxClass(banner.layout, hasMobileOverride)}
        style={{
          borderRadius: `${banner.layout.radiusPx}px`,
          ...(banner.layout.desktopAspect === DEFAULT_BANNER_LAYOUT.desktopAspect
            ? {}
            : { aspectRatio: String(banner.layout.desktopAspect) }),
        }}
      >
        {desktopProps ? (
          <picture>
            {mobileSrcSet ? <source media="(max-width: 767px)" srcSet={mobileSrcSet} sizes={mobileSizes} /> : null}
            <img
              {...desktopProps}
              alt={banner.altText || banner.title}
              loading={priority ? 'eager' : 'lazy'}
              className="h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-700"
              style={artworkStyle}
              onError={() => setErrored(true)}
            />
          </picture>
        ) : (
          <div
            className="flex w-full items-center justify-center gap-2 bg-marketing-berry-100 text-marketing-text-secondary"
            style={artworkStyle}
            role="img"
            aria-label={banner.title}
          >
            <ImageOff className="h-5 w-5" aria-hidden="true" />
            <span className="text-xs">Artwork unavailable</span>
          </div>
        )}

        {banner.overlayOpacity && banner.overlayOpacity > 0 ? (
          <div
            className="pointer-events-none absolute inset-0 bg-marketing-berry-900"
            style={{ opacity: Math.min(100, banner.overlayOpacity) / 100 }}
            aria-hidden="true"
          />
        ) : null}

        {banner.badgeText?.trim() ? (
          <span className="absolute left-3 top-3 rounded-full bg-marketing-action px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-marketing-on-action shadow-sm">
            {banner.badgeText}
          </span>
        ) : null}

        {banner.countdown && remaining > 0 ? (
          <div
            className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-marketing-berry-900/85 px-2.5 py-1 text-[10px] font-semibold text-white"
            role="timer"
            aria-live="off"
            aria-label={`Offer ends in ${banner.countdown.days} days ${banner.countdown.hours} hours`}
          >
            <Timer className="h-3 w-3" aria-hidden="true" />
            {UNITS.map((unit) => (
              <span key={unit.key} className="flex items-baseline gap-0.5">
                <span className="tabular-nums">{String(countdownPart(remaining, unit.key)).padStart(2, '0')}</span>
                <span className="text-[8px] opacity-80">{unit.label}</span>
              </span>
            ))}
          </div>
        ) : null}

        <div className={cn('absolute inset-0 flex min-w-0 flex-col p-4 sm:p-5', justifyClass, textAlignClass)}>
          <div className={cn('flex w-full min-w-0 flex-col', textAlignClass)}>
            <h2
              className="min-w-0 break-words font-bold leading-tight tracking-tight"
              style={{ fontSize: `${banner.layout.titleSizePx}px` }}
            >
              {banner.title}
            </h2>
            {banner.subtitle?.trim() ? (
              <p className="mt-1 min-w-0 break-words leading-5 opacity-90" style={{ fontSize: `${banner.layout.subtitleSizePx}px` }}>
                {banner.subtitle}
              </p>
            ) : null}
            {banner.description?.trim() ? (
              <p className="mt-1 hidden min-w-0 break-words text-xs leading-5 opacity-80 sm:block">{banner.description}</p>
            ) : null}

            <div className={cn('mt-3 flex w-full flex-wrap gap-2', horizontalClass)}>
              {target ? (
                target.external ? (
                  <a href={target.href} target="_blank" rel="noopener noreferrer" className={ctaClasses(banner.layout)}>
                    {ctaContent(primaryCtaLabel || 'Shop now', true)}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : (
                  <Link href={target.href} className={ctaClasses(banner.layout)}>
                    {ctaContent(primaryCtaLabel || 'Shop now', false)}
                  </Link>
                )
              ) : null}
              {banner.layout.ctas.map((cta, index) => {
                const secondary = resolveBannerTarget(cta.href);
                if (!secondary) return null;
                return secondary.external ? (
                  <a
                    key={`${cta.href}-${index}`}
                    href={secondary.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={ctaClasses(banner.layout, 'outline')}
                  >
                    {ctaContent(cta.label || 'More', true)}
                  </a>
                ) : (
                  <Link key={`${cta.href}-${index}`} href={secondary.href} className={ctaClasses(banner.layout, 'outline')}>
                    {ctaContent(cta.label || 'More', false)}
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
