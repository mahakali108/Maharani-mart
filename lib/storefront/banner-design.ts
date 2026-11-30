import { BANNER_PLACEMENT_CONFIG, type BannerPlacement } from '@/lib/storefront/banner-placements';

/**
 * Banner design controls (requirement 31–50 of the banner brief).
 *
 * Every control below is stored on `banners.layout` (jsonb) except colour and
 * overlay opacity, which are first-class columns. Parsing is total: an unknown
 * or partially corrupt value never throws and never reaches the storefront as
 * arbitrary CSS — it falls back to the documented default for that control and
 * reports a warning an operator can act on.
 *
 * The same function is used by the admin form (server-side validation), the
 * storefront renderer, the mobile API payload and the native app, so a layout
 * cannot mean two different things in two places.
 */

export type ImageAlign = 'left' | 'center' | 'right';
export type TextAlign = 'left' | 'center' | 'right';
export type ShadowLevel = 'none' | 'sm' | 'md' | 'lg';
export type CtaShape = 'pill' | 'rounded' | 'square';
export type CtaSize = 'sm' | 'md' | 'lg';
export type TextVertical = 'top' | 'center' | 'bottom';
export type TextHorizontal = 'left' | 'center' | 'right';

export interface BannerCta {
  /** Button copy. Empty string means "use the banner's cta_label". */
  label: string;
  /** Safe destination; resolved by `resolveBannerTarget` before use. */
  href: string;
  style: 'solid' | 'outline';
  /** Optional per-button colour, `#rrggbb`. */
  color: string | null;
}

export interface BannerLayout {
  /** Horizontal focal point, 0–100 (%), used as `object-position`. */
  focalX: number;
  /** Vertical focal point, 0–100 (%), used as `object-position`. */
  focalY: number;
  /** Crop zoom, 100–200 (%). 100 = cover with no extra zoom. */
  zoom: number;
  imageAlign: ImageAlign;
  /** Desktop aspect ratio as width / height. */
  desktopAspect: number;
  /** Mobile aspect ratio as width / height. */
  mobileAspect: number;
  /** Minimum rendered height in px, or null for the ratio alone. */
  heightPx: number | null;
  /** Maximum rendered width in px, or null for full width. */
  maxWidthPx: number | null;
  radiusPx: number;
  borderPx: number;
  shadow: ShadowLevel;
  textAlign: TextAlign;
  textVertical: TextVertical;
  textHorizontal: TextHorizontal;
  titleSizePx: number;
  subtitleSizePx: number;
  ctaShape: CtaShape;
  ctaSize: CtaSize;
  /** Default CTA background, `#rrggbb`, or null for the brand action colour. */
  ctaBg: string | null;
  ctaTextColor: string | null;
  /** Extra buttons beyond the primary CTA. At most two are rendered. */
  ctas: BannerCta[];
}

export const DEFAULT_BANNER_LAYOUT: BannerLayout = {
  focalX: 50,
  focalY: 50,
  zoom: 100,
  imageAlign: 'center',
  desktopAspect: 3,
  mobileAspect: 4 / 3,
  heightPx: null,
  maxWidthPx: null,
  radiusPx: 16,
  borderPx: 0,
  shadow: 'sm',
  textAlign: 'left',
  textVertical: 'bottom',
  textHorizontal: 'left',
  titleSizePx: 20,
  subtitleSizePx: 13,
  ctaShape: 'rounded',
  ctaSize: 'md',
  ctaBg: null,
  ctaTextColor: null,
  ctas: [],
};

/** Aspect-ratio presets offered by the studio, keyed by placement defaults. */
export const ASPECT_PRESETS = [
  { label: '3:1 (wide hero)', value: 3 },
  { label: '4:1 (slim strip)', value: 4 },
  { label: '5:1 (checkout strip)', value: 5 },
  { label: '2:1 (card)', value: 2 },
  { label: '16:9 (video)', value: 16 / 9 },
  { label: '4:3 (mobile hero)', value: 4 / 3 },
  { label: '1:1 (square)', value: 1 },
] as const;

const HEX = /^#[0-9a-fA-F]{6}$/;

function number(raw: unknown, min: number, max: number, fallback: number): number {
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function optionalNumber(raw: unknown, min: number, max: number): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(value)) return null;
  return Math.round(Math.min(max, Math.max(min, value)));
}

function oneOf<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  return typeof raw === 'string' && (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

function colour(raw: unknown): string | null {
  return typeof raw === 'string' && HEX.test(raw.trim()) ? raw.trim().toLowerCase() : null;
}

function ctaList(raw: unknown): BannerCta[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 2)
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map((entry) => ({
      label: typeof entry.label === 'string' ? entry.label.trim().slice(0, 60) : '',
      href: typeof entry.href === 'string' ? entry.href.trim().slice(0, 500) : '',
      style: oneOf(entry.style, ['solid', 'outline'] as const, 'outline'),
      color: colour(entry.color),
    }))
    // A button with no destination is not a button.
    .filter((entry) => entry.href.length > 0);
}

export interface ParsedBannerLayout {
  layout: BannerLayout;
  /** Human-readable notes for the admin form. Never shown to a customer. */
  warnings: string[];
}

/**
 * Parse a stored/raw layout into a valid `BannerLayout`.
 *
 * `placement` seeds the aspect-ratio defaults so a checkout strip does not
 * inherit a hero's 3:1 box the first time an operator opens it.
 */
export function parseBannerLayout(raw: unknown, placement: BannerPlacement = 'homepage_hero'): ParsedBannerLayout {
  const warnings: string[] = [];
  const source: Record<string, unknown> =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    warnings.push('The saved design could not be read, so the defaults were applied.');
  }

  const config = BANNER_PLACEMENT_CONFIG[placement];
  const ctas = ctaList(source.ctas);

  return {
    layout: {
      focalX: number(source.focalX, 0, 100, DEFAULT_BANNER_LAYOUT.focalX),
      focalY: number(source.focalY, 0, 100, DEFAULT_BANNER_LAYOUT.focalY),
      zoom: number(source.zoom, 100, 200, DEFAULT_BANNER_LAYOUT.zoom),
      imageAlign: oneOf(source.imageAlign, ['left', 'center', 'right'] as const, 'center'),
      desktopAspect: number(source.desktopAspect, 0.5, 8, config.desktopRatio),
      mobileAspect: number(source.mobileAspect, 0.5, 4, config.mobileRatio),
      heightPx: optionalNumber(source.heightPx, 80, 800),
      maxWidthPx: optionalNumber(source.maxWidthPx, 320, 2000),
      radiusPx: optionalNumber(source.radiusPx, 0, 48) ?? DEFAULT_BANNER_LAYOUT.radiusPx,
      borderPx: optionalNumber(source.borderPx, 0, 8) ?? 0,
      shadow: oneOf(source.shadow, ['none', 'sm', 'md', 'lg'] as const, 'sm'),
      textAlign: oneOf(source.textAlign, ['left', 'center', 'right'] as const, 'left'),
      textVertical: oneOf(source.textVertical, ['top', 'center', 'bottom'] as const, 'bottom'),
      textHorizontal: oneOf(source.textHorizontal, ['left', 'center', 'right'] as const, 'left'),
      titleSizePx: optionalNumber(source.titleSizePx, 12, 48) ?? DEFAULT_BANNER_LAYOUT.titleSizePx,
      subtitleSizePx: optionalNumber(source.subtitleSizePx, 10, 28) ?? DEFAULT_BANNER_LAYOUT.subtitleSizePx,
      ctaShape: oneOf(source.ctaShape, ['pill', 'rounded', 'square'] as const, 'rounded'),
      ctaSize: oneOf(source.ctaSize, ['sm', 'md', 'lg'] as const, 'md'),
      ctaBg: colour(source.ctaBg),
      ctaTextColor: colour(source.ctaTextColor),
      ctas,
    },
    warnings,
  };
}

/**
 * A Tailwind aspect-ratio class for the nearest supported preset.
 *
 * Tailwind can only ship classes it can see, so a free-form ratio is mapped to
 * the closest preset rather than emitted as an arbitrary runtime class. The exact
 * ratio still travels as `data-desktop-aspect` / `data-mobile-aspect` and in the
 * CSS `aspect-ratio` on the image, so nothing is lost visually.
 */
const ASPECT_CLASSES: { ratio: number; className: string }[] = [
  { ratio: 5, className: 'aspect-[5/1]' },
  { ratio: 4, className: 'aspect-[4/1]' },
  { ratio: 3, className: 'aspect-[3/1]' },
  { ratio: 2, className: 'aspect-[2/1]' },
  { ratio: 16 / 9, className: 'aspect-[16/9]' },
  { ratio: 1.5, className: 'aspect-[3/2]' },
  { ratio: 4 / 3, className: 'aspect-[4/3]' },
  { ratio: 1, className: 'aspect-square' },
];

export function aspectClass(ratio: number, breakpoint?: 'sm' | 'md' | 'lg'): string {
  const safe = Number.isFinite(ratio) && ratio > 0 ? ratio : 3;
  const closest = ASPECT_CLASSES.reduce((best, candidate) =>
    Math.abs(Math.log(candidate.ratio / safe)) < Math.abs(Math.log(best.ratio / safe)) ? candidate : best
  );
  return breakpoint ? `${breakpoint}:${closest.className}` : closest.className;
}

/** Inline styles the renderer applies to the artwork box. */
export function bannerArtworkStyle(layout: BannerLayout, variant: 'desktop' | 'mobile'): Record<string, string> {
  const aspect = variant === 'mobile' ? layout.mobileAspect : layout.desktopAspect;
  const horizontal = layout.imageAlign === 'left' ? '0%' : layout.imageAlign === 'right' ? '100%' : '50%';
  const objectPositionX = layout.focalX === 50 ? horizontal : `${layout.focalX}%`;
  const style: Record<string, string> = {
    aspectRatio: `${aspect}`,
    objectPosition: `${objectPositionX} ${layout.focalY}%`,
    transform: layout.zoom > 100 ? `scale(${layout.zoom / 100})` : 'none',
  };
  if (layout.heightPx !== null) style.minHeight = `${layout.heightPx}px`;
  if (layout.maxWidthPx !== null) style.maxWidth = `${layout.maxWidthPx}px`;
  return style;
}

/** Inline styles for the banner frame (radius, border, shadow, background). */
export function bannerFrameStyle(
  layout: BannerLayout,
  colours: { bg?: string | null; text?: string | null; gradientFrom?: string | null; gradientTo?: string | null }
): Record<string, string> {
  const style: Record<string, string> = {
    borderRadius: `${layout.radiusPx}px`,
    borderWidth: `${layout.borderPx}px`,
  };
  if (layout.borderPx > 0) style.borderStyle = 'solid';
  if (layout.shadow !== 'none') {
    style.boxShadow =
      layout.shadow === 'sm'
        ? '0 1px 2px rgba(15,23,42,0.06)'
        : layout.shadow === 'md'
          ? '0 4px 12px rgba(15,23,42,0.10)'
          : '0 12px 32px rgba(15,23,42,0.16)';
  }
  if (colours.bg && HEX.test(colours.bg)) style.backgroundColor = colours.bg;
  if (colours.text && HEX.test(colours.text)) style.color = colours.text;
  if (colours.gradientFrom && colours.gradientTo && HEX.test(colours.gradientFrom) && HEX.test(colours.gradientTo)) {
    style.backgroundImage = `linear-gradient(135deg, ${colours.gradientFrom}, ${colours.gradientTo})`;
  }
  if (layout.maxWidthPx !== null) style.maxWidth = `${layout.maxWidthPx}px`;
  return style;
}

const CTA_PADDING: Record<CtaSize, string> = { sm: 'px-3 py-1.5 text-[11px]', md: 'px-4 py-2 text-xs', lg: 'px-5 py-2.5 text-sm' };
const CTA_RADIUS: Record<CtaShape, string> = { pill: 'rounded-full', rounded: 'rounded-xl', square: 'rounded-none' };

/** Tailwind classes for a CTA button, so web and admin preview match exactly. */
export function ctaClasses(layout: BannerLayout, style: 'solid' | 'outline' = 'solid'): string {
  return [
    'inline-flex min-h-9 max-w-full items-center justify-center gap-2 font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-action focus-visible:ring-offset-2',
    CTA_PADDING[layout.ctaSize],
    CTA_RADIUS[layout.ctaShape],
    style === 'solid'
      ? 'bg-marketing-action text-marketing-on-action hover:bg-marketing-action-hover'
      : 'border border-marketing-border bg-white/90 text-marketing-heading hover:bg-white',
  ].join(' ');
}

/* -------------------------------------------------------------------------- */
/* Artwork validation (requirements 105–112)                                   */
/* -------------------------------------------------------------------------- */

export const MAX_BANNER_BYTES = 5 * 1024 * 1024;
/** Above this, the operator is told the file will be re-compressed on upload. */
export const BANNER_COMPRESS_THRESHOLD_BYTES = 400 * 1024;
export const ACCEPTED_BANNER_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export interface ArtworkCheckInput {
  /** Byte size of the file. */
  bytes: number;
  /** Sniffed (not browser-claimed) MIME type. */
  mime: string;
  /** Decoded pixel dimensions, when the browser could read them. */
  width?: number | null;
  height?: number | null;
  placement: BannerPlacement;
  variant: 'desktop' | 'mobile';
}

export interface ArtworkCheckResult {
  /** Blocking problems: the upload must not proceed. */
  errors: string[];
  /** Non-blocking advice shown beside the file. */
  warnings: string[];
  /** True when the file should be re-encoded before upload. */
  shouldCompress: boolean;
}

/** Human bytes, never a bare number in an error message. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Validate banner artwork before upload.
 *
 * The checks are deliberately advisory except for the three things that make a
 * file unusable: an unsupported format, an oversized file, and — for the mobile
 * rendition — a landscape image that would be cropped into an unreadable strip.
 */
export function checkBannerArtwork(input: ArtworkCheckInput): ArtworkCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const config = BANNER_PLACEMENT_CONFIG[input.placement];
  const ratio = input.variant === 'mobile' ? config.mobileRatio : config.desktopRatio;

  if (!(ACCEPTED_BANNER_TYPES as readonly string[]).includes(input.mime)) {
    errors.push('Use a JPG, PNG or WebP image.');
  }
  if (input.bytes > MAX_BANNER_BYTES) {
    errors.push(`This file is ${formatBytes(input.bytes)}. The limit is ${formatBytes(MAX_BANNER_BYTES)}.`);
  } else if (input.bytes > BANNER_COMPRESS_THRESHOLD_BYTES) {
    warnings.push(`${formatBytes(input.bytes)} will be compressed on upload to keep the shop fast.`);
  }

  if (input.width && input.height) {
    const actual = input.width / input.height;
    const deviation = Math.abs(actual - ratio) / ratio;
    if (deviation > 0.15) {
      warnings.push(
        `${input.width} × ${input.height} is ${actual.toFixed(2)}:1; this slot is ${ratio.toFixed(2)}:1. ` +
          'It will be cropped, not stretched — check the focal point.'
      );
    }
    if (input.width < 640) {
      warnings.push(`${input.width} px wide is small for this slot; it may look soft on a large screen.`);
    }
    if (input.variant === 'mobile' && actual > 2.2) {
      errors.push('The mobile rendition needs a portrait-ish image (4:3 or squarer); a wide banner would be unreadable.');
    }
  } else {
    warnings.push('The image dimensions could not be read, so the crop could not be previewed.');
  }

  return { errors, warnings, shouldCompress: input.bytes > BANNER_COMPRESS_THRESHOLD_BYTES };
}
