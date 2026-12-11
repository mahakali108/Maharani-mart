# Business Admin and Chartered Accountant access (migrations 0128 / 0129)

Status: **implemented in source, tested, NOT applied to production and NOT
activated.** No account has been created and no invitation exists.

The owner keeps three separate identities. This document describes how each one
is enforced in code and in the database, and exactly what an operator must do to
enable them.

| Identity | Who | Role | Purpose |
|---|---|---|---|
| Website owner / Super Admin | Ayush Kumar | `super_admin` | Full platform control |
| Legal seller / business operator | Ajay Kumar, **AJAY GENERAL** | `business_admin` | Operate the shop, not the platform |
| Chartered Accountant | CA appointed by the owner | `chartered_accountant` | Read-only tax preparation data |

`Maha Bazar by Maharani` remains the website/platform brand and is **not** a
seller. `AJAY GENERAL` is the only legal seller and invoice issuer. Suppliers
remain purchase vendors, never website sellers. Nothing in this change
reintroduces a multi-seller marketplace.

---

## 1. What each role can reach

### Super Admin (`super_admin`) — unchanged

Every `/admin/*` page, including Control Center, Database Management, System
Usage, Accounts & access, team/user management, pricing and content. 0106
bootstrap and 0052/0128 profile guards still protect the role itself.

### Business Admin (`business_admin`) — operational allowlist ONLY

Reachable `/admin` pages (allowlist in `lib/auth/roles.ts`,
`BUSINESS_ADMIN_ADMIN_PATHS`):

| Path | What it is for |
|---|---|
| `/admin/dashboard` | Operational overview |
| `/admin/products` | Products and catalogue records |
| `/admin/catalog` | Categories and brands |
| `/admin/inventory` | Stock, batches, GRN/purchases, expiry |
| `/admin/warehouses` | Warehouse records |
| `/admin/orders` | Sales and orders |
| `/admin/delivered` | Delivered orders |
| `/admin/returns` | Returns |
| `/admin/retailers` | Customer records needed to operate |
| `/admin/collections` | Legacy payment records (read-only history + rejection queue) |
| `/admin/reports` | Business reports |
| `/admin/compliance` | Compliance evidence/scope views |
| `/admin/support` | Customer support tickets |
| `/admin/follow-ups`, `/admin/visits`, `/admin/notifications` | Operational follow-up |

**Explicitly refused** (middleware allowlist + page guards + permission matrix):
`/admin/control-center`, `/admin/accounts`, `/admin/database-management`,
`/admin/system-usage`, `/admin/team`, `/admin/pricing*`, `/admin/memberships`,
`/admin/wallets`, `/admin/content`, `/admin/branding`, `/admin/storefront`,
`/admin/app-distribution`, `/admin/command-center`, `/admin/audit-logs`,
`/admin/coupons`, `/admin/targets`, `/admin/commissions`, `/admin/areas`,
`/admin/cleanup`, and every other `/admin` path not listed above.

At the database layer (0128), `business_admin` is added to
`is_staff_or_above()` — the operational RLS tier — and **not** to
`is_admin_or_above()`. Consequences:

* operational reads/writes that staff already hold are available;
* 0052's `guard_admin_only_columns()` still refuses changes to
  `products.base_price`, `cost_price`, `gst_percent`, `hsn_code`,
  `units_per_case`, and every pack price/cost/MRP/PTR field;
* product **creation** is refused (`products_write` requires
  `is_admin_or_above()`);
* wallet/coin mutation, user management, role changes and account invitations
  are refused;
* Control Center, Database Management and System Usage policies require
  `super_admin`, so they are unreachable even if a page guard were missing.

### Chartered Accountant (`chartered_accountant`) — read-only by construction

Only `/ca/reports` (plus its CSV export `/api/ca/reports/<report>`).

* Permission matrix: exactly `finance.reports.view` and
  `finance.reports.export`. No product, price, stock, order, invoice, user or
  payment permission exists for the role, so every Server Action guard refuses
  it.
* Database (0128): a **RESTRICTIVE** policy `ca_readonly_deny` is installed on
  every RLS-protected `public` table (profiles and `user_access_periods`
  excepted, because authentication must read them). A CA session therefore reads
  zero rows from `orders`, `products`, `grns`, `payment_collections`, … and can
  write nothing at all — including through a hand-written PostgREST call.
* Database (0129): the reports are SECURITY DEFINER functions that assert
  `is_chartered_accountant() or is_admin_or_above()` as their first statement,
  are not executable by `anon`, and return preparation-only data.

### Retailer / staff / salesman

Unchanged. None of them can reach `/ca` or `/admin/accounts`.

---

## 2. Reports the CA can read

| Report | Function | What it returns |
|---|---|---|
| Sales register | `ca_sales_register(from, to)` | Order-level outward supply records; `document_type='order_summary'`, `statutory_tax_invoice=false` |
| HSN / tax summary | `ca_hsn_summary(from, to)` | Grouped by RECORDED HSN code and RECORDED GST %, with `rate_verified=false` |
| Purchase register | `ca_purchase_register(from, to)` | Confirmed GRNs with quantity and recorded cost; `purchase_gst_available=false` |
| Credit / debit notes | `ca_credit_debit_notes(from, to)` | Approved return events as preparation; `statutory_credit_note=false` |
| GSTR-1 / 3B preparation pack | `ca_gst_preparation_pack(from, to)` | Composes the four above with `preparation_only=true`, `filed=false`, `gstn_integrated=false` |

Every payload states the facts that are still missing: verified GSTIN and
registered address, approved invoice series, CA-confirmed HSN/category rates,
the written Section 52 TCS determination, and the place-of-supply split rules.
Where the data cannot support a figure, the field is `null` **with a reason** —
it is never estimated.

These are **preparation records, not filed returns**. The application does not
integrate with GSTN, does not generate an IRN or e-invoice, and does not claim
any return has been filed.

---

## 3. Invitations — how an account is actually created

1. The **owner supplies the real email address**. This screen cannot invent one,
   and no test or seed data contains a real person's address.
2. Super Admin → `/admin/accounts` → choose **AJAY GENERAL — Business Admin** or
   **Chartered Accountant (read-only)**, an expiry (default 72h, max 168h) and an
   optional internal label.
3. The Server Action (`lib/accounts/actions.ts`) calls the database RPC
   `create_account_invite(...)`, which re-checks `current_user_role() =
   'super_admin'` itself.
4. The server then asks the Auth server for a **one-time invitation link**
   (`auth.admin.generateLink`, service-role client, server-only). The link is
   shown to the Super Admin once and is **never stored** by the application.
5. GoTrue creates the auth user; the `handle_new_user()` trigger consumes the
   invitation (`consumed_at`, `consumed_by`) and assigns exactly the invited
   role. A CA gets no `retailers` row; a Business Admin gets no platform role.
6. The person opens the link, sets their own password, and lands on their role's
   home page.

Invitation invariants (database-enforced):

* one live invitation per address (partial unique index);
* expiry window 1–168 hours, `expires_at > created_at`;
* single use — a consumed row can never be replayed;
* revocable with a recorded reason until consumed;
* an expired or revoked invitation **refuses the sign-up entirely**
  (`account_invite_inactive`) rather than silently creating a retailer;
* only an address proven by the auth server (`email_confirmed_at` or
  `invited_at`) may consume the invitation, so a public sign-up with a CA's
  address cannot hijack or squat it;
* no INSERT/UPDATE/DELETE grant or policy exists for API roles, so a Business
  Admin or CA cannot mint another privileged account;
* every insert/update is written to `audit_logs`, and every RPC action also
  writes an append-only `super_admin_audit_logs` row.

Deactivation/reactivation lives on the same page, requires a reason, refuses
self-action, refuses Super Admin targets, and is independently enforced by the
0052+0128 profile guard trigger.

---

## 4. Enabling it (owner-run, in order)

Nothing below has been executed. Each step needs the owner's explicit approval.

1. **Confirm a recovery point** before changing anything. No backup or PITR
   evidence is available to an automated inspection of this project, so treat
   recovery as **unverified** until the owner confirms it in the dashboard
   (`docs/supabase/REMOTE_MIGRATION_STATUS_2026-12-08.md` §5).
2. **Apply the pending migrations 0123 → 0130** first. Production's migration
   history stops at 0122 (see
   `docs/supabase/REMOTE_MIGRATION_STATUS_2026-12-08.md`), so 0128/0129 must not
   be applied before them.
3. **Apply 0128** (`business_admin_and_ca_roles`), **0129**
   (`account_invitations_and_ca_reporting`) and **0130** (`product_drafts`) in the same uninterrupted
   sequence (window plan: `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` §3).
   Read the **blocking migration risks** first — 0127's checkout section
   currently no-ops after 0126, and this database already carries part of 0127
   out-of-band:
   `docs/supabase/REMOTE_MIGRATION_STATUS_2026-12-08.md` §4.
4. **Confirm the existing Super Admin** (Ayush Kumar) is the only `super_admin` and can sign in.
   **D-11 is final: create no second Super Admin.** Rehearse the `0106` bootstrap / database-level
   recovery path instead (`docs/PR155_SUPER_ADMIN_RECOVERY.md`) — that rehearsal is the recovery control
   this step needs, and it must be done *before* the first invitation.
5. **Prove ownership of both mailboxes, then re-check for conflicts.** The owner supplied
   `Maharaniownerb2b@gmail.com` (Business Admin) and `maharanicab2b@gmail.com` (CA). Before inviting, confirm
   the exact spelling with the owner and run, as the database owner:

   ```sql
   select id, email from auth.users where lower(email) in (lower('Maharaniownerb2b@gmail.com'), lower('maharanicab2b@gmail.com'));
   select * from public.account_invites where lower(email) in (lower('Maharaniownerb2b@gmail.com'), lower('maharanicab2b@gmail.com'));
   select p.id, p.role, u.email from public.profiles p join auth.users u on u.id = p.id
    where lower(u.email) in (lower('Maharaniownerb2b@gmail.com'), lower('maharanicab2b@gmail.com'));
   ```

   **Stop and report** if any row comes back: an existing account is a conflict, never something to
   overwrite, escalate or re-role silently.
6. **Invite the Business Admin** — `business_admin` only, never `super_admin` and never both roles — then
   verify: `/admin/products` opens, `/admin/products/drafts` opens (0130), `/admin/control-center`
   redirects to `/unauthorized`, a price or GST edit is refused, and `approve_product_draft` is refused.
7. **Invite the CA** separately, then verify: `/ca/reports` opens, the CSV downloads, and every write
   attempt is refused, with `preparation_only=true` / `filed=false` still on every payload.
8. Record the invitation IDs, the accounts created, and the verification results in the audit register.

The invitation workflow itself is already built and covered by `tests/accounts-invitations-db.test.ts`
(single use, expiry, revocation, role assertion, unverified-address refusal, audit rows). **Nothing in
this step has been executed: no invitation exists and `auth.users` is empty.**

### Do not

* do not create accounts with guessed emails, phone numbers or passwords;
* do not make the proprietor an `admin` or `super_admin` "temporarily";
* do not publish legal text or GST/TCS claims as part of this change;
* do not enable statutory invoice issuance — the fail-closed guard in
  `lib/retailer/tax-invoice-readiness.ts` is untouched.

---

## 5. Open owner / CA decisions

1. Verified **GSTIN**, registered address and invoice series for AJAY GENERAL.
2. CA-confirmed **HSN/category GST rates** (a recorded rate is not a
   determination).
3. Written **Section 52 TCS** determination (applicability, rate, effective
   date, filing responsibility) — currently recorded as PENDING.
4. CGST/SGST/IGST **place-of-supply split** rules for this business.
5. Whether the Business Admin should be allowed to change **retail prices** —
   currently refused (admin-only); say so explicitly if that should change.
6. Which customer fields the CA may see — currently aggregate reports only, no
   customer list access.
