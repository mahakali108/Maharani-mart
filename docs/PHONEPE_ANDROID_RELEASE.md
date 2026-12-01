# PhonePe Appstore: native Android release

## Current status (2026-12-01)

**No signed APK has been produced or verified. Do not upload a DEBUG or unsigned APK.** The app module is native Kotlin/Compose and is configured for `com.maharanitraders.app`, target SDK 36, minimum SDK 24 and version `1.0.0` / code `1`. These are source settings, not evidence from an APK. Check PhonePe's console for the last uploaded version code and increase `android/version.properties` if required; do not guess. Any update must use the same app-signing certificate as an existing published release.

PR #146 contains the single proposed mobile signing path: `.github/workflows/android-apk.yml` dispatches the branch-only reusable workflow `.github/workflows/android-mobile-key.yml`. The duplicate legacy four-secret release workflow has been removed from this PR to avoid two competing signing procedures. The mobile path supports `inspect`, `test`, `phone-test`, `create`, `restore` and `build`. Only the public-fixture `phone-test` has been run successfully (Actions run 46641977074). It did not create/read a real key, restore a real backup, build an APK, deploy, or submit to PhonePe.

PR #146 must remain open and unmerged unless the owner explicitly approves otherwise. The branch-specific dispatch path is designed to run without merging, but manual mobile UI operation and the full owner recovery path are not yet end-to-end verified. The branch's `vercel.json` opts this Arena branch out of Vercel Git deployments; no production deployment was performed.

## Required before first permanent key

1. Confirm whether any production signing key or production-signed distribution exists. A rejected debug APK alone does not prove this. If a production certificate exists, recover and use that exact key; do not create another.
2. If this is genuinely the first production key, the owner must explicitly approve one-time creation. Before that, prepare a randomly generated high-entropy backup passphrase using a password manager and preserve its recovery method. Add it only as the GitHub Actions secret `ANDROID_RELEASE_BACKUP_PASSPHRASE`; never put it in workflow inputs, chat, source, or logs.
3. Run `create` exactly once with owner confirmation `CREATE_FIRST_PERMANENT_KEY`. The runner generates one PKCS#12 key and a separately random key password, then encrypts the key material and public certificate fingerprint with scrypt + AES-256-GCM. Only the encrypted text artifact is uploaded, with seven-day retention. This is a permanent production key, not a disposable test key.
4. Download the encrypted artifact to the phone before expiry. Save two independent copies in protected locations and preserve the passphrase separately with a recovery method. Do not rely on the temporary GitHub artifact or a single phone. The repository is public; anyone with read access may download artifacts. Never upload plaintext key material or share the encrypted backup/passphrase in chat.
5. Add the exact encrypted text as the Actions secret `ANDROID_RELEASE_ENCRYPTED_BACKUP`; add the public SHA-256 certificate fingerprint printed by `create` as Actions variable `ANDROID_RELEASE_CERT_SHA256`. Then run `restore` and verify the fingerprint. Separately verify that both owner-held copies can be retrieved. A restore from the GitHub secret does not prove the independent copies work.
6. Only after two durable copies are saved and a separate restore succeeds, set Actions variable `ANDROID_RELEASE_BACKUPS_CONFIRMED=true`. The owner must then explicitly approve the build confirmation `BACKUPS_SAVED_AND_RESTORED`. The `build` mode restores the same key, builds only `:app:assembleRelease`, verifies the signature/certificate/package/version and uploads a signed APK plus checksum and verification report. It does not deploy or submit the app.

## Recovery and release checks

If any create, copy, restore or fingerprint check fails, stop. Preserve all copies and never create a replacement key as a workaround. Losing the key or passphrase may prevent future updates. Protect the GitHub account with 2FA and restrict repository writers: workflow writers may be able to access Actions secrets through modified workflows.

After a verified APK is built, it still needs real-device installation and launch testing, plus authentication, catalog, cart and order checks using non-destructive test accounts/data. Confirm app ID, version code and signing certificate against the PhonePe listing and any previously distributed release. PhonePe account/KYC verification and store review are separate from APK signing and remain owner actions. No store acceptance is guaranteed by a successful build.
