'use client';

import { useId, useState } from 'react';
import { BRAND } from '@/lib/brand';
import { isRenderableMediaRef } from '@/lib/media/refs';
import { cn } from '@/lib/utils/cn';

export interface MahaBazarLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  showWordmark?: boolean;
  showTagline?: boolean;
  tagline?: string;
  /** Use 'inverse' on saturated Pink-Purple gradient or dark splash surfaces. */
  variant?: 'default' | 'inverse';
  /** Optional Super Admin published logo path/URL from Branding Studio. */
  customLogoUrl?: string | null;
  nameOverride?: string | null;
  className?: string;
}

const MARK_SIZES: Record<NonNullable<MahaBazarLogoProps['size']>, string> = {
  xs: 'h-7 w-7 rounded-lg',
  sm: 'h-9 w-9 rounded-xl',
  md: 'h-10 w-10 rounded-xl',
  lg: 'h-14 w-14 rounded-2xl',
  xl: 'h-20 w-20 rounded-[1.35rem]',
};

/**
 * Shopping Bag Option 2 — Official Maha Bazar by Maharani brand mark.
 *
 * Combines a clean modern shopping bag silhouette with a tasteful 3-point
 * Accent Gold (#FFD84D) Maharani crown emblem inside a Theme 8 Pink + Purple
 * (#E6008D -> #7900B8 -> #4B126F) rounded badge.
 */
export function ShoppingBagCrownMark({
  size = 'md',
  inverse = false,
  className,
}: {
  size?: NonNullable<MahaBazarLogoProps['size']>;
  inverse?: boolean;
  className?: string;
}) {
  const rawId = useId().replace(/:/g, '');
  const badgeGradId = `mb-bag-grad-${rawId}`;
  const crownGradId = `mb-crown-grad-${rawId}`;

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center overflow-hidden shadow-sm',
        MARK_SIZES[size],
        inverse ? 'ring-2 ring-white/25' : 'ring-1 ring-primary-600/15',
        className,
      )}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-full w-full"
      >
        <defs>
          <linearGradient id={badgeGradId} x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--marketing-magenta)" />
            <stop offset="52%" stopColor="var(--palette-violet-600)" />
            <stop offset="100%" stopColor="var(--palette-violet-800)" />
          </linearGradient>
          <linearGradient id={crownGradId} x1="22" y1="28" x2="42" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--palette-amber-200)" />
            <stop offset="65%" stopColor="var(--palette-amber-300)" />
            <stop offset="100%" stopColor="var(--palette-amber-400)" />
          </linearGradient>
        </defs>

        {/* Rounded Theme 8 gradient tile */}
        <rect width="64" height="64" rx="15" fill={`url(#${badgeGradId})`} />
        <rect
          x="1.25"
          y="1.25"
          width="61.5"
          height="61.5"
          rx="13.75"
          stroke="var(--palette-foundation-white)"
          strokeOpacity="0.22"
          strokeWidth="1.5"
        />

        {/* Shopping bag arched handle */}
        <path
          d="M24 23V19.5C24 15.08 27.58 11.5 32 11.5C36.42 11.5 40 15.08 40 19.5V23"
          stroke="var(--palette-foundation-white)"
          strokeWidth="3.6"
          strokeLinecap="round"
        />

        {/* Crisp white shopping bag body */}
        <path
          d="M17.8 23.5C17.8 21.84 19.14 20.5 20.8 20.5H43.2C44.86 20.5 46.2 21.84 46.2 23.5L48.4 47.4C48.58 49.35 47.04 51 45.08 51H18.92C16.96 51 15.42 49.35 15.6 47.4L17.8 23.5Z"
          fill="var(--palette-foundation-white)"
        />

        {/* Subtle handle rivets */}
        <circle cx="24" cy="24.5" r="1.7" fill="var(--palette-violet-600)" />
        <circle cx="40" cy="24.5" r="1.7" fill="var(--palette-violet-600)" />

        {/* Maharani-inspired 3-peak crown inside the bag */}
        <path
          d="M22.5 42.5L24.3 32.4L29.1 36.4L32 29.8L34.9 36.4L39.7 32.4L41.5 42.5H22.5Z"
          fill={`url(#${crownGradId})`}
          stroke="var(--palette-violet-800)"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <rect
          x="22.5"
          y="43.6"
          width="19"
          height="2.6"
          rx="1.3"
          fill="var(--palette-violet-700)"
        />
        <circle cx="32" cy="28.3" r="1.6" fill="var(--palette-amber-300)" />
        <circle cx="24.1" cy="30.9" r="1.3" fill="var(--marketing-magenta)" />
        <circle cx="39.9" cy="30.9" r="1.3" fill="var(--marketing-magenta)" />
      </svg>
    </span>
  );
}

export function MahaBazarLogo({
  size = 'md',
  showWordmark = true,
  showTagline = false,
  tagline = BRAND.tagline,
  variant = 'default',
  customLogoUrl,
  nameOverride,
  className,
}: MahaBazarLogoProps) {
  const trimmedCustom = customLogoUrl?.trim() ?? null;
  const resolvedCustom = trimmedCustom && isRenderableMediaRef(trimmedCustom) ? trimmedCustom : null;
  const [erroredSrc, setErroredSrc] = useState<string | null>(null);
  const showCustom = Boolean(resolvedCustom && erroredSrc !== resolvedCustom);
  const displayName = nameOverride?.trim() || BRAND.shortName;
  const showByline = displayName.toLowerCase() === BRAND.shortName.toLowerCase();

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2.5', className)}>
      {showCustom && resolvedCustom ? (
        // eslint-disable-next-line @next/next/no-img-element -- Admin-published runtime SVG/PNG from Supabase Storage
        <img
          src={resolvedCustom}
          alt=""
          aria-hidden="true"
          onError={() => setErroredSrc(resolvedCustom)}
          className={cn('shrink-0 object-contain', MARK_SIZES[size])}
        />
      ) : (
        <ShoppingBagCrownMark size={size} inverse={variant === 'inverse'} />
      )}

      {showWordmark && (
        <span className="min-w-0 leading-tight">
          <span className="flex flex-wrap items-baseline gap-x-1.5">
            <span
              className={cn(
                'truncate font-bold tracking-tight',
                size === 'xs' && 'text-sm',
                size === 'sm' && 'text-base',
                size === 'md' && 'text-base sm:text-lg',
                size === 'lg' && 'text-xl sm:text-2xl',
                size === 'xl' && 'text-2xl sm:text-3xl',
                variant === 'inverse' ? 'text-white' : 'text-slate-950',
              )}
            >
              {displayName}
            </span>
            {showByline && (
              <span
                className={cn(
                  'text-[11px] font-semibold tracking-wide',
                  variant === 'inverse' ? 'text-amber-300' : 'text-primary-600',
                )}
              >
                by {BRAND.brandFamily}
              </span>
            )}
          </span>
          {showTagline && tagline && (
            <span
              className={cn(
                'block truncate text-[11px] font-medium',
                variant === 'inverse' ? 'text-white/85' : 'text-slate-600',
              )}
            >
              {tagline}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
