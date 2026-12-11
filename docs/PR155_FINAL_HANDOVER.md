# PR #155 — Final Handover

## Status label

# `READY FOR OWNER DECISIONS`

Exactly one label is used, per the brief. Why this one and not the others:

| Candidate | Why it does not fit |
| --- | --- |
| `READY FOR CODE REVIEW` | The code is ready, but code review is no longer the binding constraint — the database still lacks 0128/0129, and the owner has to authorise the window, the recovery point and the tax configuration. |
| `NOT READY FOR PRODUCTION` | True as a statement about the *deployment*, but it hides that everything the branch can do is done and tested, and that the remaining blockers are decisions, not engineering. |
| `BLOCKED — …` | Nothing is blocked in the sense of "cannot proceed". Every remaining item has an owner and a recommendation; none of the work is stuck on an unknown technical fact. |

The one-line summary: **the branch is finished and green; production is one authorised migration window
away, and that window needs owner decisions that this PR deliberately did not take.**

---

## 1. What changed in this PR

| Area | Change |
| --- | --- |
| Migrations | 0126 and 0127 now locate the checkout guard by **scanning its code head**, refuse to continue when they cannot, verify their own post-condition, neutralise `create_order_atomic_v2` (guard → insert → revoke), and end with a checkout-specific verification (`9b`) that fails if checkout is not single-seller by construction |
| Tests | New `tests/pr155-migration-repair-db.test.ts` (8 tests); `tests/mobile-checkout-atomic-db.test.ts` re-pointed to the final rule (0127's pack-only guard, not 0126's routing guard) |
| Features (earlier commits in this PR) | `business_admin` + `chartered_accountant` roles (0128), invitations and CA reporting (0129), `/admin/accounts`, `/ca/reports`, `/api/ca/reports/[report]` |
| Documentation | The ten `docs/PR155_*.md` documents |

## 2. The defect that mattered

Both migrations located the checkout guard by **comment marker**. Production's
`create_order_atomic` carries 0110's guard **without** that comment — so 0126 matched nothing and
`return`ed, 0127 then matched nothing and `return`ed, and both reported success. 0127's verification
only checked sellers/index/trigger, never the RPCs.

Two consequences worth naming:

1. **Silent no-op.** A migration that "succeeded" left checkout exactly as it was.
2. **The bug was visible in a test.** `mobile-checkout-atomic-db` asserted `SELLER_LINE_REQUIRES_SPLIT_WRITER`
   (0126's routing rule) as the end state, because 0127's rewrite never ran. A correct 0127 ends with
   `SELLER_OFFERS_RETIRED`. The test now asserts the correct end state and says why.

A second, self-inflicted defect was caught by an existing suite during this work: the first repair used a
`.*?end if;` regex that ran past the guard and truncated the 26 KB function to 4 KB. The guard was still
there and the seller-line error still fired, so naive assertions passed; `tests/rollback-0081-dependency.test.ts`
caught it because it proves a 0082 rollback via category-pricing logic still living in both checkout
bodies. The final implementation scans for the guard head, takes the first `end if;` after it, and refuses
if the body length moves by more than 1500 characters.

## 3. Verification on this HEAD

| Gate | Result |
| --- | --- |
| Full suite | **292 files / 4264 tests, exit 0** (16:47:19 → 16:55:02Z) |
| `tsc --noEmit` | exit 0 |
| `eslint .` | 0 errors, 0 warnings |
| `next build` | exit 0 — "Compiled successfully in 20.2s" |
| Repair suite | 8/8 |
| PostgreSQL 17 rehearsal | **18/18** on PostgreSQL 17.5 (`docs/PR155_PG17_REHEARSAL.md`) |
| PWA | manifest 200 `application/manifest+json`, 4 icons with matching pixel sizes, `sw.js` 200 and network-only for `/api/*` and Supabase |
| Rollback-0081 suite | 17/17 |
| CI | `Web CI` **#221** on `5edd8fe` success; **#48588878332 on `538a65f` success** (this round, job 6m58s) |
| Android CI | **run 48588911109 — SUCCESS on `538a65f`** (manual dispatch, 2026-12-10T16:08:18Z → 16:16:11Z): unit tests + lint + debug APK (15,956,024 B), plus the workflow's Web job. Previous round: #412 on `133c01c` |

Details and limits: `docs/PR155_TEST_EVIDENCE.md`.

## 4. Production state (read-only, today)

| Fact | Value |
| --- | --- |
| Ledger | ends at `0122_gaya_delivery_pins` — 0123–0129 unrecorded |
| Tables / RLS / policies | 138 / 138 / 520 |
| Accounts | `auth.users`, `profiles`, `sellers` — **0 / 0 / 0** |
| `user_role` labels | 6 — **no** `business_admin`, **no** `chartered_accountant` |
| `account_invites`, invite RPCs, CA report functions, `ca_readonly` policies | **absent** |
| `create_order_atomic` | refuses seller lines; EXECUTE is service-role only |
| `create_order_atomic_v2` | body **unguarded**, but EXECUTE is false for `authenticated` **and** `anon`, and the app never calls it |
| Single-seller cardinality | index + trigger present |

## 5. What the owner must decide (full text in `docs/PR155_OWNER_DECISION_REGISTER.md`)

| ID | Decision |
| --- | --- |
| D-01 | Legal identity, GSTIN, address, invoice series for AJAY GENERAL |
| D-02 | HSN ↔ GST rate mapping (CA) |
| D-03 | s.52 TCS applicability (CA) |
| D-04 | Place of supply / CGST-SGST-IGST split (CA) |
| D-05 | Whether Business Admin may ever set retail price (recommended: no) |
| D-06 | Whether the CA may see customer identity (recommended: no) |
| D-07 | ~~Approve a Business Admin product draft/approval workflow~~ — **CLOSED: approved and implemented in 0130** |
| D-08 | Recovery point: run `scripts/pr155-backup.sh` (or `.ps1`) then `scripts/pr155-restore-rehearsal.sh` (or `.ps1`) — **no backup exists yet and no restore has been verified** |
| D-09 | Authorise applying 0123→0130 to production (plan and stop conditions are written; no window selected) |
| D-10 | Addresses supplied (`Maharaniownerb2b@gmail.com`, `maharanicab2b@gmail.com`); ownership verification outstanding — checklist in `docs/PR155_D10_ACCOUNT_VERIFICATION.md` |
| D-11 | ~~Super Admin recovery: a **second** Super Admin~~ — **CLOSED: no second Super Admin (owner decision)** |
| D-12 | PWA vs native Android as the delivery channel (recommended: PWA) |

## 6. Exact next steps, in order

1. Owner answers the remaining decisions: D-08, D-09, D-10 (D-07 and D-11 are closed).
2. Take the recovery point, restore it into a scratch PostgreSQL 17 database, verify the counts (D-08) —
   `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` §2 has the commands and
   `scripts/pr155-restore-rehearsal.sh` the verification.
3. Merge PR #155 after code review.
4. Run the window in `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` §3 (0123→0130, one session,
   writes quiesced), then its post-checks.
5. Bootstrap the first Super Admin (Ayush) — **no second Super Admin (D-11)** — then invite the Business
   Admin and the CA only after ownership of both mailboxes is verified.
6. Run the go-live smoke test in `docs/PR155_BUSINESS_WORKFLOW_AUDIT.md` §9.

## 7. What this PR never did

* Never merged, never deployed, never applied a migration to production, never wrote to the production
  database, never changed a production secret or environment variable.
* Never created an account, sent an invitation, or invented an email address.
* Never set a GST rate, HSN, invoice series, policy text or tax decision.
* Never deleted or weakened a test to make a gate pass.
* Never claimed an Android CI pass, a GSTN integration, a filed return, or production readiness.

## 8. Honest gaps that remain after this PR

* The D-07 draft workflow is built and tested, but **not applied to production** (0130 is in the unapplied
  chain). Publishing a draft still needs the separate 0086 compliance review before the product is live.
* No supplier invoice / payables reconciliation; purchases are receipts.
* Concurrency is proven structurally, never under load.
* PGlite is the PG16 lineage; production is 17.11 — the migration is rehearsed, not PG17-executed.
* Nothing in the CA surface has been exercised by a real CA account or on a real month of data.
* Supabase Free plan has **no** automated and **no** downloadable backups and no PITR; no dump has been
  taken and no restore has ever been verified. Production recovery readiness is **not** established.

## 9. A clock note, recorded rather than papered over

The workspace clock reads 2026-12-08; every GitHub Actions timestamp for this push reads
**2026-12-09T16:57Z → 17:05Z**. Both are quoted exactly as observed. The suite/tsc/eslint/build windows in
`docs/PR155_TEST_EVIDENCE.md` are workspace-clock values; the CI run window above is GitHub-clock.
