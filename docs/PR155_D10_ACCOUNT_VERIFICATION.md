# PR #155 — D-10 account verification (Business Admin + CA)

**Status: ADDRESSES RECORDED, OWNERSHIP NOT VERIFIED, NOTHING CREATED.**

No account exists, no invitation exists, no invitation has been sent. This
document is the checklist that must be completed **before** the owner authorises
the first invitation, and the record of what the verification will look like when
it is done. Nothing here has been executed against production.

Read-only re-verification of the hosted project (`fhrmsrumsraprvutrpeo`,
2026-12-11T14:57:45Z):

| Reading | Value |
| --- | --- |
| `auth.users` | **0** |
| `public.profiles` | **0** |
| `public.sellers` | **0** |
| distinct profile roles present | `[]` |
| `public.account_invites` | **does not exist** (migrations 0123 → 0130 not applied) |

With zero users, zero profiles and no invitation table, **no conflict is possible
today** — and no account can be activated either. Both statements are true at
once, and the second is the reason nothing may be executed yet.

---

## 1. The two addresses, exactly as the owner supplied them

| Person | Business role | Address | Evidence of ownership |
| --- | --- | --- | --- |
| **Ajay Kumar** — proprietor of AJAY GENERAL (the seller) | `business_admin` | **`Maharaniownerb2b@gmail.com`** | **none yet** |
| **Chartered Accountant** — external, restricted | `chartered_accountant` | **`maharanicab2b@gmail.com`** | **none yet** |

The CA address was corrected by the owner in commit `a9a1217`
(`docs: correct owner-confirmed CA email in D-10`). Every document in this
repository now carries `maharanicab2b@gmail.com`; a test
(`tests/pr155-backup-restore-scripts.test.ts`) fails if the superseded spelling
ever comes back.

**Ayush Kumar remains the sole Owner / Super Admin (D-11).** No second Super
Admin is created, invited or assigned — not "temporarily", not "for backup".

---

## 2. Proving mailbox ownership without anyone sharing a secret

The rule for this PR is absolute: no password, OTP, recovery code, session token
or `service_role` key is ever pasted into an issue, a PR comment, a document or a
chat. Ownership can still be proven, because **control of a mailbox is
demonstrated by being able to send and receive with it**, not by disclosing
credentials.

Recommended method — round trip, owner-performed, evidence is a header screenshot
with the password field never visible:

1. **Outbound.** From each of the two mailboxes, send one message to the owner's
   own primary address (`ayushsahu8987@gmail.com`) with the subject
   `MAHA BAZAR D-10 <address> <YYYY-MM-DD>` and body `ownership probe`.
2. **Inbound.** From the primary address, reply to that same message.
3. **Confirm receipt** in each mailbox.
4. **Record** in PR #155: the two subjects, the dates, and a screenshot of each
   inbox row. No credentials, no OTP, no recovery codes, no full headers that
   carry a session token.

Acceptable alternative if the owner prefers: sign in to each mailbox in the
browser, open the account-security page, and screenshot the address shown there
with the recovery details masked. What matters is that **the owner, not the
agent, performs the proof** and that the artefact shows control of that mailbox.

Explicitly **not** acceptable: writing "I own these mailboxes" in a comment with
no artefact; forwarding a password-reset link; pasting an OTP; forwarding the
full raw message including its auth headers.

---

## 3. Conflict checks (read-only, safe, no personal data)

Run against the hosted project **immediately before** inviting — not once now and
again in a week. Expected result today: three empty result sets.

```sql
-- 1. an account already using either address?
select id, email, created_at from auth.users
 where lower(email) in (lower('Maharaniownerb2b@gmail.com'), lower('maharanicab2b@gmail.com'));

-- 2. a live or expired invitation already pointing at either address?
select id, email, role, invited_at, expires_at, consumed_at, revoked_at
  from public.account_invites
 where lower(email) in (lower('Maharaniownerb2b@gmail.com'), lower('maharanicab2b@gmail.com'));

-- 3. a profile already holding a privileged role?
select p.id, p.role, u.email
  from public.profiles p join auth.users u on u.id = p.id
 where p.role in ('super_admin','admin','business_admin','chartered_accountant');
```

**Any row returned is a stop condition.** An existing account is never re-roled,
never "upgraded", never reused: the owner decides, in writing, what happens next.
The queries return only ids, addresses and timestamps — no customer or order data.

A second conflict class is checked in the deployment step, not here: the invited
address must not already belong to a **retailer or seller** account, which
`0129`'s unique partial index and role assertion enforce at the database level
and `tests/accounts-invitations-db.test.ts` pins.

---

## 4. What each role may and may not do

Everything below is enforced **server-side and in RLS**, not in the UI. The
client-side checks are a courtesy; the policy is the boundary.

### Business Admin — Ajay Kumar

| Allowed | Refused (and refused by which layer) |
| --- | --- |
| Daily orders, stock, GRN, purchase and vendor records, fulfilment | Publishing a product — `products` insert stays admin-only, 0052's column guard intact |
| Create and edit **product drafts**, submit for review (`0130`) | Setting SKU, retail price, purchase cost, GST rate or HSN at any point |
| Read dashboards and the approved reports | Approving or rejecting a draft — `approve_product_draft` requires `is_super_admin()` |
| Record payments against existing orders | Changing security settings, secrets or integrations |
| | Inviting users, changing roles, or any `super_admin` capability |

The draft workflow is where "Ajay can propose, only Ayush can commit" becomes
literal: `submit_product_draft` hands the row over, `approve_product_draft`
**supplies** the commercial fields from the owner's own input, and the product
lands `is_active = false` because the 0086 compliance review still gates selling.

### Chartered Accountant — restricted, read-only

| Allowed | Refused |
| --- | --- |
| Read GST preparation reports, purchase/sales tax records, invoice registers | **Every** insert, update and delete |
| Download the preparation CSV | Role changes, invitations, profile edits |
| | Any customer identity beyond what a filing needs; no wallet, order or payment mutation |

Every CA payload keeps `preparation_only = true`, `filed = false`,
`gstn_integrated = false`, and the UI states **"Preparation data only — not filed
returns."** No GSTIN, HSN, rate, TCS or invoice number is invented anywhere in
this system; nothing in PR #155 enables statutory filing.

### The tests that pin the refusals

| Behaviour | Test |
| --- | --- |
| CA cannot change price, GST rate or HSN | `tests/ca-authorization-db.test.ts` |
| CA cannot insert orders, stock, payments or returns | `tests/ca-authorization-db.test.ts` |
| CA cannot change its own role or reactivate itself | `tests/ca-authorization-db.test.ts` |
| CA report payload keeps the three flags | `tests/ca-authorization-db.test.ts` |
| Business Admin cannot invite or self-expand | `tests/accounts-invitations-db.test.ts` |
| Invitations: single use, expiry, revocation, role assertion, unverified address refused | `tests/accounts-invitations-db.test.ts` |
| Role homes, allowlists and page guards | `tests/account-roles-and-permissions.test.ts`, `tests/page-permission-guards.test.ts` |
| Super Admin bootstrap refuses non-allowlisted or unconfirmed addresses | `tests/super-admin-bootstrap-db.test.ts` |
| Draft write guard, owner-only approval, inactive product | `tests/product-drafts-db.test.ts`, `tests/product-draft-actions.test.ts` |

---

## 5. Security and recovery checks required **before** activation

These are prerequisites, not formalities — an account with Business Admin rights
on a system with no recovery path is a risk nobody can undo from inside the app.

| # | Check | Status |
| --- | --- | --- |
| 1 | Owner/Super Admin recovery method documented and rehearsed (`docs/PR155_SUPER_ADMIN_RECOVERY.md`) | **documented; rehearsal pending owner** |
| 2 | Recovery email reachable and owned by Ayush Kumar | **owner to confirm (same round-trip method as §2)** |
| 3 | No role escalation path: invitations require `super_admin`; profiles guarded by 0052 + 0128 trigger | **enforced; tested** |
| 4 | RLS enabled on every table (138/138 at last reading) and server-side authorisation on every action | **enforced; tested** |
| 5 | Negative permission tests for Business Admin and CA | **present and green** |
| 6 | Sensitive actions written to `audit_logs`, RPC actions also to `super_admin_audit_logs` | **enforced; tested** |
| 7 | No client-side-only enforcement | **verified** — every refusal also has a DB-level test |
| 8 | Fail-closed invoice/compliance safeguards untouched | **verified** — 0086 gate and `tax-invoice-readiness.ts` unchanged |

Until 1 and 2 are signed off by the owner, **D-10 stays unverified** even though
the code is ready.

---

## 6. Owner action checklist (in order, nothing skipped)

- [ ] 1. Confirm the two addresses character-for-character with the owner.
- [ ] 2. Complete the §2 round trip for `Maharaniownerb2b@gmail.com`.
- [ ] 3. Complete the §2 round trip for `maharanicab2b@gmail.com`.
- [ ] 4. Confirm the Super Admin recovery email is reachable, and rehearse the recovery path.
- [ ] 5. Provide the recovery point / backup evidence required by D-08 (see `docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md`).
- [ ] 6. Authorise the migration window (D-09) separately — invitations cannot precede 0128/0129/0130 being applied.
- [ ] 7. Re-run the §3 conflict queries; all three must return zero rows.
- [ ] 8. Authorise the two invitations **separately and in writing** (they are two distinct decisions).
- [ ] 9. After each invitation: sign in, change the password, then run the verification steps listed in `docs/BUSINESS_ADMIN_AND_CA_ACCESS.md` §4.
- [ ] 10. Record invitation IDs, account ids and the verification results in the audit register.

Steps 2–10 are owner actions. This PR performs none of them, and no code change in
it can substitute for them.
