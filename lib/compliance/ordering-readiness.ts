import 'server-only';

import { createServiceRoleClient } from '@/lib/supabase/server';
import { businessProfileSchema, contactGrievanceSchema } from '@/lib/admin/business-settings/types';

/**
 * THE ORDER GATE, AFTER THE 6 DECEMBER 2026 OWNER AUTHORIZATION
 * ------------------------------------------------------------
 * The owner has authorized customer ordering to start now, with the remaining
 * India compliance work completed over the following 15 days. That supersedes
 * the earlier instruction to keep every order blocked until a whole-platform
 * "readiness dashboard" was filled in.
 *
 * What changed, and what did NOT:
 *
 *   REMOVED as a gate: `ordering_launch_readiness` — a seven-area approval
 *   record (business identity, public contacts, legal policies, GST/invoice,
 *   marketplace TCS/settlement, delivery/COD/refunds, privacy). It described a
 *   whole-platform audit, had no relationship to whether one particular
 *   product could lawfully be sold, and its absence blocked *every* order even
 *   when the seller was verified, the category was classified and the product
 *   review was approved. That is exactly the blanket block the owner told us to
 *   stop applying.
 *
 *   KEPT as gates (each one specific and legally meaningful):
 *     1. Verified seller-of-record business identity — an order cannot be
 *        accepted by an unidentified trader. `business_profile` must be
 *        `verificationStatus: 'verified'`.
 *     2. Publishable grievance contact particulars — Consumer Protection
 *        (E-Commerce) Rules 2020 require them to exist before sale.
 *     3. Per-product eligibility (category scope + approved, unexpired review)
 *        — enforced by migration 0086 and re-checked here, per order.
 *     4. Per-seller trade eligibility where a seller-scoped sale exists.
 *
 * Nothing in this module approves a product, invents a GSTIN, or turns a
 * missing record into an authorization. A missing or malformed input still
 * fails closed for the specific thing it governs — it just no longer fails
 * closed for *everything* because an unrelated audit area is blank.
 *
 * The database remains the final authority: order-item and publication
 * triggers from 0086 refuse an ineligible product even if this preflight were
 * bypassed.
 */

/** Shown when the seller-of-record identity or its public contacts are incomplete. */
export const ORDERING_NOT_ENABLED_MESSAGE =
  'Ordering is not enabled yet: the seller-of-record business identity and grievance contacts must be recorded and verified in Business settings.';

/** Shown when only a specific product is ineligible. Never a blanket refusal. */
export const PRODUCT_NOT_ELIGIBLE_MESSAGE =
  'One or more items in this order cannot be sold yet because the product review or its category classification is incomplete. Remove the item, or ask the Super Admin to complete that product’s review.';

const REQUIRED_SETTING_KEYS = ['business_profile', 'contact_grievance'] as const;

interface SettingRow {
  key: string;
  value: unknown;
}

function isSettingRow(value: unknown): value is SettingRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return typeof (value as { key?: unknown }).key === 'string' && 'value' in value;
}

export interface OrderGateEvaluation {
  /** True when the *seller-wide* preconditions for accepting an order exist. */
  sellerReady: boolean;
  /** Plain-language reason when `sellerReady` is false. */
  message: string | null;
}

/**
 * Pure verifier for the two protected seller-wide settings rows.
 *
 * Deliberately narrower than the retired dashboard verifier: it answers one
 * question — "is there an identified, verified seller-of-record with
 * publishable grievance contacts?" — and nothing about TCS, invoice template
 * sign-off, or policy publication. Those remain real obligations and are
 * tracked in `docs/compliance/` and the admin surfaces; they are simply not a
 * precondition for accepting a catalogue order, because the seller invoices
 * and collects directly.
 */
export function orderGateFromSettingsRows(rows: unknown): OrderGateEvaluation {
  if (!Array.isArray(rows) || rows.length !== REQUIRED_SETTING_KEYS.length || !rows.every(isSettingRow)) {
    return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
  }

  const settings = new Map<string, unknown>();
  for (const row of rows) {
    if (!REQUIRED_SETTING_KEYS.includes(row.key as (typeof REQUIRED_SETTING_KEYS)[number])) {
      return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
    }
    if (settings.has(row.key)) return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
    settings.set(row.key, row.value);
  }
  if (settings.size !== REQUIRED_SETTING_KEYS.length) {
    return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
  }

  const business = businessProfileSchema.safeParse(settings.get('business_profile'));
  if (!business.success || business.data.verificationStatus !== 'verified') {
    return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
  }

  // `isConfigured` on its own is not trusted: the stored value still has to
  // contain every required grievance field, which the schema enforces.
  const contacts = contactGrievanceSchema.safeParse(settings.get('contact_grievance'));
  if (!contacts.success || contacts.data.isConfigured !== true) {
    return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
  }

  return { sellerReady: true, message: null };
}

type ProtectedSettingsRead = { data: unknown; error: unknown | null };
type ProtectedSettingsReader = () => Promise<ProtectedSettingsRead>;

async function readProtectedOrderingSettings(): Promise<ProtectedSettingsRead> {
  const supabase = createServiceRoleClient() as unknown as {
    from: (table: 'platform_settings') => {
      select: (columns: 'key, value') => {
        in: (column: 'key', values: readonly string[]) => Promise<ProtectedSettingsRead>;
      };
    };
  };
  return supabase
    .from('platform_settings')
    .select('key, value')
    .in('key', REQUIRED_SETTING_KEYS);
}

/**
 * Central server-side seller gate. The service-role read is confined to this
 * server-only module because retailer-scoped sessions cannot read protected
 * platform settings. A missing row, a database error or any parser failure is
 * indistinguishable to callers.
 *
 * The optional reader exists solely for server-side tests; order callers never
 * receive a setting value or supply this dependency.
 */
export async function evaluateOrderGate(
  readSettings: ProtectedSettingsReader = readProtectedOrderingSettings
): Promise<OrderGateEvaluation> {
  try {
    const { data, error } = await readSettings();
    if (error) return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
    return orderGateFromSettingsRows(data);
  } catch {
    return { sellerReady: false, message: ORDERING_NOT_ENABLED_MESSAGE };
  }
}

/** Backwards-compatible boolean form of {@link evaluateOrderGate}. */
export async function isOrderingReady(
  readSettings: ProtectedSettingsReader = readProtectedOrderingSettings
): Promise<boolean> {
  return (await evaluateOrderGate(readSettings)).sellerReady;
}

/**
 * Per-product preflight used by the order writer and by publish toggles.
 *
 * It calls the database's own `product_is_sale_eligible()` rather than
 * re-implementing the rule, so application and trigger cannot disagree. A
 * product whose category is unclassified, whose review is missing/expired, or
 * whose scope is `food_blocked` is refused — that is an intentionally narrow
 * restriction of one product, not of the whole platform.
 */
export async function findIneligibleOrderProducts(
  supabase: { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown | null }> },
  productIds: readonly string[]
): Promise<{ ok: true } | { ok: false; productIds: string[] }> {
  const unique = [...new Set(productIds.filter(Boolean))];
  if (unique.length === 0) return { ok: true };

  const ineligible: string[] = [];
  for (const productId of unique) {
    const { data, error } = await supabase.rpc('product_is_sale_eligible', { p_product_id: productId });
    // A verification failure is a refusal for that product, never a pass.
    if (error || data !== true) ineligible.push(productId);
  }
  return ineligible.length === 0 ? { ok: true } : { ok: false, productIds: ineligible };
}
