import { redirect } from 'next/navigation';

/**
 * RETIRED (6 December 2026 owner authorization) — “India Compliance Readiness”.
 *
 * The page was a seven-area readiness dashboard whose absence blocked every
 * order. The owner authorized customer ordering to start now, with the
 * remaining India compliance work completed over 15 days, so the dashboard is
 * no longer an order precondition and the UI is removed.
 *
 * Kept as a redirect, not deleted outright, because operators have it
 * bookmarked and because a 404 would read as a broken console. Nothing is
 * destroyed: historical readiness records remain in `platform_settings` and
 * `audit_logs`, and the record RPC is deliberately left in place.
 *
 * The compliance work itself did not go away — it moved to `docs/compliance/`
 * (dated register, owners, deadlines, blockers) and to the per-record surfaces
 * that actually decide whether something can be sold:
 *   • /admin/catalog/categories/[id]  → category classification
 *   • /admin/products/[id]            → per-product compliance review
 *   • /admin/content/business         → seller identity + grievance contacts
 *   • /admin/products                  → publish-time eligibility refusal
 */
export default function CompliancePage() {
  redirect('/admin/catalog');
}
