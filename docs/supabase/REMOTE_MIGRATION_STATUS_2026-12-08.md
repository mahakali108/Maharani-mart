# Official Supabase remote status — 2026-12-08 (read-only inspection)

Scope: the official project only — **Maharani-mart**, ref **`fhrmsrumsraprvutrpeo`**
(PostgreSQL 17.11). Everything below was read with SELECT-only queries. No
migration was applied, no configuration, policy, grant, function or row was
changed, and no production environment variable was touched.

## 1. Migration history

| Measure | Result |
|---|---|
| Highest version recorded in remote history | **`0122_gaya_delivery_pins`** |
| Versions present in the repository | `0001` … `0129` |
| **PENDING (absent from history)** | **`0123` – `0129`** (7 migrations) |
| Confirmed failed / partially applied (from history) | 0 — history exposes no failure column, so this is *not* proof none failed |

Pending, in the order a future approved window must apply them:

| Version | File | Why it matters |
|---|---|---|
| 0123 | `0123_require_business_identity_evidence.sql` | Evidence required before business-identity verification |
| 0124 | `0124_correct_tax_policy_draft.sql` | Corrects the GST/TCS policy **draft**; publishes nothing |
| 0125 | `0125_optional_coins_redemption.sql` | Coins redemption opt-in, not a checkout dependency |
| 0126 | `0126_restore_multi_seller_marketplace.sql` | (Superseded two days later by 0127) |
| 0127 | `0127_single_seller_own_inventory.sql` | **Single seller**: AJAY GENERAL owns its own inventory; retires the marketplace |
| 0128 | `0128_business_admin_and_ca_roles.sql` | Business Admin + read-only Chartered Accountant roles, DB-enforced |
| 0129 | `0129_account_invitations_and_ca_reporting.sql` | Invitations + CA preparation-only report RPCs |

## 2. Catalog snapshot (SELECT-only)

| Check | Result | Reading |
|---|---|---|
| `public` tables | 138 | — |
| … with RLS enabled | **138 / 138** | No table is left without RLS |
| Policies on `public` tables | 520 | — |
| `uq_sellers_single_active` | 1 | Single-seller cardinality constraint present |
| `trg_guard_profile_privileged_columns` | 1 | Privileged-column guard present |
| `single_seller_status()` | 1 | 0127's posture report **is present** |
| 0128 / 0129 functions (`is_business_admin`, `is_chartered_accountant`, `create_account_invite`, `revoke_account_invite`, `super_admin_account_overview`, `ca_*`) | **0** | 0128/0129 objects absent, consistent with history |

**Important:** 0126/0127 objects being present while history stops at 0122 means
the schema has changes recorded **outside** the migration ledger. Absence of a
version from history is therefore PENDING, not proof of absence; presence of an
object is not proof it was applied by its migration. Out-of-band drift beyond
these checks is not excluded.

## 3. Application ↔ production drift (static)

Every `.from('…')` and `.rpc('…')` call in `lib/` and `app/` was compared against
the dumped production catalog:

* **No pre-existing drift.** Every table and RPC the current application calls
  exists in production — except the four objects this change adds
  (`account_invites`, `create_account_invite`, `revoke_account_invite`,
  `super_admin_account_overview`), which is exactly the expected delta.
* Names that looked missing are non-table relations (views / matviews), e.g.
  `inventory_expiry_report`, `mv_top_products`; they need `relkind <> 'r'` to
  enumerate and are not drift.

**Consequence:** if the current merge commit were deployed as-is, the new
`/admin/accounts` page and `/ca/reports` **would fail at query time** because
their tables/functions are not in production. Deploy and migration apply must be
one approved change window, migrations first.

## 4. Accounts and roles

* `auth.users` / `profiles`: **no accounts** exist in production (empty tables).
* Therefore no `business_admin`, `chartered_accountant` or `super_admin` row
  exists yet, and no role assignment can be inspected. The first Super Admin must
  be created by the documented 0106 bootstrap, not by this change.
* No invitation row exists (`account_invites` is not in production at all).

## 5. Backups / recovery

Free plan. Daily backups are provider-managed; retention, point-in-time window
and restore procedure were **not** verified by this inspection (no dashboard
evidence gathered). Confirm the recovery point **before** any approved migration
window — do not assume a restore is possible just because backups exist.

## 6. What this inspection did NOT establish

* That 0123–0127 would apply cleanly to this database (only a local 0001→0129
  chain from scratch was rehearsed).
* That the out-of-band changes match any specific commit.
* That the deployed Vercel build corresponds to the migration state (it does not:
  the deployment predates the pending migrations).
* Any legal, GST, GSTIN, HSN, invoice-series or TCS position.
