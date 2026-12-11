# PR #155 — D-08 (backup & restore) and D-09 (migration window)

**Status: PREPARED, NOT EXECUTED.** No backup has been taken, no restore has been
performed, no migration window has been selected and production is untouched
(PG 17.11, `fhrmsrumsraprvutrpeo`, ledger max `20261205083119`, 118 ledger rows,
138 tables — read-only checks, re-verified 2026-12-09).

This document exists so the owner can see exactly what is and is not ready.

---

## 1. What is absolutely true about backups on the Supabase Free plan

These were checked against Supabase's own documentation, not assumed:

| Question | Answer | Source |
| --- | --- | --- |
| Are automated daily backups included? | **No.** Daily backups are Pro/Team/Enterprise (7/14/30 days). | supabase.com/docs/guides/platform/backups |
| Can I download a backup? | **No.** "Database backups are not available for download for Free Plan projects." | Production Checklist |
| Is PITR available? | **No** — paid add-on (≈$100/$200/$400 per month for 7/14/28 days). | backups guide |
| Can I export manually? | **Yes**, with the Supabase CLI or `pg_dump`, run by the owner. | kb/faqs/platform/free-plan-backups |
| Does a database dump include Storage files? | **No.** Object bytes are excluded; only metadata rows come back. | backups guide |
| Does a dump include project secrets / env vars? | **No.** Never exportable through a database dump. | platform docs |
| Can a Free project be paused? | **Yes**, after ~7 days of inactivity. | Production Checklist |

Consequence, stated plainly: **there is no recoverable copy of this production
database today.** The only recovery artefact that can exist is one the owner
creates by hand and stores off-platform.

---

## 2. D-08 — the only recovery artefact, and the exact procedure

Because there is no platform backup, the only recovery point that can exist is one
the owner creates. This PR now ships that procedure as **four scripts**, so the
owner does not hand-assemble commands at 2 a.m. under pressure, and so the result
is verified rather than assumed:

| Script | Platform | What it does |
| --- | --- | --- |
| `scripts/pr155-backup.sh` | Linux / macOS | dump → verify → manifest → baseline |
| `scripts/pr155-backup.ps1` | Windows PowerShell 5.1 / 7+ | the same, natively |
| `scripts/pr155-restore-rehearsal.sh` | Linux / macOS | restore verification against the captured baseline |
| `scripts/pr155-restore-rehearsal.ps1` | Windows | the same, natively |

Both backup scripts fail closed with three distinct exit codes — `0` pass, `1`
verification failed, `2` could not run — and neither can report success without
having produced a readable archive, a stable SHA-256 and a complete baseline.

### Why it cannot be run from here

This sandbox has **no `pg_dump`, no `pg_restore`, no `psql`, no Supabase CLI and
no production credentials**, and it must never be given the production database
URL. `scripts/pr155-backup.sh` run in this repository therefore exits **2** with
`pg_dump not found … No backup was taken.` — the honest outcome, proven by
`tests/pr155-backup-restore-scripts.test.ts`. Everything that *can* be built and
tested without the credential has been.

### Owner procedure — Linux / macOS

```bash
# 0. PostgreSQL 17 client tools on PATH (brew install postgresql@17 / apt postgresql-client-17)
pg_dump --version        # must print 17.x — the script refuses anything else

# 1. Put the connection string in the environment only. It is never echoed,
#    never written to disk, never passed as an argument.
export PROD_DB_URL='postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres'

# 2. Take the backup. Default destination ~/maha-bazar-backups/<UTC timestamp>/
#    — the script refuses any path inside the repository.
./scripts/pr155-backup.sh

# 3. Re-verify the archive offline (no database required).
./scripts/pr155-backup.sh --verify-only ~/maha-bazar-backups/20261211T021500Z

# 4. Encrypt before it leaves the machine (the archive contains personal data,
#    roles.sql contains SCRAM verifiers):
age -p -o maha-bazar.dump.age ~/maha-bazar-backups/20261211T021500Z/*.dump
gpg -c ~/maha-bazar-backups/20261211T021500Z/roles.sql
```

### Owner procedure — Windows PowerShell

```powershell
# 0. PostgreSQL 17 client tools on PATH (EDB installer, or winget install PostgreSQL.PostgreSQL.17)
pg_dump --version        # must print 17.x

# 1. Connection string in the environment only.
$env:PROD_DB_URL = 'postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres'

# 2. Take the backup. Default destination %USERPROFILE%\maha-bazar-backups\<UTC timestamp>\
.\scripts\pr155-backup.ps1

# 3. Re-verify offline.
.\scripts\pr155-backup.ps1 -VerifyOnly "$env:USERPROFILE\maha-bazar-backups\20261211T021500Z"

# 4. Encrypt: 7-Zip with AES-256, or gpg4win.
```

### What the owner hands back to this PR

Numbers, never data:

| Field | Where it comes from |
| --- | --- |
| Backup timestamp (UTC) | `manifest.json → created_at_utc` |
| Archive file name and **byte size** | `manifest.json → archive`, `bytes` |
| **SHA-256** | `manifest.json → sha256` (and `--verify-only` re-check) |
| Server version | `manifest.json → server_version` (must be 17.x) |
| Restore result | `restore-report.json → result` from step 3 below |

### Restore into an isolated PostgreSQL 17 — and verify it

```bash
initdb -D /var/lib/pg17-rehearsal            # PostgreSQL 17, empty cluster
pg_ctl -D /var/lib/pg17-rehearsal start
createdb -p 5433 maha_bazar_restore

psql -p 5433 -d postgres           -f roles.sql   # roles first, they own the objects
pg_restore -p 5433 -d maha_bazar_restore --no-owner --no-privileges maha-bazar-*.dump
```

Then prove it — a restore that is not verified is not a restore:

```bash
DATABASE_URL='postgresql://postgres@localhost:5433/maha_bazar_restore' \
BASELINE_FILE=~/maha-bazar-backups/20261211T021500Z/restore-baseline.env \
ARCHIVE=~/maha-bazar-backups/20261211T021500Z/maha-bazar-*.dump \
REPORT=~/maha-bazar-backups/20261211T021500Z/restore-report.json \
./scripts/pr155-restore-rehearsal.sh
```

Windows:

```powershell
$env:DATABASE_URL  = 'postgresql://postgres@localhost:5433/maha_bazar_restore'
$env:BASELINE_FILE = "$env:USERPROFILE\maha-bazar-backups\20261211T021500Z\restore-baseline.env"
$env:REPORT        = "$env:USERPROFILE\maha-bazar-backups\20261211T021500Z\restore-report.json"
.\scripts\pr155-restore-rehearsal.ps1
```

The verifier refuses to run against the hosted project (it pattern-matches the
project ref and `supabase.co|com`), refuses to run without a baseline, and treats
a **missing** baseline key as a failure rather than as "assumed correct". It
checks: server major version, archive SHA-256 against the sidecar, public table
count, policy count, CA read-only policy count, tables with RLS, public FK
constraints, `auth.users`, `profiles`, `sellers`, `orders`, `products`, the
migration ledger maximum, the three functions and two tables the chain must have
produced, that `anon` **cannot** execute `approve_product_draft`, and that every
public FK is validated after restore.

### What the procedure deliberately does not cover

* **Storage object bytes.** Product images, compliance evidence PDFs and app
  releases live in Supabase Storage buckets and are *not* in a database dump. A
  database restore on a new project leaves rows pointing at objects that do not
  exist. Storage must be copied separately (`supabase storage cp -r ss:///bucket`).
* **Secrets and environment variables.** `SUPABASE_SERVICE_ROLE_KEY`, the JWT
  secret, mail provider keys, VAPID keys and every Vercel env var must be
  re-created by hand from the owner's records.
* **Extensions and platform objects.** `pg_net`, `pg_cron`, `pgsodium`,
  `auth.*`, `storage.*` and the `supabase_*` schemas come from the platform; a
  plain PostgreSQL 17 restore is a schema-and-data rehearsal, not a project clone.
* **Auth passwords and OTP state.** GoTrue tables restore, but sessions and
  provider configuration are project-level settings.

### Honest rehearsal status

| Item | Status |
| --- | --- |
| Full migration chain (0001 → 0130) replayed on PostgreSQL 17 | **DONE** — `scripts/pr155-pg17-rehearsal.mjs`, 21 checks, PGlite 0.3.14 = PG 17 |
| 0130 re-apply / rollback / idempotency on PG 17 | **DONE** — phase K |
| Backup script (`pr155-backup.sh` / `.ps1`), fail-closed, both OSes | **BUILT + TESTED** — exit 2 without tools, `--verify-only` PASS/FAIL proven, manifest + baseline generated |
| Restore verifier (`pr155-restore-rehearsal.sh` / `.ps1`), fail-closed | **BUILT + TESTED** — 17 checks, refuses hosted project, missing baseline = failure |
| `pg_dump` of production | **NOT DONE** — no credentials, no binaries here. Owner action required. |
| Restore of that dump into an isolated PostgreSQL 17 | **NOT DONE** — depends on the dump |
| Row-count / policy-count verification against production | **NOT DONE** — the baseline is captured automatically once the dump runs |

Therefore: **production backup and recovery readiness is NOT established**, and
no document in this repository may claim otherwise until the owner produces a
dump and a verified restore.

---

## 3. D-09 — migration window plan (no window selected)

Scope: apply `0123` → `0130` to production, exactly once, in order.

### Preflight (must all pass immediately before the window)

1. `select max(version) from supabase_migrations.schema_migrations;` = `20261205083119`
   (no drift since this plan was written).
2. Commit of this PR's head recorded in the ticket; Vercel production deploy is
   the *previous* known-good build (migrations must not go out with a code deploy
   that has not passed CI).
3. A verified dump exists per §2 (a migration window without a recovery artefact
   is a stop condition).
4. `auth.users` = 0, `profiles` = 0, `sellers` = 0 — the re-verified reading. Any
   non-zero count means the platform has users and the window needs a comms plan
   and a longer lock estimate.
5. `select count(*) from pg_tables where schemaname='public';` = 138,
   policies = 520 (drift check).
6. Nobody is running `supabase db push` by hand; CI does not deploy migrations.

### Sequence and estimated downtime

| Step | Command / action | Expected duration |
| --- | --- | --- |
| 1 | Take the dump of §2 and verify the SHA-256 | 5–15 min (before the window) |
| 2 | Announce start; freeze admin writes (maintenance banner) | 1 min |
| 3 | `supabase db push --include-all` (0123 → 0130) | **2–6 min** DDL; `alter type ... add value` and new columns take brief `ACCESS EXCLUSIVE` locks |
| 4 | Post-checks below | 2–3 min |
| 5 | Unfreeze, announce done | 1 min |

**Estimated user-visible downtime: 6–12 minutes**, dominated by steps 2 and 4, not
by the DDL itself. Worst case (a lock queue behind a long query) 20 minutes — the
stop condition at 5 minutes of a blocked lock applies.

### Stop conditions (abort and roll back immediately)

* Any migration raises an error → stop; do not "fix forward" in production.
* `MIGRATION ORDER VIOLATION` from 0130 → 0123–0129 did not apply; stop.
* A lock wait exceeds 5 minutes, or `pg_stat_activity` shows the push blocking
  live queries.
* Post-check mismatch on table/policy counts, or `is_super_admin()` / 
  `is_business_admin()` missing.
* Anything unexpected about `auth.users` or `profiles` row counts.

### Post-migration checks

```sql
select enum_range(null::public.user_role);        -- must include business_admin, chartered_accountant
select to_regclass('public.account_invites');      -- not null
select count(*) from public.account_invites;      -- 0 (no invitations were sent)
select to_regprocedure('public.is_business_admin()');
select to_regprocedure('public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)');
select count(*) from pg_policies where policyname like '%ca_readonly%';   -- 129
select has_function_privilege('anon', 'public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)', 'execute');  -- false
select count(*) from public.profiles;              -- still 0
```

### Rollback

`supabase/rollbacks/0129_*.down.sql` and `0130_product_drafts.down.sql` exist and
were rehearsed (0130 on PG 17, 0129 on PGlite 16). 0123–0128 are additive (new
role labels, new tables, new functions) and are rolled back by dropping the new
objects — `0129`'s rollback is the model. A rollback that removes a **role label**
is not safe once any profile holds it: stop and restore from the dump instead.

### Rehearsal vs production — two different acts

| | Rehearsal (done here) | Production execution (not done, not scheduled) |
| --- | --- | --- |
| Where | PGlite/PostgreSQL 17, `scripts/pr155-pg17-rehearsal.mjs` | project `fhrmsrumsraprvutrpeo`, `ap-south-1` |
| What | replays 0001 → 0130, rollbacks, idempotency, failure modes | `supabase db push --include-all` during the agreed window |
| Risk | none — disposable | user-visible downtime, irreversible DDL |
| Authorisation | none needed | **owner's explicit written authorisation, separate from the window date** |
| Evidence | 21/21 checks, fingerprint `0f2b7220a90a93ab579697bd3b46e2f7` | must be recorded in the ticket as it happens |

### Owner approval record — currently blank, deliberately

| Field | Value |
| --- | --- |
| Window date (owner) | **— not provided —** |
| Window start time incl. timezone (owner) | **— not provided —** |
| Expected duration acknowledged | **— not acknowledged —** |
| Recovery point / verified dump referenced | **— none exists yet (D-08) —** |
| Execution authorised in writing (separate from the date) | **— not given —** |
| Who executes | **— owner or a person the owner names; never an automated agent —** |

Two decisions are required, and they are not the same decision: *when* the window
is, and *whether* to execute it. This document records neither. A date supplied
later goes in the table above; it still does not authorise execution.
