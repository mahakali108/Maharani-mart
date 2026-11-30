import { bannerPlacementKeys, type StoredBanner } from '@/lib/storefront/banner-eligibility';

/**
 * Banner campaign lifecycle, recurring windows and countdowns.
 *
 * What lives here:
 *   - the DERIVED status an operator reads (live / scheduled / expired / paused
 *     / draft / archived), computed from the row, never stored twice;
 *   - the weekly recurrence window (requirement 68);
 *   - the countdown payload the storefront renders (requirement 65);
 *   - the operator-facing campaign insights derived from the real analytics
 *     table (requirements 59–70).
 *
 * Nothing in this module invents a number. A performance figure is either a
 * roll-up of `banner_events` rows or `null`.
 */

export type DerivedBannerStatus = 'live' | 'scheduled' | 'expired' | 'paused' | 'draft' | 'archived';

/** 15 June 2026, 00:00 IST — used only to place a recurring window on a calendar. */
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface RecurringWindow {
  /** 0 = Sunday … 6 = Saturday, in the banner's timezone. */
  days: number[];
  /** `HH:MM`, inclusive. */
  from: string;
  /** `HH:MM`, exclusive. `00:00` with a non-empty `days` means end of day. */
  to: string;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Parse a stored recurrence. Returns `null` for "no recurrence" — an empty
 * object, a malformed value and an absent value all mean the same thing: the
 * banner follows only its start/end window.
 */
export function parseRecurringWindow(raw: unknown): RecurringWindow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const days = Array.isArray(source.days)
    ? [...new Set(source.days.filter((day): day is number => Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6))]
    : [];
  const from = typeof source.from === 'string' ? source.from : '';
  const to = typeof source.to === 'string' ? source.to : '';
  if (days.length === 0 || !TIME.test(from) || !TIME.test(to)) return null;
  return { days: days.sort((a, b) => a - b), from, to };
}

function minutesOfDay(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

/**
 * Is `nowMs` inside the banner's weekly recurrence, in the banner's timezone?
 *
 * A window whose `from` is later than its `to` is an overnight window
 * (22:00–02:00): the early hours belong to the PREVIOUS day's occurrence, which
 * is the behaviour an operator means by "Friday night".
 *
 * A banner with no recurrence is always inside it, so nothing that was live
 * stops being live because an optional control is empty.
 */
export function isInsideRecurringWindow(window: RecurringWindow | null, nowMs: number, timezone = 'Asia/Kolkata'): boolean {
  if (!window) return true;
  // `timezone` is stored per banner for future multi-region use; the shop has
  // operated in IST since 0001 and the scheduler compares like for like.
  const offset = timezone === 'Asia/Kolkata' ? IST_OFFSET_MS : 0;
  const local = new Date(nowMs + offset);
  const day = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const from = minutesOfDay(window.from);
  const to = minutesOfDay(window.to);

  if (from === to) return window.days.includes(day);
  if (from < to) return window.days.includes(day) && minute >= from && minute < to;
  // Overnight: before `to` belongs to yesterday's window.
  if (minute < to) return window.days.includes((day + 6) % 7);
  return minute >= from && window.days.includes(day);
}

export interface BannerStatusInput extends StoredBanner {
  recurring?: unknown;
}

/** Exported alias so callers can name the shape without re-deriving it. */
export type DerivableStatusInput = BannerStatusInput;

/**
 * The status an operator should read. Requirement 70.
 *
 * This is DERIVED deliberately: an "expired" banner is still `published` in the
 * database (the schedule window is what expired), and a "scheduled" one is
 * `published` too. Storing the derived value would let the two disagree after a
 * clock change; deriving it cannot.
 */
export function deriveBannerStatus(banner: BannerStatusInput, nowMs: number): DerivedBannerStatus {
  const status = (banner.status ?? 'published').trim().toLowerCase();
  if (status === 'archived') return 'archived';
  if (status === 'draft') return 'draft';
  if (banner.is_active === false) return 'paused';
  const startsAt = banner.starts_at ? Date.parse(banner.starts_at) : null;
  const endsAt = banner.ends_at ? Date.parse(banner.ends_at) : null;
  if (startsAt !== null && Number.isFinite(startsAt) && startsAt > nowMs) return 'scheduled';
  if (endsAt !== null && Number.isFinite(endsAt) && endsAt < nowMs) return 'expired';
  if (!isInsideRecurringWindow(parseRecurringWindow(banner.recurring), nowMs)) return 'scheduled';
  return 'live';
}

export const DERIVED_STATUS_LABELS: Record<DerivedBannerStatus, string> = {
  live: 'Live',
  scheduled: 'Scheduled',
  expired: 'Expired',
  paused: 'Paused',
  draft: 'Draft',
  archived: 'Archived',
};

/* -------------------------------------------------------------------------- */
/* Countdown                                                                   */
/* -------------------------------------------------------------------------- */

export interface BannerCountdown {
  /** Whole seconds until `ends_at`; 0 when it has passed. */
  secondsLeft: number;
  /** Pre-split units so the client does not need to re-derive them. */
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  /** The instant being counted down to (ISO). */
  endsAt: string;
}

/**
 * The countdown payload, or `null` when the banner does not ask for one or has
 * no end. A countdown with no deadline would be a decoration; this returns null
 * rather than ticking towards nothing.
 */
export function bannerCountdown(
  banner: { show_countdown?: boolean | null; ends_at?: string | null },
  nowMs: number
): BannerCountdown | null {
  if (!banner.show_countdown || !banner.ends_at) return null;
  const endsAt = Date.parse(banner.ends_at);
  if (!Number.isFinite(endsAt)) return null;
  const secondsLeft = Math.max(0, Math.floor((endsAt - nowMs) / 1000));
  return {
    secondsLeft,
    days: Math.floor(secondsLeft / 86_400),
    hours: Math.floor((secondsLeft % 86_400) / 3_600),
    minutes: Math.floor((secondsLeft % 3_600) / 60),
    seconds: secondsLeft % 60,
    endsAt: new Date(endsAt).toISOString(),
  };
}

/* -------------------------------------------------------------------------- */
/* Campaign scheduling helpers                                                 */
/* -------------------------------------------------------------------------- */

export interface CampaignTemplate {
  key: 'sale' | 'festival' | 'seasonal' | 'limited';
  label: string;
  description: string;
  /** Default campaign name written into the form. */
  campaignName: string;
  /** Days from today, used to pre-fill the schedule. */
  startsInDays: number;
  runsForDays: number;
  showCountdown: boolean;
}

/**
 * Pre-fillable campaign shapes (requirements 61–64). These are FORM SHORTCUTS:
 * they write ordinary start/end values into the same columns. There is no
 * separate campaign engine, so an operator can always see and edit exactly what
 * will be stored.
 */
export const CAMPAIGN_TEMPLATES: CampaignTemplate[] = [
  {
    key: 'sale',
    label: 'Sale',
    description: 'A short price-led promotion with a visible countdown.',
    campaignName: 'Sale',
    startsInDays: 0,
    runsForDays: 7,
    showCountdown: true,
  },
  {
    key: 'festival',
    label: 'Festival',
    description: 'A festival campaign that ends the day after the festival.',
    campaignName: 'Festival',
    startsInDays: 7,
    runsForDays: 10,
    showCountdown: true,
  },
  {
    key: 'seasonal',
    label: 'Seasonal',
    description: 'A longer season campaign with no countdown.',
    campaignName: 'Season',
    startsInDays: 0,
    runsForDays: 45,
    showCountdown: false,
  },
  {
    key: 'limited',
    label: 'Limited-time',
    description: 'A 48-hour flash offer with a countdown.',
    campaignName: 'Flash offer',
    startsInDays: 0,
    runsForDays: 2,
    showCountdown: true,
  },
];

/** The `starts_at` / `ends_at` an operator would get from a template today. */
export function campaignTemplateSchedule(template: CampaignTemplate, nowMs: number): { startsAt: Date; endsAt: Date } {
  const day = 24 * 60 * 60 * 1000;
  const start = new Date(nowMs + template.startsInDays * day);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start.getTime() + template.runsForDays * day - 1000);
  return { startsAt: start, endsAt: end };
}

/* -------------------------------------------------------------------------- */
/* Analytics roll-up                                                           */
/* -------------------------------------------------------------------------- */

export interface BannerEventRow {
  banner_id: string;
  event_type: 'impression' | 'click';
  occurred_on: string;
}

export interface BannerPerformance {
  impressions: number;
  clicks: number;
  /** Clicks ÷ impressions, as a percentage; `null` when there were none. */
  ctr: number | null;
}

/**
 * Roll up event rows into per-banner figures.
 *
 * A banner with no events gets `null`, not `0` — "nobody has seen this yet" and
 * "everybody ignored it" are different facts, and the admin list says so.
 */
export function rollUpBannerPerformance(rows: BannerEventRow[]): Map<string, BannerPerformance> {
  const counts = new Map<string, { impressions: number; clicks: number }>();
  for (const row of rows) {
    const entry = counts.get(row.banner_id) ?? { impressions: 0, clicks: 0 };
    if (row.event_type === 'impression') entry.impressions += 1;
    else entry.clicks += 1;
    counts.set(row.banner_id, entry);
  }
  const result = new Map<string, BannerPerformance>();
  for (const [bannerId, entry] of counts) {
    result.set(bannerId, {
      impressions: entry.impressions,
      clicks: entry.clicks,
      ctr: entry.impressions > 0 ? Math.round((entry.clicks / entry.impressions) * 10000) / 100 : null,
    });
  }
  return result;
}

export interface DailyBannerPoint {
  date: string;
  impressions: number;
  clicks: number;
}

/** Date-wise series for one campaign report, oldest first, gaps filled with 0. */
export function dailyBannerSeries(rows: BannerEventRow[], fromDay: string, toDay: string): DailyBannerPoint[] {
  const byDay = new Map<string, { impressions: number; clicks: number }>();
  for (const row of rows) {
    const entry = byDay.get(row.occurred_on) ?? { impressions: 0, clicks: 0 };
    if (row.event_type === 'impression') entry.impressions += 1;
    else entry.clicks += 1;
    byDay.set(row.occurred_on, entry);
  }
  const series: DailyBannerPoint[] = [];
  const start = Date.parse(`${fromDay}T00:00:00Z`);
  const end = Date.parse(`${toDay}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return series;
  for (let cursor = start; cursor <= end; cursor += 86_400_000) {
    const key = new Date(cursor).toISOString().slice(0, 10);
    const entry = byDay.get(key);
    series.push({ date: key, impressions: entry?.impressions ?? 0, clicks: entry?.clicks ?? 0 });
  }
  return series;
}

export interface CampaignInsight {
  bannerId: string;
  title: string;
  placements: string[];
  performance: BannerPerformance | null;
  /** A human finding, or null when there is not enough data to say anything. */
  note: string | null;
}

/**
 * Compare campaigns (requirement 98) using only measured figures.
 *
 * A campaign is flagged "best" only when it has at least 25 impressions — below
 * that a single click swamps the ratio and the "insight" is noise.
 */
export function compareCampaigns(
  banners: { id: string; title: string; placement?: string | null }[],
  performance: Map<string, BannerPerformance>
): CampaignInsight[] {
  const rows: CampaignInsight[] = banners.map((banner) => {
    const stats = performance.get(banner.id) ?? null;
    return {
      bannerId: banner.id,
      title: banner.title,
      placements: bannerPlacementKeys(banner.placement),
      performance: stats,
      note: null,
    };
  });
  const eligible = rows.filter((row) => (row.performance?.impressions ?? 0) >= 25 && row.performance?.ctr !== null);
  const best = eligible.reduce<CampaignInsight | null>((winner, row) => {
    if (!winner) return row;
    return (row.performance?.ctr ?? 0) > (winner.performance?.ctr ?? 0) ? row : winner;
  }, null);
  if (best) best.note = 'Highest click-through rate (at least 25 impressions).';
  for (const row of rows) {
    if (row.note) continue;
    if (!row.performance || row.performance.impressions === 0) {
      row.note = 'No impressions yet — this campaign has not been shown.';
    } else if (row.performance.impressions < 25) {
      row.note = `Only ${row.performance.impressions} impressions so far; too few to compare.`;
    }
  }
  return rows.sort((a, b) => (b.performance?.ctr ?? -1) - (a.performance?.ctr ?? -1));
}
