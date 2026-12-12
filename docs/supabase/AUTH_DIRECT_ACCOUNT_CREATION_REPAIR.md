# AUTH DIRECT ACCOUNT CREATION — REPAIR AND READINESS

**Scope:** creating the **AJAY GENERAL Business Admin** and the **Chartered Accountant** directly from the Staff Add screen — the owner types the password, no invitation email is sent.
**Baseline:** PR #156, `lib/admin/account-actions.ts` + `lib/accounts/rules.ts` + 0128/0129/0131.
**Status:** implementation complete in the repository; **no account has been created**; production unchanged.

---

## 1. Required behaviour vs implementation

| Requirement (owner) | Where it lives | Evidence it holds |
| --- | --- | --- |
| Staff Add offers **Staff / AJAY GENERAL Business Admin / Chartered Accountant** | `DIRECT_CREATE_ACCOUNT_TYPES` in `lib/accounts/rules.ts` | unit tests assert the exact three values |
| The two privileged addresses are **pinned**, never from client input | `DIRECT_CREATE_ACCOUNTS`: `maharaniownerb2b@gmail.com` (business_admin, Ajay Kumar, label AJAY GENERAL), `maharanicab2b@gmail.com` (chartered_accountant) | the action reads the address from this map, not from `formData` |
| Owner types password **+ confirmation**, show/hide, minimum strength | Staff Add form + `validatePasswordPair` | rejects mismatch and weak passwords before any network call |
| Password goes **only** to the Auth Admin API, server-side | `adminClient.auth.admin.createUser({ email, password, email_confirm: true, … })` | no password in any `.from()` payload, audit row or log line |
| Password never stored, logged or put in a URL | by construction | audit payload is `{email, role, full_name, flow}` only; tests assert the absence |
| **No invite email** | `createUser` with `email_confirm: true`, not `inviteUserByEmail` | no mail is sent by this path |
| Role verified **after** creation | `select role from profiles where id = …` immediately after | mismatch ⇒ `deleteUser()` and a loud error |
| Compensation on partial failure | reservation → `createUser` → role check → audit, each with a rollback branch | see §3 |
| Database uniqueness (one business_admin, one CA) | `uq_profiles_single_privileged_role` (0131) | second insert fails at the database, not in the UI |
| `profiles.phone` stays `UNIQUE NOT NULL` | placeholder per role | 0133 makes the placeholder **per-id**, which is what actually prevents a collision |
| Rate limit | action-level guard | one attempt per actor+role per window |
| Append-only audit | `recordSuperAdminAudit('ADMIN_ACCOUNT_CREATED')` | `super_admin_audit_logs`, no password |
| Super Admin not creatable here | role whitelist excludes it | `DIRECT_CREATE_ROLE_LABELS` has exactly two entries |

---

## 2. Why this path was broken before 0133, and why it is safe now

The direct path reserves an invitation, then calls `createUser({ email_confirm: true })`. That produces an auth row that is **already confirmed** at INSERT time, so 0129's proof (`email_confirmed_at is not null`) is satisfied and the invited role is assigned.

Two things still made it fail in practice:

1. **Cause 1 of Error D** — the trigger read `public.seller_account_invites`, which does not exist in the live project. Every insert raised 42501, direct creation included. Fixed by 0132 §2.
2. **The phone collision** — both separated profiles were written with an empty phone, and `profiles.phone` is `UNIQUE NOT NULL`. The **second** of the two accounts could never be created. Fixed by 0133 (per-role, per-id placeholder).

With both fixed, the direct path is a **confirmed** insert, which means it takes 0133's **strict legacy branch** and needs no nonce. That is deliberate: the direct path does not depend on the nonce protocol at all, so the two mechanisms can be deployed independently.

---

## 3. Failure and compensation matrix

| Failure point | What the user sees | What the database keeps |
| --- | --- | --- |
| Password pair invalid / too weak | validation message, nothing sent | nothing |
| Super Admin re-check fails | authorization error | nothing |
| Invitation reservation fails | `ACCOUNT_INVITE_*` message | nothing (RPC is atomic) |
| `createUser` fails — email exists | "An account with this email already exists." | reservation deleted; the existing account untouched |
| `createUser` fails — `phone_already_registered` | "That internal phone placeholder is already in use. Nothing was created." | reservation deleted |
| `createUser` fails — anything else | generic error including the Auth message | reservation deleted |
| `createUser` succeeds but the role is wrong | "created without the requested role and has been rolled back" | auth user deleted; a loud, actionable error |
| Audit write fails | success is still reported (the account exists) | audit retried/queued; no data loss |

---

## 4. Permission matrix as implemented

### Business Admin (`business_admin`)

**May:** dashboard, product drafts/editing/submission, inventory, GRN, purchases/vendors, orders and sales, authorised payment recording, fulfilment, returns, retailer operations, approved reports.

**May NOT:** any Super Admin function, invitations or role changes, GST configuration, HSN/GST rate changes, protected cost/pricing, security settings, product approval or publication.

Enforced at three layers: route allowlist, `requireSuperAdmin`/`assert_ca_report_access` in the action, and `current_user_role()` checks inside the RPCs. 0128 also removes the table-level grants that would let the role read protected columns directly.

### Chartered Accountant (`chartered_accountant`) — read-only

**May:** GST preparation reports, purchase/sales tax records, invoice registers, tax-prep exports, authorised financial reports.

**May NOT:** edit anything, change roles or invite, read secrets, read unnecessary PII, or make filing claims.

Every CA report function returns:

```json
{ "preparation_only": true, "filed": false, "gstn_integrated": false }
```

and the UI carries the text **"Preparation data only — not filed returns."**

---

## 5. Readiness verdict

| Gate | State |
| --- | --- |
| Code complete (form, validation, action, audit) | **yes** |
| Database dependencies (0128 roles, 0129 invites, 0131 single-instance index) | **present live** |
| Trigger defect blocking creation | **fixed in repository (0132)** — not yet deployed |
| Phone collision blocking the second account | **fixed in repository (0133)** — not yet deployed |
| Tests | `tests/migration-0131-privileged-profiles-db.test.ts`, `tests/account-actions*.test.ts`, `tests/invite-nonce-0133-db.test.ts` (direct-creation case) — **pass** |
| Real accounts created | **NO — awaiting explicit owner approval** |
| Password chosen by the owner | **not yet — the owner types it in the UI; it is never transmitted to this work** |

**Do not create the real accounts as part of this work.** The code path is ready; the owner runs it.
