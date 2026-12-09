# PR #155 — Owner Decision Register, D-07 to D-11

Consolidated, self-contained register for the five decisions that gate production activation. The wider
register (D-01 … D-12, tax and policy items) stays in `docs/PR155_OWNER_DECISION_REGISTER.md`; nothing
here changes or relaxes anything there.

**No item below has been assumed, approved, scheduled or executed.** Answers go back to the owner, not to
this document.

| ID | Decision | Blocking what | Required approver | State |
| --- | --- | --- | --- | --- |
| D-07 | Business Admin product draft/approval workflow | Any product creation by the proprietor | Owner | **open — not built, by instruction** |
| D-08 | Recovery evidence before activation | The whole production window | Owner | **open — no recovery point exists** |
| D-09 | Production migration window | Applying 0123→0129 | Owner | **open — not scheduled** |
| D-10 | Verified real email addresses | First three accounts | Owner | **open — no address supplied** |
| D-11 | Second Super Admin | Lock-out risk | Owner | **open — one SA would be a single point of failure** |

---

## D-07 — Business Admin product draft / approval workflow

**Preserved exactly as before: not implemented, and not to be implemented without explicit approval.**

| Question | State today |
| --- | --- |
| Can a Business Admin create a product? | **No.** `products.create` is not granted; the INSERT path requires the admin tier; 0052's column guard refuses price/GST/HSN/SKU writes below `admin`. |
| Does a draft table exist? | No. `product_drafts`, submissions, approvals, review queues: none. |
| Can a BA publish? | No — publishing needs price, GST rate and HSN, all refused. |

**Proposed model, for approval only:** a `product_drafts` table (name, category, brand, HSN *as a
proposal*, MRP, pack sizes, images, BA free-text), `submit_product_draft()` (BA/`is_staff_or_above`),
`approve_product_draft()` (Super Admin only) which is the *only* path that writes `products` + `product_packs`
including price/GST/HSN, plus a review queue UI and an audit row per transition. Drafts never become
visible to retailers; a draft cannot set cost price or discount structure.

**Why it needs the owner:** it decides where pricing authority sits and creates a second write path into
the catalogue. Both are business decisions, not implementation details.

---

## D-08 — Recovery: what exists, what is missing, what must be tested

### What exists today

| Item | Status |
| --- | --- |
| Automated database backup on this plan | **None.** Supabase's own documentation: daily backups are a Pro/Team/Enterprise feature; the Free plan has none, and *"Database backups are not available for download for Free Plan projects."* |
| Point-in-time recovery | **Not available on Free.** PITR is a paid add-on (≈US$100/month per 7-day window) requiring a paid plan. |
| A backup taken by this PR | **None.** None was created, and none is claimed. |
| A restore ever tested | **No.** No restore has been performed in this project, ever. |
| Schema rebuild rehearsal | **Yes** — `docs/PR155_PG17_REHEARSAL.md` check I: two independent builds from the migration files produce an identical schema fingerprint on PostgreSQL 17.5. That proves the *files* can rebuild the *schema*; it says nothing about restoring rows. |
| Storage objects | Not covered by any database backup. Product images and compliance evidence are **bytes outside the database** and would need a separate copy. |
| Secrets / env vars | Not exportable at all; must be kept in the owner's own secret store. |

Sources (read-only, external): Supabase *Database Backups* guide; *Does Supabase automatically back up my
database on the Free plan?* knowledge-base article; *Production Checklist* (both state Free has no
downloadable backups and recommend `supabase db dump`). These are published policy, not a measurement of
this project — the project's dashboard is not reachable from this environment.

### What is missing before activation

1. A **logical export** (`supabase db dump` / `pg_dump`) taken from production: roles, schema, data.
2. That export **restored into a scratch database** and verified: table count, RLS-enabled count, policy
   count, `user_role` labels, function count, and row counts of the tables that matter.
3. A written **restore time** and a named person who can run it under pressure.
4. A copy of the **storage bytes** (product images) if any exist at activation time — today there are none.
5. A decision on whether activation happens before or after the first real data exists (today: 0 rows,
   which is the cheapest possible moment to get this right).

### Prepared procedure (documented, deliberately **not** executed)

```
# 1. export (run from an authorised machine with the production connection string in an env var)
supabase db dump --db-url "$SUPABASE_DB_URL" -f roles.sql   --role-only
supabase db dump --db-url "$SUPABASE_DB_URL" -f schema.sql
supabase db dump --db-url "$SUPABASE_DB_URL" -f data.sql    --use-copy --data-only

# 2. restore into a scratch PostgreSQL 17 database (never into production)
createdb restore_rehearsal
psql -d restore_rehearsal -f roles.sql -f schema.sql -f data.sql

# 3. verify
select count(*) from pg_tables where schemaname='public';                       -- expect 138
select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relrowsecurity;                                 -- expect 138
select count(*) from pg_policies where schemaname='public';                     -- expect 520
select enum_range(null::public.user_role);
select count(*) from auth.users;                                                -- 0 today
```

**Production restore testing requires separate explicit authorisation.** The procedure above is written
so that step 2 never points at `fhrmsrumsraprvutrpeo`.

---

## D-09 — Maintenance window for the production migration

**Not scheduled, not proposed as a date.** The owner picks it.

| Item | Detail |
| --- | --- |
| What runs | `0123 → 0129`, in order, **one session**, stopping on the first exception |
| Why one session | 0126 legally re-opens multi-seller policy state; 0127 closes it. A gap between them leaves the database in a state the application was not designed for. |
| Writes during the window | Quiesce checkout (or accept that no order may be created between 0126 and 0127) |
| Preconditions | D-08 verified · PR #155 merged · recovery point taken · the person running it has the exact commands in `docs/PR155_MIGRATION_RECONCILIATION.md` §6–§7 |
| Rollback position | **Forward-only.** The 0126/0127 rollbacks must not be used on a live database; a failed window is recovered from the recovery point, not from rollback scripts |
| Duration estimate | Minutes, not hours (the chain is DDL only; the whole rehearsal takes seconds on an empty database) — but the estimate is honest only if the database is as empty as it is today |
| Post-window proof | The §7 verification queries, recorded verbatim in the PR |
| Who approves | Owner, explicitly, in writing on the PR |

The agent will not schedule this. The agent will not run it without that authorisation.

---

## D-10 — Account invitations: the addresses are required

| Account needed | Role | Address |
| --- | --- | --- |
| Platform owner | `super_admin` | owner's own verified address (bootstrap, not an invitation) |
| AJAY GENERAL proprietor — **Ajay Kumar** | `business_admin` | **not supplied** |
| Chartered Accountant | `chartered_accountant` | **not supplied** |

**Rules this PR obeys, and will keep obeying:**

* no address was invented, guessed, or derived from a name;
* no invitation was created or sent; `auth.users` is empty (0 rows, verified read-only);
* both privileged roles are **invitation-only**; a public sign-up cannot obtain either;
* invitations are single-use, expiring (1–168 h), revocable, audited, and unusable by an unverified address;
* the invite is honoured by the auth server's invite flow, not by a self-service form.

**What the owner must send:** the exact addresses, each on a domain or mailbox the owner controls, plus a
confirmation of which one is the owner's own bootstrap address. Nothing else is needed to proceed.

---

## D-11 — A second Super Admin: why it matters, and what it costs

### Why it matters

* `super_admin` **cannot be granted by a profile UPDATE** (`SUPER_ADMIN_GRANT_REFUSED`, 0128) and **cannot
  be self-assigned** (`ACCOUNT_SELF_CHANGE_REFUSED`). Those two guards are what stop privilege escalation —
  and they also mean a lost sole Super Admin cannot be replaced from inside the application.
* Recovery then depends on the `0106` bootstrap allowlist and a database-level action. Today the allowlist
  is empty and there is exactly one candidate account.
* Consequence in one line: **with a single Super Admin, one lost mailbox or one deleted row is a platform
  lock-out that requires database access to fix.**

### What a second Super Admin costs

* `super_admin` is total platform control: roles, pricing, tax configuration, database actions, cleanup.
  There is no separation of duties between two Super Admins.
* It must be a different person or at least a different, independently-held mailbox — otherwise it is not a
  recovery path, it is a second copy of the same failure.

### Recommendation (not an action)

Create the first Super Admin by bootstrap, verify sign-in, then create a **second** Super Admin on a
different mailbox the owner controls, and confirm both before the production window. Keep the bootstrap
SQL and one set of database credentials offline.

**No second Super Admin will be created by the agent without explicit owner approval.**

---

## What is still required before production activation

1. **D-08** — a logical export taken, restored into a scratch PG17 database, and verified (counts +
   labels + restore time recorded). *Nothing has been tested yet.*
2. **D-09** — the owner's written authorisation for the window, and the window itself.
3. **D-10** — two real addresses (Business Admin, CA) plus confirmation of the owner's own.
4. **D-11** — approval for a second Super Admin, and that account created after the first one works.
5. **Merge** of PR #155 (code review first; the branch is green but unmerged).
6. **Tax items D-01…D-04** if the first invoice or first GST preparation pack is to be produced — the
   reports work without them, but the invoices would not carry a GSTIN or a series until D-01 is decided.
7. **D-07** only if the proprietor is expected to create products; until then the Business Admin operates
   the shop with the admin-created catalogue.

Until 1–5 are done, the correct description of the platform is: **built, tested, unapplied.**
