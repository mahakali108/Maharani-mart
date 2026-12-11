# PR #155 — Test & Verification Evidence

**Rule this document follows:** every number below was produced in *this* session on the HEAD named,
and nothing is copied forward from an earlier run. Where a gate was not run, it says so.

> **Round 3 (D-08 / D-09 / D-10).** Round 3 added the D-08 backup/restore scripts (bash **and** PowerShell,
> fail-closed), the D-10 verification checklist and 10 new tests; **no application code changed**, so the
> whole suite was re-run rather than assumed. Round-3 numbers are in §1 below; round 2 is kept in §1b and
> round 1 in §5 (CI history) and `docs/PR155_PG17_REHEARSAL.md`.
>
> **The single most important line in this document:** no backup has been taken, no restore has been
> verified, no migration window exists and no account or invitation exists. Everything below measures the
> code on this branch, not the production project.

| Field | Value |
| --- | --- |
| Branch | `arena/b0a314f0-maharani-mart` |
| Code HEAD under test | `326ccb2` (`feat(products): Business Admin product drafts, owner-only publishing (0130, D-07)`) |
| Parent chain | `5edd8fe` → `b07c9e2` → `133c01c` → `e9ad597` → `85a99b0` → `47a5ba0` → `92046d7` → `ffecae9` (docs on top of `93cf1ef`) |
| Base | `fff8096e72139963bf02f5e379254ae3d56f2d74` (`main`) |
| Environment | Node 22, Vitest 2.1.9, PGlite (PostgreSQL compiled to WASM), Next.js App Router |
| Date (UTC) | 2026-12-10 (workspace clock; GitHub Actions timestamps run one day ahead — see §9 of `docs/PR155_FINAL_HANDOVER.md`) |

---

## 1. Gate results — round 3

| Gate | Command | Result | Log |
| --- | --- | --- | --- |
| Full test suite | `npx vitest run` | **295 / 295 files, 4334 / 4334 tests, exit 0** (706.5 s) | `/tmp/full-d09.log` |
| Type check | `npx tsc --noEmit` | **exit 0** | `/tmp/tsc-d09.log` |
| Lint | `npx eslint .` | **0 errors, 0 warnings** | `/tmp/lint-d09.log` |
| Production build | `rm -rf .next && npx next build` | **exit 0 — "Compiled successfully in 49s"**; `/admin/products/drafts` present | `/tmp/build-d09.log` |
| PostgreSQL 17 rehearsal | `node scripts/pr155-pg17-rehearsal.mjs` | **21 / 21** (PostgreSQL 17.5, 126 files, fingerprint `0f2b7220a90a93ab579697bd3b46e2f7` — unchanged) | `/tmp/pg17-d09.log` |
| PWA (served build, placeholder env) | `curl /manifest.webmanifest`, `/sw.js`, `/icons/*` | manifest **200 `application/manifest+json`** (958 B, `id:/`, `start_url:/`, `scope:/`, `standalone`, `#7900B8`/`#FFF0F8`, 4 icons, 2 shortcuts); `sw.js` **200** / 6 649 B; both icons **200** (110 303 B / 424 848 B) | this table |
| Unauth guards on the served build | `curl /admin/products/drafts`, `/ca/reports` | **307** redirect to sign-in — no page content leaks without a session | this table |
| New tests this round | `npx vitest run tests/pr155-backup-restore-scripts.test.ts` | **10 / 10 pass** | `/tmp/full-d09.log` |

The delta from round 2 is exactly `+1 file / +10 tests` and it is the new D-08/D-10 test file; no
existing test changed behaviour.

### §1b — round 2 numbers (kept for the record)

| Gate | Command | Result | Log |
| --- | --- | --- | --- |
| Full test suite | `npx vitest run` | **294 / 294 files, 4324 / 4324 tests, exit 0** (648.8 s) | `/tmp/full-d07d.log` |
| Type check | `npx tsc --noEmit` | **exit 0** | `/tmp/tsc-d07.log` |
| Lint | `npx eslint .` | **0 errors, 0 warnings** | `/tmp/lint-d07.log` |
| Production build | `rm -rf .next && npx next build` | **exit 0 — "Compiled successfully in 24.5s"** | `/tmp/build-d07b.log` |
| PostgreSQL 17 rehearsal | `node scripts/pr155-pg17-rehearsal.mjs` | **21 / 21** (PostgreSQL 17.5, fingerprint `0f2b7220a90a93ab579697bd3b46e2f7`) | `docs/PR155_PG17_REHEARSAL.md` |

## 2. What the suite is actually made of

* 294 Vitest files; **80** of them build a real migrated PostgreSQL in WASM (PGlite) by
  replaying every file in `supabase/migrations`, then execute RLS policies, triggers and
  `SECURITY DEFINER` functions instead of asserting on source text. Two of the new ones are this round's
  D-07 suites: `tests/product-drafts-db.test.ts` (35 tests) and `tests/product-draft-actions.test.ts`
  (25 tests).
* The rest are unit/contract tests over Server Actions, API handlers, permissions, i18n, design tokens,
  and route guards.

## 3. The migration repair, proven end to end

`tests/pr155-migration-repair-db.test.ts` — **8 tests**, all passing on this HEAD:

| Case | What it proves |
| --- | --- |
| Production-shaped body (0110 guard, comment marker stripped) → 0126 | The repair no longer depends on the comment that production's body lacks; v1 ends with the routing rule and the body is intact (> 20 KB, still contains 0082 category pricing) |
| …→ 0127 | The pack-only rule is re-installed; `create_order_atomic_v2` is guarded **or** not API-reachable |
| Real RPC call carrying `seller_offer_id` | v1 raises `SELLER_OFFERS_RETIRED`; v2 raises it too (in the full-chain database) |
| Re-running the pair | 0126 re-opens routing, 0127 closes it, a second 0127 is a byte-identical no-op |
| Guard-less body → 0126 | Raises `0126 FAILED: … no recognisable seller-line guard` (no silent skip) |
| Guard-less body → 0127 | Raises `0127 CHECKOUT GUARD FAILED` |
| Full 0123→0129 chain | Checkout is single-seller by construction; v1 refuses seller lines |
| Application source | Exactly one `rpc('create_order_atomic'…)` writer; no v2 call site |

**Why the body-length assertion exists:** the first version of this repair used a `.*?end if;` regex that
ran past the guard and truncated the 26 KB checkout function to 4 KB. The guard was still present and the
seller-line error still fired, so naive assertions passed. `tests/rollback-0081-dependency.test.ts`
(17 tests) caught it — it asserts that a rolled-back 0082 is still detectable *because* both checkout
bodies still contain category-pricing logic. That suite is green again, and the repair suite now asserts
the body survives.

## 4. Behaviour change recorded in an existing test

`tests/mobile-checkout-atomic-db.test.ts` asserted that a seller line is refused with
`SELLER_LINE_REQUIRES_SPLIT_WRITER` (0126's routing rule). That message was only the *end state* while
0127's rewrite silently no-opped. With the repair, the final rule is 0127's pack-only guard, so the
expectation is now `SELLER_OFFERS_RETIRED`. The refusal is still asserted; only the rule that refuses
changed. No test was deleted or weakened.

## 5. Continuous integration

| Item | Value |
| --- | --- |
| Workflow | `Web CI` |
| Runs on the earlier head `ffecae9` | #218 — success (2026-12-08 17:49:12Z → 17:57:06Z) |
| Runs on `133c01c` | **#220 — success** (2026-12-09T17:06:47Z → 17:13:19Z) |
| Run on `5edd8fe` | **#221 — success** (2026-12-09T17:45:01Z → 17:51:38Z) |
| **Run on `538a65f`** | **Web CI #48588878332 — SUCCESS** (2026-12-10T16:08Z → 16:15Z, job 6m58s); Vercel preview check `pass` |
| **Run on `632851d` (round 3)** | **Web CI #48810802626 — SUCCESS** (2026-12-11T15:12:06Z → 15:17:11Z, job 5m05s) |
| **Android on `632851d` (round 3, manual dispatch)** | **run 48810809707 — SUCCESS** (15:12:08Z → 15:19:15Z): Android job + the workflow's Web job; debug APK 15,956,026 B, `android-reports` 439,695 B, `android-visual-evidence` 7,325,605 B, `android-build-diagnostics` 2,450 B; production probe `skipped` by design |
| **Android CI (`android-apk.yml`, manual dispatch, this round)** | **run 48588911109 — SUCCESS** on `538a65f` (2026-12-10T16:08:18Z → 16:16:11Z): Android unit tests + lint + debug APK **and** the workflow's own Web typecheck/lint/tests/build job. Artefacts: `maharani-traders-debug-apk` 15,956,024 B, `android-visual-evidence` 7,325,605 B, `android-reports` 439,786 B, `android-build-diagnostics` 2,461 B. Production probe job `skipped` by design. |
| Android CI (previous round) | **#412 — SUCCESS** on `133c01c` (2026-12-09T17:23:40Z → 17:33:19Z): Android unit tests + lint + debug APK (9m35s) **and** the workflow's own Web typecheck/lint/tests/build job (7m51s). Artefacts: `maharani-traders-debug-apk` 15,956,024 B, `android-visual-evidence`, `android-reports`, `android-build-diagnostics`. Auto-triggers remain disabled by design; this was an explicit dispatch. |
| Migration rehearsal on PostgreSQL 17 | `scripts/pr155-pg17-rehearsal.mjs` — **18/18 checks** (see `docs/PR155_PG17_REHEARSAL.md`) |
| `Supabase Preview` job | skipped (branching is not enabled on the project) |

## 6. What these gates do **not** prove

1. **The Vitest suite is not PostgreSQL 17.** PGlite 0.2.x is the WASM build on the PG16 lineage.
   **However, the migration chain itself has since been replayed on PostgreSQL 17.5** (PGlite 0.3.14) —
   18/18 checks, see `docs/PR155_PG17_REHEARSAL.md`. The suite still runs on PG16 for everything else, and
   production is 17.11, so even the PG17 rehearsal is one patch level behind production.
2. **Not concurrency.** PGlite is single-connection. Idempotency keys, in-transaction stock movement and
   revalidation are proven structurally; a race at load is not.
3. **Not production behaviour.** Nothing was applied to production, so no test observed the production
   database. The production facts quoted elsewhere in these documents are *read-only observations of the
   database as it is today*, not results of this build.
4. **Not a penetration test.** No fuzzing, no external review, no PostgREST-level probing.
5. **Not a browser/device test.** No real Android device, no Lighthouse run, no iOS Safari run.
6. **Not a data test.** Production has 0 rows, so nothing here exercises a catalogue, an order history or
   a reporting period with real volume.

## 7. Reproducing this evidence

```bash
git fetch origin arena/b0a314f0-maharani-mart
git checkout 85a99b0146283ed7eca18b650214dff672968052
npm install                    # package-lock.json is restored afterwards
npx vitest run                 # full suite
npx tsc --noEmit
npx eslint .
rm -rf .next && npx next build
npx vitest run tests/pr155-migration-repair-db.test.ts tests/rollback-0081-dependency.test.ts
```
