# PR #155 — Final Security Audit

**Status label for the PR as a whole:** see `docs/PR155_FINAL_HANDOVER.md`.
**Audit date:** 2026-12-08 (UTC). Every production fact below was read **read-only** from project
`fhrmsrumsraprvutrpeo` during this session; nothing was written.

| Field | Value |
| --- | --- |
| Repository | `mahakali108/Maharani-mart` |
| Branch | `arena/b0a314f0-maharani-mart` |
| Base commit | `fff8096e72139963bf02f5e379254ae3d56f2d74` (`main`) |
| PR | #155 (open, unmerged) |
| Production database | Supabase `fhrmsrumsraprvutrpeo`, PostgreSQL **17.11**, region `ap-south-1`, `ACTIVE_HEALTHY` |
| Production ledger | migrations `0001` … `0122_gaya_delivery_pins`; **0123–0129 are not in the ledger** |

---

## 1. What this audit covers — and what it does not

Covers, on the branch as pushed:
* the role model (`super_admin`, `admin`, `staff`, `business_admin`, `chartered_accountant`,
  `salesman`, `retailer`),
* every enforcement layer that exists in this codebase: page guards, `middleware.ts`, Server
  Actions, API routes, RPC/`SECURITY DEFINER` functions, RLS policies, storage buckets, exports,
* the checkout writers `create_order_atomic` / `create_order_atomic_v2`,
* migrations 0123–0129 including the 0126/0127 repair delivered in this PR,
* the state those objects are actually in **in production today**.

Does **not** cover, and must not be read as covering:
* a penetration test, a fuzzing run, or an external security review;
* anything about PostgREST/JWT behaviour under load (PGlite has no PostgREST);
* concurrency guarantees beyond the structural contracts the tests assert;
* secrets, environment variables or hosting configuration;
* GST/HSN/invoice/TCS compliance — that is a CA decision, documented in
  `docs/PR155_CA_REPORT_COMPLETENESS.md`, not a security finding.

---

## 2. Production posture verified today (read-only)

| Fact | Observed value | Consequence |
| --- | --- | --- |
| Tables / RLS-enabled / policies | 138 / 138 / 520 | Every public table has RLS on |
| `auth.users` / `profiles` / `sellers` rows | 0 / 0 / 0 | No live accounts, sellers or PII |
| `user_role` labels | `super_admin, admin, staff, salesman, retailer, seller` | **`business_admin` and `chartered_accountant` do not exist live** — 0128 is not applied |
| `is_staff_or_above()` body | does **not** mention `business_admin` | Same conclusion: 0128 absent |
| `account_invites`, `create_account_invite`, `super_admin_account_overview`, `assert_ca_report_access`, `ca_*` reports | all absent; `ca_readonly%` policies = 0 | 0129 is not applied |
| `uq_sellers_single_active`, `trg_enforce_single_active_seller` | present | 0127's seller-cardinality half **is** applied |
| `create_order_atomic` body | contains `SELLER_OFFERS_RETIRED` | Checkout refuses seller lines today |
| `create_order_atomic_v2` body | contains **no** seller-line guard | The split writer is unguarded **in its body** |
| `create_order_atomic` EXECUTE for `authenticated` / `anon` | false / false | Checkout is service-role only (matches `lib/orders/create-order.ts`) |
| `create_order_atomic_v2` EXECUTE for `authenticated` / `anon` | **false / false** | **The unguarded v2 is not API-reachable today** — the exposure is theoretical, not live |
| Seller write policies | `seller_offers_admin_update` (admin-only UPDATE), one admin-only `sellers` write policy, no INSERT policy | Sellers cannot be created or self-updated through the API |
| `seller_*` functions reachable by `authenticated` | `guard_seller_offers_admin_columns` (trigger fn), `seller_is_trade_eligible` (predicate) | Harmless, but 0127 §5 would have revoked them |

**Reading of the above:** production is *closed but not finished*. It has no accounts at all, so no
role can be exploited; checkout is guarded and service-role-only; the unguarded split writer is not
reachable by any API role. What production does **not** have is 0128/0129 — i.e. the very roles and
invitation surface this PR adds do not exist there yet.

---

## 3. Enforcement layers, and what each one actually enforces

| Layer | Mechanism | Where | Verified how |
| --- | --- | --- | --- |
| Navigation/authorisation | `middleware.ts` requires a session on protected paths and sends non-`super_admin` non-operational roles to `/access-expired` | `middleware.ts` | static review + route-level tests |
| Page | server-side guard on each protected route (59 files call a role/permission guard) | `app/**` | `tests/page-guard-consistency.test.ts` |
| Server Action | every action re-checks the permission of the *session's* role; nothing trusts a form field | `lib/**/actions.ts` | action-level tests |
| API route | token/session checked per handler; CA report API checks the role before calling the RPC | `app/api/**` | API tests |
| RPC | `SECURITY DEFINER` functions assert the role themselves (`assert_ca_report_access()` for CA reports) | `supabase/migrations/0129` | PGlite execution |
| RLS | 0128 adds a RESTRICTIVE CA deny policy; 0127 removes seller write surface | migrations | PGlite policy tests |
| Column guard | `guard_admin_only_columns()` (0052) refuses price/cost/GST/HSN/SKU writes from anyone below `admin` | DB trigger | trigger tests |
| Storage | bucket policies per prefix/role | `0003`, `0013`, `0016`, `0045`, `0087` | policy tests |
| Exports | CA export limited to the five preparation reports; no customer identity columns | `0129` | PGlite + report tests |

The **CA role is the strictest** surface in the system: two read-only permissions, a RESTRICTIVE RLS
deny, and `assert_ca_report_access()` inside every report function. `anon` EXECUTE is revoked on all
of them (0129 §10). The **Business Admin** is deliberately *not* `admin`: 0128 adds it to the
operational tier (`is_staff_or_above`) but not to `is_admin_or_above`, so 0052's column guard still
refuses price/cost/GST/HSN/SKU changes from a Business Admin session.

---

## 4. Findings

| ID | Severity | Finding | State |
| --- | --- | --- | --- |
| S-1 | **High** | 0126 and 0127 located the checkout guard by *comment marker*. Production's `create_order_atomic` carries the guard **without** that comment, so 0126 matched nothing and `return`ed; 0127 then matched nothing either and `return`ed. Both reported success. 0127's verification only checked sellers/index/trigger, never the RPCs. | **Fixed in this branch** (`92046d7`), proven by `tests/pr155-migration-repair-db.test.ts`. Not applied to production. |
| S-2 | **High** | 0128 and 0129 are not applied in production: the roles `business_admin` / `chartered_accountant`, the invitation surface, the CA report functions and the CA RESTRICTIVE deny policy **do not exist there**. | Open — requires the owner's production-apply authorisation (see `docs/PR155_OWNER_DECISION_REGISTER.md`, D-09). Not exploitable today: with no accounts, no role can act. |
| S-3 | Medium | `create_order_atomic_v2` is unguarded in production. It cannot be reached by `authenticated` or `anon` (EXECUTE = false for both), and the application never calls it — so this is defence-in-depth debt, not an open hole. | Mitigated by grants today; the repaired 0127 also **neutralises the body** (guard replace → insert → revoke fallback) and fails loudly if it can decide neither way. |
| S-4 | Low | Two seller-related functions (`guard_seller_offers_admin_columns`, `seller_is_trade_eligible`) are still executable by `authenticated`. Neither returns data; the first is a trigger function. | Closed by 0127 §5 when applied. |
| S-5 | Low | Seller write surface: only admin-only UPDATE policies remain, no INSERT policy — sellers cannot be created or self-edited through the API. | Already correct in production; 0127 re-asserts it. |
| S-6 | Low | `seller` remains a label on `user_role` in production although the marketplace is retired. | Intentional (historical rows keep their role); 0128 adds the two new labels rather than removing any. |
| S-7 | Info | 0126 re-opens the multi-seller policy state between 0126 and 0127, so 0123→0129 must run as one uninterrupted window with the API quiesced. | Documented as an operational constraint in `docs/PR155_MIGRATION_RECONCILIATION.md`. |

---

## 5. Security properties the branch asserts (and how they are tested)

1. **Single-seller checkout by construction** — a request carrying any `seller_offer_id` is refused by
   `create_order_atomic`, and by `create_order_atomic_v2` either by the same rule or by having its
   EXECUTE revoked. Proven by a real RPC call in `tests/pr155-migration-repair-db.test.ts`.
2. **No Super Admin escalation through an UPDATE** — `SUPER_ADMIN_GRANT_REFUSED` (0128).
3. **No self-promotion / self-deactivation** — `ACCOUNT_SELF_CHANGE_REFUSED` (0128).
4. **Invitation-only privileged roles** — `create_account_invite` is Super-Admin-only, single-use,
   expiring, hashed; `handle_new_user()` refuses to honour an invite that is not pending/valid (0129).
5. **CA read-only and preparation-only** — every report returns `preparation_only: true`,
   `filed: false`, `gstn_integrated: false`; no customer identity, cost price or wallet columns.
6. **Business Admin cannot touch pricing/GST/HSN/SKU/cost** — permission matrix + 0052 column guard.
7. **Decreasing privilege on the API** — `anon` EXECUTE revoked on the CA surface; checkout RPCs are
   service-role only.

---

## 6. Residual risk and limitations (stated, not hidden)

* The **Vitest** suite runs on PGlite 0.2.x (PostgreSQL 16 lineage). The **migration chain**, separately,
  has been replayed on **PostgreSQL 17.5** (PGlite 0.3.14): 18/18 checks, including the production-shaped
  partial state, a guard-less body, a missing RPC, the 0129 rollback and a schema-rebuild fingerprint —
  see `docs/PR155_PG17_REHEARSAL.md`. Production is 17.11, so the rehearsal is one patch level behind
  production and still a rehearsal, not an application.
* PGlite is single-connection: no true concurrent transaction test exists in this repo.
* No production apply has happened, so every claim about "what production will look like after"
  is a prediction, not a measurement. Records are taken from the database as it is **today**.
* This audit did not review third-party dependencies, Docker images, Vercel project settings, or the
  Supabase project's auth configuration (sign-up rules, redirect allow-list) beyond what is recorded
  in `docs/PR155_SUPER_ADMIN_RECOVERY.md`.

## 7. Verdict

The **code** closes the security defects this PR set out to close, and the one High-severity live
defect (S-1) is fixed and tested on the branch. The **deployment** does not yet realise them: 0128/0129
are absent from production (S-2), so the roles this PR builds cannot be used there until the owner
authorises the migration window. That gap is why the PR carries the status label recorded in
`docs/PR155_FINAL_HANDOVER.md` and not "production ready".
