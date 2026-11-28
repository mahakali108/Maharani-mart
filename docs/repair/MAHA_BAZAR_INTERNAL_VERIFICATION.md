# Maha Bazar: internal verification and owner handoff

This is a test plan, not evidence of a completed device test or permission to change production. Use an isolated test deployment, database, mailer and authorized test accounts. The default debug APK points to `https://maharanitraders.vercel.app/`: do not use it for checkout or other writes against real accounts/orders. Build with `-PmaharaniApiBaseUrl=https://YOUR-APPROVED-TEST-HOST/` to target a separately provisioned test environment. Never put credentials in the APK.

## Email OTP contract

Web, mobile endpoints and Android accept ASCII codes of 6–8 digits, including leading zeroes. Supabase Auth is authoritative for the actual code, its exact configured length, expiry and rate limits; the clients do not generate or validate a code themselves. Configure the provider to a length in that supported range, then use the complete code from its email. Values outside the range require a code change before use. No application length environment variable is needed for these flows; older documents that describe `NEXT_PUBLIC_AUTH_OTP_LENGTH` as required for the web code entry are superseded by this section. The web UI no longer asserts an unverified expiry duration. Login uses `shouldCreateUser: false`; registration is separate.

An owner with authorized access must check the official project's actual Auth token length, expiration, send/verify limits, SMTP sender and the sign-in email template. Code entry requires the template to include `{{ .Token }}`. This repository's templates are prepare-only; their presence does not mean they are installed. A change to hosted Auth or SMTP needs separate owner approval. Until the official configuration is verified, do not assert it is six or eight digits.

### Real inbox test (not performed)

In the approved test environment, use an existing approved test account and an inbox controlled by the owner. Request an OTP and record only delivery time and result, never the address or code in logs or issue comments. Enter the full code in web and Android separately; test a leading-zero code when naturally issued (do not forge one). Request again within and after the cooldown; test an invalid code, a naturally expired code and provider throttling within agreed safe limits. Compare generic request responses for an authorized known account and a non-account test address. Verify registration does not happen through the login flow. Do not send to an uninvolved person or exhaust production mail quota.

## Physical Android device test (not performed)

Record commit SHA, GitHub Actions artifact URL, APK SHA-256, phone model, Android version, date, test environment and tester. This project uses package `com.maharanitraders.app`, version `1.0.0` / code `1`, minimum API 24. Download the debug artifact for the exact commit from the Android workflow, unzip it, verify the SHA-256 against the CI identity report, and install `app-debug.apk` via an approved file transfer or `adb install -r app-debug.apk`. A differently signed installed version cannot be updated; do not uninstall without backing up and understanding its app data. The debug certificate is not the release signing identity.

For each item record PASS/FAIL, expected vs actual behavior and a redacted screenshot or screen recording. Never capture an OTP, token, private customer data or payment data in evidence.

1. Install and launch: splash, welcome, navigation, background/foreground and restart work without crash.
2. Switch English and Hindi; check text fits and preference survives restart.
3. Switch Light, Dark and System; change device theme and verify contrast and persistence.
4. Password login: valid test account, invalid password and access gate.
5. Email OTP: follow the real inbox procedure above; login does not create an account.
6. Registration: invalid fields and an intentional test registration/approval path.
7. Catalogue and Beauty Zone: search, filters, stock, loading, empty and offline/error states.
8. Product details: actual pack, price, MOQ, stock and related products; no fabricated data.
9. Wishlist: add/remove, persist and account isolation.
10. Cart: add/update/remove, minimum quantities, slabs and server-calculated totals.
11. Checkout: test address, validation and totals; create an order only in the approved test environment.
12. Orders: history, detail and reorder with test data; verify no duplicate accidental order.
13. Logout and isolation: restart and sign into another test account; no prior account data remains accessible.
14. Compare the PWA on the same device: language/theme, catalog, cart and authentication; install/offline fallback and private-data isolation.
15. Check accessibility with TalkBack, text scaling, keyboard focus and touch targets at narrow and wide phone sizes.

## Production migration reconciliation (not performed here)

The only approved production project is `fhrmsrumsraprvutrpeo`. The connected Supabase account returned 403 and its project list did not include it. Historical repository notes are snapshots, not current migration status. Connect an account authorized for read-only project metadata, Auth settings, migration history and database catalogs; inspect history (including timestamped versions), definitions, RLS/grants and non-sensitive counts. Compare the full ordered repository list and reconcile out-of-band changes before proposing any exact missing versions. Never insert history records or apply 0112 alone.

Rehearse on an isolated production-like copy with a tested backup and documented restore; review every prerequisite, 0110's role-retirement effects, historical order provenance, idempotency and guarded rollback. Treat 0075/0076 as reserved rather than files to invent. Obtain separate owner approval for any production migration or configuration change. No production mutation is authorized by this plan.

## Release signing

Debug builds use the CI debug certificate and are internal test artifacts only. Release APK/AAB must not be distributed unsigned. Follow `docs/ANDROID_RELEASE_SIGNING.md`: the owner securely provisions an existing legitimate release keystore and the documented GitHub Actions secrets, without sharing their values in chat or logs. Check the resulting artifact's identity and signing certificate in CI before a separately authorized release.
