# PR #147 second-pass safety review

Date: 2026-12-03. Scope: signing-key history, Android update safety, stable
download authorization, rollback, and migration/RLS. This review did not merge,
deploy, apply a migration, create a key, change secrets/variables, or modify
production settings.

**Blocker-fix update:** the three implementation findings in section 3 are now
fixed on the PR branch with regression tests. The signing-key recovery finding
remains open and is a release blocker. See section 4 for the resolution log.

## 1. Signing-key history — confirmed facts

- PR #146's branch `arena/1f8a5c02-maharani-mart` (head `7aacd849`) was used for
  manual Actions **Run #403**, database id `46644418336`, on 2026-12-01.
- The `mobile-signing / signing` job **succeeded**. Its step list shows
  `Create first permanent key and encrypted backup` and
  `Upload encrypted backup for owner download` both succeeded, while
  `Restore and check approved certificate`, `Build release APK`,
  `Verify release APK`, and `Upload verified release` were skipped.
- A first permanent RSA-4096 PKCS12 signing key was therefore generated. The
  runner cleanup step also succeeded. No signed APK was produced by Run #403.
- The encrypted transfer artifact `maha-encrypted-key-backup` (artifact id
  `15510351220`, 6,321 bytes) was created at 2026-12-01T16:08:48Z and was still
  reported unexpired at review time. It is scheduled to expire at
  **2026-12-08T16:08:47Z**. It is not a durable backup.
- Manual Run #404 (`47118321105`, 2026-12-03) ran the restore path and
  **failed** at `Restore and check approved certificate`. The workflow
  deliberately suppresses underlying error details, so the accessible evidence
  cannot distinguish a bad passphrase, missing/altered ciphertext, or a
  missing/mismatched approved fingerprint.
- PR #146's description still says no signing key was generated. That statement
  is stale and must not be relied on.
- The owner reports that the encrypted-backup passphrase was misconfigured.
  Therefore the backup must be treated as **not recoverable until a restore is
  proven**. This review did not attempt to create a key, change the passphrase,
  modify the backup secret, or delete the artifact.

## 2. Fingerprint and current secret configuration — limits of verification

The create step prints the public certificate SHA-256 to its job log. The log
is hosted on `results-receiver.actions.githubusercontent.com`, which is not
reachable from this sandbox, and no fingerprint is recorded in the repository.
The certificate fingerprint therefore could **not** be compared against the
registered `ANDROID_RELEASE_CERT_SHA256` value from accessible evidence.

The GitHub integration token can read runs, jobs, and artifact metadata, but
repository and environment Actions secrets/variables endpoints return HTTP 403
("Resource not accessible by integration"). Current secret names, presence, and
configuration status could therefore not be enumerated. No secret value was
read or revealed. The owner must verify, without pasting values into chat:

- `ANDROID_RELEASE_BACKUP_PASSPHRASE` is the exact passphrase used for the
  artifact, or the artifact is otherwise recoverable;
- `ANDROID_RELEASE_ENCRYPTED_BACKUP` is the complete unmodified artifact text;
- `ANDROID_RELEASE_CERT_SHA256` equals the public fingerprint printed by Run
  #403;
- `ANDROID_RELEASE_BACKUPS_CONFIRMED` remains false/unset until an independent
  restore succeeds.

Historical inference only: because Run #403's `create` step succeeded, its
passphrase passed the workflow's length/ASCII checks, and the script's guards
found no existing encrypted-backup secret, keystore secret, or approved
certificate variable at that time. This says nothing about their current state.

## 3. PR #147 implementation review

### Confirmed correct

- **Package and version checks.** `applicationId`/package is
  `com.maharanitraders.app`; the server derives the APK package/versionCode from
  binary AXML; the database enforces unique, increasing version codes; the
  Android policy offers only a strictly greater code; the verifier requires
  APK code == release row and > installed code, and checks versionName too.
- **Certificate extraction.** Server parsing accepts one distinct public
  certificate across v2/v3/v3.1 blocks, rejects unsigned/v1-only and
  distinct-multi-signer APKs, and records SHA-256 of the DER certificate.
- **On-device certificate gate for the normal single-signer app.** The archive
  certificate must equal the installed app certificate and the published
  fingerprint before the installer is opened. This is in addition to exact file
  size and SHA-256 checks.
- **Stable download and storage authorization.** `/download/apk` is dynamic and
  `no-store`; the private bucket is read with service role; downloads use a
  five-minute signed URL. The public API/projection does not expose bucket or
  object paths. External fallback URLs are HTTPS-only and revalidated.
- **Rollback.** Rollback re-points `is_current` to a previously published row
  without rewriting history. The Android policy refuses a code <= installed, so
  rollback cannot downgrade a device.
- **Official installer.** The verified APK is shared through a non-exported
  FileProvider with a one-time read grant and `ACTION_VIEW`; Android's
  Install/Cancel UI and "Install unknown apps" consent are still required.
- **RLS shape.** Anon/authenticated table access is revoked; super-admin-only
  policies use the module wrapper; public projections execute only through the
  service role; lifecycle functions enforce Super Admin; audit events are
  append-only.

### Findings and fixes

1. **RESOLVED: mandatory mode can no longer permanently trap users on an
   invalid release.**
   `AppUpdateState.Failed` is non-dismissible when `offer.mandatory` is true,
   and `dismissFailure()` refuses to dismiss it. Verification failures (wrong
   signing certificate, checksum/size mismatch, malformed release, no package
   installer) therefore leave a non-dismissible gate with no way to continue
   using the installed app. A wrong first-release certificate would trap every
   affected device until an administrator changes the server row. Checks can
   also be six hours apart.
   **Fix:** `AppUpdatePolicy.isBlockingGate()` returns false for every Failed
   state. The failure dialog now shows a clear warning plus Retry and
   "Continue with installed version". `AppUpdateViewModel` clears stale
   Prompt/Failed state when the feed no longer offers the release or the prompt
   is no longer eligible, and never clobbers an in-flight download/install.
   Valid mandatory prompts remain non-dismissible.

2. **RESOLVED: signer comparison uses current signers, not history.**
   `ApkInstallVerifier` now builds current signer sets from
   `apkContentsSigners` (API 28+) / `signatures` (older) and requires exact set
   equality. `evaluateSignerGate()` enforces one pinned release certificate.
   `signingCertificateHistory` is no longer consulted. Single-signer,
   multi-signer, certificate-rotation, historical-certificate and
   pinned-certificate regression tests were added.

3. **RESOLVED: existing bucket conflict is enforced private.**
   The migration now uses `on conflict (id) do update` to force
   `public = false`, the 150 MB limit and the two APK MIME types. A PGlite
   regression test creates a public bucket before applying 0116 and proves it
   is converted to the required private configuration.

4. **OPEN: release gating depends on unverified key recovery.**
   Until the fingerprint and restore are proven, no production-signed APK can
   be trusted for publication. This is a release blocker, not something PR
   #147 can solve in code.

### Publishing safety added with the fixes

- Web publish/enable/rollback actions call `checkCertificateApproval()` and
  fail closed unless the server-side `ANDROID_RELEASE_CERT_SHA256` public
  fingerprint is configured and matches the release certificate.
- The database independently rejects a published row whose certificate differs
  from another published row, and rejects certificate changes to a published
  row. Rollback to a different historical identity is therefore blocked.
- The first publish remains a deliberate owner action: the approved
  fingerprint must be configured before any release can be published through
  the application.

## 4. Resolution log

| Finding | Status | Evidence |
| --- | --- | --- |
| Mandatory invalid release trap | Resolved in code | `AppUpdatePolicy.isBlockingGate`, `AppUpdateViewModel.clearInactivePrompt`, escapable `FailureDialog`; `AppUpdatePolicyTest` |
| Current signer verification | Resolved in code | `ApkInstallVerifier` current-signer sets; `AppUpdateSignerTest` |
| Public bucket conflict | Resolved in code | `0116` conflict update; `app-distribution-db.test.ts` |
| Cross-certificate publishing | Resolved in code | `checkCertificateApproval`, action gate, DB trigger; `app-distribution.test.ts` and DB tests |
| Signing-key recovery/fingerprint | **Open — owner action required** | Run #403/#404 evidence; no replacement key or secret changes made |

## 5. Final blocker-fix verification

The fixes were committed on the PR branch and the independent manual native
workflow was re-run as **Run `47163479967`** (head `e65dc64d`):

| Check | Result |
| --- | --- |
| Android `testDebugUnitTest` | Passed, including `AppUpdatePolicyTest` and `AppUpdateSignerTest` |
| Android `lintDebug` | Passed |
| Android `assembleDebug` | Passed |
| Web typecheck / lint | Passed in CI and locally |
| Web tests | 263 files / 3889 tests passed |
| Next.js production build | Passed; `/download`, `/download/apk`, `/api/mobile/v1/app-release`, `/admin/app-distribution` compiled |
| Production probe | `PRODUCTION_REACHABLE` |
| Signed release steps | Skipped: release keystore secrets are not configured; no signed APK claimed |

A final code re-review found no new blocker in the release API, RLS, Storage
signing, rollback, version policy, or official-installer handoff:

- the public release API remains `no-store` and returns only the safe
  projection; storage bucket/path are absent;
- `/download/apk` remains dynamic and uncached, resolves only the published
  current row, revalidates external HTTPS targets, and uses a five-minute
  service-role signed URL for the private bucket;
- RLS is enabled on all three tables with anon/authenticated revocations,
  Super-Admin-only policies, service-role-only public projections, and
  append-only audit events;
- publish/enable/rollback reject a certificate outside the approved configured
  identity, and the database independently rejects mixed published identities
  and post-publication certificate changes;
- rollback only re-points `is_current`; the Android strict-newer policy still
  prevents a downgrade;
- the APK is shared only through the non-exported FileProvider with a
  one-time read grant, and Android's consent/installer remains mandatory.

The only remaining release blockers are operational and unchanged:
production migration approval/application, proof of signing-key
recoverability/fingerprint, a real signed release build, and real-device
install/upgrade/certificate-mismatch/rollback/data-preservation testing.
