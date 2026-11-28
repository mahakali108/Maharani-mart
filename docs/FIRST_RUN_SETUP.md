# First run: from an empty database to a published policy page

Written for the current state of this deployment: **no policy text has been
written yet.** This runbook is the shortest correct path from "nothing is
filled in" to "the owner has published a policy", and every step below was
executed against real PostgreSQL 16 (PGlite, the same harness `pnpm test` uses)
before it was written down — see `tests/first-run-bootstrap-db.test.ts` and
`tests/empty-database-state-db.test.ts`.

Nothing here invents content. Every step is either configuration or text the
owner supplies.

---

## 0. What works before anything is filled in

A brand-new database is a supported state, not a broken one:

| Surface | Behaviour with no content |
|---|---|
| `/login`, `/register-retailer` | Renders. Registration needs a configured area (step 3). |
| `/legal` (policy index) | Renders; lists only pages that are **published**. |
| `/legal/<slug>` for an unpublished policy | Clean *"This page is not available right now."* — never a draft, never a stack trace. |
| `/about`, `/contact` | Render the managed page; unpublished means the same clean state. |
| `/admin/*` | Closed to everyone until a Super Admin exists (step 2). That is a lockout by design, not an open door. |
| `/api/health` | `200 {"status":"ok"}` — the database being empty is healthy. |

Verified by `tests/empty-database-state-db.test.ts` (10 tests), which asserts
against real SQL: no seeded business rows, every policy seeded as **draft**,
`published_page()` answering `unpublished` / `missing`, and `published_pages()`
returning `[]`.

---

## 1. Apply the migrations

108 files, `supabase/migrations/0001…0111`, strictly in filename order. On a
fresh project use the normal migration runner (or paste them in order in the SQL
editor). Two things to know:

* `0111_storefront_branding` is the last file; nothing depends on a later one.
* Migration `0027` seeds **one** category, `Powder`. That is catalog
  configuration used by product rules, not business data — expected, documented
  in the file itself.

Verify afterwards:

```sql
select count(*) from public.site_pages;          -- 19 seeded drafts
select count(*) from public.site_pages
 where status = 'published';                     -- 0
select public.published_pages();                 -- []
```

---

## 2. Create the first Super Admin (the only hand-written SQL)

Without this nobody can open `/admin/content`, so no text can be written. The
route is deliberately guarded (`0106`): an allowlist row naming **one** person,
a one-time function, and an append-only event row.

**2a.** The owner signs up normally at `/register-retailer` and **confirms the
e-mail**. The bootstrap refuses an unverified address
(`Confirm the e-mail address before bootstrapping`) — that check is tested.

**2b.** In the Supabase SQL editor (connects as `postgres`, which is the only
session the function accepts):

```sql
insert into public.super_admin_bootstrap_allowlist (email, full_name, phone, note)
values ('owner@yourdomain.com', 'Owner Name', '9876543210', 'first super admin');

select public.bootstrap_super_admin(
  (select id from auth.users where email = 'owner@yourdomain.com')
);
```

Constraints worth knowing before you hit an error: `email` must be lowercase,
`phone` must be exactly 10 digits, `full_name` 2–120 characters, and the table
holds a single row (`id = 1`).

**2c.** Verify — this is the same assertion the test makes:

```sql
select count(*) from public.profiles where role = 'super_admin';   -- 1
select * from public.super_admin_bootstrap_events;                 -- 1 row
```

A second call is refused (`A Super Admin already exists (%). Use the team screen,
not the bootstrap.`), and no API role can execute the function — both tested.

> If the owner's mailbox is unreachable, confirm the address from the Supabase
> dashboard (Authentication → Users) and then run 2b. The point of the check is
> that an unverified address is not accepted, not that mail must work.

---

## 3. Configure the service area before inviting any retailer

Registration is refused with `invalid_area` unless the signup names a
**currently configured, active area** — an account is never bound to a guessed
district. That is the correct fail-closed behaviour and it is why this step
comes before onboarding shops.

In `/admin/areas` add the verified PIN rows **inactive** first, then activate
only the district/state/PIN combinations you have actually confirmed
(`docs/SERVICE_AREA_GAYA.md` has the exact fields).

---

## 4. Write and publish the policy text

1. `/admin/content` → pick a page. All 19 policies are seeded **as drafts**, so
   the editor opens with real, editable wording instead of a blank box.
2. Edit, then **preview** — the preview shows exactly what a customer will see.
3. **Publish** one page at a time. Publishing is deliberately per-document: a
   seed never publishes anything, because publishing fixes the version a
   customer must accept.

`hasUnpublishedChanges()` (used by `/admin/content`) flags any page whose draft
differs from its live snapshot, and `draftIssues()` surfaces blocking problems
before you publish — so an edited-but-unpublished page is visible to you as
stale, not silently live.

Verify:

```sql
select slug, status, published_at
  from public.site_pages where status = 'published' order by slug;

select public.published_page('privacy');   -- state = 'published'
```

`tests/first-run-bootstrap-db.test.ts` runs this whole path end to end
(signup → bootstrap → publish) and asserts that after publishing exactly one
page, `/legal` lists that page and the other policies stay invisible drafts.

---

## 5. Order of operations, in one line

migrations → owner signup + e-mail confirm → allowlist + `bootstrap_super_admin`
→ area/PIN configuration → write text → publish one page at a time.

Skipping step 2 is the only hard stop: without a Super Admin there is no way to
write or publish anything, and `/admin` will (correctly) keep refusing entry.

---

## What this runbook deliberately does not do

* It does not publish anything on the owner's behalf. Version history, effective
  dates and acceptance are legal decisions.
* It does not add or change policy wording. The seeds are the current text; the
  owner edits and publishes.
* It does not touch deployment configuration, and it needs no new environment
  variable.
