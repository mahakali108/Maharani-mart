# Supabase → Neon migration guide

This guide is written for a human operator with console access. **Nothing in this
branch has been run against a production database.** No production SQL was
executed, no account was created, no role was changed, no deployment was made.

## 0. Preconditions

* A Neon project with a **development branch** and a separate **production
  branch** (or separate projects). Never migrate straight into production.
* The Supabase project's URL and **service-role key** available as server-side
  environment variables — never in chat, a PR or a commit.
* Node 22+ (the schema runner needs `WebSocket`).

## 1. Create the Neon schema

```bash
export DATABASE_URL_UNPOOLED='postgres://…direct host…/dbname?sslmode=require'

node scripts/neon/schema.mjs --status          # read-only: what is applied
node scripts/neon/schema.mjs --apply --dry-run # list the files that WOULD run
node scripts/neon/schema.mjs --apply           # apply, recorded + checksummed
```

Properties of the runner (`scripts/neon/schema.mjs`):

* ordered by zero-padded filename;
* checksummed — editing an already-applied file aborts the run;
* idempotent — an applied file is skipped, and every migration is written
  `if not exists` / `create or replace`;
* refuses a production-looking Neon host unless `--allow-production` is passed;
* records `business.schema_migrations` (read by `lib/db/health.ts`).

Each forward migration has a matching `neon/rollbacks/NNNN_*.down.sql`.

### Rollback

```bash
node scripts/neon/schema.mjs --apply --rollback=0008   # last migration first
```

Rollbacks are destructive by design. Take a Neon branch/snapshot first:

```bash
# Neon console → Branches → Create branch (copy-on-write, instant)
```

There is no `--rollback-all`: dropping the schema is a console action a human
must take deliberately.

## 2. Database roles (least privilege)

The migration runner connects as the project owner. The **application** should
not. Create a dedicated role in the Neon console (SQL editor) and point Vercel's
`DATABASE_URL` at it:

```sql
create role maha_app login password '<generated-in-console>';
grant connect on database <dbname> to maha_app;
grant usage on schema business, identity to maha_app;
grant select, insert, update, delete on all tables in schema business to maha_app;
grant select on all tables in schema identity to maha_app;
grant usage, select on all sequences in schema business to maha_app;
-- No CREATE, no TRUNCATE, no DDL, no ownership.
```

Notes:

* `identity.accounts` is written by the provisioning/sync path only; grant
  `update` on it only if the application performs that sync. The safest setup is
  a second role for maintenance tasks.
* `stock_movements` and `audit_logs` are append-only through triggers, so
  `update`/`delete` grants do not weaken them.

## 3. Copy business data

```bash
export SUPABASE_URL='https://<project>.supabase.co'
export SUPABASE_SERVICE_ROLE_KEY='…'      # server-side only
export DATABASE_URL='postgres://…pooled…' # the Neon TARGET

node scripts/neon/data.mjs                          # DRY RUN (default, no writes)
node scripts/neon/data.mjs --tables=products --apply --max-rows=50   # smoke test
node scripts/neon/data.mjs --apply                 # resumable copy
```

Safety properties:

* reads only from Supabase (PostgREST `GET`); never writes to the source;
* `on conflict (pk) do nothing` — a re-run never overwrites a corrected row;
* a checkpoint per table (`business.migration_checkpoints`) makes a failed run
  resume rather than restart; `--restart` deliberately ignores it;
* aborts if a source row exposes a credential-shaped column (e.g.
  `encrypted_password`);
* unknown source columns are reported, never silently dropped;
* the target must look like a development branch unless `--allow-production` is
  given.

`profiles` is **skipped by default**. It is the identity projection: pass
`--include-identity` only after the owner has explicitly authorized creating
Neon account state. It copies role, status, name and phone — never a credential.

## 4. Verify

```bash
node scripts/neon/verify.mjs --tolerance=25 --out=reconciliation.json
node scripts/neon/verify.mjs --record     # also stores evidence in Neon
```

It checks: row counts, referential integrity (orders→retailers, items→
orders/products, customers→identity), order totals vs line sums, duplicate
payment references, non-negative stock, ledger net vs live balance, customer
ownership, the single-active-Super-Admin rule, and the catalogue
compliance fail-closed rule. Exit code 1 on any error.

A migration is **not** complete until this exits 0 **and** a human has reviewed
the reconciliation report. Automated checks are not a certificate.

## 4b. Rate limiting and the cutover switch

**Rate limiting** is database-backed: `business.consume_rate_limit(bucket, limit,
window_seconds)` performs one `insert … on conflict do update` and returns
`allowed / remaining / reset_at / current_hits`. There is no Redis and no second
database. Bucket keys are hashed by `rateLimitKey()` from trusted server-side
values only (actor id + action name; a hashed IP if ever needed). Stale windows are
removed by `business.prune_rate_limit_windows('1 day')`, which a maintenance job
may call.

**The cutover switch** is `BUSINESS_DATA_BACKEND`:

| Value | Effect |
| --- | --- |
| unset / `supabase` | every path behaves exactly as before (default) |
| `neon` | paths that have a Neon implementation use Neon |
| anything else | throws at call time — no guessing |

Ported today: `inventory.adjust` (admin stock adjustment). The ported path reads
the role from `identity.accounts` in Neon, resolves the single active warehouse
from Neon, applies the hourly limiter and writes balance + ledger + audit in one
transaction. Everything else is still Supabase; the exact list is regenerated by
`node scripts/neon/audit.mjs` into `REMAINING_SUPABASE_REFERENCES.md`.

Porting order for the next stages (each one: repository → server boundary →
cutover point → tests): inventory reads (product totals, expiry, ledger) →
pricing screens → GRN/suppliers → order queue → payments/invoices → reports →
settings/audit console.

## 5. Accounts (deliberately manual)

* No account is created, invited or activated by any script here.
* `identity.accounts` rows come from the `profiles` projection
  (`--include-identity`) or from a later, explicitly authorized sync.
* Role changes go only through `setAccountRole()` in
  `lib/db/repositories/identity.ts`, which re-reads the actor's role from the
  database and refuses anything but an active Super Admin.
* The single Super Admin is Ayush Kumar. A second active one is refused by a
  unique index, not by convention.

## 6. Backup and restore

Configure in the Neon console (owner action, not automatable from this repo):

1. **Backups / PITR** — enable the retention your plan allows; record the window
   in `docs/neon/BACKUP_RESTORE.md` when known.
2. **Branch before every migration** — a branch is the fastest rollback.
3. **Restore drill** — restore a branch, point a *staging* deployment at it, run
   `scripts/neon/verify.mjs --record`, confirm counts, then discard.
4. **`pg_dump`** for an off-site copy:
   `pg_dump "$DATABASE_URL_UNPOOLED" --schema=business --schema=identity -Fc -f maha_bazar.dump`

Never test a restore against the production branch.

## 7. Cutover (not performed here)

The sequence, once the application code is wired to the Neon repositories:

1. freeze writes to Supabase business tables (maintenance window);
2. run `data.mjs --apply` for the final delta;
3. run `verify.mjs --record` and review;
4. deploy the Neon-backed build to a preview URL, run the smoke checklist;
5. cut production traffic over; keep Supabase **Auth** untouched;
6. keep the Supabase business tables read-only for one rollback window;
7. only then consider retirement — retirement is an owner decision, and no table
   is deleted by any script in this repository.

## 8. Known gaps in this phase

| Gap | Consequence |
| --- | --- |
| 79 of the 110 business tables have no Neon counterpart yet | Their pages keep reading Supabase; `plan.json` marks them `copyEnabled: false`. The 31 ported business tables (+ the `profiles` projection) are listed in `SUPABASE_DATA_INVENTORY.md` |
| Application wiring | `lib/db/repositories/*` are used by tests and by one cutover path (`inventory.adjust`); every other route still reads Supabase |
| Media | Stays in Supabase Storage (`MEDIA_PLAN.md`) |
| Cron (`/api/cron/cleanup`) and AI retention | Still Supabase-backed |
| Backup/restore evidence | Requires Neon console access; documented, not evidenced |
