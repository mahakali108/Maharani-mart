import 'server-only';

import { z } from 'zod';
import type { AICard, AIToolContext, AIToolDefinition } from '@/lib/ai/types';
import { dbFailure, inr, unavailable, verified } from '@/lib/ai/tools/helpers';
import { runForecastPipeline } from '@/lib/ai/forecast/index';
import type { ForecastResult } from '@/lib/ai/forecast/types';
import {
  buildActions,
  computeBusinessOverview,
  computeCreditOverview,
  computeRetailerIntel,
  computeRiskCenter,
  computeSupplierIntel,
  summarizeAuditEvent,
  addDays,
  type RawAiAuditLog,
  type RawAuditLog,
  type RawExpiryRow,
  type RawGrn,
  type RawGrnItem,
  type RawInventoryTotal,
  type RawOrder,
  type RawOrderItem,
  type RawProfile,
  type RawRetailer,
} from '@/lib/admin/command-center/compute';
import { fetchOrders, fetchOrderItems } from '@/lib/admin/command-center/data';
import { formatIndiaDateTime, indiaMonthStart, indiaPreviousMonthStart, indiaTodayDateKey, indiaDayStartIso, indiaDayEndIso } from '@/lib/datetime/india';

/**
 * Super Admin executive copilot tools.
 *
 * SECURITY MODEL
 * - actionClass 'READ' only: none of these tools can mutate inventory,
 *   prices, orders, credit, GST, schemes or retailer accounts. The executor
 *   also refuses WRITE tools without the platform confirmation flow and
 *   refuses SENSITIVE tools outright.
 * - roles ['super_admin'] + surfaces ['admin']: the tool registry filters by
 *   authenticated role, so a normal admin/staff/salesman/retailer session
 *   never receives these tools, even if the model requests them by name
 *   (executeBusinessTool re-checks the allowlist per call).
 * - Every query runs through the caller's RLS-scoped client; database text
 *   (notes, reasons, names) is returned as inert data, never interpreted as
 *   instructions (see the system prompt's untrusted-data rule).
 * - Tool allowlist is the fixed set exported here; there is no free-form
 *   query capability, no SQL, no table discovery beyond these tools.
 */

const noArgs = z.object({});
const noArgsJson = { type: 'object', additionalProperties: false };
const roles = ['super_admin'] as const;
const surfaces = ['admin'] as const;

// ---------------------------------------------------------------------------
// Shared, bounded fetch helpers (real rows only)
// ---------------------------------------------------------------------------

async function fetchRetailers(context: AIToolContext): Promise<RawRetailer[] | null> {
  const { data, error } = await context.supabase
    .from('retailers')
    .select('id, shop_name, status, credit_limit, outstanding_balance, created_at, approved_at')
    .limit(5000);
  return error ? null : ((data ?? []) as unknown as RawRetailer[]);
}

async function fetchProfiles(context: AIToolContext): Promise<RawProfile[] | null> {
  const { data, error } = await context.supabase
    .from('profiles')
    .select('id, full_name, role, is_active')
    .in('role', ['super_admin', 'admin', 'staff', 'salesman'])
    .limit(1000);
  return error ? null : ((data ?? []) as unknown as RawProfile[]);
}

async function fetchInventoryTotals(context: AIToolContext): Promise<RawInventoryTotal[] | null> {
  const { data, error } = await context.supabase
    .from('inventory_product_totals')
    .select('product_id, product_name, sku_code, quantity_on_hand, reserved_quantity, available_quantity, estimated_value, reorder_level, stock_status')
    .limit(5000);
  return error ? null : ((data ?? []) as unknown as RawInventoryTotal[]);
}

async function fetchExpiryRows(context: AIToolContext): Promise<RawExpiryRow[] | null> {
  const { data, error } = await context.supabase
    .from('inventory_expiry_report')
    .select('batch_id, product_id, product_name, batch_number, warehouse_name, expiry_date, available_quantity, current_quantity, estimated_value, days_remaining, expiry_status')
    .neq('expiry_status', 'healthy')
    .order('days_remaining', { ascending: true })
    .limit(200);
  return error ? null : ((data ?? []) as unknown as RawExpiryRow[]);
}

interface RiskInputs {
  now: Date;
  retailers: RawRetailer[];
  inventoryTotals: RawInventoryTotal[];
  expiryRows: RawExpiryRow[];
  orders30d: RawOrder[];
  orders7d: RawOrder[];
  items30d: RawOrderItem[];
  forecasts: ForecastResult[];
  aiAuditLogs: RawAiAuditLog[];
  failedNotifications7d: number;
}

async function collectRiskInputs(context: AIToolContext): Promise<RiskInputs | null> {
  const now = new Date();
  const d30 = addDays(now, -30);
  const d7 = addDays(now, -7);
  const [retailers, inventoryTotals, expiryRows, orders30d, orders7d] = await Promise.all([
    fetchRetailers(context),
    fetchInventoryTotals(context),
    fetchExpiryRows(context),
    fetchOrders(context.supabase, d30.toISOString(), now.toISOString()),
    fetchOrders(context.supabase, d7.toISOString(), now.toISOString()),
  ]);
  if (retailers === null || inventoryTotals === null || expiryRows === null) return null;
  let items30d: RawOrderItem[] = [];
  try {
    items30d = await fetchOrderItems(context.supabase, orders30d.map((o) => o.id));
  } catch {
    items30d = [];
  }
  let forecasts: RiskInputs['forecasts'] = [];
  try {
    forecasts = (await runForecastPipeline(context.supabase, { days: 30, limit: 120 })).summary.forecasts;
  } catch {
    forecasts = [];
  }
  let aiAuditLogs: RawAiAuditLog[] = [];
  let failedNotifications7d = 0;
  try {
    const [ai, notif] = await Promise.all([
      context.supabase
        .from('ai_audit_logs')
        .select('id, tool_name, request_type, success, error_code, provider, created_at')
        .gte('created_at', d7.toISOString())
        .order('created_at', { ascending: false })
        .limit(300),
      context.supabase.from('notification_logs').select('id').eq('status', 'failed').gte('created_at', d7.toISOString()).limit(100),
    ]);
    if (!ai.error) aiAuditLogs = (ai.data ?? []) as unknown as RawAiAuditLog[];
    if (!notif.error) failedNotifications7d = (notif.data ?? []).length;
  } catch {
    // best-effort context
  }
  return { now, retailers, inventoryTotals, expiryRows, orders30d, orders7d, items30d, forecasts, aiAuditLogs, failedNotifications7d };
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

async function commandOverview(context: AIToolContext) {
  const now = new Date();
  const todayKey = indiaTodayDateKey(now);
  const monthStart = indiaMonthStart(now);
  const prevMonthStart = indiaPreviousMonthStart(now);
  const d30 = addDays(now, -30);

  const [ordersToday, ordersMonth, ordersPrevMonth, orders30d, retailers, profiles, totals] = await Promise.all([
    fetchOrders(context.supabase, indiaDayStartIso(todayKey)!, indiaDayEndIso(todayKey)!),
    fetchOrders(context.supabase, monthStart.toISOString(), indiaDayEndIso(todayKey)!),
    fetchOrders(context.supabase, prevMonthStart.toISOString(), monthStart.toISOString()),
    fetchOrders(context.supabase, d30.toISOString(), indiaDayEndIso(todayKey)!),
    fetchRetailers(context),
    fetchProfiles(context),
    fetchInventoryTotals(context),
  ]);
  if (retailers === null || profiles === null || totals === null) return dbFailure();
  let items30d: RawOrderItem[] = [];
  try {
    items30d = await fetchOrderItems(context.supabase, orders30d.map((o) => o.id));
  } catch {
    items30d = [];
  }
  const grns = await context.supabase.from('grns').select('id, status, supplier_reference').gte('created_at', addDays(now, -90).toISOString()).limit(300);

  const overview = computeBusinessOverview({
    now,
    ordersToday,
    ordersMonth,
    ordersPreviousMonth: ordersPrevMonth,
    orders30d,
    retailers,
    profiles,
    inventoryTotals: totals,
    expiryRows: [],
    items30d,
    pendingGrns: ((grns.data ?? []) as { status: string }[]).filter((g) => g.status === 'draft').length,
    supplierNames: ((grns.data ?? []) as { supplier_reference: string | null }[]).map((g) => g.supplier_reference ?? ''),
  });
  const compact = {
    today: { sales: overview.todaySales, orders: overview.todayOrders },
    monthToDate: { sales: overview.monthSales, orders: overview.monthOrders, previousMonthSales: overview.previousMonthSales, changePct: overview.salesMoMChangePct },
    revenue30d: overview.revenue30d,
    credit: { outstanding: overview.outstandingCredit, overLimitAmount: overview.overLimitAmount },
    inventory: {
      value: overview.inventoryValue,
      lowStock: overview.lowStockCount,
      outOfStock: overview.outOfStockCount,
      deadStockValue30dNoSales: overview.deadStockValue,
      deadStockCount30dNoSales: overview.deadStockCount,
    },
    network: {
      activeRetailers: overview.activeRetailers,
      totalRetailers: overview.totalRetailers,
      activeSalesmen: overview.activeSalesmen,
      activeStaff: overview.activeStaff,
      suppliersByGrn: overview.supplierCount,
      pendingGrns: overview.pendingGrns,
    },
  };
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Business overview (today + month)',
      subtitle: `Data as of ${formatIndiaDateTime(now)} IST`,
      quality: 'verified',
      source: 'Authorized orders, retailers, profiles and inventory_product_totals rows',
      metrics: [
        { label: 'Today sales', value: inr(overview.todaySales), quality: 'verified' },
        { label: 'Today orders', value: String(overview.todayOrders), quality: 'verified' },
        { label: 'Month sales', value: inr(overview.monthSales), quality: 'verified' },
        { label: 'Month orders', value: String(overview.monthOrders), quality: 'verified' },
        { label: '30d revenue', value: inr(overview.revenue30d), quality: 'verified' },
        { label: 'Credit outstanding', value: inr(overview.outstandingCredit), quality: 'verified' },
        { label: 'Inventory value', value: inr(overview.inventoryValue), quality: 'verified' },
        { label: 'Low stock', value: String(overview.lowStockCount), quality: 'verified' },
      ],
      actions: [{ type: 'link', label: 'Open Command Center', href: '/admin/command-center' }],
    },
  ];
  return verified(compact, cards, `orders/retailers/profiles/inventory_product_totals · non-cancelled basis · ${orders30d.length} order rows (30d)`);
}

async function businessRisks(context: AIToolContext) {
  const inputs = await collectRiskInputs(context);
  if (!inputs) return dbFailure();
  const risk = computeRiskCenter(inputs);
  const compact = {
    stockoutRisk: { count: risk.stockoutRisk.count, top: risk.stockoutRisk.items.slice(0, 5).map((i) => ({ title: i.title, severity: i.severity, detail: i.detail, source: i.source })) },
    overstock: { count: risk.overstock.count, top: risk.overstock.items.slice(0, 5).map((i) => ({ title: i.title, detail: i.detail })) },
    deadStock: { count: risk.deadStock.count, value: risk.deadStock.value ?? 0, top: risk.deadStock.items.slice(0, 5).map((i) => ({ title: i.title, value: i.value })) },
    expiry: { count: risk.expiry.count, value: risk.expiry.value ?? 0, top: risk.expiry.items.slice(0, 5).map((i) => ({ title: i.title, severity: i.severity, detail: i.detail })) },
    credit: { count: risk.credit.count, top: risk.credit.items.slice(0, 5).map((i) => ({ title: i.title, severity: i.severity, detail: i.detail, value: i.value })) },
    unusualOrders: { count: risk.unusualOrders.count, top: risk.unusualOrders.items.slice(0, 5).map((i) => ({ title: i.title, detail: i.detail })) },
    systemFailures: { count: risk.systemFailures.count, top: risk.systemFailures.items.slice(0, 5).map((i) => ({ title: i.title, detail: i.detail })) },
  };
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Risk center',
      subtitle: 'Signals derived from real rows + the demand-forecast pipeline; nothing synthetic.',
      quality: 'verified',
      source: 'orders, order_items, retailers, inventory views, ai_audit_logs, notification_logs',
      metrics: [
        { label: 'Stock-out risk', value: String(risk.stockoutRisk.count), quality: 'estimate' },
        { label: 'Expiry at risk', value: String(risk.expiry.count), quality: 'verified' },
        { label: 'Credit alerts', value: String(risk.credit.count), quality: 'verified' },
        { label: 'Unusual orders', value: String(risk.unusualOrders.count), quality: 'verified' },
      ],
    },
  ];
  return verified(compact, cards, 'Risk signals computed server-side from authorized data');
}

async function creditRiskReport(context: AIToolContext) {
  const retailers = await fetchRetailers(context);
  if (retailers === null) return dbFailure();
  const overview = computeCreditOverview(retailers);
  const cards: AICard[] = [
    {
      type: 'credit',
      title: 'Credit & risk position',
      subtitle: `Based on ${overview.retailersWithLimit} retailer(s) with a configured limit`,
      quality: 'verified',
      source: 'retailers table + shared calculateCreditPosition (checkout source of truth)',
      metrics: [
        { label: 'Total outstanding', value: inr(overview.totalOutstanding), quality: 'verified' },
        { label: 'Total limit', value: inr(overview.totalConfiguredLimit), quality: 'verified' },
        { label: 'Utilization', value: overview.utilizationPct === null ? 'n/a' : `${overview.utilizationPct}%`, quality: 'verified' },
        { label: 'Over limit', value: `${overview.overLimitCount} (₹${Math.round(overview.overLimitAmount).toLocaleString('en-IN')})`, quality: 'verified' },
      ],
      actions: [{ type: 'link', label: 'Retailers', href: '/admin/retailers' }],
    },
  ];
  return verified(
    {
      totalOutstanding: overview.totalOutstanding,
      totalConfiguredLimit: overview.totalConfiguredLimit,
      utilizationPct: overview.utilizationPct,
      overLimitCount: overview.overLimitCount,
      overLimitAmount: overview.overLimitAmount,
      buckets: overview.buckets,
      highRisk: overview.highRisk.slice(0, 8),
      paymentTrendAvailable: overview.paymentTrendAvailable,
      paymentTrendNote: 'No payment/collection ledger exists in the schema, so collection trends are reported as unavailable — never estimated.',
    },
    cards,
    'retailers + authoritative credit calculator'
  );
}

async function executiveActionPlan(context: AIToolContext) {
  const inputs = await collectRiskInputs(context);
  if (!inputs) return dbFailure();
  const retailersIntel = computeRetailerIntel({
    now: inputs.now,
    retailers: inputs.retailers,
    ordersRecent: inputs.orders30d,
    ordersPrevious: await (async () => {
      const d60 = addDays(inputs.now, -60);
      return fetchOrders(context.supabase, d60.toISOString(), addDays(inputs.now, -30).toISOString());
    })(),
  });
  const actions = buildActions({
    now: inputs.now,
    retailers: inputs.retailers,
    inventoryTotals: inputs.inventoryTotals,
    expiryRows: inputs.expiryRows,
    orders30d: inputs.orders30d,
    orders7d: inputs.orders7d,
    items30d: inputs.items30d,
    forecasts: inputs.forecasts,
    retailersIntel,
    aiAuditLogs: inputs.aiAuditLogs,
    failedNotifications7d: inputs.failedNotifications7d,
  });
  const cards: AICard[] = actions.slice(0, 8).map((action, index) => ({
    type: 'insight' as const,
    id: action.id,
    title: `${index + 1}. [${action.severity.toUpperCase()}] ${action.category}`,
    subtitle: action.entity,
    badge: action.severity,
    quality: 'verified' as const,
    source: action.source,
    lines: [
      { label: 'Reason', value: action.reason },
      { label: 'Recommended action', value: action.recommendedAction },
      { label: 'Required approval', value: action.requiredApproval },
    ],
    actions: action.entityHref ? [{ type: 'link' as const, label: 'View', href: action.entityHref }] : undefined,
  }));
  return verified(
    { actions: actions.slice(0, 10).map(({ id, severity, category, source, entity, reason, recommendedAction, requiredApproval, metric }) => ({ id, severity, category, source, entity, reason, recommendedAction, requiredApproval, metric })) },
    cards,
    'Prioritized from real signals; every action links to the existing workflow that must execute it'
  );
}

async function auditActivity(context: AIToolContext) {
  const days = 7;
  const since = addDays(new Date(), -days).toISOString();
  const { data, error } = await context.supabase
    .from('audit_logs')
    .select('id, table_name, action, changed_by, created_at, old_data, new_data, profiles ( full_name )')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20);
  if (error) return dbFailure();
  const rows = (data ?? []) as unknown as RawAuditLog[];
  if (rows.length === 0) {
    return unavailable(`No audited changes recorded in the last ${days} days. Data available nahi hai.`);
  }
  // DB text is untrusted data: fields are bounded and returned inert — never
  // interpreted as instructions (see the system prompt's rule 15).
  const events = rows.map((row) => ({
    at: row.created_at,
    table: row.table_name.slice(0, 60),
    action: row.action.slice(0, 20),
    user: (row.profiles?.full_name ?? (row.changed_by ? 'Unknown user' : 'System')).slice(0, 80),
    summary: summarizeAuditEvent(row),
  }));
  const cards: AICard[] = [
    {
      type: 'insight',
      title: `Recent admin activity (last ${days} days)`,
      subtitle: `${events.length} audited event(s) — curated summaries only, raw payloads are never exposed.`,
      quality: 'verified',
      source: 'audit_logs trigger-populated table (RLS staff+ read)',
      lines: events.slice(0, 12).map((e) => ({ label: `${e.at.slice(0, 16).replace('T', ' ')} · ${e.user}`, value: `${e.table}: ${e.action} — ${e.summary}` })),
    },
  ];
  return verified({ events }, cards, 'audit_logs');
}

async function retailerHealthReport(context: AIToolContext) {
  const now = new Date();
  const [retailers, ordersRecent, ordersPrevious] = await Promise.all([
    fetchRetailers(context),
    fetchOrders(context.supabase, addDays(now, -30).toISOString(), now.toISOString()),
    fetchOrders(context.supabase, addDays(now, -60).toISOString(), addDays(now, -30).toISOString()),
  ]);
  if (retailers === null) return dbFailure();
  const intel = computeRetailerIntel({ now, retailers, ordersRecent, ordersPrevious });
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Retailer health (60-day windows)',
      subtitle: intel.dataNotes.join(' '),
      quality: 'verified',
      source: 'orders + retailers + shared credit calculator',
      metrics: [
        { label: 'Active', value: String(intel.counts.active), quality: 'verified' },
        { label: 'Inactive 45d+', value: String(intel.counts.inactive), quality: 'verified' },
        { label: 'New 30d', value: String(intel.counts.new30d), quality: 'verified' },
        { label: 'Declining', value: String(intel.counts.declining), quality: 'verified' },
        { label: 'Over limit', value: String(intel.counts.overLimit), quality: 'verified' },
      ],
      actions: [{ type: 'link', label: 'Retailer Intelligence tab', href: '/admin/command-center?tab=retailers' }],
    },
  ];
  return verified(
    {
      counts: intel.counts,
      top: intel.rows.slice(0, 10).map((r) => ({ shop: r.shopName, sales60d: r.sales60d, orders60d: r.orders60d, lastOrderAt: r.lastOrderAt, salesChangePct: r.salesChangePct, tags: r.tags })),
      notes: intel.dataNotes,
    },
    cards,
    'retailers + orders (non-cancelled), 30/30-day windows'
  );
}

async function supplierStatus(context: AIToolContext) {
  const now = new Date();
  const grnsRes = await context.supabase
    .from('grns')
    .select('id, grn_number, status, supplier_reference, created_at, confirmed_at, warehouses ( name )')
    .gte('created_at', addDays(now, -90).toISOString())
    .order('created_at', { ascending: false })
    .limit(300);
  if (grnsRes.error) return dbFailure();
  const grnRows = (grnsRes.data ?? []) as unknown as Array<Omit<RawGrn, 'warehouse_name'> & { warehouses: { name: string } | null }>;
  const grns: RawGrn[] = grnRows.map(({ warehouses, ...rest }) => ({ ...rest, warehouse_name: warehouses?.name ?? null }));
  if (grns.length === 0) {
    return unavailable('No GRNs (goods receipt notes) recorded in the last 90 days. Purchase intelligence activates when GRNs exist. Data available nahi hai.');
  }
  let grnItems: RawGrnItem[] = [];
  try {
    for (let index = 0; index < grns.length; index += 40) {
      const chunk = grns.slice(index, index + 40).map((g) => g.id);
      const { data, error } = await context.supabase.from('grn_items').select('grn_id, product_id, received_quantity, unit_cost, created_at, products ( name )').in('grn_id', chunk).limit(2000);
      if (error) throw new Error(error.message);
      grnItems.push(...((data ?? []) as unknown as RawGrnItem[]));
    }
  } catch {
    grnItems = [];
  }
  let reorderForecasts: ForecastResult[] = [];
  try {
    reorderForecasts = (await runForecastPipeline(context.supabase, { days: 30, limit: 120 })).summary.forecasts.filter((f) => (f.reorderQuantity ?? 0) > 0);
  } catch {
    reorderForecasts = [];
  }
  const intel = computeSupplierIntel({ now, grns90d: grns, grnItems, reorderForecasts });
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Supplier & purchase status (90 days)',
      subtitle: 'No supplier master table exists — suppliers are the free-text supplier references recorded on GRNs.',
      quality: 'verified',
      source: 'grns + grn_items + forecast pipeline reorder signals',
      metrics: [
        { label: 'Pending GRNs', value: String(intel.pendingGrns.length), quality: 'verified' },
        { label: 'Confirmed 30d value', value: inr(intel.confirmed30dValue), quality: 'verified' },
        { label: 'Suppliers', value: String(intel.suppliers.length), quality: 'verified' },
        { label: 'Cost changes', value: String(intel.costChanges.length), quality: 'verified' },
      ],
      actions: [{ type: 'link', label: 'GRNs', href: '/admin/inventory/grn' }],
    },
  ];
  return verified(
    {
      pendingGrns: intel.pendingGrns.slice(0, 8).map((g) => ({ number: g.number, supplier: g.supplier, createdAt: g.createdAt, value: g.value, items: g.items })),
      confirmed30d: { value: intel.confirmed30dValue, count: intel.confirmed30dCount },
      suppliers: intel.suppliers.slice(0, 8),
      costChanges: intel.costChanges.slice(0, 8),
      productsRequiringPurchase: intel.productsRequiringPurchase.slice(0, 8),
    },
    cards,
    'grns + grn_items (90 days)'
  );
}

async function systemHealth(context: AIToolContext) {
  const since = addDays(new Date(), -7).toISOString();
  const [ai, notif, adjustments] = await Promise.all([
    context.supabase.from('ai_audit_logs').select('id, tool_name, request_type, success, error_code, provider, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(300),
    context.supabase.from('notification_logs').select('id, channel, error, created_at').eq('status', 'failed').gte('created_at', since).order('created_at', { ascending: false }).limit(50),
    context.supabase.from('stock_movements').select('id, product_id, quantity, reason, created_at, products ( name, sku_code ), profiles ( full_name )').eq('movement_type', 'adjustment').gte('created_at', since).order('created_at', { ascending: false }).limit(20),
  ]);
  if (ai.error) return dbFailure();
  const aiRows = (ai.data ?? []) as unknown as RawAiAuditLog[];
  const failures = aiRows.filter((l) => !l.success);
  const failedNotifs = (notif.data ?? []) as { channel: string; error: string | null; created_at: string }[];
  const adjustmentRows = (adjustments.data ?? []) as unknown as Array<{ id: string; quantity: number; reason: string | null; created_at: string; products: { name: string } | null; profiles: { full_name: string } | null }>;
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'System health (7 days)',
      subtitle: 'Provider/automation failures and manual stock adjustments — for review, not auto-remediation.',
      quality: 'verified',
      source: 'ai_audit_logs + notification_logs + stock_movements',
      metrics: [
        { label: 'AI requests', value: String(aiRows.length), quality: 'verified' },
        { label: 'AI/provider failures', value: String(failures.length), quality: 'verified' },
        { label: 'Failed deliveries', value: String(failedNotifs.length), quality: 'verified' },
        { label: 'Stock adjustments', value: String(adjustmentRows.length), quality: 'verified' },
      ],
      lines: [
        ...failures.slice(0, 6).map((l) => ({ label: `AI failure · ${l.error_code ?? 'unknown'}`, value: `${l.request_type}${l.tool_name ? ` · ${l.tool_name}` : ''}` })),
        ...adjustmentRows.slice(0, 6).map((a) => ({ label: `Adjustment · ${a.products?.name ?? 'product'}`, value: `${a.quantity} by ${a.profiles?.full_name ?? 'unknown'}${a.reason ? ` — ${a.reason}` : ''}` })),
      ],
    },
  ];
  return verified(
    {
      aiRequests7d: aiRows.length,
      aiFailures7d: failures.slice(0, 10).map((l) => ({ code: l.error_code ?? 'unknown', tool: l.tool_name ?? l.request_type, at: l.created_at })),
      failedNotifications7d: failedNotifs.slice(0, 10).map((n) => ({ channel: n.channel, at: n.created_at })),
      stockAdjustments7d: adjustmentRows.map((a) => ({ product: a.products?.name ?? 'product', quantity: a.quantity, by: a.profiles?.full_name ?? null, reason: a.reason, at: a.created_at })),
    },
    cards,
    'ai_audit_logs, notification_logs, stock_movements (7 days)'
  );
}

const superAdminToolDefinitions: AIToolDefinition[] = [
  // See SECURITY MODEL at the top of this file: READ-only, role-gated,
  // RLS-scoped, fixed allowlist, no mutation capability.
  {
    name: 'get_command_overview',
    description: 'Get the Super Admin business overview: today/month sales & orders, 30d revenue, credit exposure, inventory value, low/out-of-stock and network counts. Verified data only.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => commandOverview(context),
  },
  {
    name: 'get_business_risks',
    description: 'Get the full risk center: stock-out, overstock, dead-stock, expiry, credit, unusual-order and system-failure signals from real data. Forecast-derived counts are labelled as estimates.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => businessRisks(context),
  },
  {
    name: 'get_credit_risk_report',
    description: 'Get credit & risk control: outstanding vs configured limits, utilization buckets, over-limit and highest-utilization retailers. Uses the shared authoritative credit calculator; payment/collection trend is reported unavailable (no payment ledger exists).',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => creditRiskReport(context),
  },
  {
    name: 'get_executive_action_plan',
    description: "Get today's prioritized action plan (URGENT/HIGH/MEDIUM) with reason, recommended action and required approval for each item. Every item traces to a real signal and an existing workflow.",
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => executiveActionPlan(context),
  },
  {
    name: 'get_audit_activity',
    description: 'Get recent audited admin activity (price changes, order status changes, record changes) with curated summaries. Raw payloads are never exposed.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => auditActivity(context),
  },
  {
    name: 'get_retailer_health_report',
    description: 'Get retailer health: active/inactive/new/declining/increasing/over-limit counts and the top movers with order frequency, AOV, last order and credit utilization.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => retailerHealthReport(context),
  },
  {
    name: 'get_supplier_status',
    description: 'Get supplier & purchase status from GRNs: pending receipts, 30d confirmed purchase value, supplier summary, supplier cost changes and products requiring purchase (forecast reorder signals).',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => supplierStatus(context),
  },
  {
    name: 'get_system_health',
    description: 'Get system operations health: AI/provider failures, failed notification deliveries and manual stock adjustments in the last 7 days.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => systemHealth(context),
  },
];

// ---------------------------------------------------------------------------
// Super Admin: retailer approval queue, category price comparison and the
// compliance-readiness checklist (migrations 0081/0082 + lib/compliance).
//
// These are READ-only tools. The assistant may summarise and recommend, but
// approving a retailer, changing a category price or editing a compliance
// field must happen in the authorized admin screen with explicit human
// confirmation — no tool here exposes a write path.
// ---------------------------------------------------------------------------

async function retailerApprovalQueue(context: AIToolContext) {
  const [{ data: applications, error: appError }, { data: settings, error: settingsError }] = await Promise.all([
    context.supabase
      .from('retailer_applications' as never)
      .select('retailer_id, status, shop_name, submitted_at, review_target_hours, decided_at, decision_reason')
      .order('submitted_at', { ascending: true })
      .limit(500),
    context.supabase
      .from('retailer_approval_settings' as never)
      .select('review_target_hours, reminder_hours')
      .maybeSingle<{ review_target_hours: number; reminder_hours: number }>(),
  ]);
  if (appError || settingsError) return dbFailure();

  const rows = (applications ?? []) as unknown as Array<{
    retailer_id: string;
    status: string;
    shop_name: string;
    submitted_at: string;
    review_target_hours: number | null;
    decided_at: string | null;
    decision_reason: string | null;
  }>;

  const now = Date.now();
  const target = settings?.review_target_hours ?? 48;
  const pending = rows.filter((row) => row.status === 'pending');
  const withAge = pending.map((row) => ({
    shopName: row.shop_name,
    submittedAt: row.submitted_at,
    waitingHours: Math.round(((now - new Date(row.submitted_at).getTime()) / 3_600_000) * 10) / 10,
    overdue:
      (now - new Date(row.submitted_at).getTime()) / 3_600_000 > (row.review_target_hours ?? target),
  }));
  const overdue = withAge.filter((row) => row.overdue);

  return verified(
    {
      reviewTargetHours: target,
      reminderHours: settings?.reminder_hours ?? null,
      pendingCount: pending.length,
      overdueCount: overdue.length,
      approvedCount: rows.filter((row) => row.status === 'approved').length,
      rejectedCount: rows.filter((row) => row.status === 'rejected').length,
      suspendedCount: rows.filter((row) => row.status === 'suspended').length,
      oldestPending: withAge.slice(0, 10),
      note:
        'reviewTargetHours is a configurable business SLA, not a statutory approval deadline. Approving or rejecting requires a written reason and is audit-logged; use /admin/retailer-applications.',
    },
    [
      {
        type: 'insight',
        title: 'Retailer approvals',
        subtitle: `${pending.length} pending · ${overdue.length} overdue · ${target}h review target`,
        quality: 'verified',
        lines: [
          { label: 'Pending review', value: String(pending.length) },
          { label: 'Overdue', value: String(overdue.length) },
          { label: 'Approved', value: String(rows.filter((row) => row.status === 'approved').length) },
        ],
      },
    ],
    'retailer_applications + retailer_approval_settings (all pending + decided rows, max 500)'
  );
}

async function categoryPriceComparison(context: AIToolContext) {
  const { data, error } = await context.supabase
    .from('product_tier_prices' as never)
    .select('product_pack_id, retailer_category, price_per_piece, is_active, product_packs ( pack_name, products ( name ) )')
    .eq('is_active', true)
    .limit(2000);
  if (error) return dbFailure();

  const rows = (data ?? []) as unknown as Array<{
    product_pack_id: string;
    retailer_category: string;
    price_per_piece: number;
    product_packs: { pack_name: string; products: { name: string } | null } | null;
  }>;

  const byPack = new Map<string, { label: string; general?: number; silver?: number; gold?: number }>();
  for (const row of rows) {
    const entry = byPack.get(row.product_pack_id) ?? {
      label: `${row.product_packs?.products?.name ?? 'Unknown product'} · ${row.product_packs?.pack_name ?? ''}`.trim(),
    };
    entry[row.retailer_category as 'general' | 'silver' | 'gold'] = Number(row.price_per_piece);
    byPack.set(row.product_pack_id, entry);
  }

  const packs = [...byPack.values()];
  const violations = packs.filter((entry) => {
    if (entry.gold !== undefined && entry.silver !== undefined && entry.gold > entry.silver) return true;
    if (entry.gold !== undefined && entry.general !== undefined && entry.gold > entry.general) return true;
    if (entry.silver !== undefined && entry.general !== undefined && entry.silver > entry.general) return true;
    return false;
  });

  const fullyPriced = packs.filter(
    (entry) => entry.general !== undefined && entry.silver !== undefined && entry.gold !== undefined
  );

  return verified(
    {
      packsWithCategoryPrices: packs.length,
      packsWithAllThreePrices: fullyPriced.length,
      orderingViolations: violations.length,
      sample: packs.slice(0, 15),
      note:
        'Prices are GST-inclusive per piece. The database enforces gold <= silver <= general, so orderingViolations should be 0; a non-zero value would indicate a data-integrity problem. Configure prices in /admin/pricing/tiers.',
    },
    [
      {
        type: 'insight',
        title: 'Retailer category pricing',
        subtitle: `${packs.length} packs configured · ${violations.length} ordering violations`,
        quality: 'verified',
        lines: [
          { label: 'Packs configured', value: String(packs.length) },
          { label: 'All three prices set', value: String(fullyPriced.length) },
          { label: 'Ordering violations', value: String(violations.length) },
        ],
      },
    ],
    'product_tier_prices (active rows only)'
  );
}

async function complianceReadiness(context: AIToolContext) {
  const categories = ['product_tier_prices', 'retailer_applications'] as const;
  void categories;
  // Read the authoritative owner-configurable settings; nothing is invented.
  const { data, error } = await context.supabase
    .from('platform_settings' as never)
    .select('key, value')
    .in('key', ['business_profile', 'contact_grievance', 'marketplace_compliance']);
  if (error) return dbFailure();

  const settings = new Map(
    ((data ?? []) as unknown as Array<{ key: string; value: Record<string, unknown> | null }>).map((row) => [
      row.key,
      row.value ?? {},
    ])
  );
  const business = settings.get('business_profile') ?? {};
  const contact = settings.get('contact_grievance') ?? {};
  const marketplace = settings.get('marketplace_compliance') ?? {};

  const checks = [
    {
      item: 'Legal entity name confirmed by the owner',
      status: typeof business.legalEntityName === 'string' && business.legalEntityName ? 'provided' : 'owner_input_required',
    },
    {
      item: 'GSTIN recorded and verified',
      status: typeof business.gstin === 'string' && business.gstin ? 'provided' : 'owner_input_required',
    },
    {
      item: 'Grievance officer details configured',
      status: contact.isConfigured === true ? 'provided' : 'owner_input_required',
    },
    {
      item: 'Third-party discount / settlement policy',
      status: 'not_applicable',
    },
    {
      item: 'Written CA reference on file',
      status:
        typeof marketplace.caApprovalDocumentReference === 'string' && marketplace.caApprovalDocumentReference
          ? 'provided'
          : 'ca_review_required',
    },
  ];

  return verified(
    {
      checks,
      ownerInputRequired: checks.filter((check) => check.status === 'owner_input_required').length,
      caReviewRequired: checks.filter((check) => check.status === 'ca_review_required').length,
      note:
        'This is a configuration-readiness view, NOT a legal opinion or a claim of compliance. Legal applicability must be confirmed against official sources and, where required, by a CA or lawyer. See /admin/compliance.',
    },
    [
      {
        type: 'insight',
        title: 'Compliance configuration readiness',
        subtitle: `${checks.filter((check) => check.status === 'owner_input_required').length} owner inputs outstanding`,
        quality: 'verified',
        lines: checks.slice(0, 4).map((check) => ({ label: check.item, value: check.status })),
      },
    ],
    'platform_settings (business_profile, contact_grievance, marketplace_compliance)'
  );
}

const extraSuperAdminTools: AIToolDefinition[] = [
  {
    name: 'get_retailer_approval_queue',
    description:
      'Get the retailer application review queue: pending/overdue counts, configured review target, oldest pending applications and the reason recorded for decided applications. Read-only; approving happens in /admin/retailer-applications.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => retailerApprovalQueue(context),
  },
  {
    name: 'get_category_price_comparison',
    description:
      'Compare General/Silver/Gold retailer category prices per pack, flag any ordering violation (gold <= silver <= general) and count packs with all three prices configured. Read-only.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => categoryPriceComparison(context),
  },
  {
    name: 'get_compliance_readiness',
    description:
      'Report which owner-configurable compliance inputs are present, missing (Owner Input Required) or awaiting CA review. This is a configuration readiness view, never a legal opinion or a claim of compliance.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => complianceReadiness(context),
  }
];

// ---------------------------------------------------------------------------
// System usage, AI cost, database overview, pricing/scheme insights,
// support queue, error diagnosis and growth recommendations.
//
// All READ-only, super_admin-only, RLS-scoped (except the usage report,
// which is a server-only measured report the tool summarizes without
// exposing any credential). Every number is measured or explicitly
// labelled calculated/estimated/unavailable — nothing is invented.
// ---------------------------------------------------------------------------

async function supabaseUsage() {
  try {
    const { gatherSystemUsageReport } = await import('@/lib/system-usage/report');
    const report = await gatherSystemUsageReport();
    const keyMetrics = report.metrics
      .filter((m) => m.used !== null)
      .slice(0, 12)
      .map((m) => ({ label: m.label, used: m.used, quality: m.quality, unit: m.unit }));
    const unavailableMetrics = report.metrics
      .filter((m) => m.quality === 'unavailable')
      .map((m) => ({ label: m.label, verifyHow: m.verifyHow ?? 'Supabase dashboard → Settings → Usage.' }));
    const cards: AICard[] = [
      {
        type: 'insight',
        title: 'Supabase usage (measured)',
        subtitle: `Generated ${report.generatedAt.slice(0, 16).replace('T', ' ')} · ${keyMetrics.length} measured metrics`,
        quality: 'verified',
        source: 'super_admin_database_usage + storage catalog + app counts',
        metrics: keyMetrics.slice(0, 6).map((m) => ({
          label: m.label,
          value: m.unit === 'bytes' ? `${((m.used ?? 0) / 1048576).toFixed(1)} MB` : String(Math.round(m.used ?? 0)),
          quality: m.quality === 'estimated' ? 'estimate' : 'verified',
        })),
        lines: unavailableMetrics.slice(0, 4).map((m) => ({ label: m.label, value: 'Not Available — see Supabase dashboard' })),
      },
    ];
    return verified(
      {
        generatedAt: report.generatedAt,
        measured: keyMetrics,
        unavailable: unavailableMetrics,
        activeAlerts: report.activeAlerts,
        databaseGrowth: report.databaseGrowth,
        note: 'Provider-metered metrics (bandwidth, API requests, realtime, edge functions, backups, logs) are Not Available in-app. Verify them in Supabase dashboard → Settings → Usage. Limits are shown only when the owner has configured official plan values via environment variables.',
      },
      cards,
      'System usage report (measured + unavailable, honestly labelled)',
    );
  } catch {
    return dbFailure();
  }
}

async function aiCostReport(context: AIToolContext) {
  const since = addDays(new Date(), -30).toISOString();
  const { data, error } = await context.supabase
    .from('ai_audit_logs')
    .select('success, input_tokens, output_tokens, total_tokens, provider, model, error_code, created_at')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(5000);
  if (error) return dbFailure();
  const rows = (data ?? []) as Array<{
    success: boolean;
    input_tokens: number | null;
    output_tokens: number | null;
    total_tokens: number | null;
    provider: string | null;
    model: string | null;
    error_code: string | null;
  }>;
  if (rows.length === 0) {
    return unavailable('No AI requests were audited in the last 30 days, so cost cannot be calculated.');
  }
  const failures = rows.filter((r) => !r.success);
  const tokenRows = rows.filter((r) => r.total_tokens !== null || r.input_tokens !== null || r.output_tokens !== null);
  const inputTokens = tokenRows.reduce((s, r) => s + (r.input_tokens ?? 0), 0);
  const outputTokens = tokenRows.reduce((s, r) => s + (r.output_tokens ?? 0), 0);
  const totalTokens = tokenRows.reduce((s, r) => s + (r.total_tokens ?? (r.input_tokens ?? 0) + (r.output_tokens ?? 0)), 0);
  const byModel = new Map<string, number>();
  for (const r of rows) byModel.set(`${r.provider ?? 'unknown'} / ${r.model ?? 'unknown'}`, (byModel.get(`${r.provider ?? 'unknown'} / ${r.model ?? 'unknown'}`) ?? 0) + 1);

  // Estimated cost ONLY when the owner configured provider prices.
  const per1kIn = Number(process.env.AI_COST_PER_1K_INPUT_TOKENS ?? '');
  const per1kOut = Number(process.env.AI_COST_PER_1K_OUTPUT_TOKENS ?? '');
  const currency = process.env.AI_COST_CURRENCY?.trim() || 'units';
  const estimatedCost =
    Number.isFinite(per1kIn) && per1kIn > 0 && Number.isFinite(per1kOut) && per1kOut > 0 && tokenRows.length > 0
      ? (inputTokens / 1000) * per1kIn + (outputTokens / 1000) * per1kOut
      : null;

  let configuredProvider: string | null = null;
  let configuredModel: string | null = null;
  try {
    const { getAIConfig } = await import('@/lib/ai/config');
    const config = getAIConfig();
    configuredProvider = config.provider;
    configuredModel = config.model;
  } catch {
    configuredProvider = null;
    configuredModel = null;
  }

  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'AI cost & usage (30 days)',
      subtitle: `${rows.length} audited request(s) · ${failures.length} failed`,
      quality: 'verified',
      source: 'ai_audit_logs (metadata only)',
      metrics: [
        { label: 'Requests', value: String(rows.length), quality: 'verified' },
        { label: 'Total tokens', value: tokenRows.length ? totalTokens.toLocaleString('en-IN') : 'Not Available', quality: tokenRows.length ? 'verified' : 'unavailable' },
        { label: 'Error rate', value: `${((failures.length / rows.length) * 100).toFixed(1)}%`, quality: 'verified' },
        {
          label: 'Estimated cost',
          value: estimatedCost === null ? 'Not Available' : `${estimatedCost.toFixed(2)} ${currency}`,
          quality: estimatedCost === null ? 'unavailable' : 'estimate',
        },
      ],
      lines: [...byModel.entries()].slice(0, 5).map(([model, count]) => ({ label: model, value: `${count} request(s)` })),
    },
  ];
  return verified(
    {
      requests30d: rows.length,
      failures30d: failures.length,
      errorRatePct: (failures.length / rows.length) * 100,
      inputTokens: tokenRows.length ? inputTokens : null,
      outputTokens: tokenRows.length ? outputTokens : null,
      totalTokens: tokenRows.length ? totalTokens : null,
      tokenRowsReported: tokenRows.length,
      byModel: [...byModel.entries()].map(([model, count]) => ({ model, requests: count })),
      configuredProvider,
      configuredModel,
      estimatedCost,
      costCurrency: currency,
      costNote:
        estimatedCost === null
          ? 'Estimated cost is unavailable: set AI_COST_PER_1K_INPUT_TOKENS and AI_COST_PER_1K_OUTPUT_TOKENS to the configured provider prices. Token counts are measured from provider-reported fields; requests without token reporting are excluded, never estimated.'
          : 'Estimated from measured tokens × owner-configured provider prices. Verify against the provider invoice.',
      topErrors: failures.slice(0, 5).map((f) => ({ code: f.error_code ?? 'unknown' })),
    },
    cards,
    'ai_audit_logs (30 days, metadata only)',
  );
}

const DATABASE_OVERVIEW_TABLES = [
  'profiles', 'retailers', 'products', 'product_packs', 'brands', 'categories',
  'orders', 'order_items', 'payment_collections', 'retailer_wallet_ledger',
  'inventory_stock', 'stock_movements', 'grns', 'banners', 'coupons', 'schemes',
  'notifications', 'notification_logs', 'support_tickets', 'audit_logs',
  'super_admin_audit_logs', 'ai_audit_logs', 'visits', 'attendance',
] as const;

async function databaseOverview(context: AIToolContext) {
  const counts: Array<{ table: string; rows: number | null }> = [];
  for (const table of DATABASE_OVERVIEW_TABLES) {
    try {
      const { count, error } = await context.supabase
        .from(table as never)
        .select('id', { count: 'exact', head: true });
      counts.push({ table, rows: error ? null : count ?? null });
    } catch {
      counts.push({ table, rows: null });
    }
  }
  // Table sizes require the service-role RPC (migration 0116); through the
  // RLS client they are unavailable and must not be guessed.
  let sizesAvailable = false;
  try {
    const { error } = await context.supabase.rpc('super_admin_database_usage' as never);
    sizesAvailable = !error;
  } catch {
    sizesAvailable = false;
  }
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Database overview',
      subtitle: `${counts.filter((c) => c.rows !== null).length} of ${counts.length} tables counted exactly`,
      quality: 'verified',
      source: 'exact head-count queries (RLS-scoped)',
      metrics: counts.slice(0, 6).map((c) => ({
        label: c.table,
        value: c.rows === null ? 'Not Available' : c.rows.toLocaleString('en-IN'),
        quality: c.rows === null ? 'unavailable' : 'verified',
      })),
    },
  ];
  return verified(
    {
      tables: counts,
      sizesAvailable,
      sizesNote: sizesAvailable
        ? 'Table sizes are available via the usage report.'
        : 'Approximate table sizes are Not Available through the RLS client. View them in /admin/system-usage (requires migration 0116) or Supabase dashboard → Database → Tables.',
      note: 'Row counts are exact head-counts at query time. Financial, legal, audit and security tables are protected from permanent deletion — see /admin/database-management.',
    },
    cards,
    'exact row counts per table (RLS-scoped)',
  );
}

async function pricingSchemeInsights(context: AIToolContext) {
  const since = addDays(new Date(), -30).toISOString();
  const [schemes, coupons, orders, packs] = await Promise.all([
    context.supabase.from('schemes').select('id, name, is_active, starts_at, ends_at').limit(100),
    context.supabase.from('coupons').select('id, code, is_active, used_count, expires_at').limit(200),
    context.supabase.from('orders').select('id, grand_total, discount_total, placed_at').gte('placed_at', since).limit(2000),
    context.supabase.from('product_packs').select('id, case_price, is_active').eq('is_active', true).limit(2000),
  ]);
  if (schemes.error || orders.error) return dbFailure();
  const orderRows = (orders.data ?? []) as Array<{ grand_total: number; discount_total: number }>;
  const discountTotal = orderRows.reduce((s, o) => s + Number(o.discount_total ?? 0), 0);
  const salesTotal = orderRows.reduce((s, o) => s + Number(o.grand_total ?? 0), 0);
  const couponRows = (coupons.data ?? []) as Array<{ code: string; is_active: boolean; used_count: number | null; expires_at: string }>;
  const packRows = (packs.data ?? []) as Array<{ case_price: number | null }>;
  const unpricedPacks = packRows.filter((p) => p.case_price === null || Number(p.case_price) <= 0).length;
  const schemeRows = (schemes.data ?? []) as Array<{ name: string; is_active: boolean }>;

  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Pricing & scheme insights (30 days)',
      subtitle: 'Suggestions are labelled SUGGESTION — prices are never changed by the AI',
      quality: 'verified',
      source: 'schemes + coupons + orders + product_packs',
      metrics: [
        { label: 'Active schemes', value: String(schemeRows.filter((s) => s.is_active).length), quality: 'verified' },
        { label: 'Coupons used (total)', value: String(couponRows.reduce((s, c) => s + (c.used_count ?? 0), 0)), quality: 'verified' },
        { label: 'Discount given (30d)', value: inr(discountTotal), quality: 'verified' },
        { label: 'Active packs without a case price', value: String(unpricedPacks), quality: 'verified' },
      ],
    },
  ];
  return verified(
    {
      sales30d: salesTotal,
      discountGiven30d: discountTotal,
      discountSharePct: salesTotal > 0 ? (discountTotal / salesTotal) * 100 : null,
      activeSchemes: schemeRows.filter((s) => s.is_active).map((s) => s.name),
      coupons: couponRows.slice(0, 10).map((c) => ({ code: c.code, active: c.is_active, used: c.used_count ?? 0, expiresAt: c.expires_at })),
      unpricedActivePacks: unpricedPacks,
      schemePerformanceNote:
        'Orders do not record scheme attribution, so per-scheme performance cannot be calculated reliably. Discount totals above are order-level discount_total only.',
      suggestions: [
        unpricedPacks > 0
          ? `${unpricedPacks} active pack(s) have no case price — retailers cannot order them at a case price until pricing is set in /admin/pricing.`
          : 'All active packs have a case price.',
        'Review coupon usage counts before extending expiry; expired-but-active coupons should be deactivated in /admin/coupons.',
      ],
    },
    cards,
    'schemes, coupons, orders (30 days), product_packs',
  );
}

async function supportQueue(context: AIToolContext) {
  const { data, error } = await context.supabase
    .from('support_tickets')
    .select('id, ticket_number, status, created_at')
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) return dbFailure();
  const rows = (data ?? []) as Array<{ id: string; ticket_number: string; status: string; created_at: string }>;
  const byStatus = new Map<string, number>();
  for (const r of rows) byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
  const open = rows.filter((r) => r.status === 'open' || r.status === 'in_progress');
  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Customer support queue',
      subtitle: `${open.length} open/in-progress ticket(s) · oldest first`,
      quality: 'verified',
      source: 'support_tickets',
      metrics: [...byStatus.entries()].map(([status, count]) => ({ label: status, value: String(count), quality: 'verified' as const })),
      lines: open.slice(0, 6).map((t) => ({
        label: t.ticket_number,
        value: `${t.status} · since ${t.created_at.slice(0, 10)}`,
      })),
    },
  ];
  return verified(
    {
      total: rows.length,
      byStatus: [...byStatus.entries()].map(([status, count]) => ({ status, count })),
      oldestOpen: open.slice(0, 10).map((t) => ({ ticket: t.ticket_number, status: t.status, since: t.created_at })),
      note: 'Read-only summary. Replying and status changes happen in /admin/support with human confirmation.',
    },
    cards,
    'support_tickets (oldest first)',
  );
}

async function errorDiagnosis(context: AIToolContext) {
  const since = addDays(new Date(), -7).toISOString();
  const [ai, notif] = await Promise.all([
    context.supabase
      .from('ai_audit_logs')
      .select('tool_name, request_type, error_code, provider, created_at')
      .eq('success', false)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(100),
    context.supabase
      .from('notification_logs')
      .select('channel, error, created_at')
      .eq('status', 'failed')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(100),
  ]);
  if (ai.error && notif.error) return dbFailure();
  const aiRows = (ai.data ?? []) as Array<{ tool_name: string | null; request_type: string; error_code: string | null; provider: string | null; created_at: string }>;
  const notifRows = (notif.data ?? []) as Array<{ channel: string; error: string | null; created_at: string }>;
  const byCode = new Map<string, number>();
  for (const r of aiRows) byCode.set(r.error_code ?? 'unknown', (byCode.get(r.error_code ?? 'unknown') ?? 0) + 1);
  const byChannel = new Map<string, number>();
  for (const r of notifRows) byChannel.set(r.channel, (byChannel.get(r.channel) ?? 0) + 1);

  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Error diagnosis (7 days)',
      subtitle: 'Likely causes are SUGGESTIONs — verify in the linked screens/logs',
      quality: 'verified',
      source: 'ai_audit_logs + notification_logs',
      metrics: [
        { label: 'AI failures', value: String(aiRows.length), quality: 'verified' },
        { label: 'Failed notifications', value: String(notifRows.length), quality: 'verified' },
      ],
      lines: [
        ...[...byCode.entries()].slice(0, 5).map(([code, count]) => ({ label: `AI error · ${code}`, value: `${count} occurrence(s)` })),
        ...[...byChannel.entries()].slice(0, 5).map(([channel, count]) => ({ label: `Notification channel · ${channel}`, value: `${count} failed` })),
      ],
    },
  ];
  return verified(
    {
      aiFailures7d: aiRows.slice(0, 10).map((r) => ({ tool: r.tool_name ?? r.request_type, code: r.error_code ?? 'unknown', provider: r.provider, at: r.created_at })),
      failedNotifications7d: notifRows.slice(0, 10).map((r) => ({ channel: r.channel, at: r.created_at })),
      likelyCauses: [
        'Provider timeouts/rate limits appear as AI failures with provider errors — check the configured provider status and AI_MAX_OUTPUT_TOKENS.',
        'Notification failures usually mean the external channel provider (WhatsApp/SMS) rejected the send — check /admin/notifications delivery log.',
        'Repeated tool failures with the same error code suggest a schema/RLS change — check recent migrations and /admin/audit-logs.',
      ],
    },
    cards,
    'ai_audit_logs + notification_logs (7 days)',
  );
}

async function growthRecommendations(context: AIToolContext) {
  const now = new Date();
  const d30 = addDays(now, -30).toISOString();
  const d60 = addDays(now, -60).toISOString();
  const [recent, previous, retailers, totals] = await Promise.all([
    fetchOrders(context.supabase, d30, now.toISOString()),
    fetchOrders(context.supabase, d60, d30),
    fetchRetailers(context),
    fetchInventoryTotals(context),
  ]);
  if (retailers === null || totals === null) return dbFailure();
  const sum = (orders: RawOrder[]) => orders.reduce((s, o) => s + Number(o.grand_total ?? 0), 0);
  const recentSales = sum(recent);
  const previousSales = sum(previous);
  const changePct = previousSales > 0 ? ((recentSales - previousSales) / previousSales) * 100 : null;
  const lowStock = totals.filter((t) => t.available_quantity <= 0 || (t.reorder_level > 0 && t.available_quantity <= t.reorder_level)).length;
  const activeRetailers = retailers.filter((r) => r.status === 'active').length;

  const cards: AICard[] = [
    {
      type: 'insight',
      title: 'Business growth (30d vs previous 30d)',
      subtitle: 'Recommendations are SUGGESTIONs — they never execute automatically',
      quality: 'verified',
      source: 'orders + retailers + inventory_product_totals',
      metrics: [
        { label: 'Sales (30d)', value: inr(recentSales), quality: 'verified' },
        { label: 'Sales change', value: changePct === null ? 'Not Available' : `${changePct.toFixed(1)}%`, quality: changePct === null ? 'unavailable' : 'verified' },
        { label: 'Active retailers', value: String(activeRetailers), quality: 'verified' },
        { label: 'Low/out-of-stock products', value: String(lowStock), quality: 'verified' },
      ],
    },
  ];
  return verified(
    {
      sales30d: recentSales,
      salesPrevious30d: previousSales,
      changePct,
      activeRetailers,
      lowStockProducts: lowStock,
      recommendations: [
        changePct !== null && changePct < 0
          ? 'Sales fell vs the previous 30 days — check retailer trends and slow products before discounting; use /admin/command-center sales intelligence.'
          : 'Sales are stable or growing — protect availability on low-stock products and review top retailers for expansion.',
        lowStock > 0
          ? `${lowStock} product(s) are low or out of stock — confirm GRNs in /admin/inventory/grn before promising delivery dates.`
          : 'No low-stock products detected in current inventory totals.',
        'Pricing and scheme changes must be made in /admin/pricing with human approval; the AI only recommends.',
      ],
    },
    cards,
    'orders (60 days) + retailers + inventory totals',
  );
}

const systemSuperAdminTools: AIToolDefinition[] = [
  {
    name: 'get_supabase_usage',
    description:
      'Explain Supabase/database usage: measured database and storage sizes, app account counts, AI usage, growth, active alerts, and which provider metrics are Not Available with how to verify them in the Supabase dashboard. Read-only.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async () => supabaseUsage(),
  },
  {
    name: 'get_ai_cost_report',
    description:
      'Report AI cost control: requests, token consumption, error rate, provider/model breakdown and estimated cost (only when owner-configured provider prices exist) for the last 30 days from ai_audit_logs. Read-only.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => aiCostReport(context),
  },
  {
    name: 'get_database_overview',
    description:
      'List key business tables with exact row counts and deletion-protection status. Table sizes are reported unavailable unless the usage report is available. Read-only; deletion happens in /admin/database-management.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => databaseOverview(context),
  },
  {
    name: 'get_pricing_scheme_insights',
    description:
      'Analyze pricing and schemes from real data: active schemes, coupon usage, 30-day discount totals and unpriced packs, with labelled suggestions. Never changes prices. Read-only.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => pricingSchemeInsights(context),
  },
  {
    name: 'get_support_queue',
    description:
      'Summarize the customer support ticket queue: counts by status and the oldest open tickets. Read-only; replies happen in /admin/support.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => supportQueue(context),
  },
  {
    name: 'get_error_diagnosis',
    description:
      'Diagnose recent errors: AI failures by error code and failed notification deliveries by channel (7 days), with likely causes labelled as suggestions and verification steps. Read-only.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => errorDiagnosis(context),
  },
  {
    name: 'get_growth_recommendations',
    description:
      'Business growth analysis: 30-day vs previous 30-day sales, active retailers and low-stock counts, with labelled recommendations. Read-only; recommendations never execute automatically.',
    actionClass: 'READ',
    roles: [...roles],
    surfaces: [...surfaces],
    inputSchema: noArgs,
    inputJsonSchema: noArgsJson,
    execute: async (_input, context) => growthRecommendations(context),
  },
];

export const superAdminTools: AIToolDefinition[] = [...superAdminToolDefinitions, ...extraSuperAdminTools, ...systemSuperAdminTools];
