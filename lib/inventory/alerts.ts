import 'server-only';

import { usesNeonBusinessData } from '@/lib/business/backend';
import { db } from '@/lib/db/client';
import { listActiveAccountIdsByRole } from '@/lib/db/repositories/identity';
import { alertCandidates, availableByProduct, getInventorySettings } from '@/lib/db/repositories/inventory-reports';
import { createInAppNotification, unreadLinkUrlsSince } from '@/lib/db/repositories/notifications';
import type { Queryable } from '@/lib/db/types';
import { createClient } from '@/lib/supabase/server';
import { createInAppNotification as createSupabaseNotification } from '@/lib/notifications/notify';

/**
 * Low-stock alerting built on the existing notification infrastructure.
 *
 * Anti-spam rules (unchanged from the Supabase implementation):
 *   - alerts only fire for products with a configured reorder_level (> 0);
 *   - one unread alert per product per cooldown window (default 24h,
 *     configurable in inventory_settings);
 *   - the dedupe marker lives in link_url, so no extra tables are needed.
 *
 * TWO BACKENDS, ONE RULE SET
 *   The rule is written once (`buildAlerts`) and the two data sources only supply
 *   inputs. Which source is used is decided by `BUSINESS_DATA_BACKEND`, because an
 *   alert must be computed from the database that recorded the stock movement:
 *   reading Supabase while Neon holds the new balance would either miss an alert
 *   or repeat one.
 *
 * Best-effort by design: a failure to alert must never break the stock
 * operation that caused it.
 */

interface AdminRecipient {
  id: string;
}

interface ProductAlertCheck {
  id: string;
  name: string;
  reorder_level: number;
}

interface AlertToSend {
  productId: string;
  title: string;
  body: string;
  linkUrl: string;
}

function dedupeLink(productId: string): string {
  return `/admin/inventory/low-stock?product=${productId}`;
}

/**
 * The shared decision: which products deserve an alert, and what it says.
 *
 * Pure (no I/O) so both backends and the tests produce identical wording. A
 * product is a candidate when it has a reorder level and its available quantity is
 * at or below it; `available <= 0` is reported as out of stock.
 */
export function buildAlerts(
  products: readonly ProductAlertCheck[],
  availableByProductMap: ReadonlyMap<string, number>,
  alreadyAlertedLinks: ReadonlySet<string>
): AlertToSend[] {
  return products
    .map((product) => ({
      id: product.id,
      name: product.name,
      reorder_level: product.reorder_level,
      available: availableByProductMap.get(product.id) ?? 0,
    }))
    .filter((product) => product.reorder_level > 0 && product.available <= product.reorder_level)
    .map((product) => {
      const out = product.available <= 0;
      return {
        productId: product.id,
        linkUrl: dedupeLink(product.id),
        title: out ? `Out of stock: ${product.name}` : `Low stock: ${product.name}`,
        body: out
          ? `${product.name} has no available stock left. Reorder now to avoid lost sales.`
          : `${product.name} is down to ${product.available} available unit(s) — at or below its reorder level of ${product.reorder_level}.`,
      };
    })
    .filter((alert) => !alreadyAlertedLinks.has(alert.linkUrl));
}

/**
 * Checks the given products and notifies admin/super_admin users about any
 * that are at/below their reorder level (or out of stock entirely).
 * Call after stock-decreasing operations (dispatch, adjustment, loss).
 */
export async function notifyLowStockIfNeeded(
  productIds: string[],
  /**
   * Optional database handle. Production passes nothing and the shared Neon client
   * is used; a test passes a PGlite handle so the SAME queries execute against real
   * PostgreSQL without a network. This is dependency injection, not a behaviour
   * switch: the SQL is identical.
   */
  options: { db?: Queryable } = {}
): Promise<void> {
  const unique = [...new Set(productIds.filter(Boolean))];
  if (unique.length === 0) return;

  try {
    if (usesNeonBusinessData()) {
      await notifyLowStockFromNeon(unique, options.db ?? db);
      return;
    }
    await notifyLowStockFromSupabase(unique);
  } catch {
    // Alerting must never break the primary operation.
  }
}

/**
 * Neon implementation.
 *
 * Reads stock, products and the cooldown from Neon; recipients from
 * `identity.accounts` (active super_admin/admin). The notification row itself is
 * also written to Neon, which is what makes the next call's dedupe correct.
 */
async function notifyLowStockFromNeon(productIds: string[], queryable: Queryable): Promise<void> {
  const [products, available, settings] = await Promise.all([
    alertCandidates(queryable, productIds),
    availableByProduct(queryable, productIds),
    getInventorySettings(queryable),
  ]);
  if (products.length === 0) return;

  const since = new Date(Date.now() - settings.lowStockAlertCooldownHours * 60 * 60 * 1000);
  const links = products.map((product) => dedupeLink(product.id));
  const already = await unreadLinkUrlsSince(queryable, { linkUrls: links, since });
  const alerts = buildAlerts(
    products.map((product) => ({
      id: product.id,
      name: product.name,
      reorder_level: product.reorderLevel,
      available: available.get(product.id) ?? 0,
    })),
    available,
    already
  );
  if (alerts.length === 0) return;

  const admins: AdminRecipient[] = (
    await listActiveAccountIdsByRole(queryable, ['super_admin', 'admin'])
  ).map((id) => ({ id }));
  if (admins.length === 0) return;

  for (const alert of alerts) {
    for (const admin of admins) {
      await createInAppNotification(queryable, {
        recipientId: admin.id,
        title: alert.title,
        body: alert.body,
        linkUrl: alert.linkUrl,
      }).catch(() => {
        /* best-effort: one failed recipient must not stop the others */
      });
    }
  }
}

/** The pre-cutover implementation, byte-for-byte behaviour on Supabase. */
async function notifyLowStockFromSupabase(unique: string[]): Promise<void> {
  const supabase = await createClient();

  const [{ data: settingsData }, { data: productData }, { data: stockData }] = await Promise.all([
    supabase.from('inventory_settings').select('low_stock_alert_cooldown_hours').maybeSingle(),
    supabase.from('products').select('id, name, reorder_level').in('id', unique),
    supabase.from('inventory_stock').select('product_id, quantity, reserved_quantity').in('product_id', unique),
  ]);

  const products = (productData ?? []) as unknown as { id: string; name: string; reorder_level: number }[];
  if (products.length === 0) return;

  const availableByProduct = new Map<string, number>();
  for (const row of (stockData ?? []) as unknown as {
    product_id: string;
    quantity: number;
    reserved_quantity: number;
  }[]) {
    availableByProduct.set(
      row.product_id,
      (availableByProduct.get(row.product_id) ?? 0) + (row.quantity - row.reserved_quantity)
    );
  }

  const cooldownHours = (settingsData as unknown as { low_stock_alert_cooldown_hours?: number } | null)
    ?.low_stock_alert_cooldown_hours ?? 24;
  const since = new Date(Date.now() - cooldownHours * 60 * 60 * 1000).toISOString();

  const candidates = products.map((product) => ({
    id: product.id,
    name: product.name,
    reorder_level: product.reorder_level,
    available: availableByProduct.get(product.id) ?? 0,
  }));
  if (!candidates.some((candidate) => candidate.reorder_level > 0 && candidate.available <= candidate.reorder_level)) {
    return;
  }

  // Dedupe: skip products that already received an unread alert within the
  // cooldown window (link_url carries the product marker).
  const links = candidates.map((candidate) => dedupeLink(candidate.id));
  const { data: recent } = await supabase
    .from('notifications')
    .select('link_url, created_at')
    .in('link_url', links)
    .eq('is_read', false)
    .gte('created_at', since);

  const alreadyAlerted = new Set(((recent ?? []) as unknown as { link_url: string }[]).map((r) => r.link_url));
  const toAlert = buildAlerts(candidates, availableByProduct, alreadyAlerted);
  if (toAlert.length === 0) return;

  const { data: adminData } = await supabase
    .from('profiles')
    .select('id')
    .in('role', ['super_admin', 'admin'])
    .eq('is_active', true);
  const admins = ((adminData ?? []) as unknown as AdminRecipient[]).map((a) => a.id);
  if (admins.length === 0) return;

  for (const alert of toAlert) {
    for (const adminId of admins) {
      await createSupabaseNotification({
        recipientId: adminId,
        title: alert.title,
        body: alert.body,
        linkUrl: alert.linkUrl,
      }).catch(() => {
        /* best-effort */
      });
    }
  }
}
