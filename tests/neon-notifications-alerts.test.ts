/**
 * Notifications + low-stock alerting, against real PostgreSQL 16 (PGlite).
 *
 * Covers the three properties that make alerting trustworthy after the port:
 *   1. the inbox is owner-scoped (one recipient cannot read or clear another's);
 *   2. the cooldown dedupe is decided by the database that recorded the movement;
 *   3. the wording/decision rule is one pure function shared by both backends.
 *
 * `BUSINESS_DATA_BACKEND=neon` is set for the alerting test only, so the same
 * `notifyLowStockIfNeeded()` entry point is exercised without a Supabase client.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createInAppNotification,
  listNotifications,
  logNotificationDelivery,
  markNotificationRead,
  redactNotificationPayload,
  unreadLinkUrlsSince,
} from '@/lib/db/repositories/notifications';
import { buildAlerts, notifyLowStockIfNeeded } from '@/lib/inventory/alerts';
import { createBusinessDb, createCatalogue } from './helpers/neon-harness';
import type { BusinessDb } from './helpers/neon-harness';

let db: BusinessDb;

beforeAll(async () => {
  db = await createBusinessDb();
  // Two active admins and one inactive admin: only the active pair may be alerted.
  for (const [role, status] of [
    ['super_admin', 'active'],
    ['admin', 'active'],
    ['admin', 'suspended'],
  ] as const) {
    await db.query(
      `insert into identity.accounts (user_id, email, full_name, role, status)
       values ($1::uuid, $2, 'Recipient', $3, $4)`,
      [crypto.randomUUID(), `recipient-${Math.random().toString(36).slice(2, 10)}@test.local`, role, status]
    );
  }
}, 120_000);

afterAll(async () => {
  await db?.close();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function createRecipient(role = 'admin', status = 'active'): Promise<string> {
  const userId = crypto.randomUUID();
  await db.query(
    `insert into identity.accounts (user_id, email, full_name, role, status)
     values ($1::uuid, $2, 'Test Recipient', $3, $4)`,
    [userId, `r-${Math.random().toString(36).slice(2, 10)}@test.local`, role, status]
  );
  return userId;
}

describe('notification inbox', () => {
  it('creates, pages and marks a notification read for its owner only', async () => {
    const owner = await createRecipient();
    const stranger = await createRecipient();
    const other = await createInAppNotification(db, {
      recipientId: stranger,
      title: 'Not yours',
      body: '…',
    });

    const first = await createInAppNotification(db, {
      recipientId: owner,
      title: 'Low stock: Surf Excel',
      body: '3 units left',
      linkUrl: '/admin/inventory/low-stock?product=abc',
    });
    await createInAppNotification(db, { recipientId: owner, title: 'Second', body: 'body' });

    const page = await listNotifications(db, { recipientId: owner, limit: 1 });
    expect(page.rows).toHaveLength(1);
    expect(page.nextCursor).not.toBeNull();

    const rest = await listNotifications(db, { recipientId: owner, limit: 10, cursor: page.nextCursor });
    expect(rest.rows).toHaveLength(1);
    expect(rest.rows[0]!.title).toBe('Low stock: Surf Excel');

    // A stranger cannot clear someone else's notification.
    expect(await markNotificationRead(db, { id: first.id, recipientId: stranger })).toBe(false);
    expect(await markNotificationRead(db, { id: other.id, recipientId: owner })).toBe(false);
    expect(await markNotificationRead(db, { id: first.id, recipientId: owner })).toBe(true);
    // Second call is a no-op, not an error.
    expect(await markNotificationRead(db, { id: first.id, recipientId: owner })).toBe(false);

    const unread = await listNotifications(db, { recipientId: owner, unreadOnly: true, limit: 10 });
    expect(unread.rows.map((row) => row.title)).toEqual(['Second']);
  });

  it('refuses a notification for an account that does not exist', async () => {
    await expect(
      createInAppNotification(db, { recipientId: crypto.randomUUID(), title: 'x', body: 'y' })
    ).rejects.toThrow();
  });

  it('refuses a blank title or body', async () => {
    const recipient = await createRecipient();
    await expect(
      createInAppNotification(db, { recipientId: recipient, title: '   ', body: 'ok' })
    ).rejects.toThrow();
    await expect(
      createInAppNotification(db, { recipientId: recipient, title: 'ok', body: '  ' })
    ).rejects.toThrow();
  });

  it('dedupes by link_url only inside the window and only while unread', async () => {
    const recipient = await createRecipient();
    const link = `/admin/inventory/low-stock?product=${crypto.randomUUID()}`;
    const created = await createInAppNotification(db, {
      recipientId: recipient,
      title: 'Low stock',
      body: 'body',
      linkUrl: link,
    });

    const future = new Date(Date.now() + 60_000);
    expect((await unreadLinkUrlsSince(db, { linkUrls: [link], since: future })).size).toBe(0);
    expect((await unreadLinkUrlsSince(db, { linkUrls: [link], since: new Date(0) })).has(link)).toBe(true);

    await markNotificationRead(db, { id: created.id, recipientId: recipient });
    expect((await unreadLinkUrlsSince(db, { linkUrls: [link], since: new Date(0) })).size).toBe(0);
  });

  it('redacts a secret-shaped payload before it is stored', async () => {
    const recipient = await createRecipient();
    const log = await logNotificationDelivery(db, {
      recipientId: recipient,
      channel: 'sms',
      status: 'sent',
      providerMessageId: 'msg-1',
      payload: { otp: '123456', note: 'delivery', nested: { token: 'abc', ok: true } },
    });
    const [row] = await db.query<{ payload: Record<string, unknown> }>(
      `select payload from business.notification_logs where id = $1::uuid`,
      [log.id]
    );
    expect(row?.payload).toEqual({
      otp: '[redacted]',
      note: 'delivery',
      nested: { token: '[redacted]', ok: true },
    });
    expect(redactNotificationPayload({ password: 'x' })).toEqual({ password: '[redacted]' });
    expect(redactNotificationPayload('plain')).toBe('plain');
  });
});

describe('low-stock alert rule', () => {
  const map = new Map([
    ['a', 0],
    ['b', 3],
    ['c', 10],
    ['d', 0],
  ]);
  const products = [
    { id: 'a', name: 'Out', reorder_level: 5 },
    { id: 'b', name: 'Low', reorder_level: 3 },
    { id: 'c', name: 'Fine', reorder_level: 2 },
    // Never-stocked catalog item: no reorder level, so it must stay silent.
    { id: 'd', name: 'Unconfigured', reorder_level: 0 },
  ];

  it('alerts for out-of-stock and at-or-below-reorder products only', () => {
    const alerts = buildAlerts(products, map, new Set());
    expect(alerts.map((alert) => alert.productId)).toEqual(['a', 'b']);
    expect(alerts[0]!.title).toBe('Out of stock: Out');
    expect(alerts[1]!.title).toBe('Low stock: Low');
    expect(alerts[1]!.body).toContain('3 available unit(s)');
    expect(alerts[0]!.linkUrl).toContain('/admin/inventory/low-stock?product=a');
  });

  it('drops anything already alerted inside the cooldown', () => {
    const already = new Set(['/admin/inventory/low-stock?product=a']);
    expect(buildAlerts(products, map, already).map((alert) => alert.productId)).toEqual(['b']);
  });
});

describe('notifyLowStockIfNeeded on the Neon path', () => {
  it('writes one alert per active admin and then dedupes on the next call', async () => {
    vi.stubEnv('BUSINESS_DATA_BACKEND', 'neon');
    const catalogue = await createCatalogue(db, { stock: 2 });
    await db.query(`update business.products set reorder_level = 10 where id = $1::uuid`, [
      catalogue.productId,
    ]);
    // The fixture creates one active warehouse balance of 2 units and a stock
    // ledger row, so "available" is 2 and the reorder level is 10.

    const activeAdmins = await db.query<{ count: string }>(
      `select count(*)::text as count from identity.accounts where status = 'active' and role in ('super_admin','admin')`
    );
    const expected = Number(activeAdmins[0]!.count);

    await notifyLowStockIfNeeded([catalogue.productId], { db });

    const created = await db.query<{ count: string }>(
      `select count(*)::text as count from business.notifications
        where link_url = $1`,
      [`/admin/inventory/low-stock?product=${catalogue.productId}`]
    );
    expect(Number(created[0]!.count)).toBe(expected);
    expect(expected).toBeGreaterThan(0);

    // Second call inside the cooldown adds nothing.
    await notifyLowStockIfNeeded([catalogue.productId], { db });
    const after = await db.query<{ count: string }>(
      `select count(*)::text as count from business.notifications where link_url = $1`,
      [`/admin/inventory/low-stock?product=${catalogue.productId}`]
    );
    expect(after[0]!.count).toBe(created[0]!.count);
  });

  it('stays silent for a product whose reorder level is not configured', async () => {
    vi.stubEnv('BUSINESS_DATA_BACKEND', 'neon');
    const catalogue = await createCatalogue(db, { stock: 0 });
    await notifyLowStockIfNeeded([catalogue.productId], { db });
    const rows = await db.query(
      `select 1 from business.notifications where link_url = $1`,
      [`/admin/inventory/low-stock?product=${catalogue.productId}`]
    );
    expect(rows).toHaveLength(0);
  });

  it('never throws when the database is unavailable (best-effort by contract)', async () => {
    vi.stubEnv('BUSINESS_DATA_BACKEND', 'neon');
    const broken = {
      query: async () => {
        throw new Error('connection refused');
      },
    };
    await expect(notifyLowStockIfNeeded([crypto.randomUUID()], { db: broken })).resolves.toBeUndefined();
  });
});
