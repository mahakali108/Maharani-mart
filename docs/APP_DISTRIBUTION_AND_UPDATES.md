# Android app distribution & automatic updates

**Status: implemented in the repository, NOT applied to production.**

- Migration `0116_app_distribution.sql` and its rollback are review-only. They
  have been executed against a disposable PGlite PostgreSQL 16 harness only.
  Applying them to the hosted Supabase project requires the owner's explicit
  approval.
- This PR did not create, recover, replace, or read a signing key, but a first
  permanent Android signing key **was generated earlier** by PR #146's manual
  Actions Run #403 (`46644418336`, 2026-12-01). Its encrypted backup artifact
  still exists and is scheduled to expire on **2026-12-08**. A later restore
  attempt (Run #404, `47118321105`) failed. The owner reports that the backup
  passphrase was misconfigured, so treat recoverability as unproven; do not
  create a replacement key or delete any backup. No production-signed APK has
  been built or uploaded. See `docs/release/PR147_SECOND_PASS_SAFETY_REVIEW.md`.
- Nothing is deployed, merged, or published to production. The stable URL below
  becomes active only after the migration, the deployment, and a real signed
  release are in place. The implementation branch has a pull request for review.

## 1. What was added

| Surface | Path | Purpose |
| --- | --- | --- |
| Super Admin console | `/admin/app-distribution` | Upload, validate, publish, disable, re-enable, roll back, edit metadata, view history and the release audit log. Linked in the sidebar as **APP DISTRIBUTION & UPDATES**. |
| Public download page | `/download` | Branding, latest version, size, release date, what's new, minimum Android version, install instructions, support contact, previous releases, stable URL and SHA-256. |
| Stable APK URL | `/download/apk` | Never changes. Resolves the currently published release to a 5-minute private-storage signed URL or an approved external HTTPS URL. Uncached, so disable/rollback takes effect immediately. |
| Public Android API | `GET /api/mobile/v1/app-release` | Unauthenticated release metadata for the native update flow. Never returns bucket names, object paths or private material. |
| Database | `0116` | `app_releases`, one-time `app_release_uploads`, append-only `app_release_events`, safe public projections, lifecycle RPCs, one-current-release invariant, private `app-releases` bucket and Super-Admin-only RLS. |
| Native Android | `android/app/.../update/` | Throttled launch/foreground checks, optional/recommended/mandatory UX, resumable failure handling, SHA-256 verification, package/version/signing-certificate verification, Android system installer, install instructions. |

## 2. Release model

- `version_code` is monotonic and unique. A new upload must be greater than every
  previous upload; an installed app is only ever offered a **strictly greater**
  code, so a rollback cannot downgrade a device.
- `min_supported_version_code` is an additional floor: a device below it is
  forced to update even if the release mode is optional/recommended.
- `update_mode` is `optional`, `recommended`, or `mandatory`. "Later" and the
  once-per-release prompt rule do not apply to mandatory releases or devices
  below the floor.
- `is_current` is the one live row. Publishing/rolling back only re-points this
  flag; release history and audit rows are never rewritten.
- All published releases must share one approved signing certificate. The web
  publish/enable/rollback actions fail closed unless the server-side
  `ANDROID_RELEASE_CERT_SHA256` public fingerprint is configured and matches the
  release; the database independently rejects cross-certificate published rows
  and post-publication certificate changes.
- Disabling removes a release from the public projection; the stable link falls
  back to the highest remaining published release, if any. Re-enabling requires
  a previously published row.

## 3. Uploading a release (Super Admin)

1. Build and sign the APK with the **existing production upload identity**.
   `applicationId` must remain `com.maharanitraders.app`, `versionName` must be
   plain `MAJOR.MINOR.PATCH`, and `versionCode` must increase in
   `android/version.properties`.
2. Open **Super Admin → APP DISTRIBUTION & UPDATES**.
3. Choose the signed `.apk` and enter:
   - version name and version code (must equal the APK manifest);
   - release title and notes;
   - minimum supported version (usually `1.0.0` / `1`);
   - update mode;
   - optionally the expected signing-certificate SHA-256. For an uploaded APK
     the server derives the certificate itself; a typed value is only a
     cross-check and is rejected on mismatch.
4. The browser uploads bytes **directly to private Supabase Storage** with a
   one-time signed upload URL. This avoids the Vercel function body limit; the
   service-role key never reaches the browser.
5. The server downloads the object and validates the real container:
   ZIP/APK structure, binary `AndroidManifest.xml`, package name, version
   code/name, `classes.dex`, and a v2/v3 APK Signature Scheme block with exactly
   one signing certificate. It then computes the file size and SHA-256 and
   creates a **draft**. An invalid artifact is refused.
6. Review the draft and press **Publish**. Nothing is public before this step.

External HTTPS releases are supported for operators who already host artifacts
elsewhere, but they require the file size, SHA-256 and certificate fingerprint
to be entered explicitly. Private/link-local URLs and cleartext HTTP are
rejected. The native app still verifies bytes and certificate before install.

## 4. What the Android app does

- `AppUpdateViewModel` checks on launch and on every Activity `ON_START`
  (foreground return), throttled to once per six hours. A failed/offline check
  is silent and never blocks the app.
- The server's release is offered only when `versionCode` is strictly greater
  than the installed `BuildConfig.VERSION_CODE`. A rollback therefore never
  downgrades a device.
- Optional/recommended prompts are shown at most once per release; "Later"
  records that release as dismissed. Mandatory prompts (or a device below the
  minimum supported floor) are a non-dismissible gate only while the release is
  a valid, installable prompt. A download, checksum, certificate, or installer
  failure shows a clear warning with **Retry** and **Continue with installed
  version**; a failed release can never brick the app. A later feed that no
  longer offers the release clears the stale Prompt/Failed state.
- **Update Now** downloads from the stable URL with a dedicated OkHttp client
  that has **no auth interceptor, cookies or bearer token**. Redirects must stay
  HTTPS. Bytes go to app-private storage under a temporary name.
- Before the installer is opened, the app verifies:
  1. exact byte count and SHA-256 against the published values;
  2. the APK's package name equals `com.maharanitraders.app`;
  3. the APK version code/name equals the release row and is newer than the
     installed build;
  4. the APK signing certificate equals **both** the installed app's certificate
     and the published fingerprint.
- Only then is the file renamed to `.apk` and handed to Android's official
  `ACTION_VIEW` package installer through a read-only `FileProvider` grant.
  There is no silent installation, no permission bypass, and no attempt to
  suppress the system Install/Cancel screen. Android 8+ users are sent to the
  system "Install unknown apps" screen with instructions, then return to tap
  Install.
- Accounts, local data, auth tokens, API architecture, the native Compose UI and
  the separately deployed PWA are unchanged.

## 5. Security notes

- RLS: `app_releases`, `app_release_uploads`, and `app_release_events` are not
  readable by anon; ordinary admins have no access. All writes go through the
  Super-Admin check and audited lifecycle functions.
- `current_app_release()` and `app_release_history(int)` are `SECURITY DEFINER`
  but are executable only by `service_role`. The public API and download page
  call them server-side, so PostgREST cannot be used by a browser to reach the
  projection directly. They expose no bucket/path/credential columns.
- Storage policies and the bucket are private. Signed download URLs last five
  minutes and set a friendly filename.
- The audit trigger records upload, metadata update, publish, rollback,
  disable, and enable events; `app_release_events` is append-only (the trigger
  also blocks the table owner in tests).
- The server never sees a private signing key. It records only the public
  certificate fingerprint. Release signing remains the existing human-controlled
  key process in `ANDROID_RELEASE_SIGNING.md`.
- Upload validation is intentionally strict: a v1-only APK is refused because
  Android 7+ direct releases should use APK Signature Scheme v2/v3, and a
  multi-signer APK is refused rather than guessing which certificate is the
  update identity. The same certificate repeated in v2/v3/v3.1 blocks is
  accepted; distinct certificates are rejected.
- On-device signer verification uses the current `apkContentsSigners` set of
  the installed app and downloaded APK. `signingCertificateHistory` is never
  used as the current identity, so a rotated/old certificate cannot pass.

## 6. Migration review and rollback

`supabase/migrations/0116_app_distribution.sql` is additive and idempotent:

- preflight fails if the required `profiles`, `is_super_admin()` or storage
  platform objects are missing;
- no existing table, policy, bucket or row is altered;
- a module-local `app_release_is_super_admin()` wrapper keeps the historical
  `0104` rollback able to drop its helper without a policy dependency;
- rollback: `supabase/rollbacks/0116_app_distribution.down.sql` removes the
  module. It does not delete stored APK objects automatically; export anything
  needed first, then remove objects deliberately.

The migration also explicitly enforces `public = false`, the 150 MB limit and
the two APK MIME types if an `app-releases` bucket already exists; it never
silently accepts a public bucket.

**Do not apply to production without approval.** After approval, apply `0116`
in order, verify with the migration/security audit, then deploy the web/Android
changes through the normal CI path. Configure the server-side
`ANDROID_RELEASE_CERT_SHA256` public fingerprint before publishing; without it
the publish/enable/rollback actions deliberately refuse to run.

## 7. Verification performed in this repository

- `npm run typecheck` — pass.
- `npm run lint` — pass (no errors).
- `tests/app-distribution.test.ts` — synthetic APK/ZIP/binary-AXML/signing-block
  parser, checksum tamper detection, version/package mismatch, unsigned/v1-only
  rejection, v2/v3 certificate extraction, update policy, metadata and URL
  validation.
- `tests/app-distribution-db.test.ts` — real PGlite PostgreSQL: private bucket,
  closed table, service-role-only projections, Super-Admin-only writes,
  monotonic versions, publish/rollback/disable, one current release, audit
  events and permission failures.
- `tests/app-distribution-api.test.ts` — public mobile envelope, absence of
  storage internals, retryable failure shape, stable redirect, external-host
  guard, method guards.
- `tests/app-distribution.test.ts` also covers fail-closed certificate approval.
- `tests/app-distribution-db.test.ts` also covers cross-certificate publish/
  enable rejection, post-publish certificate immutability, and forcing a
  pre-existing public bucket back to private with the required limits.
- Full web suite — 263 files / 3889 tests passed, and the production Next.js
  build compiled `/download`, `/download/apk`, `/api/mobile/v1/app-release` and
  `/admin/app-distribution` successfully.
- Existing migration, Android integrity, design-system and India-date contract
  suites were updated only where the new module legitimately changed their
  expected inventory (new bucket, migration 0116 pin, `MaharaniApi` test
  doubles).

Kotlin tests in `android/app/src/test/.../update/` cover the update decision,
throttling, once-per-release prompts, mandatory behavior, escapable failure
states, same-host HTTPS URLs, malformed release rows, single/multi-signer set
comparison, certificate rotation, and pinned-certificate enforcement. The
sandbox has no JDK or Android SDK, so they run in the repository's manual native
CI. GitHub Actions run `47163479967` passed `testDebugUnitTest`, `lintDebug`,
`assembleDebug`, the independent web typecheck/lint/test/build job, and the
production probe for the blocker-fix head. Its signed-release steps were skipped
because release keystore secrets are not configured; no production-signed APK is
claimed.

## 8. Manual steps still required before calling distribution "ready"

1. Owner approval to apply `0116` to production Supabase.
2. Preserve and verify the key that **already exists** from Run #403 before any
   release build. Download/preserve the encrypted artifact before its
   **2026-12-08** expiry, resolve the owner-reported passphrase problem, and
   prove a `restore` run before setting `ANDROID_RELEASE_BACKUPS_CONFIRMED=true`.
   Confirm the public fingerprint from Run #403's log against
   `ANDROID_RELEASE_CERT_SHA256` (this review could not read Actions
   secrets/variables because the integration token receives HTTP 403). **Do not
   create a replacement key, and do not assume the existing backup is
   recoverable.**
3. Build the signed release in CI and confirm `apksigner verify`, package id,
   version code/name, and certificate fingerprint.
4. Upload that APK in the Super Admin console, verify the derived fingerprint
   matches the release key, publish, and test the stable URL.
5. Install on real Android 7+ devices. Explicitly test:
   - fresh install;
   - upgrade over the existing app with the matching certificate;
   - account/session/local data preservation;
   - optional, recommended and mandatory flows;
   - min-supported-version enforcement;
   - offline behavior and failed-download retry;
   - cancelled install and Android 8+ "Install unknown apps" settings;
   - rollback and disabled releases;
   - refusal of a different-certificate APK and of a downgrade.
6. Only after those pass may the release be described as ready for customers.

See `ANDROID_RELEASE_SIGNING.md` for key custody and
`ANDROID_RELEASE_CHECKLIST.md` for the broader release gate.