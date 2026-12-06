# Optional Coins redemption implementation note — 5 December 2026

**Scope:** local code and test changes only. This is not production evidence. No database was migrated, no deployment occurred, and PR #152 remains required to stay open and unmerged.

## Behavior changed

- Coins redemption is now **off by default**. The retailer must explicitly select the optional checkbox on PWA checkout or Android checkout.
- Normal quotes do not read the Coins wallet. An opt-in quote whose balance lookup fails degrades to a zero-Coins quote rather than failing the valid order path.
- The mobile quote and order endpoints accept a strict optional `useCoins` boolean, defaulting to false for older clients. Android carries the same setting through review and submission.
- Migration `0125_optional_coins_redemption.sql` makes an expected amount of zero skip all wallet reads/debits; positive redemption requests are checked against the live balance and debited atomically. The order snapshots the actual Coins amount used so a current request-key retry does not need the wallet service. Legacy rows with a null snapshot retain ledger-based recovery.
- If the optional wallet/debit RPC returns a recognized Coins-specific database rejection, the server retries once with zero Coins and the same request identity. Ambiguous transport failures are not retried, and existing idempotency/replay protections remain in place.

## Validation performed

- `corepack pnpm exec vitest run tests/mobile-checkout-atomic-db.test.ts tests/mobile-commerce-api.test.ts tests/coins-order-flow.test.ts --reporter=dot`: **PASS**, 57 tests across 3 files, including no-Coins with a funded wallet, opted-in use and replay, insufficient balance rejection, and API default/opt-in forwarding.
- `corepack pnpm typecheck`: **PASS**.
- Targeted ESLint for changed TypeScript/TSX files: **PASS**.
- Additional focused validation: the updated migration rehearsal/order, Android source-integrity, migration rollback, and checkout suites passed (including `tests/android-project-integrity.test.ts`, `tests/migration-0125-optional-coins.test.ts`, and `tests/mobile-checkout-atomic-db.test.ts`). Full lint and typecheck passed.
- Android Gradle unit tests: **BLOCKED / NOT RUN** because the environment has no Java executable or `JAVA_HOME`; Android changes are not claimed as compiled/tested.
- Full repository suite was attempted once: **4,065 passed / 2 failed**. Both failures were stale migration metadata expectations that still pinned the highest migration at 0124 and omitted 0125 from the rehearsal/rollback chain. Those expectations were corrected; the relevant migration and focused suites then passed. **The entire suite was not rerun after those corrections**, so no full-suite PASS is claimed. Production build was not run in this continuation.

## Outstanding limits

- The new migration is local and has not been applied to staging or production. Its effect has only been exercised by the repository's PGlite migration test harness.
- No staging environment or sandbox credentials were established in this work. No live checkout was performed.
- The existing production linkage, SMTP credential rotation, business/GST/invoice evidence, CA TCS determination, legal approval, and Android end-to-end behavior remain unverified or blocked as documented in the main audit and evidence register.
- Production readiness remains **NOT READY**. No transaction activation is authorized by this note.
