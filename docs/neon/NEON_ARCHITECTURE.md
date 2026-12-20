# Maha Bazar — target architecture: Supabase Auth + Neon PostgreSQL

Status: **implemented foundation, partial cutover.** This document describes the
architecture the code in this branch is written for, what exists today, and
exactly what does not. Nothing here is a claim that the production system has
already moved.

## 1. The rule

| Concern | System | Notes |
| --- | --- | --- |
| Authentication, sessions, email/phone verification, password reset | **Supabase Auth (GoTrue)** | Unchanged. No second provider, no local password store. |
| User identity anchor | **Supabase `auth.users.id` (UUID)** | The only identity key. Every Neon business row references it. |
| Role, account status, minimal profile | **Supabase (source)** → projected into **Neon `identity.accounts`** | Role is *read from Neon* on a business request; it is never read from a request body. |
| Products, categories, packs, pricing, images metadata | **Neon** | `business.*` (see `neon/migrations`). |
| Inventory, batches, GRNs, suppliers, stock ledger | **Neon** | Append-only ledger; row-locked balances. |
| Orders, order items, status history, payments, invoices | **Neon** | Transactional repositories, idempotent checkout. |
| Business settings, audit logs, migration evidence | **Neon** | Audit log is append-only at the database level. |
| Media files (product images, proofs) | **Supabase Storage (unchanged)** | See `MEDIA_PLAN.md`. Not migrated. |
| Hosting and server execution | **Vercel** | Secrets stay in Vercel env vars, server-only. |

Hard rules encoded in code and tests:

* A `NEXT_PUBLIC_` database/secret variable is a **startup error**
  (`lib/db/config.ts`), because that prefix is compiled into the browser bundle.
* No repository under `lib/db/repositories` may import a Supabase client
  (`tests/neon-sql-safety.test.ts` asserts it), so business data cannot drift back.
* No password, hash, token or session column exists in the Neon schema
  (`tests/neon-schema-db.test.ts` asserts it column by column).
* Nothing in the Neon schema can hold a second **active** Super Admin (unique
  index) and a retired `seller` can only exist as *deactivated*.

## 2. Runtime shape (Vercel)

```
Browser / Android
   │  Supabase session cookie  or  Authorization: Bearer <supabase access token>
   ▼
Next.js route handler / server action  (Vercel, Node runtime)
   │
   ├─ 1. verifySupabaseRequest()        lib/auth/business-identity.ts
   │      → supabase.auth.getUser()      (server-side GoTrue verification)
   ├─ 2. getAccount(user.id)            lib/db/repositories/identity.ts
   │      → identity.accounts in Neon   (authoritative role + status)
   ├─ 3. authorizeBusinessAction()      lib/auth/business-access.ts (pure matrix)
   ├─ 4. repository call                lib/db/repositories/*
   │      → lib/db/client.ts            Neon HTTP driver (single statements)
   │                                    Neon WebSocket Pool (transactions)
   ▼
Neon PostgreSQL  (schema business, identity)
```

Key properties:

* **Server-only credentials.** `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are
  never imported by client code; `lib/db/client.ts` starts with
  `import 'server-only'`.
* **Pooling for serverless.** Single statements use Neon's HTTP transport (no
  connection held between requests). Interactive transactions — checkout,
  cancellation, payment recording, invoice issuance — use a lazily created
  `Pool` with `max = NEON_POOL_MAX` (default 5) and `allowExitOnIdle`.
* **Bounded work.** Every list query is keyset-paginated and clamped to
  `MAX_PAGE_SIZE` (100); every transaction sets `statement_timeout` and
  `idle_in_transaction_session_timeout`.

## 3. Authorization model

`lib/auth/business-access.ts` is a pure matrix; `lib/auth/business-identity.ts`
is the only server glue. The order of checks is the security property:

1. verify the Supabase token (no local decoding);
2. read the role/status from Neon — **never** from the request;
3. refuse inactive/suspended accounts and retired roles;
4. authorize the specific permission;
5. only then touch business data.

Role limits (owner-confirmed):

| Role | May | Must never |
| --- | --- | --- |
| `super_admin` (Ayush Kumar, sole) | everything, incl. `platform.security`, `accounts.manage` | create a second active Super Admin; change their own role/status |
| `admin` (legacy) | operations + business settings | platform security, account management |
| `business_admin` (AJAY GENERAL — Ajay Kumar) | catalogue, stock, orders, payments, reports | platform security, account management, business settings writes |
| `chartered_accountant` | read-only: registers, reports, tax-prep data | any write, any user management |
| `staff` / `salesman` | order handling | payments, settings, accounts |
| `retailer` | own orders/invoices, place orders | anyone else's data (`orders.read.all` absent) |

The Chartered Accountant's permission list contains **no** `.write`/`.manage`
permission; a test asserts that mechanically.

## 4. Data model

`neon/migrations/0001…0013` create two schemas:

* `business` — 40 tables: 33 ported business tables (catalogue, packs/pricing,
  schemes and price lists, tier prices, inventory/batches/settings/transfers,
  stock ledger, suppliers/GRNs, retailers/addresses/credit,
  orders/items/history/allocations, payments, notifications, settings, audit log),
  3 Neon-only tables (`invoices` and `invoice_lines` for the single-seller invoice
  register, plus `rate_limit_windows`), and 4 migration ledger/evidence tables.
  Two reporting **views** (`inventory_product_totals`, `inventory_expiry_report`)
  are rebuilt from the same definitions as the Supabase originals.
  `0013_grn_numbering.sql` adds a sequence-backed `business.next_grn_number()`, so
  two concurrent receipts can never be handed the same `GRN-YYYYMMDD-NNNNN` (the
  Supabase original derived the suffix from `max()` under a lock).
* `identity` — `accounts`, the authorization projection keyed by
  `auth.users.id`.

Operations that must be atomic live in one transaction: order placement,
payments, invoice issuance, and warehouse transfers (which lock both warehouse
rows in a fixed order and move batch stock on both sides). Rate limiting is the
one through-put decision made in SQL (`business.consume_rate_limit`), because an
in-process counter on Vercel is per-instance and therefore not a limit.

Copy compatibility: ported tables keep the **same column names, types and ids** as
their Supabase originals so the migration is a copy and reconciliation is
row-for-row. Divergences are called out in the SQL with `-- NEON:` comments
(e.g. `payment_collections.idempotency_key`, extra CHECK constraints).

## 5. What is NOT done yet (truthful list)

* The **application still reads Supabase tables** for catalogue, cart, checkout,
  admin and mobile APIs (908 references in 242 files at the time of writing). The
  Neon repositories exist and are tested; four write paths (stock adjustment, GRN
  create/confirm/cancel) and eight inventory page reads can be switched with
  `BUSINESS_DATA_BACKEND=neon` — the exact list is `PORTED_PATHS.md`. See
  `FINAL_REPORT.md` §4b–4c.
* **Storage/media** is untouched (Supabase Storage). `MEDIA_PLAN.md`.
* **RLS** stays in Supabase for the code paths still on Supabase. Neon relies on
  server-side authorization plus a least-privilege database role (see
  `MIGRATION_GUIDE.md` § Roles); no browser ever connects to Neon.
* **Backups/restore** must be configured in the Neon console by the owner
  (`MIGRATION_GUIDE.md` § Backup).
