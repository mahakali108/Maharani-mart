# Android and commerce E2E verification runbook

**Scope:** safe engineering verification for PR #152. This is not production authorization.

## Native Android debug-only workflow

1. Open **Actions → Native Android Debug APK → Run workflow** on the current PR branch.
2. Leave `debug_only` enabled and do not enable any release-mode inputs. In CLI form:
   `gh workflow run "Native Android Debug APK" --ref <current-branch> -f debug_only=true`
3. Confirm the run checks out the PR head SHA and that the Android job runs `testDebugUnitTest lintDebug assembleDebug`.
4. Confirm the **Upload debug APK** artifact succeeds; download only `maharani-traders-debug-apk`. Do not use or distribute it as a release build.
5. Record run URL, head SHA, test/lint/build results, APK package/version/signing identity, and SHA-256 from the workflow summary. The default debug run must skip all release APK/AAB builds, release keystore handling, production probing, or repository writes.

The workflow's release-only steps require an explicit `debug_only=false`; that mode is not part of this compliance verification. There is no Play Store upload step. The debug APK uses the checked-in default API base URL unless Gradle is passed an explicit safe test override; do not exercise it against a live commerce backend without a separate approved test target.

## Source-level parity review

Review and test these native surfaces alongside the web/PWA APIs:

- Auth: email OTP request/verification, session bootstrap/refresh/revoke, encrypted token persistence and sign-out isolation.
- Commerce: product/pack details, MOQ and quantity validation, cart/quote, order submit/recovery idempotency, and server-side launch-readiness rejection.
- Invoice: mobile invoice API and Android order-detail/download affordances remain fail-closed; no synthetic invoice or tax amount is presented as approved.
- Payment: no payment gateway is used by the local flow; customer payment is directly to AJAY GENERAL. Seller confirmation is not a platform receipt. No live payment or webhook test is implied.

Passing unit tests, lint, or a debug build verifies local implementation only, not parity against the deployed backend or production behavior.

## Staging E2E safety gate

Use only an explicitly identified, isolated staging Supabase project, non-production test account, and sandbox payment credentials if a gateway is ever introduced. Before a real order-flow test, confirm the deployment's Supabase ref is staging and that the account, catalog, inventory, delivery PIN, policy content and all writes are isolated. Exercise catalog/detail, quantity/MOQ/slabs, cart changes, validation, address/PIN delivery checks, order submit/retry/idempotency, admin status handling, notification, and denied invoice behavior on Web/PWA and Android.

Do not use either connected Supabase candidate as staging unless an authorized owner/operator confirms its role and data isolation. Do not run a real customer charge, production order, production write, invoice, migration, or policy publication. If an isolated staging target and test credentials are unavailable, report those E2E cases as **NOT VERIFIED**; local contract/unit coverage is not a substitute.

## Current evidence record — 5 December 2026

- Android debug-only workflow run: [47537748420](https://github.com/mahakali108/Maharani-mart/actions/runs/47537748420), source SHA `22eca29043084b3a03f495d8c50463a859490b91`.
- Android unit tests + `lintDebug` + `assembleDebug`: **passed**. APK identity/version policy verification: **passed**. Workflow-reported SHA-256: `714b5242cc2e44e8ddd54c67925e0a44f66581348e3522c44361520c580ee8d7`.
- Debug artifact `maharani-traders-debug-apk`: uploaded, 15,950,700 bytes (artifact ID `15940905604`, 7-day retention). Debug-only run skipped unsigned/signed release APK/AAB, release keystore inspection/signing, and production probe; no production step ran.
- The first debug run on `a1892e6c3710bd0bc06d3860ade56c0cc7465d29` exposed four stale Compose assertions expecting old `GST` wording. Tests were updated to match the displayed “unverified” tax-field labels; the subsequent run above passed. No tax rates or business data were changed.
- The same workflow's web typecheck/lint/tests/build job passed. Separately, the full local web suite passed 4,064 tests across 283 files; typecheck, lint and production build passed.
- Staging commerce E2E remains **NOT VERIFIED**. The known Vercel deployment is a READY/STAGED PR preview at the SHA above, not production; its Supabase runtime linkage is still unverified. No orders, charges, invoices, migrations, policy publication or production writes were performed.

Record any future staging E2E separately, including exact environment attribution and negative-path results. Never record secrets, bearer tokens, private account details, or customer data here.
