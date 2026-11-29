import { z } from 'zod';
import { isRenderableMediaRef } from '@/lib/media/refs';
import { resolveBannerTarget, bannerScheduleInstants } from '@/lib/retailer/banner-target';
import {
  BANNER_PLACEMENTS,
  BANNER_PLACEMENT_CONFIG,
  isBannerPlacement,
  type BannerListSort,
  type BannerListStatus,
  type BannerPlacement,
} from '@/lib/storefront/banner-placements';

// The list filters live in a Client Component; re-exporting the vocabulary
// keeps it from importing the placement catalogue just for two union types.
export type { BannerListSort, BannerListStatus };
import { parseBannerLayout, type BannerLayout } from '@/lib/storefront/banner-design';
import {
  deriveBannerStatus,
  parseRecurringWindow,
  type DerivableStatusInput,
  type DerivedBannerStatus,
} from '@/lib/storefront/banner-schedule';

/**
 * The Super Admin banner studio's domain layer: validation, safe destinations,
 * list filtering and the publish checklist.
 *
 * Pure and dependency-light so it can be unit-tested without a database, while
 * the Server Actions in `lib/admin/banners-actions.ts` and the admin pages stay
 * thin. Every rule the brief asks for as a *validation* (105–107, 114) is a
 * function here, so the same check runs for the form, the bulk actions and any
 * future import.
 */

/* -------------------------------------------------------------------------- */
/* Safe destinations                                                           */
/* -------------------------------------------------------------------------- */

/** App routes a banner may point at, by prefix. Anything else is refused. */
const ALLOWED_ROUTE_PREFIXES = [
  '/retailer/catalog',
  '/retailer/brands',
  '/retailer/categories',
  '/retailer/beauty-zone',
  '/retailer/coupons',
  '/retailer/schemes',
  '/retailer/home',
  '/retailer/cart',
  '/retailer/membership',
];

export interface DestinationCheck {
  ok: boolean;
  message: string | null;
  /** Normalised destination, or null when refused. */
  href: string | null;
  external: boolean;
}

/**
 * Validate a banner destination (requirements 23, 90, 106).
 *
 * An internal link must be one of the shop's own routes or the id-scoped form of
 * one (`/retailer/brands/<uuid>`), so a typo cannot ship a dead CTA. An external
 * link must be http(s) and is reported as external (the storefront then opens it
 * in a new tab with `rel="noopener"`).
 */
export function checkBannerDestination(raw: string | null | undefined): DestinationCheck {
  const value = (raw ?? '').trim();
  if (!value) return { ok: true, message: null, href: null, external: false };

  const target = resolveBannerTarget(value);
  if (!target) {
    return {
      ok: false,
      message: 'Use an app route starting with / (for example /retailer/catalog) or a full https:// link.',
      href: null,
      external: false,
    };
  }
  if (target.external) return { ok: true, message: null, href: target.href, external: true };

  const path = target.href.split(/[?#]/)[0] ?? target.href;
  const allowed = ALLOWED_ROUTE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  if (!allowed) {
    return {
      ok: false,
      message: `“${path}” is not a shop page. Choose one of: ${ALLOWED_ROUTE_PREFIXES.join(', ')}.`,
      href: null,
      external: false,
    };
  }
  return { ok: true, message: null, href: target.href, external: false };
}

/* -------------------------------------------------------------------------- */
/* Validation schema                                                           */
/* -------------------------------------------------------------------------- */

const hexColour = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a #rrggbb colour.')
  .optional()
  .or(z.literal(''));

const mediaRef = z
  .string()
  .trim()
  .min(1, 'Upload an image first.')
  .refine((value) => isRenderableMediaRef(value), 'Upload an image first.');

const optionalMediaRef = z
  .string()
  .trim()
  .optional()
  .refine((value) => !value || isRenderableMediaRef(value), 'Upload a valid image.');

const uuidList = z
  .string()
  .optional()
  .transform((value) =>
    (value ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry))
  );

export const bannerStudioSchema = z
  .object({
    title: z.string().trim().min(2, 'Enter a title.').max(140, 'Keep the title under 140 characters.'),
    subtitle: z.string().trim().max(300, 'Keep the subtitle under 300 characters.').optional(),
    description: z.string().trim().max(1000, 'Keep the description under 1000 characters.').optional(),
    badgeText: z.string().trim().max(30, 'Keep the badge under 30 characters.').optional(),
    altText: z.string().trim().max(200, 'Keep the alt text under 200 characters.').optional(),
    campaignName: z.string().trim().max(120, 'Keep the campaign name under 120 characters.').optional(),
    status: z.enum(['draft', 'scheduled', 'published', 'archived']),
    imageUrl: mediaRef,
    imageUrlMobile: optionalMediaRef,
    // Optional per-surface renditions (0115). A reference to a file already in
    // the `banners` bucket — the same `mediaRef` rule as the primary artwork, so
    // an external or `data:` URL can never be stored as a rendition.
    imageUrlAndroid: optionalMediaRef,
    imageUrlPwa: optionalMediaRef,
    linkUrl: z.string().trim().max(500, 'That link is too long.').optional(),
    ctaLabel: z.string().trim().max(60, 'Keep the button label under 60 characters.').optional(),
    placement: z.enum(BANNER_PLACEMENTS).or(z.string().trim().min(1)),
    secondaryPosition: z.coerce.number().int().min(0).max(999).optional(),
    sortOrder: z.coerce.number().int().min(0, 'Priority must be zero or higher.').max(1_000_000, 'Priority is too large.'),
    areaId: z.string().uuid().optional().or(z.literal('')),
    audience: z.enum(['all', 'guest', 'retailer']),
    devices: uuidList,
    /** Per-retailer scope (0115). Empty = every retailer. */
    retailerIds: uuidList,
    categoryIds: uuidList,
    brandIds: uuidList,
    productIds: uuidList,
    startsAt: z.string().optional().or(z.literal('')),
    endsAt: z.string().optional().or(z.literal('')),
    timezone: z.string().trim().min(1).max(64).default('Asia/Kolkata'),
    showCountdown: z.coerce.boolean().optional(),
    variantsEnabled: z.coerce.boolean().optional(),
    bgColor: hexColour,
    textColor: hexColour,
    gradientFrom: hexColour,
    gradientTo: hexColour,
    overlayOpacity: z.coerce.number().int().min(0).max(100).default(0),
    internalNote: z.string().trim().max(4000, 'Keep the note under 4000 characters.').optional(),
    layout: z.string().optional(),
    recurring: z.string().optional(),
  })
  .superRefine((data, context) => {
    if (!isBannerPlacement(data.placement)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['placement'], message: 'Choose where the banner appears.' });
    }
    const destination = checkBannerDestination(data.linkUrl);
    if (!destination.ok) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['linkUrl'], message: destination.message ?? 'Invalid link.' });
    }
    const schedule = bannerScheduleInstants(data.startsAt, data.endsAt);
    if (data.startsAt && !schedule.startsAt) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['startsAt'], message: 'Choose a valid start date and time.' });
    }
    if (data.endsAt && !schedule.endsAt) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['endsAt'], message: 'Choose a valid end date and time.' });
    }
    if (schedule.startsAt && schedule.endsAt && Date.parse(schedule.endsAt) <= Date.parse(schedule.startsAt)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['endsAt'], message: 'The end must be after the start.' });
    }
    if (data.status === 'scheduled' && !schedule.startsAt) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['startsAt'],
        message: 'A scheduled banner needs a start date and time.',
      });
    }
    if (data.status === 'published' && schedule.endsAt && Date.parse(schedule.endsAt) < Date.now()) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['endsAt'],
        message: 'This end date is already in the past, so the banner would never appear.',
      });
    }
    // Requirement 84–86: a scoped placement without targets runs everywhere,
    // which is a legitimate choice — but targeting the WRONG list is not.
    if (data.placement === 'category' && data.productIds.length > 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['productIds'], message: 'A category banner cannot target products.' });
    }
    if (data.placement === 'brand' && data.categoryIds.length > 0) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['categoryIds'], message: 'A brand banner cannot target categories.' });
    }
  });

export type BannerStudioInput = z.infer<typeof bannerStudioSchema>;

/**
 * Parse every design field out of a raw record.
 *
 * The form posts one JSON field (`layout`) plus the two columns that are not
 * part of it. Keeping this in one place means the preview, the saved row and the
 * live banner read the same object.
 */
export function readLayout(
  raw: string | undefined | null,
  placement: BannerPlacement
): { layout: BannerLayout; warnings: string[] } {
  if (!raw || !raw.trim()) return parseBannerLayout({}, placement);
  try {
    return parseBannerLayout(JSON.parse(raw), placement);
  } catch {
    return {
      layout: parseBannerLayout({}, placement).layout,
      warnings: ['The design JSON could not be read; defaults were used.'],
    };
  }
}

export function readRecurring(raw: string | undefined | null) {
  if (!raw || !raw.trim()) return null;
  try {
    return parseRecurringWindow(JSON.parse(raw));
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Publish checklist (requirements 104–107, 114)                                */
/* -------------------------------------------------------------------------- */

export interface ChecklistItem {
  key: 'image' | 'mobile' | 'title' | 'destination' | 'schedule' | 'placement' | 'note';
  ok: boolean;
  label: string;
  detail: string;
}

export interface PublishCheckInput {
  title: string;
  imageUrl: string;
  imageUrlMobile?: string | null;
  linkUrl?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  placement: string;
  status: string;
}

/**
 * The pre-publish checklist. `ok: false` on a blocking item means the publish
 * action must refuse; advisory items (`note`) are always shown but never block.
 */
export function publishChecklist(input: PublishCheckInput): ChecklistItem[] {
  const destination = checkBannerDestination(input.linkUrl);
  const placement = isBannerPlacement(input.placement) ? input.placement : 'homepage_hero';
  const config = BANNER_PLACEMENT_CONFIG[placement];
  const start = input.startsAt ? Date.parse(input.startsAt) : null;
  const end = input.endsAt ? Date.parse(input.endsAt) : null;

  return [
    {
      key: 'image',
      ok: isRenderableMediaRef(input.imageUrl ?? ''),
      label: 'Desktop artwork',
      detail: isRenderableMediaRef(input.imageUrl ?? '')
        ? 'Uploaded.'
        : 'Required. Upload the artwork customers will see.',
    },
    {
      key: 'mobile',
      ok: true,
      label: 'Mobile artwork',
      detail: input.imageUrlMobile
        ? 'Uploaded — phones get their own crop.'
        : `Optional. Without it, phones crop the desktop image to ${config.mobileRatio.toFixed(2)}:1.`,
    },
    {
      key: 'title',
      ok: input.title.trim().length >= 2,
      label: 'Title',
      detail: input.title.trim().length >= 2 ? 'Provided.' : 'Required. This is the banner’s heading and alt text.',
    },
    {
      key: 'destination',
      ok: destination.ok,
      label: 'Link destination',
      detail: destination.ok ? (destination.href ?? 'No link — the banner will not be tappable.') : (destination.message ?? 'Invalid.'),
    },
    {
      key: 'schedule',
      ok: !(start !== null && end !== null && end <= start),
      label: 'Schedule',
      detail:
        start === null && end === null
          ? 'Always on.'
          : start !== null && end !== null && end <= start
            ? 'The end must be after the start.'
            : `Live from ${input.startsAt ?? 'now'}${input.endsAt ? ` until ${input.endsAt}` : ''}.`,
    },
    {
      key: 'placement',
      ok: true,
      label: 'Placement',
      detail: `${config.label} — ${config.surface}.`,
    },
    {
      key: 'note',
      ok: true,
      label: 'Artwork ratio for this slot',
      detail: `Desktop ${config.desktopRatio.toFixed(2)}:1, mobile ${config.mobileRatio.toFixed(2)}:1. Anything else is cropped, never stretched.`,
    },
  ];
}

/** True when every BLOCKING checklist item passes. `note` never blocks. */
export function checklistPasses(items: ChecklistItem[]): boolean {
  return items.filter((item) => item.key !== 'note' && item.key !== 'mobile').every((item) => item.ok);
}

/* -------------------------------------------------------------------------- */
/* List filtering, search and sort (requirements 115–120)                      */
/* -------------------------------------------------------------------------- */

export interface BannerListRow extends DerivableStatusInput {
  id: string;
  title: string;
  campaign_name?: string | null;
  placement?: string | null;
  sort_order?: number | null;
  updated_at?: string | null;
  created_at?: string | null;
  /** Rolled-up figures, or null when the banner has no events yet. */
  impressions?: number | null;
  clicks?: number | null;
  ctr?: number | null;
}

const STATUS_MATCHERS: Record<BannerListStatus, (derived: DerivedBannerStatus) => boolean> = {
  all: () => true,
  live: (derived) => derived === 'live',
  draft: (derived) => derived === 'draft',
  scheduled: (derived) => derived === 'scheduled',
  expired: (derived) => derived === 'expired',
  paused: (derived) => derived === 'paused',
  archived: (derived) => derived === 'archived',
};

export function parseBannerListStatus(value: string | null | undefined): BannerListStatus {
  return value === 'live' || value === 'draft' || value === 'scheduled' || value === 'expired' || value === 'paused' || value === 'archived'
    ? value
    : 'all';
}

export function parseBannerListSort(value: string | null | undefined): BannerListSort {
  return value === 'priority' || value === 'performance' || value === 'start' ? value : 'updated';
}

/**
 * Search + filter + sort, with the derived status attached to every row.
 *
 * Search spans the title, the campaign name and the placement LABEL (so typing
 * "beauty" finds the Beauty Zone banners), never the internal note — that stays
 * out of every list surface by construction.
 */
export function filterBannerList(
  rows: BannerListRow[],
  options: { status?: BannerListStatus; query?: string; sort?: BannerListSort; nowMs?: number }
): (BannerListRow & { derived: DerivedBannerStatus })[] {
  const status = options.status ?? 'all';
  const now = options.nowMs ?? Date.now();
  const needle = (options.query ?? '').trim().toLocaleLowerCase();
  const sort = options.sort ?? 'updated';

  const withStatus = rows.map((row) => ({ ...row, derived: deriveBannerStatus(row, now) }));
  const filtered = withStatus.filter((row) => {
    if (!STATUS_MATCHERS[status](row.derived)) return false;
    if (!needle) return true;
    const placementLabels = (row.placement ?? '')
      .split(',')
      .map((key) => (isBannerPlacement(key.trim()) ? BANNER_PLACEMENT_CONFIG[key.trim() as BannerPlacement].label : key.trim()))
      .join(' ');
    return [row.title, row.campaign_name ?? '', placementLabels].join(' ').toLocaleLowerCase().includes(needle);
  });

  switch (sort) {
    case 'priority':
      return filtered.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.title.localeCompare(b.title));
    case 'performance':
      // Banners with no measurements sort last: an unmeasured banner is not a
      // zero-performing one.
      return filtered.sort((a, b) => (b.ctr ?? -1) - (a.ctr ?? -1) || (b.impressions ?? -1) - (a.impressions ?? -1));
    case 'start':
      return filtered.sort((a, b) => Date.parse(b.starts_at ?? '') - Date.parse(a.starts_at ?? '') || a.title.localeCompare(b.title));
    case 'updated':
    default:
      return filtered.sort(
        (a, b) => Date.parse(b.updated_at ?? b.created_at ?? '') - Date.parse(a.updated_at ?? a.created_at ?? '') || a.title.localeCompare(b.title)
      );
  }
}

/* -------------------------------------------------------------------------- */
/* Duplicate / archive helpers                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Copy a banner's fields for duplication (requirement 4).
 *
 * The copy is a DRAFT with a new title, no id-bearing schedule side effects and
 * no analytics: duplicating a campaign must not duplicate its history, and a
 * duplicate must never go live by accident.
 */
export function duplicateBannerFields(row: {
  title: string;
  subtitle?: string | null;
  description?: string | null;
  badge_text?: string | null;
  alt_text?: string | null;
  campaign_name?: string | null;
  image_url: string;
  image_url_mobile?: string | null;
  image_url_android?: string | null;
  image_url_pwa?: string | null;
  cta_label?: string | null;
  link_url?: string | null;
  area_id?: string | null;
  sort_order?: number | null;
  placement?: string | null;
  target_devices?: string[] | null;
  target_audience?: string | null;
  target_category_ids?: string[] | null;
  target_brand_ids?: string[] | null;
  target_product_ids?: string[] | null;
  target_retailer_ids?: string[] | null;
  bg_color?: string | null;
  text_color?: string | null;
  gradient_from?: string | null;
  gradient_to?: string | null;
  overlay_opacity?: number | null;
  layout?: unknown;
  recurring?: unknown;
  show_countdown?: boolean | null;
  timezone?: string | null;
}): Record<string, unknown> {
  return {
    title: `${row.title} (copy)`.slice(0, 140),
    subtitle: row.subtitle ?? null,
    description: row.description ?? null,
    badge_text: row.badge_text ?? null,
    alt_text: row.alt_text ?? null,
    campaign_name: row.campaign_name ?? null,
    image_url: row.image_url,
    image_url_mobile: row.image_url_mobile ?? null,
    // A duplicate is meant to be the same banner with a new title. Dropping the
    // renditions or the shop scope would silently widen a targeted banner to
    // every retailer — the opposite of what "duplicate" implies.
    image_url_android: row.image_url_android ?? null,
    image_url_pwa: row.image_url_pwa ?? null,
    cta_label: row.cta_label ?? null,
    link_url: row.link_url ?? null,
    area_id: row.area_id ?? null,
    sort_order: (row.sort_order ?? 0) + 5,
    placement: row.placement ?? 'homepage_hero',
    target_devices: row.target_devices ?? ['mobile', 'tablet', 'desktop'],
    target_audience: row.target_audience ?? 'all',
    target_category_ids: row.target_category_ids ?? [],
    target_brand_ids: row.target_brand_ids ?? [],
    target_product_ids: row.target_product_ids ?? [],
    target_retailer_ids: row.target_retailer_ids ?? [],
    bg_color: row.bg_color ?? null,
    text_color: row.text_color ?? null,
    gradient_from: row.gradient_from ?? null,
    gradient_to: row.gradient_to ?? null,
    overlay_opacity: row.overlay_opacity ?? 0,
    layout: row.layout ?? {},
    recurring: row.recurring ?? {},
    show_countdown: row.show_countdown ?? false,
    timezone: row.timezone ?? 'Asia/Kolkata',
    status: 'draft',
    is_active: true,
  };
}

/**
 * The status to restore when un-archiving.
 *
 * A banner archived while published comes back published; one that was paused or
 * still a draft comes back to where it was. The previous status is stored on the
 * row, so this cannot guess.
 */
export function restoreStatus(previous: string | null | undefined): 'draft' | 'published' {
  return previous === 'published' ? 'published' : 'draft';
}

/** Human summary of where a banner appears, for the list table. */
export function placementSummary(placement: string | null | undefined): string {
  const keys = (placement ?? 'homepage_hero').split(',').map((key) => key.trim()).filter(Boolean);
  return keys
    .map((key) => (isBannerPlacement(key) ? BANNER_PLACEMENT_CONFIG[key as BannerPlacement].label : key))
    .join(', ');
}

/** CTA click-through for one banner, or null when it has never been shown. */
export function ctrLabel(ctr: number | null | undefined): string {
  if (ctr === null || ctr === undefined) return 'Not measured';
  return `${ctr.toFixed(2)}%`;
}
