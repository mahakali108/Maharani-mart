# Activation report — Business Admin & Chartered Accountant separation

Pull request **#155** (open, **not merged**) · branch
`arena/b0a314f0-maharani-mart` · base `main` = `fff8096e72139963bf02f5e379254ae3d56f2d74`

Nothing here changed production: no migration applied, no environment variable
changed, no RLS policy altered, no account created, no invitation issued, no
deployment promoted.

> **Evidence discipline.** Every number below is labelled with the commit it was
> measured on and the time it was measured. Numbers measured on one commit are
> never presented as results for another. Re-runs after a documentation-only
> commit are recorded in the PR conversation.
>
> This document is itself carried by a later **Markdown-only** commit; the CI run
> for that commit is linked from the PR and changes no test outcome, because the
> test, typecheck, lint and build inputs are identical to `93cf1ef`.

---

## 1. Exact SHAs at this inspection

| Ref | SHA |
|---|---|
| PR HEAD (branch tip, local = `origin`) | `93cf1ef228a94b3fb8940f4f5f06aedfde4b3c5b` |
| Base `main` | `fff8096e72139963bf02f5e379254ae3d56f2d74` |
| Merge-base | `fff8096e72139963bf02f5e379254ae3d56f2d74` (branch is a straight fast-forward of `main`) |
| Ancestry check | `git merge-base --is-ancestor c09ae4f HEAD` → **exit 0** (yes): `c09ae4f5e3b9200f38814cfbd6f9514669c15fd1` *is* an ancestor of `93cf1ef…` |
| Commit order | `fff8096` (base) → `c09ae4f` (feature) → `8179dee` (report) → `93cf1ef` (matrices + reconciliation) |

Working-tree note: the sandbox workspace was restored without `node_modules` and
without the two local commits, so the tree was verified byte-identical to
`8179dee` (`git diff --cached --stat 8179dee` empty) before fast-forwarding the
branch to it. No content was lost or rewritten.

## 2. Local verification — measured on `93cf1ef`

| Check | Command | Result | UTC window |
|---|---|---|---|
| Full test suite | `npx vitest run` | **291 / 291 files, 4256 / 4256 tests, exit 0** | `17:37:27Z` → `17:48:18Z` |
| Typecheck | `npx tsc --noEmit` | **exit 0** | `17:37:33Z` → `17:38:29Z` |
| Lint | `npx eslint .` | **0 problems, exit 0** | `17:38:31Z` → `17:39:49Z` |
| Production build | `npx next build` | **exit 0**, `/admin/accounts`, `/ca/reports`, `/api/ca/reports/[report]` present | `17:39:51Z` → `17:41:39Z` |

The identical suite/lint/build also passed on the parent commit `8179dee`
(`17:22:14Z`–`17:33:06Z`, 291/4256); `93cf1ef` changes Markdown only.

`npm install` was required first because the restored sandbox had no
`node_modules`; it rewrites `package-lock.json` locally (peer-dependency
materialisation) and that rewrite is **not** committed.

Focused evidence sets (same commit, run in the suite above):

| File | Tests |
|---|---|
| `tests/ca-authorization-db.test.ts` | 38 |
| `tests/accounts-invitations-db.test.ts` | 28 |
| `tests/account-roles-and-permissions.test.ts` | 87 |
| `tests/account-migrations-rollback-db.test.ts` | 5 |
| `tests/migration-catalog-invariants.test.ts` | 14 |
| `tests/migration-rehearsal-0103-to-0117-db.test.ts` + `tests/migration-validation-0103-to-0109-db.test.ts` | 5 |

## 3. GitHub Actions for `93cf1ef`

| Check | Conclusion | Started | Finished | URL |
|---|---|---|---|---|
| **Web checks (typecheck, lint, tests, build)** — workflow “Web CI”, run **#217** | **success** | `2026-12-08T17:37:32Z` (run created `17:37:30Z`) | `2026-12-08T17:43:24Z` | https://github.com/mahakali108/Maharani-mart/actions/runs/48120520713 |
| Commit status `Vercel` | success | `17:37:58Z` | — | https://vercel.com/mahakali108s-projects/maharanitraders/Ktt9H93eiBXjA2GLNja4Z2bYfWHG |
| `Vercel Preview Comments` | success | `17:37:58Z` | `17:37:58Z` | — |
| `Supabase Preview` | **skipped** (no branching on this project) | `17:37:24Z` | `17:37:24Z` | dashboard branches page |

The previous HEAD `8179dee` passed the same job as run **#216**
(`10:14:11Z`–`10:19:32Z`, https://github.com/mahakali108/Maharani-mart/actions/runs/48037585696).

No Android workflow was triggered for this branch; nothing about Android is
claimed.

## 4. Preview vs production — explicitly different

| | Preview | Production |
|---|---|---|
| Deployment | `dpl_Ktt9H93eiBXjA2GLNja4Z2bYfWHG` | `dpl_Hd825JnELgPm3mq6F5oFEXcuraoz` |
| Commit | **`93cf1ef` (this PR HEAD)** | **`fff8096` (`main`)** |
| Environment | `preview` (target `null`), PR **#155** | `production`, `PROMOTED` |
| State | READY (`17:37:57.9Z`), build started `17:37:27.2Z` | READY (`09:11:03Z`), created `09:08:16Z` |
| URL | `maharanitraders-qlpxstkvr-mahakali108s-projects.vercel.app` (+ branch alias `maharanitraders-git-arena-b0a314f0-…`) | production domain |

The previous HEAD `8179dee` had its own preview `dpl_8z7pnLxFdbD4zZWcaCSNDJMHE8Ve`
(`10:14:08Z` created, `10:14:38Z` ready). Every preview tracks its commit; none
of them is production.

The latest preview **does** correspond to the current HEAD. Production is
**not** this branch and was not redeployed by this PR; the most recent
production deployment remains `fff8096` from PR #154.

## 5. Supabase — history, objects, reconciliation

Summary (full object-by-object table:
`docs/supabase/REMOTE_MIGRATION_STATUS_2026-12-08.md`):

* Ledger's last entry: **`0122_gaya_delivery_pins`**; **0123–0129 pending**.
* `user_role` has **6** labels → 0128 unapplied; `account_invites` absent and all
  7 `ca_*` RPCs absent → 0129 unapplied; `is_business_admin()` absent.
* 0123 (guard trigger) **absent**, 0124 (draft wording) **absent**, 0125
  (optional Coins body) **absent**.
* 0126 **not applied**, but its multi-seller `handle_new_user()` **is** the live
  signup trigger.
* 0127 **partially applied out-of-band**: trigger, partial unique index,
  `single_seller_status()` and all 12 RLS policies present; retailer-only
  `handle_new_user()` and the checkout guard **not** present.
* 138 public tables, all 138 with RLS, 520 policies; `auth.users`/
  `profiles` = 0 rows; `sellers`/`seller_offers`/`seller_account_invites` = 0 rows.

## 6. Business Admin and CA matrices

Full matrices: `docs/ACCOUNTS_PERMISSION_MATRICES.md`. Headline answers for the
six decisions:

| Decision | Business Admin |
|---|---|
| Product **draft** creation | **refused** (`products.create` not held; `products_write` = `is_admin_or_above()`) |
| Product **publishing** | **refused** (Super-Admin-only action + 0086 compliance gate) |
| **Stock** / inventory / GRN | **allowed** (`is_staff_or_above()`) |
| **Purchase cost** | **refused** (admin-only column guard) and not `SELECT`-able |
| **Retail price** | **refused** (admin-only column guard) |
| **HSN** / **GST rate** | **refused** (admin-only column guard) |

CA field matrix: five preparation reports, **no customer identity fields at
all** (no name, phone, email, address, GSTIN, or retailer id), no cost price, no
wallet/coins, and `preparation_only=true / filed=false / gstn_integrated=false`
on every payload.

## 7. Invitation and escalation negatives — database level

Proven locally by `tests/accounts-invitations-db.test.ts` (28) and
`tests/ca-authorization-db.test.ts` (38) against the real migrations: only a
Super Admin may invite; only the two invitation-only roles; one live invite per
address; 1–168 h expiry; single use; revocation requires a reason; expired,
revoked or consumed invitations create **nothing**; an unverified public signup
cannot claim or squat an invited address; a Business Admin/CA cannot invite
(`ACCOUNT_INVITE_FORBIDDEN`); no self role change (`ACCOUNT_SELF_CHANGE_REFUSED`);
granting `super_admin` by UPDATE is refused (`SUPER_ADMIN_GRANT_REFUSED`); a CA
cannot write any RLS table. **None of this is installed in production.**

## 8. Super Admin recovery

| Item | Status |
|---|---|
| `bootstrap_super_admin(uuid)` in production | present, **not executable by `authenticated`** (0) |
| `super_admin_bootstrap_allowlist` | present, **0 rows** → the bootstrap **cannot run yet** |
| Existing Super Admin | **none** (`profiles` is empty) |
| Verified recovery point (backup / PITR) | **NOT VERIFIED** — no backup API is available to this session; plan tier is not returned by the API |

Procedure (owner-run, SQL editor, one time): insert the single allowlist row with
the owner's real name/address → create/sign in the auth user → call
`bootstrap_super_admin(<uuid>)` → the function refuses if any Super Admin
already exists and records an append-only event.

## 9. Migration risks (blocking)

1. **0127's checkout section no-ops after 0126** — 0127 matches 0126's guard by
   exact text, but the comment differs by 1 character, so 0127 skips with a
   *notice*. Reproduced locally on a 0122 baseline.
2. **On this database 0126 also skips** — it looks for the `PACK-ONLY GUARD
   (0110)` comment block, which the live body does not contain.
3. Net effect of a naive push: `handle_new_user()` is correctly moved to the
   retailer-only branch, but `create_order_atomic_v2` keeps multi-seller
   capability with no guard, and the "pack-only by definition" invariant is not
   verifiable from the bodies.
4. **0126 temporarily re-opens multi-seller policy state** inside the window;
   the sequence must not stop between 0126 and 0127.
5. **No verified recovery point** before an irreversible migration.
6. Mandatory ordering: 0123 → 0124 → 0125 → 0126 → 0127 → 0128 → 0129.

These are reported, not fixed: repairing a merged migration belongs in its own
reviewed change with the same rehearsal, not in an evidence-only continuation.

## 10. Remaining owner / CA decisions — unchanged and still blocking

1. Verified **GSTIN**, registered address and invoice series for AJAY GENERAL.
2. CA-confirmed **HSN / category GST rates** (a recorded rate is not a determination).
3. Written **Section 52 TCS** determination (applicability, rate, effective date,
   filing responsibility) — PENDING.
4. **Place-of-supply split** rules (CGST/SGST vs IGST).
5. May the Business Admin change **retail prices**? Currently refused.
6. Which **customer fields** may the CA see? Currently aggregate only.
7. **Recovery point** confirmation before any migration window.
8. Decision on **repairing 0126/0127** checkout-guard matching before the window.
9. Real, verified **email addresses** for Ajay Kumar and for the CA — none is
   invented anywhere in this change.

## 11. Are invitations safe to enable?

**No — and they are not enabled.** The mechanism is safe by construction, but it
does not exist in production. Enabling requires, in order: a verified recovery
point; the 0123→0129 window applied as one sequence (with risk 1–4 addressed);
the first Super Admin bootstrapped through the allowlist; then owner-supplied
verified addresses for the two invitations. No account, invitation or credential
exists today.
