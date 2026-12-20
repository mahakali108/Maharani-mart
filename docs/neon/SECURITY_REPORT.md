# Security report — Supabase Auth + Neon business data

Date: 2026-12-19 · Branch: `arena/78257db7-maharani-mart` · Base commit: `c32f262`

**This is not a security certification.** It lists what was built, what was
tested, and what remains open. Automated tests prove specific properties; they do
not prove the system is secure.

## 1. Threat model used

| Threat | Where addressed |
| --- | --- |
| Credential leak to the browser | `next-public` guard in `lib/db/config.ts`; `server-only` on the client module; secret scan of changed files |
| Forged / replayed identity | Supabase `auth.getUser()` verification on every business request (`lib/auth/business-identity.ts`) |
| Role spoofing via request body | Role read from `identity.accounts` (Neon), never from the payload; matrix test proves a spoofed `role` field is ignored |
| Privilege escalation | Actor's role re-read inside `setAccountRole`/`setAccountStatus`; single-active-Super-Admin unique index; no self role/status change |
| IDOR / cross-customer access | Every customer query is scoped by the verified user id (`listCustomerOrders`, `getOrderForCustomer`, `getInvoiceForCustomer`); tests assert a stranger gets `null` |
| SQL injection | Parameterised `$n` binding only; static test forbids value interpolation into SQL text; identifiers validated against `^[a-z_][a-z0-9_]*$` |
| Oversell / negative stock | Row lock `SELECT … FOR UPDATE`, CHECK constraints, ledger written in the same transaction |
| Duplicate payment | `idempotency_key` + `(order_id, reference_number)` unique indexes; replay returns the original record |
| Silent audit tampering | `audit_logs` and `stock_movements` reject UPDATE/DELETE by trigger |
| Sensitive data in logs/errors | `DatabaseError` drops driver `detail`/`hint` (which echo row values), exposes only SQLSTATE kind + generic message; audit payloads redact sensitive keys |
| Migration exfiltrating credentials | `assertNoSecretColumns()` aborts a copy when a source row has a password/token column |

## 2. Controls implemented in this change set

* **Server-only data access.** `lib/db/client.ts` imports `server-only`; no
  repository imports a Supabase client; no `NEXT_PUBLIC_` variable is read in the
  data layer (all asserted by tests).
* **Least privilege (documented).** A dedicated `maha_app` role with DML only on
  `business`, SELECT only on `identity`, and no DDL — see
  `MIGRATION_GUIDE.md` § 2. Creating that role is a **console action**; the
  repository cannot create a login role without a password it must not hold.
* **Bounded queries.** Keyset pagination, `MAX_PAGE_SIZE = 100`, query timeout
  (default 8 s), transaction `statement_timeout` and
  `idle_in_transaction_session_timeout`.
* **Transaction discipline.** Every multi-statement write takes a transaction
  `Queryable`; `finally` releases the pooled client; retries only for
  serialization/deadlock and only twice.
* **Audit trail.** Settings writes and invoice issuance append audit rows in the
  same transaction; roles/status changes append `role_change`/`update` rows.
* **Fail-closed compliance gates.** An `issued` invoice requires a configured
  seller legal name and GSTIN (CHECK constraint) plus HSN on every line
  (`invoiceReadiness`); nothing invents a GSTIN, HSN or tax rate. Products in an
  unapproved/blocked category cannot be ordered, even once migrated.
* **Secret scan.** `scripts/neon/secret-scan.mjs` scans changed files for
  embedded PostgreSQL passwords, Supabase service-role JWTs, live payment keys and
  `NEXT_PUBLIC_` database variables. Latest run: **clean**.

## 3. Findings and open risks

| # | Finding | Severity | Status |
| --- | --- | --- | --- |
| S1 | **Application cutover incomplete**: most routes still read Supabase business tables, so Neon authorization does not yet protect them. The new guard applies only to code that uses it. | High | OPEN — tracked in `FINAL_REPORT.md` |
| S2 | **Rate limiting is implemented but only wired to one path.** `business.consume_rate_limit()` (atomic, database-backed) plus `lib/db/repositories/rate-limit.ts` now guard the Neon stock-adjustment path (30/actor/hour). Payment, invoice, order and sign-in paths still have no limiter. | Medium | **PARTIALLY CLOSED** — inventory adjustment covered; payment/invoice/order/portals remain OPEN |
| S3 | **`verifyPayment` segregation of duties** prevents the collector verifying their own payment, but a Super Admin can still record and verify with different accounts. No dual-control workflow exists. | Medium | OPEN — owner decision |
| S4 | **Dev-dependency advisories**: `npm audit` reports 7 (1 low, 3 moderate, 3 critical) in the vitest/tinypool toolchain; fixing requires a breaking vitest major. Production dependencies report **0 vulnerabilities** (`npm audit --omit=dev`). | Low (dev only) | OPEN — not introduced by this change; schedule a vitest upgrade |
| S5 | **No penetration test, no SAST beyond ESLint, no dependency pinning policy** for the new Neon driver. | Medium | OPEN |
| S6 | **Backup/restore is not evidenced.** Neon PITR/branch settings are console-side and were not inspected (no credentials). | High (operational) | OPEN — `BACKUP_RESTORE.md` |
| S7 | **Pooled-vs-direct role**: `maha_app` guidance is documented but not applied, because applying it requires the owner's Neon console. | Medium | OPEN |
| S8 | **`DATABASE_URL` is a full-privilege owner URL** in the local template; the template tells the operator to use a dedicated role, but cannot enforce it. | Medium | OPEN |

## 4. Privacy

* No customer data was copied into this repository. Tests generate fictional UUIDs.
* Neon stores the same business data Supabase already stores; this change does not
  add a new category of data. `identity.accounts` holds role/status/name/phone — no
  credential, no document number.
* Media (KYC documents, payment proofs) stays in the existing private Supabase
  Storage buckets; nothing was made public (`MEDIA_PLAN.md`).
* Audit payloads are redacted for password/token/card/OTP-shaped keys.

## 5. Compliance claims — explicitly NOT made

* No GST filing, GSTN integration, e-invoice/IRN generation or "GST-ready"
  certification. The invoice register is **preparation-only** and says so in code
  and schema comments; CA surfaces must label it preparation-only.
* No claim that automated tests constitute a security or tax compliance audit.
* No claim that data in Neon is production-verified — no Neon instance was reached
  from this workspace.

## 6. Recommended next steps (security)

1. Wire the remaining Supabase business reads/writes to the Neon repositories, then
   remove the Supabase business tables from the application's reach (highest value).
2. Extend the existing limiter (`consumeRateLimit`) to payment, invoice, order
   mutations and the sign-in/OTP portal. The primitive exists and is tested; only
   the call sites are missing. Do not add a second mechanism.
3. Apply the `maha_app` least-privilege role and verify by attempting DDL from it.
4. Enable Neon PITR/branch retention; run and document a restore drill.
5. Upgrade the vitest toolchain (dev-only advisories), or pin and accept with a
   documented exception.
6. Commission an independent review before any production cutover.
