'use client';

import { useMemo } from 'react';
import { ImageOff, Monitor, Smartphone, Tablet } from 'lucide-react';
import type { BannerLayout } from '@/lib/storefront/banner-design';
import { DEFAULT_BANNER_LAYOUT } from '@/lib/storefront/banner-design';
import { checkBannerDestination } from '@/lib/admin/banner-studio';
import { cn } from '@/lib/utils/cn';

/**
 * Live canvas preview for the banner studio.
 *
 * The preview is not a picture of a banner: it draws the SAME layout object the
 * storefront renderer consumes, so an operator sees the real crop, focal point,
 * overlay, typography and CTA shape before publishing. What it cannot show
 * faithfully — an unresolved image URL — is called out instead of mocked.
 *
 * Widths are real: the phone frame is 375 px of logical space scaled to fit, the
 * tablet 768 px, the desktop frame 1080 px, matching the documented artwork
 * standard (desktop 1080×360, mobile 1200×900).
 */
export interface CanvasPreviewData {
  title: string;
  subtitle?: string | null;
  description?: string | null;
  badgeText?: string | null;
  ctaLabel?: string | null;
  linkUrl?: string | null;
  imageUrl?: string | null;
  imageUrlMobile?: string | null;
  bgColor?: string | null;
  textColor?: string | null;
  gradientFrom?: string | null;
  gradientTo?: string | null;
  overlayOpacity?: number | null;
}

type Device = 'mobile' | 'tablet' | 'desktop';

const FRAMES: { id: Device; label: string; width: number; height: number; icon: typeof Monitor }[] = [
  { id: 'mobile', label: 'Mobile', width: 375, height: 240, icon: Smartphone },
  { id: 'tablet', label: 'Tablet', width: 768, height: 300, icon: Tablet },
  { id: 'desktop', label: 'Desktop', width: 1080, height: 360, icon: Monitor },
];

export function BannerCanvasPreview({
  banner,
  layout,
  device,
  onDeviceChange,
}: {
  banner: CanvasPreviewData;
  layout: BannerLayout;
  device: Device;
  onDeviceChange: (device: Device) => void;
}) {
  const destination = useMemo(() => checkBannerDestination(banner.linkUrl), [banner.linkUrl]);
  const frame = FRAMES.find((entry) => entry.id === device) ?? { id: 'desktop', label: 'Desktop', width: 1080, height: 360, icon: Monitor };
  const usesMobileArt = device !== 'desktop' && !!banner.imageUrlMobile;
  const artwork = usesMobileArt ? banner.imageUrlMobile : banner.imageUrl;
  const aspect = device === 'desktop' ? layout.desktopAspect : layout.mobileAspect;

  const background = banner.gradientFrom && banner.gradientTo
    ? `linear-gradient(135deg, ${banner.gradientFrom}, ${banner.gradientTo})`
    : banner.bgColor ?? undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-ink-200 bg-white p-0.5" role="tablist" aria-label="Preview device">
          {FRAMES.map((entry) => {
            const Icon = entry.icon;
            const active = entry.id === device;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onDeviceChange(entry.id)}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-xs font-semibold transition',
                  active ? 'bg-ink-900 text-white shadow-sm' : 'text-ink-600 hover:text-ink-900'
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {entry.label}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-ink-500">
          {frame.width} × {frame.height} px · ratio {aspect.toFixed(2)}:1
        </p>
      </div>

      {/* Real frame: fixed max width per device, real aspect ratio inside. */}
      <div
        className={cn(
          'mx-auto overflow-hidden rounded-xl border border-ink-200 bg-ink-50 p-1.5',
          device === 'mobile' ? 'max-w-[375px]' : device === 'tablet' ? 'max-w-[640px]' : 'max-w-full'
        )}
        data-preview-device={device}
        data-preview-aspect={aspect}
      >
        <article
          className="relative w-full overflow-hidden"
          style={{
            aspectRatio: String(aspect),
            borderRadius: `${layout.radiusPx}px`,
            background,
            borderWidth: layout.borderPx,
            borderStyle: layout.borderPx > 0 ? 'solid' : undefined,
            borderColor: layout.ctaBg ?? undefined,
            boxShadow: layout.shadow === 'none' ? undefined : shadowFor(layout.shadow),
          }}
        >
          {artwork ? (
            // An operator's freshly-typed URL must render without the optimizer
            // round trip (and may not be a URL `next/image` accepts at all).
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={artwork}
              alt=""
              className="absolute inset-0 h-full w-full"
              style={{
                objectFit: 'cover',
                transform: layout.zoom > 100 ? `scale(${layout.zoom / 100})` : undefined,
                objectPosition: `${layout.focalX}% ${layout.focalY}%`,
              }}
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-ink-100 text-ink-400">
              <ImageOff className="h-5 w-5" aria-hidden="true" />
              <p className="text-[11px] font-medium">Artwork not uploaded yet</p>
            </div>
          )}

          {(banner.overlayOpacity ?? 0) > 0 ? (
            <div
              className="absolute inset-0"
              aria-hidden="true"
              style={{ background: `rgba(15,23,42,${(banner.overlayOpacity ?? 0) / 100})` }}
            />
          ) : null}

          <div
            className={cn(
              'relative flex h-full w-full flex-col gap-1.5 p-4',
              layout.textAlign === 'center' ? 'items-center text-center' : layout.textAlign === 'right' ? 'items-end text-right' : 'items-start text-left',
              layout.textVertical === 'top' ? 'justify-start' : layout.textVertical === 'bottom' ? 'justify-end' : 'justify-center'
            )}
            style={{ color: banner.textColor ?? '#ffffff' }}
          >
            {banner.badgeText ? (
              <span
                className="inline-flex w-fit rounded-full bg-white/95 px-2 py-0.5 font-bold text-ink-900"
                style={{ fontSize: '10px' }}
              >
                {banner.badgeText}
              </span>
            ) : null}
            {banner.title ? (
              <p
                className="max-w-[92%] font-bold leading-tight"
                style={{ fontSize: `${Math.max(12, layout.titleSizePx * (device === 'mobile' ? 0.5 : device === 'tablet' ? 0.75 : 1))}px` }}
              >
                {banner.title}
              </p>
            ) : null}
            {banner.subtitle ? (
              <p
                className="max-w-[88%] leading-snug opacity-95"
                style={{ fontSize: `${Math.max(10, layout.subtitleSizePx * (device === 'mobile' ? 0.6 : 0.85))}px` }}
              >
                {banner.subtitle}
              </p>
            ) : null}
            {banner.ctaLabel && destination.ok ? (
              <span
                className="mt-1 inline-flex w-fit items-center font-bold"
                style={{
                  fontSize: `${layout.ctaSize === 'sm' ? 11 : layout.ctaSize === 'lg' ? 13 : 12}px`,
                  padding: `${layout.ctaSize === 'sm' ? 6 : layout.ctaSize === 'lg' ? 10 : 8}px ${layout.ctaSize === 'sm' ? 12 : layout.ctaSize === 'lg' ? 22 : 16}px`,
                  borderRadius: `${layout.ctaShape === 'pill' ? 999 : layout.ctaShape === 'square' ? 4 : 10}px`,
                  background: layout.ctaBg ?? '#7c3aed',
                  color: layout.ctaTextColor ?? '#ffffff',
                }}
              >
                {banner.ctaLabel}
              </span>
            ) : null}
          </div>
        </article>
      </div>

      {/* Honest feedback instead of a silent no-op at publish time. */}
      <ul className="space-y-1 text-[11px]">
        {!banner.imageUrl ? (
          <li className="rounded-md bg-amber-50 px-2.5 py-1.5 font-medium text-amber-800">
            Desktop artwork is required — upload it in the artwork panel.
          </li>
        ) : null}
        {device !== 'desktop' && !banner.imageUrlMobile && banner.imageUrl ? (
          <li className="rounded-md bg-ink-50 px-2.5 py-1.5 text-ink-600">
            No mobile artwork yet; the desktop image is shown at the mobile ratio.
          </li>
        ) : null}
        {banner.ctaLabel && !destination.ok ? (
          <li className="rounded-md bg-amber-50 px-2.5 py-1.5 font-medium text-amber-800">
            {destination.message ?? 'This link is not a valid destination.'} The button is hidden until it is.
          </li>
        ) : null}
        {!banner.title?.trim() ? (
          <li className="rounded-md bg-amber-50 px-2.5 py-1.5 font-medium text-amber-800">A title is required to publish.</li>
        ) : null}
      </ul>
    </div>
  );
}

function shadowFor(shadow: BannerLayout['shadow']): string | undefined {
  switch (shadow) {
    case 'sm':
      return '0 1px 2px rgba(15,23,42,0.12)';
    case 'md':
      return '0 4px 12px rgba(15,23,42,0.16)';
    case 'lg':
      return '0 12px 32px rgba(15,23,42,0.22)';
    default:
      return undefined;
  }
}

/** The layout the preview should start from when a banner has no saved design. */
export const PREVIEW_DEFAULT_LAYOUT = DEFAULT_BANNER_LAYOUT;
