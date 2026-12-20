/**
 * In-app notifications (Neon `business.notifications` / `notification_logs`).
 *
 * WHY THESE BELONG IN THE BUSINESS DATABASE
 *   A notification is a business record: it is what an operator points at when
 *   they say "we warned you three days ago". Low-stock alerting also uses it as
 *   its dedupe window, so it must live in the same database as the stock movement
 *   that triggered it — otherwise a Neon stock change and its alert can disagree
 *   about whether the alert already happened.
 *
 * NO SECRETS, EVER
 *   `body` is recipient-visible; `payload` is an operational log. Tokens, OTPs,
 *   card numbers and passwords are never written to either. `redactNotificationPayload()`
 *   enforces that for known-dangerous field names instead of trusting callers.
 *
 * OWNERSHIP
 *   Reads and writes take the recipient id and filter by it in SQL, so one
 *   retailer can never mark another's notification as read, and an inbox query
 *   cannot be widened by a query-string parameter.
 */
import type { Queryable } from '@/lib/db/types';
import { clampLimit, decodeCursor, encodeCursor } from '@/lib/db/pagination';
import { pgArrayLiteral } from '@/lib/db/sql';

export type NotificationChannel = 'whatsapp' | 'sms' | 'push' | 'in_app';
export type NotificationStatus = 'queued' | 'sent' | 'delivered' | 'failed';

export interface NotificationRow {
  id: string;
  title: string;
  body: string;
  linkUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface CreateNotificationInput {
  recipientId: string;
  title: string;
  body: string;
  linkUrl?: string | null;
}

const SENSITIVE_KEY = /(pass(word|wd)?|secret|token|otp|api_?key|card|cvv|pin|authorization|cookie)/i;

/** Recursively replaces sensitive values so a log row can never hold a secret. */
export function redactNotificationPayload(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[truncated]';
  if (Array.isArray(value)) return value.map((entry) => redactNotificationPayload(entry, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redactNotificationPayload(entry, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Creates one in-app notification.
 *
 * The CHECK constraints refuse a blank title/body, and the FK refuses a recipient
 * that does not exist in `identity.accounts` — so an alert cannot be created for a
 * deleted user.
 */
export async function createInAppNotification(
  db: Queryable,
  input: CreateNotificationInput
): Promise<{ id: string }> {
  const [row] = await db.query<{ id: string }>(
    `insert into business.notifications (recipient_id, title, body, link_url)
     values ($1::uuid, $2, $3, $4)
     returning id`,
    [input.recipientId, input.title.trim(), input.body.trim(), input.linkUrl ?? null]
  );
  if (!row) throw new Error('notification insert returned no row');
  return { id: row.id };
}

/**
 * Appends one delivery attempt to `notification_logs`.
 *
 * `providerMessageId` is the provider's reference, not a credential. The payload
 * is redacted here so a caller cannot leak an OTP into the log by mistake.
 */
export async function logNotificationDelivery(
  db: Queryable,
  input: {
    recipientId?: string | null;
    channel: NotificationChannel;
    status?: NotificationStatus;
    providerMessageId?: string | null;
    payload?: Record<string, unknown> | null;
    error?: string | null;
  }
): Promise<{ id: string }> {
  const [row] = await db.query<{ id: string }>(
    `insert into business.notification_logs
       (recipient_id, channel, status, provider_message_id, payload, error)
     values ($1::uuid, $2::business.notification_channel,
             $3::business.notification_status, $4, $5::jsonb, $6)
     returning id`,
    [
      input.recipientId ?? null,
      input.channel,
      input.status ?? 'queued',
      input.providerMessageId ?? null,
      input.payload ? JSON.stringify(redactNotificationPayload(input.payload)) : null,
      input.error ?? null,
    ]
  );
  if (!row) throw new Error('notification log insert returned no row');
  return { id: row.id };
}

/** One page of a recipient's inbox, newest first, keyset-paginated. */
export async function listNotifications(
  db: Queryable,
  options: { recipientId: string; unreadOnly?: boolean; limit?: number; cursor?: string | null }
): Promise<{ rows: NotificationRow[]; nextCursor: string | null }> {
  const limit = clampLimit(options.limit, 25);
  const cursor = decodeCursor(options.cursor);
  const raw = await db.query<{
    id: string;
    title: string;
    body: string;
    linkUrl: string | null;
    isRead: boolean;
    createdAt: string;
  }>(
    `select id, title, body, link_url as "linkUrl", is_read as "isRead", created_at as "createdAt"
       from business.notifications
      where recipient_id = $1::uuid
        and (not $2::boolean or not is_read)
        and ($3::timestamptz is null
              or (created_at, id) < ($3::timestamptz, $4::uuid))
      order by created_at desc, id desc
      limit $5`,
    [
      options.recipientId,
      options.unreadOnly === true,
      cursor?.at ?? null,
      cursor?.id ?? null,
      // One extra row decides whether another page exists WITHOUT a second count.
      limit + 1,
    ]
  );

  const page = raw.slice(0, limit);
  const last = page[page.length - 1];
  return {
    rows: page.map((row) => ({
      ...row,
      createdAt: new Date(row.createdAt).toISOString(),
    })),
    nextCursor:
      raw.length > limit && last
        ? encodeCursor({ at: new Date(last.createdAt).toISOString(), id: last.id })
        : null,
  };
}

/**
 * Marks ONE notification read, for its owner only.
 *
 * Returns false when the row does not exist OR belongs to someone else — the two
 * cases are deliberately indistinguishable to the caller.
 */
export async function markNotificationRead(
  db: Queryable,
  input: { id: string; recipientId: string }
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `update business.notifications
        set is_read = true
      where id = $1::uuid and recipient_id = $2::uuid and not is_read
    returning id`,
    [input.id, input.recipientId]
  );
  return rows.length > 0;
}

/**
 * Which of `linkUrls` already have an UNREAD notification since `since`.
 *
 * This is the low-stock cooldown check: one unread alert per product per window.
 * The comparison is set-based in SQL rather than a loop, and the link list is
 * bound as an array parameter.
 */
export async function unreadLinkUrlsSince(
  db: Queryable,
  options: { recipientIds?: readonly string[]; linkUrls: readonly string[]; since: Date }
): Promise<Set<string>> {
  if (options.linkUrls.length === 0) return new Set();
  const rows = await db.query<{ linkUrl: string }>(
    `select distinct link_url as "linkUrl"
       from business.notifications
      where link_url = any ($1::text[])
        and not is_read
        and created_at >= $2::timestamptz
        and ($3::text[] is null or recipient_id = any ($3::uuid[]))`,
    [
      pgArrayLiteral(options.linkUrls),
      options.since,
      options.recipientIds && options.recipientIds.length > 0
        ? pgArrayLiteral(options.recipientIds)
        : null,
    ]
  );
  return new Set(rows.map((row) => row.linkUrl));
}
