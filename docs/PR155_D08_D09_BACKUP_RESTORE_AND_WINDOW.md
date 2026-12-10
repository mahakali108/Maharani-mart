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

## 2. D-08 — the only recovery artefact, and the exact commands

Run these where the Supabase CLI (or PostgreSQL 17 client tools) exist. They are
**not** run here: this sandbox has no `pg_dump`, no `psql`, no Supabase CLI and no
production credentials.

```bash
# 1. Roles, schema and data, in a form that restores into an empty database.
supabase db dump --db-url "$PROD_DB_URL" -f roles.sql --role-only
supabase db dump --db-url "$PROD_DB_URL" -f schema.sql
supabase db dump --db-url "$PROD_DB_URL" -f data.sql --use-copy --data-only

# 2. Encrypt at rest before it leaves the machine, and keep the hash in the ticket.
tar -czf "maha-bazar-$(date -u +%Y%m%dT%H%MZ).tar.gz" roles.sql schema.sql data.sql
sha256sum maha-bazar-*.tar.gz > maha-bazar-*.tar.gz.sha256
gpg --symmetric --cipher-algo AES256 maha-bazar-*.tar.gz      # owner-held passphrase
```

Storage outside the platform (owner's encrypted drive **and** one offline copy),
retention: keep the newest two, rotate monthly, record date + SHA-256 + row counts
in `docs/MIGRATION_APPLICATION_EVIDENCE.md`.

### Restore procedure (isolated, PostgreSQL 17)

```bash
initdb -D /var/lib/pg17-rehearsal            # PostgreSQL 17, empty cluster
pg_ctl -D /var/lib/pg17-rehearsal start
createdb -p 5433 maha_bazar_restore

psql -p 5433 -d postgres      -f roles.sql   # roles first, they own the objects
psql -p 5433 -d maha_bazar_restore -f schema.sql
psql -p 5433 -d maha_bazar_restore -f data.sql
```

Then verify — a restore that is not verified is not a restore:

```sql
select count(*) from auth.users;          -- must equal the production reading
select count(*) from public.profiles;
select count(*) from public.sellers;
select count(*) from public.orders;       -- compare with the dump-time count
select count(*) from public.products;
select count(*) from pg_tables  where schemaname='public';   -- 138 at dump time
select count(*) from pg_policies where schemaname='public';  -- 520 at dump time
select count(*) from pg_policies where policyname like '%ca_readonly%';
select max(version) from supabase_migrations.schema_migrations;  -- 20261205083119
```

`scripts/pr155-restore-rehearsal.sh` automates the verification half and **exits
non-zero** when the tools are missing or a count differs, rather than printing a
reassuring message.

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
| `pg_dump` of production | **NOT DONE** — no credentials, no binaries here |
| Restore of that dump into an isolated PostgreSQL 17 | **NOT DONE** — depends on the dump |
| Row-count / policy-count verification against production | **NOT DONE** |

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

### Window selection

**No date and no time has been chosen.** The owner selects the window explicitly;
this document does not propose one, and nothing is scheduled.
