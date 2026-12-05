# Super Admin: System Usage, AI Cost Control & Database Management

Owner guide for the three Super Admin features added in this change.
**Nothing here is deployed or applied to production by this PR.** The PR is
open and unmerged; production data, secrets and plans are untouched.

## 1. System Usage & Limits — `/admin/system-usage`

Super Admin only (`system_usage.view`). Every metric shows
**Used | Total Limit | Remaining | Percentage** and a source label:

- **Measured** — read from the database/storage catalog.
- **Provider-reported** — returned by the provider through app interfaces.
- **Estimated** — calculated from measured inputs (formula stated).
- **Not Available** — no application-visible source; verification steps shown.

### Measured in-app (no extra setup beyond the service role key)

- Database size, table count, largest tables (migration 0117 RPC).
- Storage used, file count, bucket-wise usage, largest files (storage catalog).
- Total/active app accounts, retailer accounts, users created in 30 days.
- AI requests, tokens, error rate, model breakdown (30 days, `ai_audit_logs`).
- Database growth/day and estimated days until limit (from measured snapshots).

### Not Available in-app (verify in Supabase dashboard → Settings → Usage)

Bandwidth/egress, API/REST request counts, Realtime connections, Edge
Function invocations/errors, CPU/compute, backups, logs, vector storage,
queues, Supabase cron, monthly active users, auth request/OTP/failed-login
counts. These are provider-metered and are **never invented** by the app.

### Enabling limits (official plan values only)

Limits are read **only** from owner-configured environment variables. Until
set, Limit/Remaining/Percentage show *Not Available*:

```
SUPABASE_DATABASE_QUOTA_BYTES
SUPABASE_STORAGE_QUOTA_BYTES
SUPABASE_BANDWIDTH_QUOTA_BYTES
SUPABASE_API_REQUEST_QUOTA
SUPABASE_REALTIME_CONNECTION_QUOTA
SUPABASE_EDGE_FUNCTION_INVOCATION_QUOTA
AI_COST_PER_1K_INPUT_TOKENS
AI_COST_PER_1K_OUTPUT_TOKENS
AI_COST_CURRENCY
AI_USAGE_WARNING_TOKENS_30D
DB_MANAGEMENT_SIGNING_SECRET   # or reuse AI_ACTION_SIGNING_SECRET (32+ chars)
```

### Alerts

Configurable thresholds (70/85/95/100% by default), cooldown de-duplication
(24h default; re-alerts sooner only on a higher threshold). Alerts appear on
this page, on the Super Admin Dashboard, and as in-app notifications.
**No plan is ever upgraded automatically.**

### Migration numbering (0116 collision, resolved)

`main` ends at `0115_banner_surface_targeting.sql`. PR #147
(`arena/894aeffa-maharani-mart`) adds `0116_app_distribution.sql`; this PR
originally also used `0116` and was **renumbered to 0117** so the two can
never collide. The two migration sets are disjoint (no shared table,
function, bucket or policy) and neither depends on the other, so they apply
cleanly in either merge order — proven by
`tests/migration-coexistence-0116-0117-db.test.ts`, which applies PR #147's
real `0116` and then this PR's `0117` on a disposable PostgreSQL (PGlite)
database and asserts both object sets exist.

### Merge order with PR #147 (verified both ways)

The only textual overlap with PR #147 is the single pin assertion
`expect(maxNum).toBe(...)` in `tests/migration-validation-0103-to-0109-db.test.ts`
— both PRs must raise it, so it is a one-line conflict by construction. It was
reduced to exactly that: the nav-icon import and the expected-absent list were
both made merge-safe (`admin-shell.tsx` now auto-merges; the absent list is
derived from `tests/helpers/migration-reservations.ts` instead of a hardcoded
per-branch literal, which previously contradicted itself on the merged tree).

Resolution is the same in either order: **keep 117**.

- **PR #147 merges first** → PR #148 rebases; the pin is 116 on main, keep 117.
- **PR #148 merges first** → PR #147 rebases; the pin is 117, keep 117.

Verified by actually merging both branches and running the suite on the
combined tree: **268 files / 3,914 tests pass**, typecheck, lint and the
production build are clean, and `/admin/app-distribution`, `/admin/system-usage`,
`/admin/database-management` and `/api/admin/system-usage` all build.

### Migration 0117 (NOT applied)

`supabase/migrations/0117_super_admin_system_usage.sql` adds
`system_usage_snapshots` and the service-role-only
`super_admin_database_usage()` function. Until the owner reviews and applies
it, database/storage catalog metrics show *Not Available* (storage falls
back to the existing approximate bucket walk). Rollback:
`supabase/rollbacks/0117_super_admin_system_usage.down.sql`.

## 2. Maha Bazar AI (Business Copilot)

The existing AI was extended, not duplicated. New Super Admin READ-only
tools (existing safety/audit/cost controls preserved):

- `get_supabase_usage` — measured vs unavailable usage explanation.
- `get_ai_cost_report` — requests, tokens, error rate, model breakdown,
  estimated cost only when provider prices are configured.
- `get_database_overview` — exact row counts + protection status.
- `get_pricing_scheme_insights` — discounts, coupons, unpriced packs.
- `get_support_queue` — open tickets by status, oldest first.
- `get_error_diagnosis` — AI failures + failed notifications (7 days).
- `get_growth_recommendations` — 30d vs previous 30d sales + suggestions.

`/admin/ai` now shows an AI Usage & Cost Control summary (Super Admin).
The Copilot remains strictly read-only: it never changes prices, orders,
stock or financial records, never deletes, and labels every number
VERIFIED / CALCULATED / SUGGESTION / UNKNOWN.

## 3. Database Management — `/admin/database-management`

Super Admin only (`database.manage`), server-authorized on every action.
Allowlisted tables only — no free-form SQL, no service-role exposure.

- Overview (exact row counts, last updated), search/filter, paginated
  browse (50/page), record detail with related-record counts.
- CSV export (max 1,000 rows, audited, checksum for backup verification).
- Single/bulk/date-range/status deletion with: exact preview, related
  records + storage files shown, backup required for bulk (>10), typed
  confirmation (exact table name), short-lived **single-use** HMAC token
  (nonce + consumed-token registry, reserved before deleting, so replays and
  concurrent duplicates are refused), a pre-delete existence check that
  aborts if another request already removed the rows, and a strict audit
  insert **before** deletion (aborts if audit fails). Reported deleted
  counts are verified against remaining rows, never assumed.
- `DB_MANAGEMENT_SIGNING_SECRET` is read only inside `'use server'` action
  code (falls back to `AI_ACTION_SIGNING_SECRET`); deletion is disabled
  outright when neither is configured with at least 32 characters. The
  secret is never sent to the browser, logged, or returned in an error.
- Archive/restore (banners lifecycle + `is_active` deactivation).
- Unused storage file scan + audited deletion (typed `DELETE FILES`).
- Expired temporary data: retention **dry-run only** (scheduler deletes).

### Protected from permanent deletion (server-enforced)

Orders, order items, payment collections, wallet ledger, credit accounts,
stock movements, inventory stock, GRNs, return requests, audit logs,
Super Admin audit logs, profiles, retailers, retailer documents,
platform settings. Support tickets are archive-only. Use correction,
reversal, suspension or closure workflows instead.

### Backup & recovery limits (read carefully)

- **Backups are NOT stored on the server.** An export generates a real CSV
  file server-side and downloads it to the operator's device. The server
  records only the SHA-256 checksum (16 hex chars) in the audit log. If
  the operator does not download the file, there is no backup — the app
  never claims otherwise.
- **Checksum validation:** bulk deletion requires the export checksum to
  match the preview token; a mismatched or missing checksum aborts.
- **Restore test (non-production):** `tests/database-management-restore-db.test.ts`
  exports rows from a disposable PGlite database, deletes them, re-imports
  from the CSV, and verifies the restored rows match — proving CSV
  completeness for deletable tables. There is no one-click in-app restore;
  re-import is manual.
- Permanent deletion cannot be undone; only a previously downloaded CSV
  can be re-imported manually where the table accepts it.

## Verification performed

- Full test suite, lint, typecheck and production build pass.
- New tests: `tests/system-usage.test.ts`,
  `tests/database-management.test.ts`, `tests/super-admin-system-ai.test.ts`.
- Live Supabase metrics could not be verified: the connected Supabase
  account does not have access to project `fhrmsrumsraprvutrpeo` (403), and
  no production migration was applied.
