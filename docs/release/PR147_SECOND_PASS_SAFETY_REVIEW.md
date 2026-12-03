# PR #147 second-pass safety review

Date: 2026-12-03. Scope: signing-key history, Android update safety, stable
download authorization, rollback, and migration/RLS. This review did not merge,
deploy, apply a migration, create a key, change secrets/variables, or modify
production settings.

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

### Findings and proposed fixes

1. **Blocker: mandatory mode can trap users on an invalid release.**
   `AppUpdateState.Failed` is non-dismissible when `offer.mandatory` is true,
   and `dismissFailure()` refuses to dismiss it. Verification failures (wrong
   signing certificate, checksum/size mismatch, malformed release, no package
   installer) therefore leave a non-dismissible gate with no way to continue
   using the installed app. A wrong first-release certificate would trap every
   affected device until an administrator changes the server row. Checks can
   also be six hours apart.
   **Proposed fix:** make failure states a safety valve: an uninstallable or
   invalid release must always offer "Continue with current version" while
   keeping Retry. A successful later check that returns no offer, or a different offer,
   must clear the stale Prompt/Failed state. Keep valid mandatory prompts
   non-dismissible, and have the publish UI/RPC reject certificate changes
   against the existing published identity.

2. **Correctness: signer comparison should use current signers, not history.**
   `ApkInstallVerifier` currently takes `signingCertificateHistory.first()`
   when `hasMultipleSigners()` is true. History can contain rotated/previous
   certificates and is not the current signer set.
   **Proposed fix:** compare `apkContentsSigners` for archive and installed
   packages as sets (and require the release's single pinned certificate), never
   `signingCertificateHistory`. Add a unit test for a rotated-history fixture.

3. **Hardening: existing bucket conflict is not checked.**
   The migration uses `on conflict (id) do nothing` for `app-releases`; a
   pre-existing public bucket with that id would remain public.
   **Proposed fix:** fail preflight if the bucket exists and is not private, or
   force `public=false` and the intended limits in the conflict update.

4. **Release gating depends on unverified key recovery.**
   Until the fingerprint and restore are proven, no production-signed APK can
   be trusted for publication. This is a release blocker, not something PR
   #147 can solve in code.
