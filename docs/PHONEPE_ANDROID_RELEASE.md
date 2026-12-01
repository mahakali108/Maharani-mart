# PhonePe Appstore: native Android release

## Current status (2026-11-30)

**No signed APK has been produced or verified in this workspace. Do not upload a
DEBUG or unsigned APK.** The `:app` module is native Kotlin/Compose, configured
for `com.maharanitraders.app`, target SDK 36, minimum SDK 24 and version
`1.0.0` / code `1`. These values are source configuration, not evidence from an
APK. Check PhonePe's console for the last uploaded version code and increase
`android/version.properties` above it if necessary; do not guess. An update also
must use the same app-signing certificate as existing installed releases.

The new `.github/workflows/android-release.yml` is **manual, release-only**. It
builds `:app:assembleRelease`, never deploys or submits, and publishes only the
signed APK after the verification gate passes. The older
`android-apk.yml` is a diagnostic workflow that also builds debug/unsigned
artifacts; do not use those files for PhonePe. Older signing documents may refer
to that diagnostic workflow; use this runbook for the release-only workflow.
GitHub requires a `workflow_dispatch` workflow to exist on the repository's
**default branch** before it can be manually dispatched. This new workflow is
only on the PR branch until an authorized merge or other approved introduction
on `main`; pushing the PR branch alone is not enough. Once it exists on `main`,
the manual dispatch can select the intended branch. No merge is authorized by
this runbook. The workflow does not itself push, merge, or deploy. This PR's
`vercel.json` opts the current Arena branch out of Vercel Git deployments only;
it does not disable or alter production deployments.

The sandbox used for this work had no JDK, Android SDK or emulator, and could not
reach Google/Gradle download hosts; actual build, signing, installed launch,
ABI contents, certificate and checksum remain unverified. GitHub secret-list
access was denied, so no assumption can be made about whether a key is configured.

For the proposed mobile-only process (not yet end-to-end verified), see
[`ANDROID_MOBILE_KEY_HANDOFF.md`](ANDROID_MOBILE_KEY_HANDOFF.md). Do not create
a key until the owner approves and the recovery workflow has been tested.

## Release key: owner action

1. **If a production signing key already exists, use it.** Compare its public
   SHA-256 certificate fingerprint against the installed app/store record and
   ensure the alias and passwords work. A new key will not update an existing app
   signed by a different key. Do not send the keystore, passwords or base64 to
   chat or commit them. If only debug builds were distributed, switching keys
   generally requires uninstalling them (which can remove app data).
2. Only if this is genuinely the first production signing key, create one on a
   trusted machine, outside the repository (JDK required). Example, from a
   private directory:

   ```sh
   umask 077
   keytool -genkeypair -keystore maharani-release.jks \
     -alias maharani-release -keyalg RSA -keysize 4096 -validity 10950
   ```

   Enter certificate details and strong passwords interactively, not as command
   arguments. Create encrypted offline backups of the keystore and credentials
   in separate secure locations; retain them for the app's lifetime. Losing the
   key can prevent users from receiving updates. Never put a key or its encoded
   copy in the repository, CI artifacts, screenshots, or logs.
3. On that trusted machine, use `keytool -list -v -keystore /path/to/maharani-release.jks -alias maharani-release`
   to obtain the **public certificate SHA-256 fingerprint**. Verify independently
   that this is the intended production key, not a debug key, and that it matches
   any existing published version. Certificate subject alone cannot prove that a
   key is not a debug key.
4. In GitHub repository settings → Secrets and variables → Actions, add secrets
   `ANDROID_RELEASE_KEYSTORE_BASE64`, `ANDROID_RELEASE_KEYSTORE_PASSWORD`,
   `ANDROID_RELEASE_KEY_ALIAS`, and `ANDROID_RELEASE_KEY_PASSWORD`. The first is
   the base64 of the entire keystore; use a trusted machine and avoid leaving an
   unencrypted base64 file behind. Add the independently verified public fingerprint
   as the Actions **variable** `ANDROID_RELEASE_CERT_SHA256` (hex, colons optional).
   Restrict who can run/edit workflows or read secrets. Never paste credentials
   into issues, chat, workflow inputs, commands saved in shell history, or logs.

## Build and verify

After the workflow is present on the default branch as explained above and the
settings are configured, manually run Actions → **Native Android signed release**
on the intended branch. The workflow
fails if any setting is missing, uses a temporary mode-600 keystore, removes it
in an always-run cleanup, and uploads `maha-bazar-signed-release` only after
verification. Download it from that run's Artifacts section. It contains
`app-release.apk`, `SHA256SUMS` and `verification.txt`; retention is seven days.
A successful job is not a substitute for installation and functional testing.

For a local build on a trusted machine with JDK 17, Gradle dependencies,
Android SDK platform 36 and build-tools 36.0.0 installed, set the four
`RELEASE_KEYSTORE_PATH`, `RELEASE_KEYSTORE_PASSWORD`, `RELEASE_KEY_ALIAS`,
`RELEASE_KEY_PASSWORD` environment variables securely, then:

```sh
cd android
./gradlew --no-daemon :app:assembleRelease
cd ..
# Set ANDROID_RELEASE_CERT_SHA256 to the independently verified public fingerprint.
python3 scripts/verify-android-release.py android/app/build/outputs/apk/release/app-release.apk \
  --build-tools "$ANDROID_HOME/build-tools/36.0.0"
sha256sum android/app/build/outputs/apk/release/app-release.apk
```

The gate runs SDK `apksigner`, `aapt` and `zipalign` on the actual APK. It checks
signature validity, v2 signing and a single signer, fingerprint equality,
rejects the usual `CN=Android Debug` subject, checks package/version, target SDK
>=34, no debuggable flag, ZIP alignment and bundled native ABI pairs. The
fingerprint must be independently established as a non-debug production key;
the subject check alone is insufficient. If no `.so` files are present, it
reports managed code rather than inventing an ABI list. With native libraries,
checking ZIP alignment is **not** an ELF 16 KiB segment alignment check; test
ELF alignment and installation on 16 KiB-page devices as applicable.

## Required human device and store checks

- Install the **verified** signed APK on representative 32-bit and 64-bit devices
  or emulators (and a 16 KiB-page device if native libraries are bundled):
  `adb install -r app-release.apk`; launch from the launcher or
  `adb shell monkey -p com.maharanitraders.app -c android.intent.category.LAUNCHER 1`.
  Inspect `adb logcat` for crashes and manually verify authentication, catalog,
  cart and orders using appropriate non-destructive test accounts/data. No such
  test has yet been performed here.
- Confirm app ID, version code and certificate match the PhonePe listing and
  previously distributed releases. Verify listing, KYC, privacy policy and review
  requirements in the current console. PhonePe's public publishing guide requires
  a release-signed APK and compatible SDK but does not specify a numeric minimum
  target API; API 36 is configured but PhonePe acceptance is not confirmed.
