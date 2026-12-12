# AUTH INVITATION ROOT CAUSE — Error D

**Symptom reported by the owner**

> The invitation was recorded but the Auth server did not issue a link (Database error saving new user).

Earlier, the same flow also surfaced as `42501 account_invite_email_unverified`.

**Project:** `maharanimaa` — ref `gbxhmffsbsfhdrfuwurx`
**Conclusion up front:** there are **two independent server-side defects**, not one. Neither is a Supabase setting, an email template, an SMTP problem, or a client bug. Both are in the signup trigger. Both are fixed in the repository (0132 + 0133) and **neither is applied to production**.

---

## 1. Where the error text comes from

GoTrue wraps the failure of `INSERT INTO auth.users` as:

```go
// supabase/auth internal/api/signup.go
if terr = tx.Create(user); terr != nil {
    return apierrors.NewInternalServerError("Database error saving new user").WithInternalError(terr)
}
```

Any exception raised by an `AFTER INSERT` trigger on `auth.users` therefore reaches the owner as exactly that sentence — with the real cause only in the project's Auth logs. That is why the message looks like an Auth failure while the defect is entirely in SQL.

The phrase *"The invitation was recorded but the Auth server did not issue a link"* is this repository's own wrapper, in `lib/accounts/actions.ts`, around the failed `generateLink` call — it correctly reports that `account_invites` has a row (step 1 succeeded) and that the Auth user was never created (step 2 failed).

---

## 2. Cause 1 — the trigger reads a table that does not exist

`public.handle_new_user()` in the live project contains:

```sql
if exists (
  select 1 from public.seller_account_invites i
   where i.email = lower(btrim(new.email)) and i.consumed_at is null
) then
  raise exception 'seller_invite_required' using errcode = '42501';
end if;
```

`public.seller_account_invites` was created by migration **0126**, which was never applied to this project (it cannot apply — see `MIGRATION_RECONCILIATION_PLAN.md`).

PostgreSQL resolves the relation when the branch is reached, so **every** insert into `auth.users` with an email raised:

```
42501  permission denied for table seller_account_invites
```

This is not specific to invitations: retailer signup, staff signup and the Auth Admin API were all affected.

**Reproduced:** `tests/live-single-seller-reconciliation-0132-db.test.ts` → *"live handle_new_user raises ERROR 42501 on that table; 0132 removes the dependency"* (it drops the table on a 0129-shaped database, asserts the failure, applies 0132, and asserts the same signup now creates an ordinary retailer).

**Fixed by:** 0132 §2 (trigger no longer references the table) + §8 postcondition (`position('seller_account_invites' in prosrc) = 0`).

---

## 3. Cause 2 — `invited_at` is set AFTER the INSERT that fires the trigger

0129/0132 accept an invitation only when the new auth row already has `email_confirmed_at` **or** `invited_at`. The Auth server does not set either during the INSERT.

From `github.com/supabase/auth`, `internal/api/mail.go` (invite / `generateLink` path):

```go
case mail.InviteVerification:
    if user != nil {
        if user.IsConfirmed() { return DuplicateEmailMsg }
    } else {
        createdUser = true
        user, terr = a.signupNewUser(tx, inviteUser)      // ← INSERT; the AFTER INSERT trigger runs HERE
        ...
    }
    user.ConfirmationToken = hashedToken
    user.ConfirmationSentAt = &now
    user.InvitedAt = &now
    terr = tx.UpdateOnly(user, "confirmation_token", "confirmation_sent_at", "invited_at")  // ← LATER
```

And `invite.go` confirms the same shape for `POST /invite`: `signupNewUser(tx, user)` inside a transaction, with `sendInvite` (which performs the `invited_at` update in `mail.go`) called afterwards.

**Therefore:**

| Moment | `email_confirmed_at` | `invited_at` |
| --- | --- | --- |
| INSERT (trigger fires) | NULL | **NULL** |
| Subsequent UPDATE (no trigger) | NULL | set |

The trigger's proof can never be satisfied on the insert, so it raises `account_invite_email_unverified` (42501), the Auth transaction rolls back (user row, identity, email), and `generateLink` returns the error the owner saw.

### 3.1 Why "check the caller" is not a fix either

The obvious alternative — *"only trust the Auth server"* — does not work. GoTrue connects as the same privileged role for an **admin invite** and for a **stranger's public `/signup` of somebody else's address**. An early draft of 0133 did exactly this, and its own test caught a `business_admin` profile being minted for a nonce-less invitation typed into a public signup. That draft was discarded; the shipped design requires a **secret**.

### 3.2 Related fact: an existing unconfirmed user is reused

`invite.go` sets `isCreate = false` when the address already exists and is **not** confirmed, and simply re-sends the invite. So a retry does not create a second auth row, and the trigger does not fire again — there is no duplicate-user path to fix here, only a first-insert path to unblock.

---

## 4. The shipped repair

**0133 — nonce-bound invitations** (see `MAHARANIMAA_DATABASE_FORENSIC_AUDIT.md` §5.3 for the full rationale):

1. `account_invites.invite_nonce_hash` (sha256 hex) + `auth_user_id`.
2. `lib/accounts/actions.ts`: 32 random bytes → **hash** to the RPC, **raw nonce** to `generateLink({ options: { data: { account_invite_nonce } } })`. The nonce is never stored, logged, shown or placed in a URL.
3. `handle_new_user()`: accept the invite only if `sha256(supplied) = stored`, clear the hash in the consuming UPDATE (one-time), then assign the invited role.
4. Nonce-less invites (pre-0133, or via the retained 4-argument RPC) keep the **strict** 0129 rule: they need an already-confirmed/invited row. Correct for direct creation, fail-closed for a fresh public insert.
5. Every consumption writes an append-only `super_admin_audit_logs` row: `{invite_id, email, role, auth_caller}`. No password, token, link or nonce.

### 4.1 A second blocker found while testing

`profiles.phone` is `UNIQUE NOT NULL`, and the separated accounts are created **without** a phone (direct creation uses an internal placeholder; an invitation carries no phone field). A second privileged profile raised `phone_already_registered`, so the CA account could never be created even after the trigger was fixed.

0133 now derives `__privileged_<role>_<id>__` for non-retailer/non-staff rows. The constraint is untouched; no real Indian mobile number can collide with that shape.

---

## 5. What is deliberately preserved

| Property | Still true after 0133? | How it is proven |
| --- | --- | --- |
| Email verification is required | **Yes** | password grant returns `email_not_confirmed` for an unconfirmed address (GoTrue `token.go`); the invite link must still be clicked |
| A public signup cannot squat an invitation | **Yes** | no nonce → `account_invite_email_unverified` |
| A public signup cannot guess the nonce | **Yes** | 256-bit secret, compared as a digest; a wrong nonce is refused |
| An API role cannot create a privileged account | **Yes** | `anon`/`authenticated` have no INSERT on `auth.users`; the tests assert `permission denied` |
| Roles never come from `user_metadata` | **Yes** | `account_type` can only narrow to retailer; a claimed `role` key is never read |
| Expired/revoked invitations create nothing | **Yes** | `account_invite_inactive`, row retained |
| One live invitation per address | **Yes** | `uq_account_invites_pending_email` untouched |
| Append-only audit | **Yes** | consumption row added, never updated or deleted |
| Direct creation stays possible | **Yes** | `createUser({ email_confirm: true })` satisfies the strict rule |

---

## 6. Verification performed

| Test | File | Result |
| --- | --- | --- |
| GoTrue invite call order (INSERT with `invited_at` NULL → later UPDATE) | `tests/invite-nonce-0133-db.test.ts` | **pass** |
| CA role, no retailer row, one audit row, no nonce/password/token in the payload | same | **pass** |
| Re-invite of an existing unconfirmed address → one user, one profile | same | **pass** |
| Distinct placeholder phones for both separated accounts | same | **pass** |
| Missing nonce refused; wrong nonce refused | same | **pass** |
| API-role caller refused | same | **pass** |
| Nonce-less invite refused for a fresh insert | same | **pass** |
| Nonce-less invite works for direct creation (`email_confirm: true`) | same | **pass** |
| Expired invite refused, row retained | same | **pass** |
| `user_metadata` role forging refused | same | **pass** |
| Retailer signup unchanged | same | **pass** |
| Rollback restores the old body and re-opens the defect (by design) | same | **pass** |
| Existing invitation suite (31 tests) | `tests/accounts-invitations-db.test.ts` | **pass** |
| Live divergence (42501 on the missing table) | `tests/live-single-seller-reconciliation-0132-db.test.ts` | **pass** |

---

## 7. What this does NOT claim

* It does not claim the live Auth server has been tested — PGlite is a stub, and the GoTrue behaviour above is read from its source, not exercised against `gbxhmffsbsfhdrfuwurx`.
* It does not claim the invitation **email** will be delivered: SMTP/rate limits are a hosted-Auth concern outside this repair, and nothing here was sent.
* It does not claim any of this is live. **Production changes: NONE.**
