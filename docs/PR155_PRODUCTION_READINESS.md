# PR #155 — Production Readiness

Readiness is a per-area verdict, not a single number. Each row states what is **proven**, on what, and
what is **missing**. Nothing here claims production readiness.

| Field | Value |
| --- | --- |
| Branch | `arena/b0a314f0-maharani-mart` |
| Base | `fff8096e72139963bf02f5e379254ae3d56f2d74` (`main`) |
| Production | Supabase `fhrmsrumsraprvutrpeo`, PG 17.11, `ap-south-1`, `ACTIVE_HEALTHY` |
| Production ledger | ends at `0122_gaya_delivery_pins` |
| Accounts in production | **0** (`auth.users`, `profiles`, `sellers` all empty) |
| Migrations applied to production by this PR | **none** |

---

## 1. Area-by-area readiness

| Area | Verdict | Evidence | Gap |
| --- | --- | --- | --- |
| Code correctness (types/lint/build) | **Ready for review** | `tsc --noEmit` 0, `eslint` 0 problems, `next build` succeeds, full Vitest suite green at the recorded HEAD (see `docs/PR155_TEST_EVIDENCE.md`) | — |
| Migration correctness (0126/0127) | **Ready for review** | 8 structural/behavioural tests on PGlite including the production-shaped body, guard-less body, full chain, real RPC call | Rehearsed on PG16 lineage, not PG17; not applied to production |
| Migration reconciliation (0123–0129) | **Blocked on owner** | Object-by-object table in `docs/PR155_MIGRATION_RECONCILIATION.md` | D-09 authorisation + D-08 recovery point |
| Checkout — single seller, pack only | **Ready in code** | v1 refuses every seller line (live, and tested); v2 guarded or API-unreachable (tested); app has exactly one writer | v2's body remains unguarded in production (grants make it unreachable) |
| Roles — `business_admin` | **Blocked on DB** | Permission matrix + tests | Role does not exist in production until 0128 applies |
| Roles — `chartered_accountant` | **Blocked on DB** | 0129 report functions + `assert_ca_report_access` + RESTRICTIVE deny, all tested | Absent from production; no CA account exists |
| Invitations / account management | **Blocked on DB + owner** | `/admin/accounts`, `create_account_invite`, `super_admin_account_overview`, lifecycle tests | 0129 not applied; no real email (D-10) |
| BA product draft/approval | **Not built** | — | No workflow exists; owner decision D-07 |
| CA report completeness | **Ready in code, pending CA sign-off** | `docs/PR155_CA_REPORT_COMPLETENESS.md` | HSN/GST rates, invoice series, TCS, place of supply — all CA decisions |
| Business workflows (stock, purchases, concurrency, cancellation, refunds, low stock) | **Ready in code** | `docs/PR155_BUSINESS_WORKFLOW_AUDIT.md` | No live data; concurrency proven structurally, not under load |
| Android / PWA | **PWA ready, Android not built** | `docs/PR155_BUSINESS_WORKFLOW_AUDIT.md` §6 | Android CI never ran for this PR (auto-triggers disabled) |
| Supabase Free-plan fit | **Unknown in part** | `docs/PR155_SUPER_ADMIN_RECOVERY.md` | Plan limits and backup retention are not observable from this environment |
| Recovery point | **Unknown / missing** | Same document | No verified backup or test restore; D-08 |

---

## 2. What "ready for review" does and does not mean here

**Does mean:** the branch is self-consistent, the suite is green, the migration defect is fixed and
proven, and the documents describe the real state of production.

**Does not mean:** mergeable into production behaviour today. The production database does not have the
objects this PR's features depend on. Merging the branch changes the repository, not the database.

---

## 3. Prerequisites before go-live (in order)

1. **Owner decisions** D-01, D-08, D-09, D-10, D-11 (and D-02/D-03/D-04 from the CA).
2. **Recovery point taken and test-restored** (D-08). No window without it.
3. **Merge** PR #155 after code review.
4. **Migration window**: 0123→0129 in one session, writes quiesced, per
   `docs/PR155_MIGRATION_RECONCILIATION.md` §6, then the §7 verification queries.
5. **First accounts**: Super Admin first (bootstrap), then a **second** Super Admin, then Business Admin
   and CA by invitation.
6. **Smoke test** on production: retailer sign-up, one pack-only order end-to-end, cancel + refund, a CA
   report for a date range, a zero-result Excel/CSV export.
7. **Only then** consider "production ready" language — which this PR deliberately does not use.

---

## 4. Rollback position

* Forward-only. 0126 and 0127 have rollback files that **must not be used** on a live database (see
  `docs/PR155_MIGRATION_RECONCILIATION.md` §5).
* 0128/0129 rollbacks exist and are tested; using 0129's rollback destroys issued invitations.
* A failed window is recovered from the **recovery point**, not from rollback scripts.

---

## 5. Items that must never be inferred from this document

* That migrations were applied.
* That any account, invitation or role exists.
* That GST/HSN/invoice/TCS configuration is correct or even present.
* That Android CI passed — it never ran (auto-triggers disabled; manual dispatch only).
* That Supabase backups exist or restore correctly.
* That the Free plan is sufficient for production traffic.
