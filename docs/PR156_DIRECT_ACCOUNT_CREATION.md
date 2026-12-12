# PR #156 — Direct Super Admin account creation (Staff Add screen)

**Status: PREPARED — NOT EXECUTED in production.** No account, invitation or
migration was created on the official project by this work. Everything below
is repository code, tests and documentation only.

## Owner requirement

The Super Admin (Ayush Kumar, sole owner) adds the two separated accounts from
the existing **Staff Add** screen (`/admin/team/new`), exactly like adding
normal staff — typing the password himself. **No invitation email, no
invitation acceptance, no link.**

| Account type | Name | Email (pinned) | Role |
|---|---|---|---|
| AJAY GENERAL Business Admin | Ajay Kumar (pre-filled) | `Maharaniownerb2b@gmail.com` | `business_admin` |
| Chartered Accountant (CA) | typed by the owner | `maharanicab2b@gmail.com` | `chartered_accountant` |
| Staff / Salesman | typed | typed | `staff` / `salesman` (existing flow, unchanged) |

The spelling of both addresses is enforced **server-side**: any other address
for these two account types is refused. Ayush Kumar remains the only Super Admin.

## What was built

| Piece | File |
|---|---|
| Server Action (all checks, server-side) | `lib/admin/account-actions.ts` → `createAccountAction` |
| Form: account-type selector, show/hide password, confirm, success panel | `components/admin/account-create-form.tsx` |
| Screen wiring (page gate `team.manage`; privileged options shown only to Super Admin) | `app/admin/team/new/page.tsx` |
| Pinned addresses, labels, placeholder phones | `lib/accounts/rules.ts` (`DIRECT_CREATE_ACCOUNTS`, `privilegedProfilePhone`) |
| Migration 0131 — duplicate-role protection | `supabase/migrations/0131_single_privileged_account_role.sql` (+ `.down.sql`) |
| App-layer security tests (23) | `tests/direct-account-creation.test.ts` |
| Executed database tests (8, PGlite full chain) | `tests/migration-0131-privileged-profiles-db.test.ts` |

The staff/salesman path reuses the existing `createStaffAction` byte-for-byte
(`staff_account_invites` → `handle_new_user`, `team.manage` guard, phone
uniqueness). Nothing about it changed.

## Security model — seven server-side checks

1. **Role routing.** `accountType` of `staff`/`salesman` delegates to the
   existing action (requires `team.manage` — admin + super_admin only). Every
   other type requires `requireSuperAdmin()` **before** any parsing: staff,
   Business Admin, CA and admin callers are refused with a thrown error, no
   matter what they post.
2. **Closed enum, server-mapped role.** The role is derived from the account
   type through `DIRECT_CREATE_ACCOUNTS`. A client-supplied `role` field is
   never read on the privileged path; `super_admin` is not an accepted value
   anywhere.
3. **Owner-pinned addresses** compared exactly (case-normalised). The email
   input is read-only for these types — and the server does not care what the
   DOM did.
4. **Password confirmation validated server-side** (min 8, max 128, exact
   match). The password exists only as a local variable and as an argument to
   `auth.admin.createUser()` — never in a URL, log, audit row, profile column
   or application table.
5. **Rate limit:** at most 5 privileged attempts per Super Admin per 15
   minutes, counted from append-only `super_admin_audit_logs`
   (`ACCOUNT_INVITE_CREATED` + `ADMIN_ACCOUNT_CREATED`), so deleting anything
   cannot reset the counter.
6. **Database re-authorization.** The flow reserves the one-time authorization
   through the existing `create_account_invite` RPC, which re-checks
   `current_user_role() = 'super_admin'` in PostgreSQL and writes its own
   audit row. `handle_new_user()` (0129) consumes the row and assigns the
   role — roles never come from `user_metadata`. Migration **0131** adds a
   partial unique index so a *second* `business_admin` or
   `chartered_accountant` profile is impossible even under a race (application
   pre-checks give the friendly message; the index is the guarantee).
7. **Auth Admin API only on the server.** `auth.admin.createUser()` is called
   through `createServiceRoleClient()` (`import 'server-only'`,
   `SUPABASE_SERVICE_ROLE_KEY` never reaches the browser — asserted by test).
   The action file starts with `'use server'`, so Next.js validates the
   Origin/Host header of every POST (CSRF), on top of the guard chain.

### Email confirmation policy

Production auth config: `mailer_autoconfirm = false`,
`mailer_allow_unverified_email_sign_ins = false` — an unverified address
cannot sign in. The existing staff flow (and this one) creates users with
`email_confirm: true`: the Super Admin physically set the password and typed
the address, so the Auth server records the address as confirmed at creation.
No confirmation or invitation email is sent; the person signs in immediately
with the password the owner set. This is the same verified policy the staff
screen has always used.

### Partial-failure compensation

| Failure | Compensation |
|---|---|
| `create_user` fails (duplicate, etc.) | the reserved invite row is deleted — retry starts clean; readable error returned |
| Auth user created but profile role ≠ requested | `auth.admin.deleteUser()` (profiles cascades) + loud error — a mis-roled privileged account never survives |
| Audit insert fails | non-blocking (existing `recordSuperAdminAudit` stance); DB-level audit triggers (`log_audit`) still record the invite rows unconditionally |

Every attempt leaves append-only audit evidence:
`ACCOUNT_INVITE_CREATED` (RPC) and `ADMIN_ACCOUNT_CREATED` (action) with
**creator id, target email, assigned role and timestamp — never the password**.

### Duplicate protection (three layers)

1. `create_account_invite` refuses an address that already has an account
   (`ACCOUNT_INVITE_ALREADY_REGISTERED`) and a live pending invite
   (`ACCOUNT_INVITE_DUPLICATE`).
2. The action pre-checks whether the privileged role is already assigned and
   returns a friendly message.
3. **Migration 0131**: `uq_profiles_single_privileged_role` — at most one row
   per privileged role, in the database, un-bypassable.

### `profiles.phone` — unchanged

`profiles.phone` stays `UNIQUE NOT NULL` (the retailer/staff collision
backstop). The two privileged profiles carry distinct internal placeholders
(`__privileged_business_admin__` / `__privileged_chartered_accountant__`,
`privilegedProfilePhone()`), which no form in the app can submit — every phone
input is validated as a 10-digit Indian mobile first. No constraint was
weakened; `tests/migration-0131-privileged-profiles-db.test.ts` re-proves that
duplicate regular phones are still refused after 0131.

## UI

- Account type selector: **Staff · AJAY GENERAL Business Admin ·
  Chartered Accountant (CA)** — the privileged options are rendered only for
  the Super Admin (`canCreatePrivileged`); other roles never see them (and the
  Server Action refuses them anyway).
- Fields per the owner's spec: Name, Email (read-only + pinned for the two
  privileged types), Password, Confirm Password, **Show/Hide** toggles on both
  password fields. Staff keeps its existing fields (role, phone, area,
  warehouse) exactly as before.
- Success panel: **Name, Email, Role, Account status** — the password is
  never rendered again; a note says so explicitly.
- Failure banner with the server's message; pending label "Creating…".
- Mobile-friendly: single-column grid collapsing to two columns at `sm`,
  reusing the existing Input/Label/Select/SubmitButton components and the
  Maha Bazar pink/purple tokens — no redesign of anything else.

## Tests (all executed locally on this branch)

| Suite | Result |
|---|---|
| `tests/direct-account-creation.test.ts` (23) | pass — Super Admin creates both types; staff/salesman/BA/CA/admin refused for privileged types; staff type refused without `team.manage`; wrong confirmation refused; non-pinned email refused; `super_admin` type refused; duplicate-invite and duplicate-role refusals; existing-user failure cleans the invite; role mismatch rolls back via `deleteUser`; rate limit at 5; audit row has no password; source guarantees (`'use server'`, no console logging, no service-role key in the form, pinned addresses, safe placeholder phones, permission matrix) |
| `tests/migration-0131-privileged-profiles-db.test.ts` (8) | pass — order guard refuses 0131 before 0128; index exists and re-applies cleanly; `profiles_phone_key` untouched; full chain executed: invite → confirmed auth user → trigger assigns BA/CA with placeholder phones, invite consumed; second BA refused by phone UNIQUE (trigger path) and by `uq_profiles_single_privileged_role` (direct path); `ACCOUNT_INVITE_ALREADY_REGISTERED` on re-invite; rollback drops only the index; phone uniqueness survives the rollback |
| Full suite / typecheck / lint / `next build` / PG17 rehearsal / PWA | see the PR checks on the exact head commit |

**Not run here (and not claimed):** real sign-ins against the official
project. Production has 0 auth users and does not yet have migrations
0123–0131; creating live accounts, sending anything, or applying migrations
requires the owner's separate, explicit authorization after D-08 and the
D-09 window — see `docs/PR156_D09_FINAL_MIGRATION_CHECKLIST.md`.

## Deployment prerequisites (unchanged gates)

1. D-08 backup + isolated restore **verified** (still `PREPARED, NOT EXECUTED`).
2. PR #156 merged with explicit owner approval; correct commit deployed.
3. Migrations 0123 → 0131 applied in the D-09 window with explicit
   authorization (0131 is included in the checklist, checksums and stop
   conditions).
4. Only then: use this screen (or the invitation flow) to create the two
   accounts, each with its own separate owner authorization, and verify both
   sign-ins and permissions in production.

## Relationship to the invitation flow

The 0129 invitation flow (`/admin/accounts`, one-time link, 72 h, revocable)
remains intact and is still the auditable path for invitation-based creation.
This feature is an **additional, owner-requested direct path** for the same
two pinned addresses: it reuses the same authorization row, the same
consuming trigger, the same role assignment and the same audit tables — only
the delivery differs (password typed by the owner instead of an emailed
link). Both paths are gated by the same rules: Super Admin only, exact roles,
one account per role (0131), append-only audit, no password ever stored.
