# PR #155 — PostgreSQL 17 Migration Rehearsal

The repository's Vitest harness runs **PGlite 0.2.17**, which is built from the **PostgreSQL 16**
lineage. Production (`fhrmsrumsraprvutrpeo`) is **PostgreSQL 17.11**. Every previous statement in this PR
that called the migration rehearsal "PG16" was correct, and it was a real gap.

This document closes it: the migrations were replayed on **PostgreSQL 17.5** (PGlite 0.3.14), in-process,
isolated, with no network access and no production contact.

| Field | Value |
| --- | --- |
| Engine | `PostgreSQL 17.5 (PGlite 0.3.14)`, wasm32 |
| Production engine | `PostgreSQL 17.11.0.003`, `ap-south-1` |
| Runner | `scripts/pr155-pg17-rehearsal.mjs` (in this repository) |
| Result | **21 / 21 checks passed** — re-run in round 3 (2026-12-11) with an identical fingerprint, so the schema the scripts would dump is still the schema the migrations produce |
| Production contact | none — the script only creates in-memory databases |

## 1. How to reproduce

```bash
# The alias keeps the repository's own dependency (0.2.x) untouched:
npm i --no-save pglite17@npm:@electric-sql/pglite@0.3.14
node scripts/pr155-pg17-rehearsal.mjs --json /tmp/pg17-rehearsal.json
```

`pglite17` is deliberately **not** in `package.json`: the repository already depends on
`@electric-sql/pglite@0.2.x` for the Vitest harness, and installing a second copy under the same name
would silently change that harness underneath 292 test files. `--no-save` leaves `package.json` and
`package-lock.json` byte-identical. The script is therefore a documented, opt-in rehearsal rather than a
CI gate; wiring it into CI would mean adding a second database engine to the pipeline, which is an owner
decision, not something this PR should do unilaterally.

## 2. Results

| # | Check | Result | Observed |
| --- | --- | --- | --- |
| A | Engine is PostgreSQL 17 | **PASS** | `PostgreSQL 17.5 (PGlite 0.3.14) on wasm32` |
| B | Clean install replays every migration | **PASS** | 126 / 126 files (0130 added) |
| B | 0128/0129 surface present after the chain | **PASS** | roles `…,business_admin,chartered_accountant`; `account_invites` present; 6 CA report functions; 129 `ca_readonly%` policies; `is_staff_or_above` mentions `business_admin` |
| C | `create_order_atomic` refuses seller lines | **PASS** | `SELLER_OFFERS_RETIRED` present, `SELLER_LINE_REQUIRES_SPLIT_WRITER` absent |
| C | v1 body intact (no truncation from the guard swap) | **PASS** | 27 931 chars on PG17; `pack_category_price_per_piece` still present |
| C | v2 guarded or not API-reachable | **PASS** | guarded = true; `authenticated` EXECUTE = false; `anon` EXECUTE = false |
| D | v1 refuses a real multi-seller call | **PASS** | `SELLER_OFFERS_RETIRED: the marketplace was discontinued; …` |
| D | v2 refuses a real multi-seller call | **PASS** | `SELLER_OFFERS_RETIRED: …` |
| E | 0126 re-opens routing, 0127 closes it | **PASS** | mid = routing, final = pack-only |
| E | Second 0127 run is a byte-identical no-op | **PASS** | definitions equal |
| E | Body still intact after the re-run | **PASS** | 29 492 chars |
| J | No seller-offer writer reachable by `authenticated` | **PASS** | only `guard_seller_offers_admin_columns, seller_is_trade_eligible` |
| F | 0126 fails loudly when the checkout RPC is absent | **PASS** | `MIGRATION ORDER VIOLATION: 0126 requires create_order_atomic (0056).` |
| F | 0127 fails loudly when the checkout RPC is absent | **PASS** | `MIGRATION ORDER VIOLATION: 0127 requires public.create_order_atomic (0056).` |
| F | 0126 refuses a guard-less body (no silent skip) | **PASS** | `0126 FAILED: create_order_atomic carries no recognisable seller-line guard …` |
| G | Production-shaped partial state converges to pack-only | **PASS** | 0125 baseline + comment-stripped guard → 0126 routing → 0127 pack-only, 27 088 chars |
| H | 0129 rollback removes the invitation surface only | **PASS** | `account_invites` gone; `orders`, `profiles` intact; v1 still guarded |
| I | Two independent builds give an identical schema fingerprint | **PASS** | `0f2b7220a90a93ab579697bd3b46e2f7` both times (round 1: `5199debe3ecd3be851ed11f45e6b3573`) |
| K | 0130 draft surface installed and closed to anon | **PASS** | table + RLS + 4 policies + guard trigger; `guard_invoker_rights=true`; submit asserts `is_business_admin()`, approve/reject assert `is_super_admin()`; publish writes `is_active=false`; `anon` has no SELECT and no EXECUTE; both RLS helpers exist; **no draft policy calls a function that 0104/0128's rollback drops** |
| K | 0130 rollback removes the draft workflow only | **PASS** | `product_drafts` and `approve_product_draft` gone; `products`, `product_packs`, `is_business_admin()` intact |
| K | 0130 re-applies cleanly after its own rollback | **PASS** | table + 4 policies restored |

### Notes that matter

* **K is the round-2 addition.** It asserts the D-07 surface *on PostgreSQL 17 itself*, including the two
  properties that a source-text assertion would miss: the guard trigger must run with **invoker** rights
  (a `SECURITY DEFINER` guard sees `current_user = postgres`, decides the caller is not an API role, and
  silently turns itself off), and the draft policies must not call `is_super_admin()` /
  `is_business_admin()` directly (a policy records a hard dependency, which is how a later migration makes
  an *earlier* rollback unrunnable). Both were real bugs in the first draft of 0130 and are now pinned.

* **F is stronger than the script expected.** Both migrations already carry a *preflight* that fails with
  `MIGRATION ORDER VIOLATION` before reaching the checkout section, so a missing prerequisite never
  reaches the silent-skip path at all. The in-section `0126 FAILED` / `0127 CHECKOUT GUARD FAILED` raise
  is the second line of defence and is proven separately (guard-less body case).
* **G is the production case.** The live body carries 0110's guard **without** its comment block, and
  0127's seller half is already applied out-of-band. The rehearsal reproduces exactly that shape and shows
  the pair converges to the guarded state instead of no-opping.
* **I is a schema-rebuild rehearsal, not a data restore.** Two independent builds from the files produce
  the same schema fingerprint, which proves the migration files can rebuild the schema. It says nothing
  about restoring rows — see `docs/PR155_SUPER_ADMIN_RECOVERY.md`.

## 3. What this rehearsal still does not prove

1. **Not 17.11.** PGlite 0.3.x ships 17.5. Same major version, different patch level from production.
2. **Not concurrency.** PGlite is single-connection; no two transactions can interleave.
3. **No `pg_dump` / `pg_restore`.** Neither exists in WASM, so no data-backup rehearsal is possible here.
4. **Extensions stripped.** `pg_net` and `pg_cron` are removed, exactly as the Vitest harness does; they
   are Supabase-hosted and irrelevant to 0123–0130.
5. **Not production.** No production object was read by the script, none was written, and a passing
   rehearsal is not authorisation to apply anything.

## 4. Consequence for the earlier documents

`docs/PR155_TEST_EVIDENCE.md` and `docs/PR155_FINAL_SECURITY_AUDIT.md` state that the migration rehearsal
is PG16. That statement is now out of date and both are amended: the **Vitest suite** still runs on the
PG16-lineage PGlite, and the **migration chain itself has now additionally been replayed on PG17.5**.
Both facts are true at once and neither is hidden.
