# ROLLBACK AND RECOVERY PLAN — `maharanimaa` (`gbxhmffsbsfhdrfuwurx`)

**Nothing in this plan has been executed.** Production changes so far: **NONE**.

The plan is ordered by *blast radius*, smallest first. Choose the smallest action that actually fixes the problem; a restore is the last resort, not the default.

---

## 1. What each change can be undone with, and what cannot be undone

| Change | Rollback artifact | Reversible? | What rollback costs |
| --- | --- | --- | --- |
| 0131 `uq_profiles_single_privileged_role` | `rollbacks/0131_single_privileged_account_role.down.sql` | **Fully** | Re-allows a second `business_admin`/`CA` profile. No data touched. |
| 0132 §2 `handle_new_user()` | `rollbacks/0132_reconcile_live_single_seller_state.down.sql` | **Fully** (restates 0129's body) | Re-opens **both** Error D causes: signups fail again. |
| 0132 §3 expired staff invitations | **not reversible by design** | **No** | The retired role stays retired. Rows are expired, never deleted; re-opening one would need an owner decision + a new `expires_at`. |
| 0132 §4 guard inside `create_order_atomic` | the captured body (§2c of `SAFE_PRODUCTION_SQL_REPAIR.md`) | **Fully**, if captured | Restores whatever the live body did (still pack-only). Not a data change. |
| 0132 §5 revoked `v2` EXECUTE | the down script (§3 below) | **Fully** | Re-exposes the multi-seller split writer to the API. Do this only to restore a known integration. |
| 0133 `invite_nonce_hash` / `auth_user_id` columns | **left in place** by the down script | columns: additive, inert | Dropping them would erase the record of which invitations were nonce-bound. |
| 0133 `handle_new_user()` nonce branch | `rollbacks/0133_invite_nonce_signup_proof.down.sql` | **Fully** (restates the 0129/0132 body) | Re-opens the invitation defect. |
| 0133 `account_invite_reserve` + 5-arg overload | drop the two functions (§4 below) | **Fully** | New invitations lose the nonce; legacy path remains. |
| Audit rows written by 0132/0133 | **not reversible by design** | **No** | An audit trail that can be rolled back is not an audit trail. |
| Any data row | **nothing here deletes rows** | n/a | The window is DDL-only apart from append-only audit inserts and one `expires_at` update. |

---

## 2. Decision table

| Symptom after the window | First action | Do **not** |
| --- | --- | --- |
| Checkout returns `SELLER_OFFER_LINE_REFUSED` for a legitimate cart | Check the cart line for `seller_offer_id` / `offer_id` keys. A legitimate single-seller cart has none. If the app sends one, fix the app. | "Loosen the guard" or drop the check. |
| Checkout fails for **every** cart | Confirm the caller role: the RPC's first statement requires `auth.role() = 'service_role'`. Then check the §6 grant decision. | Grant to `PUBLIC`/`anon` "to test". |
| Signup fails with `account_invite_email_unverified` | Expected for a **nonce-less** invitation. Revoke and re-invite. | Add a caller-role relaxation — that was the privilege-escalation draft rejected during this work. |
| Signup fails with `phone_already_registered` | A real phone collision, or a privileged profile created before 0133. Inspect `profiles.phone` for the address. | Drop the UNIQUE constraint. |
| Signup fails with `seller_invite_required` | `account_type` in the metadata is not `retailer`. A client is sending the wrong kind. | Re-open the seller signup branch. |
| Invitation link is issued but login says `email_not_confirmed` | Working as designed: the mailbox must be proven. | Set `email_confirm` on the user row by hand. |
| A privileged account exists **twice** | Impossible after 0131; if it happened, the index is missing → §5. | Delete the profile manually. |
| Everything is broken | §6 (full restore). | Patch forward under pressure. |

---

## 3. Rolling back 0132 (order matters)

```sql
-- 3a. restore handle_new_user() (this re-opens Error D — read the header first)
\i supabase/rollbacks/0132_reconcile_live_single_seller_state.down.sql

-- 3b. optionally reopen v2 (ONLY if a known integration needs it)
grant execute on function public.create_order_atomic_v2(
  uuid,uuid,uuid,text,text,jsonb,numeric,numeric,numeric,numeric,uuid,text,numeric,bigint,jsonb,boolean
) to public, anon, authenticated;

-- 3c. the guard: restore the captured body verbatim (§2c of the repair doc)
--     and confirm the md5 equals the value recorded in step 2 of the checklist
```

**Cannot be rolled back:** §3's expired staff invitations (rows are intact; only `expires_at` moved), and the audit rows.

---

## 4. Rolling back 0133

```sql
\i supabase/rollbacks/0133_invite_nonce_signup_proof.down.sql

-- then, ONLY if the columns must go (they are inert, so usually: leave them):
drop function if exists public.create_account_invite(text, public.user_role, integer, text, text);
drop function if exists public.account_invite_reserve(text, public.user_role, integer, text, text);
alter table public.account_invites drop column if exists auth_user_id;
alter table public.account_invites drop column if exists invite_nonce_hash;
```

After §4 the server action must be reverted too, or every new invitation fails (`p_nonce_hash` no longer exists). **Revert the app deploy before the SQL.**

---

## 5. Restoring 0131 (the duplicate-role backstop)

```sql
create unique index if not exists uq_profiles_single_privileged_role
  on public.profiles (role)
  where role in ('business_admin', 'chartered_accountant');
```

If this **fails**, two profiles already hold the same privileged role. Do not delete either; deactivate the unintended one,
record which was intended, and treat the duplicate as a security incident (see `AUTH_DIRECT_ACCOUNT_CREATION_REPAIR.md` §3).

---

## 6. Full restore (last resort)

1. Stop the window; tell the owner.
2. Identify the backup taken in **checklist step 4**.
3. Confirm what will be lost: every write **after** that backup (orders, signups, stock movements, audit rows).
4. Restore through the Supabase dashboard (the operator never types a credential into a document or a chat).
5. After the restore, re-run the **pre-flight snapshot** (§1 of the repair doc) and prove the database is back to the step-3 numbers.
6. Record the incident: what failed, which step, which SQL, which output.

**Data-preservation reality:** this window creates no business rows. A restore is only genuinely needed if something outside this plan went wrong — which is exactly why step 1 of the checklist verifies the project ref and the app's Supabase ref before anything runs.

---

## 7. Recovery rehearsal (do this on a disposable copy, before the window)

- [ ] Take a copy of the schema + a small data sample.
- [ ] Apply 0132 → 0133.
- [ ] Run `rollbacks/0132…down.sql` → verify `handle_new_user()` no longer mentions the nonce, and that a fresh invite insert fails with `account_invite_email_unverified` (proves the old body is back).
- [ ] Restore `create_order_atomic` from the captured body → verify the md5 matches.
- [ ] Re-apply 0132 → 0133 → verify idempotency (a re-run is a no-op).
- [ ] Record the timings; they are the realistic window estimate.

The same sequence is covered by `tests/invite-nonce-0133-db.test.ts` → *"rollback restores the pre-0133 body and re-opens the invite-insert failure"* and `tests/live-single-seller-reconciliation-0132-db.test.ts` → *"rollback restores the 0129 handle_new_user and the previous v2 grants"*, both **passing**.

---

## 8. What must never be used as a rollback

| Forbidden shortcut | Why it is not a rollback |
| --- | --- |
| Dropping/recreating a table "to get a clean state" | Destroys customers, orders, stock and invoices. |
| `TRUNCATE` of `audit_logs`, `super_admin_audit_logs`, `account_invites` | Destroys the only record of privileged actions. |
| `alter table … disable row level security` | Turns every table into a public read/write surface. |
| `alter table … disable trigger` | Silently removes the guarantees this window installed. |
| Granting to `PUBLIC`/`anon` to "test connectivity" | Exposes a server-only writer to the internet. |
| Re-applying 0126 "to restore the old behaviour" | Re-opens the marketplace the owner closed. |
| Editing `auth.users` by hand to confirm an email | Bypasses the verification the platform depends on. |
