# Business Admin and Chartered Accountant — permission and data-access matrices

Measured against branch `arena/b0a314f0-maharani-mart`. Every row names the
enforcing layer: **route** (`middleware.ts` + `app/admin/layout.tsx`),
**action** (`requirePermission` in the Server Action), **DB** (RLS policy,
trigger or privilege). Nothing here is applied to production: migrations
0128/0129 are unapplied, `user_role` has only its original 6 labels, and no
account exists.

---

## Part A — Business Admin (`business_admin`), AJAY GENERAL

### A1. The six decisions the owner asked to be separated

| Decision | App permission | Route | Database enforcement | Business Admin today |
|---|---|---|---|---|
| **Create a product draft** | `products.create` | `/admin/products` (allowed) | `products_write` policy: `with check (is_admin_or_above())` (0052). `business_admin` is **not** in `is_admin_or_above()` (0128 keeps it `super_admin, admin`). | **REFUSED** — insert rejected by RLS (0 rows, no error surfaced to the client unless checked) |
| **Publish a product** | `requireSuperAdmin()` on `setProductComplianceStatusAction` / `classifyProductAction` | `/admin/compliance` (allowed, read/review evidence) | 0086 trigger: publication requires an approved, unexpired Cosmetics/FMCG review; the review row itself is written only by the Super Admin action. `products_update` is `is_staff_or_above()`, so a direct `status='published'` update is still refused by the compliance trigger. | **REFUSED** at both layers |
| **Stock / inventory** (GRN, adjustments, transfers, stock counts) | `inventory.view`, `inventory.manage`, `inventory.adjust` | `/admin/inventory`, `/admin/warehouses` | Inventory RLS is `is_staff_or_above()`; `business_admin` **is** in that tier (0128). Stock moves are recorded in `stock_movements` with `performed_by`. | **ALLOWED** |
| **Cost price** (purchase cost, `products.cost_price`, pack `cost_price`) | `products.view_cost` — **not granted** | `/admin/products` (allowed) | `guard_admin_only_columns()` trigger (0052) refuses a change to `cost_price` unless `is_admin_or_above()`; the column is also not `SELECT`-able by non-admins (`cost_price` column privilege lockdown, 0025/0107). | **REFUSED** (write) and **NOT READABLE** (select privilege) |
| **Retail price** (`base_price`, pack `base_price`/`mrp`/`ptr`/`wholesale_price`/`case_price`, tier prices) | `pricing.manage` — **not granted**; `products.edit` **is** granted for operational fields | `/admin/products` | Same trigger: `base_price`, `mrp`, `ptr`, `wholesale_price`, `case_price`, `units_per_case`, `product_id`, `pack_sku_code` are all admin-only. | **REFUSED** |
| **HSN code** (`products.hsn_code`) | none | `/admin/products` | Admin-only column in the same trigger. | **REFUSED** |
| **GST rate** (`products.gst_percent`) | none | `/admin/products` | Admin-only column in the same trigger. Note this is the *recorded* rate; no rate is CA-confirmed (see Part B). | **REFUSED** |

### A2. Everything else the role may do

| Area | Permissions | Routes | Database tier |
|---|---|---|---|
| Dashboard | `dashboard.view` | `/admin/dashboard` | `is_staff_or_above()` |
| Catalogue structure | `products.view`, `products.edit` (name, brand, category, images, barcode, MOQ, sort order, active flags) | `/admin/products`, `/admin/catalog` | `is_staff_or_above()`; the six pricing/tax columns above stay admin-only |
| Inventory | `inventory.view/manage/adjust` | `/admin/inventory`, `/admin/warehouses` | `is_staff_or_above()` |
| Orders, delivery, returns | `orders.*`, `deliveries.*`, `returns.manage` | `/admin/orders`, `/admin/delivered`, `/admin/returns` | `is_staff_or_above()` |
| Customer records | `retailers.view/edit` | `/admin/retailers`, `/admin/retailer-applications` | `is_staff_or_above()` (no approve/suspend, no role change) |
| Payment records | `collections.record` (no `collections.verify`) | `/admin/collections` | `is_staff_or_above()` |
| Reports / compliance / support | `reports.view.all`, `support.manage` | `/admin/reports`, `/admin/compliance`, `/admin/support`, `/admin/follow-ups`, `/admin/visits`, `/admin/notifications` | `is_staff_or_above()` |

### A3. Deliberately refused, with the layer that refuses it

| Refused | Layer |
|---|---|
| `/admin/accounts` (invite/revoke/deactivate) | route allowlist + `requireSuperAdminPage()` + `accounts.invite`/`accounts.manage` not granted + `create_account_invite` re-checks `current_user_role() = 'super_admin'` |
| `/admin/control-center`, `/admin/database-management`, `/admin/system-usage` | route allowlist + page guard + Super Admin-only RLS |
| `/admin/team`, `/admin/pricing*`, `/admin/memberships`, `/admin/wallets`, `/admin/content`, `/admin/branding`, `/admin/storefront`, `/admin/app-distribution`, `/admin/coupons`, `/admin/targets`, `/admin/commissions`, `/admin/areas`, `/admin/cleanup`, `/admin/audit-logs` | route allowlist (`BUSINESS_ADMIN_ADMIN_PATHS`), then page guard |
| Changing its own role or active flag | `guard_profile_privileged_columns()` (0128) raises `ACCOUNT_SELF_CHANGE_REFUSED` even for a Super Admin |
| Changing anyone else's role | same trigger: requires an active Super Admin **and** not self; a Business Admin caller is refused |
| Granting `super_admin` by UPDATE | same trigger: `SUPER_ADMIN_GRANT_REFUSED` |
| Wallet / Coins mutation | `coins.manage` not granted + wallet RPCs require `is_admin_or_above()`/owner checks |
| `/ca/reports` | `/ca` prefix admits `chartered_accountant, super_admin, admin` only |

### A4. Permissions the role does **not** hold

`products.create`, `products.delete`, `products.view_cost`, `pricing.manage`,
`master_data.manage`, `coins.manage`, `team.manage`, `targets.manage`,
`commissions.manage`, `banners.manage`, `content.manage`, `system_usage.view`,
`database.manage`, `accounts.invite`, `accounts.manage`,
`collections.verify`, `retailers.approve`, `retailers.suspend`,
`retailers.assign_salesman`, `finance.reports.*`.

---

## Part B — Chartered Accountant (`chartered_accountant`)

### B1. Surface and privileges

| Item | Value |
|---|---|
| Permissions | `finance.reports.view`, `finance.reports.export` — nothing else |
| Routes | `/ca/reports`, `/api/ca/reports/[report]` (CSV). No `/admin/*`, `/staff/*`, `/salesman/*`, `/retailer/*` |
| Table access | `ca_readonly_deny` RESTRICTIVE policy (0128) on every RLS table except `profiles`, `user_access_periods`, `account_invites` and the seven scheduler/bootstrap-only tables that carry no policy at all |
| Report calls | SECURITY DEFINER RPCs (0129) that begin with `assert_ca_report_access()`: `auth.role()='authenticated'` **and** (`is_chartered_accountant()` or `is_admin_or_above()`) |
| `anon` execution | revoked on all five report RPCs |
| Writes | none: no write permission, no write policy for the role, and the restrictive deny policy blocks every direct DML |

### B2. Field-level matrix — what a report actually returns

| Report RPC | Fields returned | Customer identity? | Invented values? |
|---|---|---|---|
| `ca_sales_register(from,to)` | `order_number`, `order_date`, `status`, `taxable_value`, `gst_amount_recorded`, `order_total`, `document_type='order_summary'`, `statutory_tax_invoice=false`, `gst_split_available`, `gst_split_reason`, `invoice_register_note` | **No** — no name, phone, email, address, GSTIN, retailer id | No. `taxable_value` is the recorded order amount and is labelled as such; the CGST/SGST split is `null` with a reason |
| `ca_hsn_summary(from,to)` | `hsn_code` (recorded), `hsn_recorded`, `gst_percent_recorded`, `quantity`, `taxable_value`, `gst_amount_recorded`, `rate_verified=false`, `rate_note` | **No** | No. The recorded HSN/rate are echoed and explicitly marked unverified |
| `ca_purchase_register(from,to)` | `grn_number`, `received_date`, `status`, `supplier_reference`, `supplier_invoice_reference`, `line_count`, `quantity`, `recorded_cost_value`, `purchase_gst_available=false`, `purchase_gst_reason` | **No** (supplier is the vendor, not a customer; free-text reference only) | No. No supplier GSTIN, no ITC claim |
| `ca_credit_debit_notes(from,to)` | `order_number`, `return_request_id`, `decided_date`, `status`, `units_returned`, `recorded_value`, `document_type='credit_note_preparation'`, `statutory_credit_note=false`, `statutory_note_available`, `statutory_note_reason` | **No** | No. No note series, no issuer GSTIN |
| `ca_gst_preparation_pack(from,to)` | Composes the four above with `preparation_only=true`, `filed=false`, `gstn_integrated=false`, `outward_supplies`, `hsn_summary`, `credit_notes`, `outward_taxable_value(+_reason)`, `itc_available(+_reason)`, `tax_paid(+_reason)`, `tcs(+_reason)`, `declaration` | **No** | No. Unsupported figures are `null` + reason |
| `ca_report_meta(...)` | `report`, `preparation_only`, `filed`, `gstn_integrated`, `document_label`, `period`, `from`, `to`, `pending_inputs` | **No** | No |

### B3. Customer-data minimisation — what is and is not reachable

| Data | CA access | Why |
|---|---|---|
| Customer order records **as aggregates** | Yes, at order level (order number, date, amounts, status) | Needed to prepare the sales register |
| Customer name / phone / email / address | **No** | Not selected by any report RPC; `retailers`/`orders` rows are blocked by the restrictive policy; there is no customer-list route for the role |
| Customer GSTIN | **No** | Not stored as verified data anywhere; no report field exposes it |
| Retailer wallet, coins, membership, credit terms | **No** | No report field, no table access |
| Product cost / margin | **No** | Purchase register returns recorded GRN cost (an input document the CA prepares from); product-level `cost_price` stays behind the admin column guard |
| Super Admin settings, audits, database | **No** | Route allowlist + Super Admin-only policies |

The only personal data a CA session can read at all is its own `profiles` row
(needed to authenticate) and `user_access_periods` for its own account.

---

## Part C — Invitation and role-escalation controls (database-verified)

| Control | Enforced by | Tested in |
|---|---|---|
| Only a Super Admin can invite | `create_account_invite()` re-checks `current_user_role()`; `account_invites` has **no** INSERT/UPDATE/DELETE grant or policy for API roles | `tests/accounts-invitations-db.test.ts` |
| Only `business_admin` / `chartered_accountant` invitable | `check` constraint + function guard | same |
| One live invitation per address | partial unique index `uq_account_invites_pending_email` | same |
| Expiry 1–168 h, `expires_at > created_at` | check constraints | same |
| Single use | `consumed_at` / `consumed_by` set once; a consumed row cannot be replayed | same |
| Revocation with a reason, only before consumption | `revoke_account_invite(uuid, text)` | same |
| Expired / revoked / consumed → **no account created** | `handle_new_user()` raises `account_invite_inactive` | same |
| Unverified public signup cannot consume or squat an invite | consumption requires `email_confirmed_at` **or** `invited_at`; otherwise `account_invite_email_unverified` | same |
| No self-expansion: Business Admin/CA cannot invite | `current_user_role() <> 'super_admin'` → `ACCOUNT_INVITE_FORBIDDEN` | same |
| No self role change, no escalation by UPDATE | `guard_profile_privileged_columns()` (0128) | `tests/account-roles-and-permissions.test.ts`, `tests/ca-authorization-db.test.ts` |
| CA cannot write business data even at RLS level | `ca_readonly_deny` | `tests/ca-authorization-db.test.ts` |

These are **local database** proofs (PGlite applying the real migrations). They
say nothing about production, where 0128/0129 are not installed.
