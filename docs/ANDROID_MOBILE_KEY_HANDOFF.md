# Mobile-only Android signing: design and safety gate

**Status: NOT READY for real key creation or release.** This is an implemented
candidate, not proof of a secure end-to-end mobile recovery. The owner confirmed
this is the first production release and only a debug APK was uploaded. The cloud runner,
Android browser, artifact download, backup storage, restore and signed APK have
not yet been verified end-to-end. Do not run `create` or `build` until reviewed,
tested and explicitly approved by the owner. No key was generated in developing
or testing this feature. Fixture tests use non-key bytes and a mocked keytool.

## Design

A manually dispatched branch version of the already registered
`.github/workflows/android-apk.yml` calls `android-mobile-key.yml` on the Arena
branch only. The existing legacy debug, web and production-probe jobs are skipped
on this branch; they retain their prior behaviour on other branches. This does
not require merging PR #146. If this PR is ever merged later, review whether the
branch-specific dispatch shim should be removed. Do not change or merge `main`
without authorization. GitHub's UI may show the default branch's input form;
the `inspect` mode defaults safely and can be triggered by an authorized agent
via the API for this branch. Manual UI input support on mobile is unverified.

There are six operations, all manual, no deployment or store submission:

1. **inspect** (default): generates no key, reads no key, builds no APK.
2. **test**: runs encryption and safety tests using mocked non-key fixtures; no
   real keystore is generated or read. It also uploads a clearly labelled public
   transfer fixture containing no key, expiring after seven days.
3. **phone-test**: verifies that the public fixture copied back from a phone can
   be recovered. It reads only `ANDROID_PHONE_TRANSFER_TEST`, never a real key.
4. **create**: only after explicit owner approval, only if an existing key and
   existing encrypted-backup secret are absent. The runner uses `keytool` to
   create one production PKCS12 keystore, with a separate random keystore
   password. The password, keystore and public certificate fingerprint are
   wrapped together using scrypt and AES-256-GCM with an independently chosen,
   long random backup passphrase. Only the encrypted text file is uploaded as a
   seven-day Actions artifact; the private temporary files are removed in an
   always-run step. This is still a permanent production key, **not** a test key.
   Creating more than one risks confusion and must not be repeated casually.
5. **restore**: decrypts the encrypted text from an Actions secret on a fresh
   runner, extracts the certificate and checks its public SHA-256 fingerprint
   against the owner's approved Actions variable. No APK is built.
6. **build**: requires both an owner confirmation input and a backup-confirmed
   variable, restores the same key, builds only `:app:assembleRelease`, and
   runs the existing SDK verification gate before uploading an APK and checksum.
   Actual device launch and functional tests remain separate requirements.

GitHub Actions workflow secrets/variables used by this *candidate* are:

- `ANDROID_RELEASE_BACKUP_PASSPHRASE` (secret): 40–256 printable ASCII
  characters. **Length is not proof of randomness.** Use a password manager to
  generate at least 40 randomly selected letters, digits and symbols; never a
  phrase or reused password. Loss of this password makes the backup unusable.
- `ANDROID_RELEASE_ENCRYPTED_BACKUP` (secret): the exact text in the downloaded
  encrypted backup. This is already encrypted; do not send it to chat or commit
  it. Copying it into GitHub supplies it to later restore/build jobs.
- `ANDROID_RELEASE_CERT_SHA256` (variable): public certificate fingerprint shown
  by `create`; compare with the existing store certificate if any.
- `ANDROID_RELEASE_BACKUPS_CONFIRMED` (variable): set to `true` only after two
  durable copies are saved and a **separate restore** succeeded.

These are separate from the existing four-secret approach in
`ANDROID_RELEASE_SIGNING.md`. Do not replace any existing key or credentials.
The repository is public: assume anyone with read access may download artifacts.
The encrypted artifact is temporary transfer only, not a secure permanent
backup. Store copies of its text file in at least two separate protected places
(e.g. a password-manager attachment and encrypted storage) and store the backup
passphrase separately with recovery access. GitHub Actions secrets cannot be read
back through the UI; GitHub alone is not a backup. Save the public fingerprint.
Never keep all copies and the passphrase only on one phone. Protect GitHub with
2FA and restrict repository writers, since repository writers can access Actions
secrets via modified workflows. Owner-controlled verification of backup copies
cannot be automated by a checkbox: the confirmation is an attestation, not proof.

## Phone transfer rehearsal — no key, no password

An authorized agent can run `test` on this branch and provide the Actions run
link. On an Android phone, open its **Artifacts** section and download
`maha-PUBLIC-phone-transfer-test-NOT-A-KEY`. In the Files app, extract the ZIP
and open `maha-PUBLIC-PHONE-TEST.txt`. This is public dummy data, not a signing
key or password. Report whether you can open it; do not paste it into chat.
For the next rehearsal only, copy its entire content to the GitHub Actions secret
`ANDROID_PHONE_TRANSFER_TEST` and run `phone-test`. It proves transfer for this
fixture, not recovery of a real key or backup. Remove the test secret afterwards.
Do not start permanent-key creation until this and the owner approval steps have
been completed.

The `phone-test` step emits only a fixed diagnostic category on failure, never
any secret text, length or digest. `EMPTY_OR_UNAVAILABLE` means missing, empty,
or unavailable to the workflow; `NON_ASCII` means non-ASCII text;
`INVALID_BASE64` includes bad alphabet, internal whitespace or bad padding;
`WRONG_FORMAT` means this is not the expected backup format; `SIZE_MISMATCH`
means incomplete, extra or different data; `AUTHENTICATION_FAILED` means the
content is altered or from an incompatible fixture; `WRONG_FIXTURE` means it
decrypted but did not contain the expected public fixture. `INTERNAL_ERROR` is
not a conclusion about the input. These categories cannot prove exactly where a
copy error occurred. Diagnostics are emitted only for this **public fixture**,
never for the permanent-key backup.

## Proposed mobile sequence — after approval and end-to-end review

1. Confirm this app has never had a production signing certificate or recover the
   existing one. A rejected debug APK does not prove that no production key exists.
2. Use a password manager on your phone to create and preserve a high-entropy
   backup passphrase and its recovery method. Add it as an Actions secret via the
   GitHub mobile website; never enter it in workflow inputs or chat.
3. With explicit approval, run `create` **once** with the exact confirmation
   `CREATE_FIRST_PERMANENT_KEY`. The cloud runner exposes only the public
   fingerprint and an encrypted artifact. Download the artifact on your phone
   before its seven-day expiry; extract `maha-encrypted-backup.txt` from the ZIP,
   and make two independently accessible secure copies. Save the fingerprint.
4. From the phone, copy the whole encrypted text into the GitHub Actions secret
   `ANDROID_RELEASE_ENCRYPTED_BACKUP`; put the public fingerprint in the Actions
   variable `ANDROID_RELEASE_CERT_SHA256`. This is ciphertext, not plaintext key
   material. Do not paste it into chat. Mobile copy/paste capacity and UI have not
   yet been tested. If the file is too large or cannot be copied, stop.
5. Run `restore`, verify the matching fingerprint, and verify you can retrieve the
   two saved copies without relying on GitHub. A restore from the Actions secret
   verifies its copy, but does **not** prove your independent copies are usable.
   Do not delete or overwrite them. A future recovery from a phone-held copy is
   performed by replacing the encrypted-backup secret with that copy, then running
   `restore` again. Never create another key as a substitute for recovery.
6. Only after that test, set `ANDROID_RELEASE_BACKUPS_CONFIRMED` to `true` and
   explicitly confirm `BACKUPS_SAVED_AND_RESTORED` to run `build`. Verify the APK,
   and test installation, launch, auth, catalog, cart and orders before submission.
   Confirm versionCode and certificate match the store's previous release.

The exact phone UI and end-to-end restore still require real testing. In
particular, this design does not recover keys stored elsewhere, does not protect
against a compromised phone, repository writer, runner or password manager, and
cannot prove the passphrase was randomly generated. GitHub artifacts expire and
can be deleted. If any step fails, stop and preserve any downloaded backups;
never sign and distribute an APK until backup and restore are proven.
