# PR #155 — Super Admin Recovery & Backend-Platform Evidence

Two subjects, deliberately in one document because they share the same weakness: **neither the account
recovery path nor the database recovery path has been exercised end-to-end.** Where something could not
be observed, this document says **UNKNOWN** rather than guessing.

---

## 1. Roles that can lock the platform out

| Role | How it is created | How it can be lost | Recovery path today |
| --- | --- | --- | --- |
| `super_admin` (platform owner — Ayush Kumar) | documented bootstrap migration `0106` (allowlist-driven) | account deleted, password lost, email changed, or the allowlist emptied | re-run the bootstrap for a verified address — **requires database access** |
| `admin` | Super Admin creates the account | Super Admin deletes/demotes | another Super Admin |
| `business_admin` (Ajay Kumar) | **invitation only** (0129), issued by a Super Admin | invite expires/revoked; account deleted | another Super Admin re-invites |
| `chartered_accountant` | **invitation only** (0129) | same | same |

**Single point of failure:** there is exactly **one** Super Admin (the owner) and `super_admin` cannot
be granted by a profile UPDATE (`SUPER_ADMIN_GRANT_REFUSED`, 0128). If that one account is lost and the
bootstrap allowlist is empty, the only way back in is a database-level action by whoever holds the
project's database credentials.

### Verified today (read-only)

| Check | Result |
| --- | --- |
| `select count(*) from auth.users` | **0** |
| `select count(*) from profiles` | **0** |
| bootstrap allowlist rows | **0** |
| `user_role` labels | 6 (`super_admin, admin, staff, salesman, retailer, seller`) |
| `account_invites` table | absent (0129 not applied) |
| second Super Admin | none exists |

So today there is **no account to recover and no role escalation path open** — the platform is empty.
The risk arrives with the first account, not with this PR.

---

## 2. Recommended recovery procedure (proposed; **not executed**)

1. **Bootstrap the first Super Admin** through the documented `0106` procedure with a verified address
   the owner controls (D-10). No public sign-up.
2. **Immediately create a second Super Admin** on a different verified address held by the owner.
   This converts a single-point lock-out into a two-person recovery.
3. Store, offline, the project's database credentials and the exact bootstrap SQL, so a lost account is
   recoverable without guessing.
4. Require that no migration which touches `profiles`, `user_role` or the guard trigger is applied while
   fewer than two Super Admins exist.

The code already refuses the two classic escalation routes: a profile UPDATE cannot set
`super_admin`, and an account cannot change its own role or `is_active`
(`ACCOUNT_SELF_CHANGE_REFUSED`). Recovery therefore never runs through the app — it runs through the
documented bootstrap, or not at all.

---

## 3. Backend platform: what is actually observable

| Item | Value | How it was obtained |
| --- | --- | --- |
| Backend provider | Supabase only | repository configuration; no other provider is referenced |
| Projects visible to this workspace | 2 — `Maharani-mart` (`fhrmsrumsraprvutrpeo`, PG **17.11.0.003**, `ap-south-1`, `ACTIVE_HEALTHY`, created 2026-08-05) and `maharanimaa` (`gbxhmffsbsfhdrfuwurx`, PG 17.6.1.155) | `list_projects` (read-only) |
| Plan | **Project plan not readable here** — the management API surface available in this workspace does not expose plan/subscription; the owner states **Free**. Supabase's published policy for Free is used below. | `get_project`, `list_projects` (read-only) |
| Compute add-ons / spend cap | Not applicable on Free (no add-ons without a paid plan). The project has no add-ons configured as far as this environment can see. | not observable |
| Daily backup retention | **None on Free.** Supabase documents daily backups as a Pro/Team/Enterprise feature (7 / 14 / up to 30 days). | [Supabase *Database Backups*](https://supabase.com/docs/guides/platform/backups) |
| Downloadable backups | **No.** The Production Checklist states *"Database backups are not available for download for Free Plan projects."* | [Supabase Production Checklist](https://supabase.com/docs/guides/deployment/going-into-prod) |
| Point-in-time recovery | **Not available on Free.** PITR is a paid add-on (~US$100/month per 7-day window) and also requires a paid plan. | Databases Backups guide |
| Backups covering Storage files | **Never.** Database backups contain Storage *metadata*, not the file bytes, on any plan. | Databases Backups guide |
| Automatic pause of idle free projects | Supabase may pause Free projects with low activity in a 7-day window; a paused project is restorable from the dashboard. This is a genuine go-live risk for a quiet shop. | Production Checklist |
| Last successful backup / last restore test | **UNKNOWN — no record exists in this repository and no test restore has been performed** | — |
| Project health | `ACTIVE_HEALTHY` at the time of this session | `get_project` |
| Region / latency posture | `ap-south-1` (Mumbai) — appropriate for Bihar/Gaya users | `get_project` |

### Free-plan limits that matter for this product (owner-supplied plan; limits stated as published, not measured)

| Limit | Free-tier value (as published by Supabase) | Risk for Maha Bazar |
| --- | --- | --- |
| Database size | 500 MB | Cosmetics + non-food FMCG catalogue with images stored in Storage, not the DB: catalogue rows are small, but order history grows. Not measurable today — the database holds **0** orders. |
| Storage | 1 GB | Product images and compliance evidence. A few hundred product photos at ~200 KB each is 100 MB — workable; banner artwork is the risk. |
| Monthly active users | 50 000 | Far above the expected retailer base for Gaya/Patna in year one. |
| Egress | 5 GB / month | PWA + image delivery is the first thing to breach. A CDN/cache policy matters more than DB size. |
| Edge functions | not used by this product | — |
| Projects paused after inactivity | Free projects pause after ~1 week of inactivity (published policy) | **Operational risk**: a quiet week pauses the database and the storefront 500s. This is a real go-live consideration, not a theoretical one. |
| Backups | Daily, short retention (published), no self-service restore | **This is why D-08 requires a manual `pg_dump` + verified restore.** |

These are **published limits**, not measurements from this project; the plan itself is unverified here.

---

## 4. What must be true before go-live (blocking)

1. **D-08**: a `pg_dump` taken, stored off-platform, and **restored into a scratch database with row
   counts checked**. Until a restore has succeeded, "we have a backup" is an assumption.
2. **Two Super Admins**, both with verified addresses (D-10, D-11).
3. The bootstrap procedure and database credentials stored offline.
4. An answer on the Free-plan pause behaviour: either accept the pause risk, or add a keep-alive that
   the owner approves (this PR adds none).
5. Plan capacity checked against the real catalogue size and expected monthly egress **before**
   announcing launch.

---

## 5. Honest statement

* No backup exists in this repository, and none was created by this PR.
* No restore has ever been tested.
* On the Free plan there is **no platform backup to fall back on** — a logical export
  (`supabase db dump` / `pg_dump`) is the only recovery artefact that can exist. This is now recorded as
  the D-08 requirement with a written, deliberately unexecuted procedure
  (`docs/PR155_OWNER_DECISIONS_D07_D11.md`).
* No account, invitation or Super Admin exists in production.
* No PITR, backup retention or plan detail could be verified from this environment.
* Nothing in this document should be read as a recovery guarantee.
