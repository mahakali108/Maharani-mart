# PR #155 — Owner Decision Register, D-07 to D-11

Consolidated, self-contained register for the five decisions that gate production activation. The wider
register (D-01 … D-12, tax and policy items) stays in `docs/PR155_OWNER_DECISION_REGISTER.md`; nothing
here changes or relaxes anything there.

**Owner decisions received (final).** They close the questions, not the production gate: nothing has been
applied to production, no account exists, no invitation has been sent, no window is scheduled.

| ID | Decision | Owner's answer | State after this round |
| --- | --- | --- | --- |
| D-07 | Business Admin product draft/approval workflow | **APPROVED — implement** | **Implemented** in `0130_product_drafts.sql`, code and tests. Not applied to production. |
| D-08 | Recovery evidence before activation | Prepare and test the restore procedure | **Procedures built and tested; no dump yet.** Four fail-closed scripts (bash + PowerShell for backup and restore verification), a generated manifest + baseline, and 10 tests. **No backup was taken and no restore was verified** — that needs the owner's credentials on the owner's machine. See `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` |
| D-09 | Production migration window | Owner selects the window | **Runbook complete, approval record blank.** Preflight, sequence, 6–12 min downtime estimate, stop conditions, post-checks, rollback, plus an explicit rehearsal-vs-production table. **No date, no time, no execution authorisation.** |
| D-10 | Verified real email addresses | Ajay = `Maharaniownerb2b@gmail.com`; CA = `maharanicab2b@gmail.com` (both exactly as supplied; spelling re-confirmed before any invite) | **Addresses recorded. Ownership NOT yet verified. No invitation sent, no account created.** Verification checklist: `docs/PR155_D10_ACCOUNT_VERIFICATION.md` |
| D-11 | Second Super Admin | **DO NOT create** | **Final: Ayush Kumar remains the sole Owner/Super Admin.** Nothing to build. |

---

## D-07 — Business Admin product draft / approval workflow — **APPROVED AND IMPLEMENTED**

Owner decision: Ajay Kumar (AJAY GENERAL, `business_admin`) may create and edit product drafts; he may
**not** publish and may **not** set GST, HSN, tax rates, purchase cost, retail prices or protected SKU
fields. The Super Admin reviews and approves publishing. Enforce it server-side **and** in the database,
with positive and negative tests.

### What was built

| Layer | Object | What it does |
| --- | --- | --- |
| Table | `public.product_drafts` | name, category, brand, unit, description, pack notes, images, **proposals** for HSN and MRP, status, reviewer, timestamps, `published_product_id` |
| Trigger | `guard_product_draft_writes()` | forces `status='draft'` on insert; forbids author changes; makes status / reviewer / timestamps / `published_product_id` **RPC-only**; locks the row once submitted |
| Policies | 4 × RLS | author sees and writes only his own row, only while `draft`/`rejected`; reviewer sees all; anon, staff, salesman, retailer and the CA see nothing |
| Helper | `is_product_draft_reviewer()` | `current_user_role() = 'super_admin'`, used by the policies so 0130 does not block 0104's rollback |
| RPC | `submit_product_draft(uuid)` | author hands the draft to the owner; refuses an incomplete draft, a food-blocked category, a wrong caller |
| RPC | `approve_product_draft(...)` | **Super Admin only, the only publish path.** Writes `products` + `product_packs` with the price, GST rate, HSN, cost and SKUs the owner supplies at approval time |
| RPC | `reject_product_draft(uuid, text)` | Super Admin only; returns it with a note the author can act on |
| App | `lib/products/draft-actions.ts` | five Server Actions; `products.draft` for the BA side, `products.publish` for approval |
| UI | `/admin/products/drafts` | author form (no price/GST/HSN/cost inputs at all), submit; owner review panel with SKU/price/GST/HSN/cost and pack rows |
| Permissions | `products.draft`, `products.publish` | draft → `super_admin` + `business_admin`; publish → `super_admin` only |

### Deliberate design decisions

1. **Publishing creates the product INACTIVE.** Migration 0086 refuses to activate a product without an
   approved, unexpired Cosmetics/FMCG compliance review (`PRODUCT_COMPLIANCE_REQUIRED`). Approving a draft
   is a catalogue decision, not a compliance decision, so approval adds the product to the catalogue with
   `is_active = false`; the existing compliance review is still what makes it sale-eligible. Nothing in
   0130 bypasses 0086, 0087 or 0052.
2. **Proposals never become data.** `proposed_hsn_code` and `proposed_mrp` are recorded for the reviewer and
   are never copied onto the product or its packs. The owner types the real values at approval.
3. **The guard trigger runs with INVOKER rights.** A `SECURITY DEFINER` trigger function sees
   `current_user = postgres`, which would make its API check always false and silently disable the guard —
   the first draft of 0130 had exactly that bug, and `tests/product-drafts-db.test.ts` caught it. The
   rehearsals now assert `NOT prosecdef`.
4. **The policies call a 0130-owned helper** rather than `is_super_admin()` directly: a policy records a
   hard dependency, and `supabase/rollbacks/0104_*.down.sql` drops `is_super_admin()`. Depending on it
   directly made an older rollback unrunnable (`tests/site-content-db.test.ts` caught that one).

### Evidence

* `tests/product-drafts-db.test.ts` — 35 tests, real DDL, positive **and** negative: RLS visibility, the
  write guard, every wrong caller for each RPC, the food-category refusal, the inactive publish, the
  duplicate-SKU refusal, the 0086 gate still standing, and the rollback.
* `tests/product-draft-actions.test.ts` — 25 tests: the permission matrix on every action, the exact RPC
  payload (camelCase → snake_case), and plain-English database errors.
* `scripts/pr155-pg17-rehearsal.mjs` phase K — the same surface on PostgreSQL 17, including the
  invoker-rights assertion, anon closure and rollback/re-apply.

---

## D-08 — Recovery: what exists, what is missing, what must be tested

Full procedure, commands, limits and the rehearsal status now live in
**`docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md`**. The short version:

| Item | Status |
| --- | --- |
| Automated backup on the Free plan | **None** (Pro/Team/Enterprise only) |
| Downloadable backup on Free | **Not available** ("not available for download for Free Plan projects") |
| PITR | **Not available** (paid add-on) |
| Dump taken by this PR | **None** — no credentials, no client tools here |
| Restore ever tested | **No** — a data-level restore has never been performed |
| Schema rebuild on PostgreSQL 17 | **Yes** — full chain incl. 0130, 21 checks |
| Storage bytes / secrets in a dump | **Never** — must be copied and re-created separately |

Four scripts carry the procedure, each fail-closed with exit codes `0` pass / `1` verification failed /
`2` could not run: `scripts/pr155-backup.sh` and `scripts/pr155-backup.ps1` (dump → verify → `manifest.json`
with SHA-256, bytes, server version, timestamp → `restore-baseline.env` with the source-side counts), and
`scripts/pr155-restore-rehearsal.sh` / `.ps1` (restore verification against that baseline, refusing the
hosted project by URL pattern and treating a missing baseline as a failure).

`tests/pr155-backup-restore-scripts.test.ts` proves the refusal paths in this environment: the backup exits
**2** with `pg_dump not found … No backup was taken`, `--verify-only` passes an intact archive and fails a
one-byte tamper, and a directory without a manifest or baseline is rejected. **No dump exists and no restore
has been verified here** — that requires the owner's credentials on the owner's machine. Until then,
**production recovery readiness is not established.**

---

## D-09 — Maintenance window for the production migration

Plan (sequence, preflight, stop conditions, post-checks, rollback, downtime estimate) is complete in
`docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md` §3.

| Item | Detail |
| --- | --- |
| What runs | `0123 → 0130`, in order, one session, stopping on the first exception |
| Why one session | 0126 re-opens multi-seller policy state and 0127 closes it; a gap leaves the database in a state the application was not designed for |
| Estimated downtime | **6–12 minutes** user-visible (DDL itself 2–6 minutes); stop if a lock blocks for 5 minutes |
| Preconditions | verified dump (D-08) · PR merged · drift check on ledger/tables/policies · no manual `db push` |
| Rollback position | forward-only for 0126/0127; 0129/0130 have rehearsed rollbacks; 0123–0128 are additive |
| Window | **None selected. Nothing scheduled.** |

---

## D-10 — Account invitations: addresses received, verification outstanding

| Account needed | Role | Address supplied by the owner | State |
| --- | --- | --- | --- |
| Platform owner | `super_admin` | Ayush Kumar — bootstrap, not an invitation | existing decision (D-11) |
| AJAY GENERAL proprietor — **Ajay Kumar** | `business_admin` | **`Maharaniownerb2b@gmail.com`** | address recorded; **ownership not verified**; no invitation |
| Chartered Accountant | `chartered_accountant` | **`maharanicab2b@gmail.com`** | address recorded; **ownership not verified**; no invitation |

**Why nothing has been created yet** — the owner's own condition, and this PR's rule:

1. **ownership of both mailboxes must be proven** (a test message the owner answers, or the auth server's
   invite flow completing) — an address typed into a chat is not proof of ownership, and one wrong
   character sends a privileged invitation to a stranger, so the exact spelling is confirmed at that step;
2. **conflict check** — neither address may already belong to an `auth.users` row or an existing
   `account_invites` row. Production reads: `auth.users` = 0, `profiles` = 0, no `account_invites` table
   yet (0129 unapplied). The check must be repeated **after** the migration and **before** the invite;
3. **role assignment validated** — one role per account: Ajay gets `business_admin` only (never
   `super_admin`, D-11), the CA gets `chartered_accountant` only; 0128 refuses self-assignment and profile
   UPDATEs that grant `super_admin`;
4. **Super Admin recovery controls tested** — the invitation path must not be the only way back in;
5. **explicit owner authorisation** for each invitation, afterwards.

The invitation workflow itself is already built and tested by 0129 (`account_invites`, single-use,
expiring 1–168 h, revocable, audited, unusable by an unverified address) and asserted by
`tests/accounts-invitations-db.test.ts`. Nothing new was needed for D-10 beyond recording the addresses.

---

## D-11 — A second Super Admin — **FINAL: NO**

**Owner decision: do not create a second Super Admin.** Ayush Kumar remains the sole Owner/Super Admin.

* No account is to be invited, assigned or created with `super_admin` besides Ayush Kumar.
* Ajay Kumar's invitation, when it is authorised, is **`business_admin` only**.
* The lock-out risk is real and is accepted by the owner. The mitigations that remain in place, without a
  second Super Admin: the `0106` bootstrap allowlist procedure, database-level role change under the
  owner's control, and the recovery plan in `docs/PR155_SUPER_ADMIN_RECOVERY.md`.
* This register no longer proposes a second Super Admin. Re-opening it requires a new, explicit owner
  decision.

---

## What is still required before production activation

1. **D-08** — a dump taken, restored into a scratch PostgreSQL 17 database, verified, with the restore
   time recorded. *Nothing has been tested yet.*
2. **D-09** — the owner's written authorisation for a window, and the window itself.
3. **D-10** — ownership verification of both addresses, the conflict check after migration, and explicit
   authorisation before the first invitation.
4. **Merge** of PR #155 (code review first; the branch is green but unmerged).
5. **Tax items D-01…D-04** if the first invoice or GST preparation pack is to be produced.

D-07 and D-11 are closed. Until 1–3 and 4 are done, the correct description of the platform is:
**built, tested, unapplied.**
