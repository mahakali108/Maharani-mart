import { createHash } from 'node:crypto';

/**
 * Banner analytics — the ONLY way an impression or a click is counted.
 *
 * Design decisions that matter for honesty:
 *
 *   1. There is no impressions/clicks integer on `banners`. A figure is a
 *      COUNT over real `banner_events` rows, so it cannot be typed in and cannot
 *      drift from the events that justify it.
 *
 *   2. A session is identified by a salted hash of (user id or anonymous cookie
 *      id) + the IST day. The hash is truncated to 32 hex characters, is never
 *      reversible, and an IP address is never read. The same session + banner +
 *      event type + day can only be recorded once (the table's unique index), so
 *      a rotating carousel cannot inflate impressions by re-rendering.
 *
 *   3. Recording is BEST EFFORT. A failed analytics write must never break a
 *      storefront render, so every caller wraps it and ignores failures. The
 *      admin side then shows "Not measured" rather than a zero it cannot justify.
 *
 *   4. A banner can only be attributed when it is publicly eligible, checked by
 *      the same rule the renderer used. An operator cannot seed impressions for
 *      a draft by calling the endpoint directly.
 */

export const BANNER_EVENT_TYPES = ['impression', 'click'] as const;
export type BannerEventType = (typeof BANNER_EVENT_TYPES)[number];

export interface BannerEventInput {
  bannerId: string;
  eventType: BannerEventType;
  placement: string;
  surface: 'web' | 'android' | 'pwa';
  deviceClass: 'mobile' | 'tablet' | 'desktop';
  /** Whichever identity the caller has: user id, or the anonymous cookie id. */
  identity: string | null;
  /** Salt; falls back to the service-role key so hashes are not predictable. */
  salt?: string | null;
  /** IST day key `YYYY-MM-DD`; injected so tests are deterministic. */
  day: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isBannerEventType(value: unknown): value is BannerEventType {
  return typeof value === 'string' && (BANNER_EVENT_TYPES as readonly string[]).includes(value);
}

/** `YYYY-MM-DD` in India time, the shop's operating day. */
export function istDay(nowMs: number): string {
  const ist = new Date(nowMs + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

/**
 * The 32-hex session hash. Returns null when there is no identity AND no salt,
 * because an unhashed identity must never be stored.
 */
export function bannerSessionHash(identity: string | null, salt: string | null | undefined, day: string): string | null {
  const secret = (salt ?? '').trim();
  if (!secret) return null;
  const subject = (identity ?? '').trim() || 'anonymous';
  return createHash('sha256').update(`${secret}:${subject}:${day}`).digest('hex').slice(0, 32);
}

export interface PreparedBannerEvent {
  banner_id: string;
  event_type: BannerEventType;
  occurred_on: string;
  session_hash: string;
  placement: string;
  surface: 'web' | 'android' | 'pwa';
  device_class: 'mobile' | 'tablet' | 'desktop';
}

/**
 * Turn a raw request into a row, or explain why it cannot be one.
 *
 * Deliberately strict: a malformed banner id, an unknown placement or a missing
 * salt is refused rather than coerced, so the analytics table cannot accumulate
 * rows that no report can interpret.
 */
export function prepareBannerEvent(
  input: BannerEventInput,
  options: { placements: readonly string[] }
): { ok: true; row: PreparedBannerEvent } | { ok: false; reason: string } {
  if (!UUID.test(input.bannerId ?? '')) return { ok: false, reason: 'invalid_banner_id' };
  if (!isBannerEventType(input.eventType)) return { ok: false, reason: 'invalid_event_type' };
  if (!options.placements.includes(input.placement)) return { ok: false, reason: 'invalid_placement' };
  if (!['web', 'android', 'pwa'].includes(input.surface)) return { ok: false, reason: 'invalid_surface' };
  if (!['mobile', 'tablet', 'desktop'].includes(input.deviceClass)) return { ok: false, reason: 'invalid_device' };
  const hash = bannerSessionHash(input.identity, input.salt, input.day);
  if (!hash) return { ok: false, reason: 'tracking_secret_missing' };
  return {
    ok: true,
    row: {
      banner_id: input.bannerId,
      event_type: input.eventType,
      occurred_on: input.day,
      session_hash: hash,
      placement: input.placement,
      surface: input.surface,
      device_class: input.deviceClass,
    },
  };
}

/** `?days=30` → 30, clamped to the windows the report offers. */
export function parseAnalyticsWindow(value: string | null | undefined): 7 | 14 | 30 | 90 {
  const days = Number(value);
  return days === 7 || days === 30 || days === 90 ? days : 14;
}

/** The `from`/`to` IST day bounds for a window ending today. */
export function analyticsDayBounds(days: number, nowMs: number): { from: string; to: string } {
  const toMs = nowMs;
  const fromMs = nowMs - (days - 1) * 24 * 60 * 60 * 1000;
  return { from: istDay(fromMs), to: istDay(toMs) };
}
