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

## Current evidence record

Append the actual GitHub Actions run ID/URL, commit SHA, artifact link, artifact checksum, and exact passed/skipped test counts after a successful manual debug-only run. Record any staging E2E separately, including the exact environment attribution and negative-path results. Never record secrets, bearer tokens, private account details, or customer data here.
