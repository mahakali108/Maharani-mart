# Accounts & Access — production error root cause (2026-12-11)

Production error, verbatim, from `https://maharanitraders.vercel.app/admin/accounts`:

> Account overview unavailable: Could not find the function
> public.super_admin_account_overview without parameters in the schema cache

Project: **Maharani-mart**, ref **`fhrmsrumsraprvutrpeo`** (PostgreSQL 17.11,
`ap-south-1`). All production inspection was **read-only**: `list_migrations`
plus `SELECT`-only queries through the Supabase connector's `execute_query`.
No DDL, DML, migration, grant, policy, configuration or schema-cache change
was made against production. Production remains **unchanged**.

---

## 1. Investigation — what was checked, and what came back

| Check | Query / method | Result |
|---|---|---|
| Migration ledger | `list_migrations` on `fhrmsrumsraprvutrpeo` | Last recorded version: **`0122_gaya_delivery_pins`** (`20261205083119`). **No `0123`–`0130` entries exist.** |
| Function existence | `select … from pg_proc p join pg_namespace n … where p.proname in ('super_admin_account_overview','create_account_invite','revoke_account_invite','current_user_role')` | Only `public.current_user_role()` exists. **`super_admin_account_overview` is absent from `pg_proc`** — it was never created. |
| Frontend call shape | `app/admin/accounts/page.tsx` | `supabase.rpc('super_admin_account_overview')` — **zero arguments**. |
| Intended definition | `supabase/migrations/0129_account_invitations_and_ca_reporting.sql` | `create or replace function public.super_admin_account_overview()` — **zero arguments**, `returns table (user_id, email, role, is_active, created_at, last_sign_in_at)`, `security definer`, `set search_path = public, pg_temp`, EXECUTE granted to `authenticated` only. |
| Prior object reconciliation | `docs/supabase/REMOTE_MIGRATION_STATUS_2026-12-08.md` | 0128 and 0129 recorded **ABSENT** on 2026-12-08; confirmed still absent today. |

## 2. Root cause

**Migration 0129 was never applied to the production database.** PostgREST
therefore cannot resolve `rpc('super_admin_account_overview')`, and returns
PGRST202 ("Could not find the function … without parameters in the schema
cache").

Ruled out by evidence, explicitly:

* **Not a signature mismatch** — the page calls the function with no
  parameters, which is exactly the signature 0129 defines (and the only one;
  there is no overloaded variant to miss).
* **Not the wrong schema** — both the call and the definition target `public`.
* **Not missing EXECUTE grants** — a grant cannot exist for a function that
  does not exist; `pg_proc` has no row at all.
* **Not a stale PostgREST schema cache** — reloading the cache only makes
  PostgREST re-read the catalog; the catalog has no such function. A
  `notify pgrst, 'reload schema'` would change nothing today. (After 0129 is
  applied, a cache reload may still be needed — see §4.)
* **Not a duplicate/parallel function** — exactly one definition exists in the
  migration set (pinned by `tests/accounts-overview-contract.test.ts`).

The page made the incident visible in the worst way: it printed the raw
PostgREST message, rendered a failed invitations read as "No invitations yet.",
and displayed `0 · 0` counts regardless of failure. Those are UI defects, fixed
in this change (§3); they were not the cause of the database error.

## 3. What this change fixes (repository only — no production writes)

* `lib/accounts/overview.ts` — pure classification of a failed read into
  **not deployed** / **permission denied** / **database error**, each with a
  human title, guidance and a stable diagnostic reference (`PGRST202 ·
  public.super_admin_account_overview · migration 0129`, `42501 · …`, or
  `OVW-<hash> · …`). The raw database message never reaches the UI; it is
  logged server-side only.
* `app/admin/accounts/page.tsx` — four honest states: success with rows
  (real counts), genuine empty state (the only place `0` is shown), classified
  failure panels with a **Try again** retry, and no fake empty invitations
  list. Counts render only after a successful overview read.
* `app/admin/accounts/loading.tsx` — streaming loading indicator.
* `components/admin/retry-button.tsx` — `router.refresh()` retry.
* Tests: `tests/accounts-overview-contract.test.ts` (contract, classification,
  no-leak), `tests/accounts-page-states.test.tsx` (rendered states + real
  guard denying unauthenticated / admin / Business Admin / CA **before any data
  fetch**), and extended negative cases in
  `tests/accounts-invitations-db.test.ts` (anon cannot invoke the RPC; exact
  zero-parameter signature; EXECUTE granted to `authenticated` only).

**No migration was added. No function was created. No duplicate exists.**

## 4. Owner action required (NOT executed here — separate authorisation needed)

The Accounts & Access page will keep reporting "not deployed" on production
until the pending migration window runs. To fix production, the database owner
must (in one uninterrupted session, writes quiesced, recovery point taken per
`docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md`):

1. Apply **0123 → 0130 in order** (0129 is the migration that creates this
   function; 0128 must precede it for the role enum labels).
2. Verify: `select to_regprocedure('public.super_admin_account_overview()');`
   — must return the signature, not `null`.
3. If PostgREST still returns PGRST202 after the apply, reload its schema
   cache as owner: `notify pgrst, 'reload schema';` (this step is only
   meaningful **after** the function exists).
4. Retry `/admin/accounts` as the Super Admin.

Until then the page degrades honestly: "Account overview is not deployed in
this database … migration 0129" with the diagnostic reference — not a raw
database error, not fake zeros.

## 5. Validation recorded for this change

* Full Vitest suite: **297 files / 4365 tests passed**
* `tsc --noEmit`: 0 errors · `eslint .`: 0 problems · `next build`: success
* PostgreSQL 17 isolated rehearsal (`scripts/pr155-pg17-rehearsal.mjs`,
  PGlite 0.3.x = PostgreSQL 17.5): **21/21 passed**, including the 0129
  surface check (`invites=true`, both role labels present)
* PWA checks: 5 files / 47 tests passed
* Android CI: not triggered — no shared API/auth/Android code changed
