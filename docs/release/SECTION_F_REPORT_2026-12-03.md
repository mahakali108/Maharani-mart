# Section F — close-out report, 3 December 2026

Branch `arena/c496ab3f-maharani-mart`, head `bac79c35820a49a66a3e4bb0111c36fd03a51c87`,
PR [#148](https://github.com/mahakali108/Maharani-mart/pull/148) — **OPEN, MERGEABLE**.

This report states what is **proven**, what is **prepared but not executed**, and
what is **blocked on something outside this repository**. It does not claim a
production change, a deployment or a device test that did not happen. Nothing was
merged, deployed or migrated while producing it.

---

## 1. The gate, at this head

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `eslint .` | clean |
| `vitest run` (full) | **278 files / 4,035 tests passing** |
| CI on PR #148 | Vercel Preview Comments **SUCCESS**; "Supabase Preview" **SKIPPED** (see §5) |
| Production web | `GET /api/health` → `{"status":"ok","database":"reachable"}` |
| Android device / store | **not tested, not submitted** (see §4) |

The suite grew from 3,932 to 4,035 tests since the last status note. The addition
is §2.

---

## 2. The customer → admin journey now runs to the last honest step

`tests/full-journey-product-to-order-db.test.ts` stopped at `confirmed`. The new
`tests/admin-order-journey-db.test.ts` (19 tests) carries the same journey
through accept → processing → packed → **dispatch** → **delivery with the
door-step OTP** → **the seller confirms the cash arrived**, and then through the
two escape hatches a real shop needs: cancellation before dispatch, and a return
after delivery.

Every guarded step goes through the RPC that owns it — `dispatch_order_atomic`,
`complete_delivery_atomic`, `return_delivery_to_warehouse_atomic`,
`cancel_order_coins_atomic`. A bare status `UPDATE` is refused by a database
trigger, and the test asserts those refusals (`FULFILMENT_GUARD`,
`CANCEL_GUARD`), so removing a guard fails the suite rather than passing quietly.

Three measured facts, each of which corrected a wrong assumption in the first
draft of the test:

- **Stock is consumed when the order is placed, not at dispatch.** The order RPC
  reserves it. Dispatch runs `consume_order_stock` against an order that is
  already accounted for and does **not** deduct a second time. The assertion
  compares the pack's stock against the units its live order lines claim, so it
  stays true as other orders exist.
- **RLS denies a non-owner by filtering**, returning zero rows and no error. The
  fulfilment guard raises. A test that only catches errors would miss the first
  kind of refusal; the tamper test asserts the order is still `pending` instead.
- **Delivery assigns the dispatcher by default.** Completing the delivery
  requires the task to be reassigned to the rider who will stand at the door —
  the database refuses `DELIVERY_COMPLETE:NOT_ASSIGNED` otherwise. This is real
  product behaviour and the test now performs the reassignment explicitly.

### Delivery is fulfilment, not payment

This is the point of migrations `0120`/`0121`, and the journey proves it in
order:

1. a delivered order has **no** confirmation row — it reads honestly as "the
   seller has not confirmed receiving payment";
2. the seller confirmation creates the attestation, and **no** coin credit: the
   customer's `retailer_wallet_ledger` stays empty;
3. the platform records **nothing** — `payment_collections` stays at zero, so the
   platform never claims money it did not see;
4. recording the same confirmation twice is refused;
5. a later return restores the stock **without erasing the attestation** — the
   seller genuinely received that money, and a return is a separate later fact.

The stale comment in the original journey test that placed money in
`payment_collections` (0044) is corrected, and that test now checks the 0120/0121
table as well.

---

## 3. The wording sweep is complete

The ten Section A items, with item 7 finished this round:

- `distributor|Distributor` in `app/`, `lib/` and `components/` (excluding
  `lib/legal/content.ts`, which is versioned legal copy): **0** occurrences,
  down from 46 across 32 files. The customer-facing word is now "support team",
  "Maha Bazar" or "seller", as the surrounding sentence requires.
- Coin copy that described coins as a "shop balance" or a money screen is
  rewritten in the same pass: coins are a **promotional discount**, not money and
  not stored value, they are never bought, and the cash on delivery is paid to
  **Ajay General**.
- Item 4 (the admin sees the seller's confirmed amount, method and time) is
  present at `app/admin/orders/[id]/page.tsx` via `paymentConfirmation`.

---

## 4. Android — built by CI, not signable or installable from here

The Android app is structurally the same product as the PWA: it is a native
Kotlin/Compose project under `android/`, `applicationId com.maharanitraders.app`,
and `API_BASE_URL` defaults to `https://maharanitraders.vercel.app/` — the same
backend the web app uses. Parity is therefore by construction, not by a parallel
implementation.

What exists, measured from CI run `37959400861` at head `d6ec741`:

| Artifact | Size |
|---|---|
| `app-debug.apk` | 16,371,253 B |
| `app-release-unsigned.apk` | 2,849,725 B |
| `app-release.aab` | 6,409,691 B |

**No signed, distributable artifact exists.** Blocked on three separate things:

1. **No JDK, no Android SDK, no Gradle in this environment.** `./gradlew` is
   present but there is no Java to run it, and `ANDROID_HOME` is unset. The app
   cannot be built, signed or installed on a device from here.
2. **Signing credentials unconfirmed.** `android/app/build.gradle.kts` reads the
   keystore path and passwords only from `RELEASE_KEYSTORE_PATH`,
   `RELEASE_KEYSTORE_PASSWORD`, `RELEASE_KEY_ALIAS` and `RELEASE_KEY_PASSWORD`.
   `gh secret list` returns **403 Resource not accessible by integration**, so
   whether those secrets exist in the repository cannot be checked from this
   session. See `docs/ANDROID_RELEASE_SIGNING.md`, which is marked BLOCKED.
3. **Auto-triggers disabled.** `.github/workflows/android-apk.yml` now runs on
   manual `workflow_dispatch` only, so no fresh artifact is produced by a push.

Play Console has not been started. A directly downloadable APK is the only
feasible channel at present, and it still needs item 2 resolved.

---

## 5. Blocked outside this repository

These are not code problems and cannot be closed by writing code.

| Blocker | Evidence | Consequence |
|---|---|---|
| **Production Supabase project unreachable** | `get_project("fhrmsrumsraprvutrpeo")` → **403** on every attempt; the project is absent from the connected account | migrations `0118`–`0121` cannot be applied or verified by me |
| **`NEXT_PUBLIC_SUPABASE_URL` in Vercel is write-only** | `get_env_var tiWTXGjIuqk45qIP` → `type: sensitive, decrypted: false`; store `store_eAvaTn4INHhuJmf4`, integration `oac_VqOgBHqhEoFTPzGkPd7L0iH6` | I cannot confirm **which** database production targets. It is not guessed here |
| **GitHub Actions secrets unreadable** | `gh secret list` → 403 | Android signing section of §4 cannot be closed |
| **Production content ≠ this branch** | `maharanitraders.vercel.app/legal` publishes **one** policy (GST/Pricing/Invoice v1.0, effective 14 Nov 2026); `/legal/marketplace-disclaimer` falls through to the generic "not available right now" page | the new policy set and this branch's work are **not** live; nothing in this report should be read as "deployed" |
| **Preview alias is SSO-gated** | `maharanitraders-git-arena-c496ab3f-…vercel.app` returns the Vercel login page | this is a protection setting, not a deployment failure |
| **Approvals outstanding** | GST/CA sign-off, legal review, Shivani's review; ordering readiness gate has 6 categories still not `approved` | ordering must not be switched on in production |
| **Migrations not applied** | `0118`–`0121` exist in the repo only | next free number is **0122** |

---

## 6. What to do next, in order

1. **Reconnect the production Supabase project** (or add the org that owns it) so
   `0118`–`0121` can be reviewed against the live schema. Until then the ledger
   gap first described in `docs/release/LAUNCH_STATUS_2026-12-03.md` §2 stays open.
2. **Confirm or set the four `RELEASE_KEYSTORE_*` secrets**, then run
   `android-apk.yml` by hand to produce a signed APK.
3. **Collect the GST/CA, legal and Shivani approvals**, then apply the migrations
   in an approved window, one file at a time, verifying after each.
4. Only after 1–3: merge #148, then #147.

## 7. What was not done

Not merged. Not deployed. No migration applied. No secret set. No keystore
created (creating one without the owner present would produce a key nobody can
use or rotate safely). No claim is made that production shows any of this work.
