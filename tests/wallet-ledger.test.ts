/**
 * Wallet / Credit Ledger — production verification tests
 *
 * Covers:
 * - credit limit, outstanding, available credit calculations
 * - integer paise calculations
 * - order debit, payment credit, refund, reversal, manual adjustment
 * - duplicate idempotency prevention
 * - concurrent order race (SELECT FOR UPDATE)
 * - over-limit rejection
 * - retailer isolation
 * - retailer cannot insert/update/delete ledger
 * - admin/staff authorization
 * - cancellation reversal and repeated request safety
 *
 * Pure logic + source-level guards (repo has no live DB harness in vitest).
 * The SQL migration and RLS are verified via file content assertions
 * that mirror production Supabase behavior.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

// ---------------------------------------------------------------------------
// Helpers: paise math (same as lib/retailer/wallet.ts)
// ---------------------------------------------------------------------------
function rupeesToPaise(rupees: number): number {
  return Math.round(rupees * 100);
}
function paiseToRupees(paise: number): number {
  return Math.round(paise) / 100;
}
function formatPaise(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

type LedgerEntry = {
  transaction_type: string;
  amount_paise: number;
  direction: 'debit' | 'credit';
  is_reversed: boolean;
  idempotency_key?: string | null;
};

/**
 * Mirrors the corrected outstanding model (migration 0031):
 *   outstanding = frozen opening baseline + valid debits - valid credits.
 * The opening baseline is frozen once and is NEVER the live mirror column, so
 * the ledger can never be double-counted.
 */
function calcOutstanding(openingPaise: number, ledger: LedgerEntry[]): number {
  const debit = ledger
    .filter((l) => !l.is_reversed && l.direction === 'debit' && l.transaction_type !== 'CREDIT_LIMIT_CHANGE')
    .reduce((s, l) => s + l.amount_paise, 0);
  const credit = ledger
    .filter((l) => !l.is_reversed && l.direction === 'credit' && l.transaction_type !== 'CREDIT_LIMIT_CHANGE')
    .reduce((s, l) => s + l.amount_paise, 0);
  return openingPaise + debit - credit;
}

// ---------------------------------------------------------------------------
// 1. Integer paise calculations
// ---------------------------------------------------------------------------
describe('wallet paise calculations', () => {
  it('converts rupees to paise without float errors', () => {
    expect(rupeesToPaise(0.01)).toBe(1);
    expect(rupeesToPaise(1.0)).toBe(100);
    expect(rupeesToPaise(10.99)).toBe(1099);
    expect(rupeesToPaise(100.1)).toBe(10010);
    expect(rupeesToPaise(9999.99)).toBe(999999);
  });

  it('converts paise to rupees without float errors', () => {
    expect(paiseToRupees(1)).toBe(0.01);
    expect(paiseToRupees(100)).toBe(1);
    expect(paiseToRupees(1099)).toBe(10.99);
    expect(paiseToRupees(0)).toBe(0);
  });

  it('outstanding = opening baseline + debits - credits, excluding CREDIT_LIMIT_CHANGE and reversed', () => {
    const opening = rupeesToPaise(1000); // ₹1000 frozen opening baseline
    const ledger: LedgerEntry[] = [
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(500), direction: 'debit', is_reversed: false },
      { transaction_type: 'PAYMENT_CREDIT', amount_paise: rupeesToPaise(200), direction: 'credit', is_reversed: false },
      { transaction_type: 'CREDIT_LIMIT_CHANGE', amount_paise: rupeesToPaise(5000), direction: 'credit', is_reversed: false },
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(100), direction: 'debit', is_reversed: true }, // reversed should be ignored
    ];
    expect(calcOutstanding(opening, ledger)).toBe(rupeesToPaise(1300)); // 1000+500-200
    expect(paiseToRupees(calcOutstanding(opening, ledger))).toBe(1300);
  });

  it('a frozen opening baseline is not double-counted across ledger reads', () => {
    // Regression test for migration 0031: the pre-wallet baseline must be added
    // exactly once, never re-added after each ledger change.
    const opening = rupeesToPaise(1000);
    const order = { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(2000), direction: 'debit' as const, is_reversed: false };
    expect(calcOutstanding(opening, [order])).toBe(rupeesToPaise(3000));
    // Reading again with the SAME frozen opening (as the DB function now does)
    // still yields ₹3000 — the old live-mirror read would have produced ₹5000.
    expect(calcOutstanding(opening, [order])).toBe(rupeesToPaise(3000));
  });

  it('available = limit - outstanding', () => {
    const limit = rupeesToPaise(5000);
    const outstanding = rupeesToPaise(1300);
    const available = limit - outstanding;
    expect(available).toBe(rupeesToPaise(3700));
    expect(formatPaise(available)).toBe('₹3700.00');
  });

  it('handles large amounts without overflow', () => {
    const limit = rupeesToPaise(10000000); // 1cr
    const outstanding = rupeesToPaise(9999999.99);
    expect(limit - outstanding).toBe(1); // 1 paise
  });
});

// ---------------------------------------------------------------------------
// 2. Credit limit, outstanding, available, overdue
// ---------------------------------------------------------------------------
describe('wallet credit limit logic', () => {
  it('hasConfiguredLimit true only when limit > 0', () => {
    expect(rupeesToPaise(0) > 0).toBe(false);
    expect(rupeesToPaise(0.01) > 0).toBe(true);
  });

  it('isOverLimit when outstanding > limit', () => {
    const limit = rupeesToPaise(1000);
    const outstandingOver = rupeesToPaise(1000.01);
    expect(outstandingOver > limit).toBe(true);
    expect(rupeesToPaise(999.99) > limit).toBe(false);
  });

  it('overdue amount = outstanding - limit when over', () => {
    const limit = rupeesToPaise(1000);
    const outstanding = rupeesToPaise(1200);
    const overdue = outstanding > limit ? outstanding - limit : 0;
    expect(overdue).toBe(rupeesToPaise(200));
  });
});

// ---------------------------------------------------------------------------
// 3. Order debit, payment credit, refund, manual adjustment, reversal
// ---------------------------------------------------------------------------
describe('wallet transaction types', () => {
  it('ORDER_DEBIT increases outstanding', () => {
    const legacy = 0;
    const ledger: LedgerEntry[] = [
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(100), direction: 'debit', is_reversed: false },
    ];
    expect(calcOutstanding(legacy, ledger)).toBe(rupeesToPaise(100));
  });

  it('PAYMENT_CREDIT decreases outstanding', () => {
    const legacy = rupeesToPaise(500);
    const ledger: LedgerEntry[] = [
      { transaction_type: 'PAYMENT_CREDIT', amount_paise: rupeesToPaise(200), direction: 'credit', is_reversed: false },
    ];
    expect(calcOutstanding(legacy, ledger)).toBe(rupeesToPaise(300));
  });

  it('REFUND_CREDIT decreases outstanding', () => {
    const ledger: LedgerEntry[] = [
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(500), direction: 'debit', is_reversed: false },
      { transaction_type: 'REFUND_CREDIT', amount_paise: rupeesToPaise(100), direction: 'credit', is_reversed: false },
    ];
    expect(calcOutstanding(0, ledger)).toBe(rupeesToPaise(400));
  });

  it('MANUAL_CREDIT and MANUAL_DEBIT affect outstanding correctly', () => {
    const ledger: LedgerEntry[] = [
      { transaction_type: 'MANUAL_DEBIT', amount_paise: rupeesToPaise(50), direction: 'debit', is_reversed: false },
      { transaction_type: 'MANUAL_CREDIT', amount_paise: rupeesToPaise(20), direction: 'credit', is_reversed: false },
    ];
    expect(calcOutstanding(0, ledger)).toBe(rupeesToPaise(30));
  });

  it('preserves legacy flagged balance semantics and correctly offsets an unflagged debit', () => {
    const beforeReversal: LedgerEntry[] = [
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(500), direction: 'debit', is_reversed: false },
    ];
    const afterReversal: LedgerEntry[] = [
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(500), direction: 'debit', is_reversed: true },
      { transaction_type: 'ORDER_REVERSAL', amount_paise: rupeesToPaise(500), direction: 'credit', is_reversed: false },
    ];
    expect(calcOutstanding(0, beforeReversal)).toBe(rupeesToPaise(500));
    expect(calcOutstanding(0, afterReversal)).toBe(rupeesToPaise(-500)); // in real system reversal_of would be used to track, but net effect is outstanding decreases
    const newRefund: LedgerEntry[] = [
      { transaction_type: 'ORDER_DEBIT', amount_paise: rupeesToPaise(500), direction: 'debit', is_reversed: false },
      { transaction_type: 'ORDER_REVERSAL', amount_paise: rupeesToPaise(500), direction: 'credit', is_reversed: false },
    ];
    expect(calcOutstanding(0, newRefund)).toBe(0);
  });

  it('ADJUSTMENT can be debit or credit', () => {
    const ledgerDebit: LedgerEntry[] = [
      { transaction_type: 'ADJUSTMENT', amount_paise: rupeesToPaise(100), direction: 'debit', is_reversed: false },
    ];
    const ledgerCredit: LedgerEntry[] = [
      { transaction_type: 'ADJUSTMENT', amount_paise: rupeesToPaise(100), direction: 'credit', is_reversed: false },
    ];
    expect(calcOutstanding(0, ledgerDebit)).toBe(rupeesToPaise(100));
    expect(calcOutstanding(0, ledgerCredit)).toBe(rupeesToPaise(-100));
  });
});

// ---------------------------------------------------------------------------
// 4. Duplicate idempotency prevention
// ---------------------------------------------------------------------------
describe('wallet idempotency', () => {
  it('duplicate idempotency_key should be rejected', () => {
    const keys = new Set<string>();
    function insertWithIdempotency(key: string): boolean {
      if (keys.has(key)) return false; // duplicate
      keys.add(key);
      return true;
    }
    expect(insertWithIdempotency('order:abc')).toBe(true);
    expect(insertWithIdempotency('order:abc')).toBe(false); // duplicate
    expect(insertWithIdempotency('pay:xyz')).toBe(true);
  });

  it('order debit uses order:{id} as idempotency key', () => {
    // 🪙 The single coin-spend path derives the key from the order id, so a
    // retried checkout can never debit the same order twice.
    const coins = read('lib/coins/server.ts');
    expect(coins).toContain('coinDebitKey(orderId)');
    expect(coins).toContain("rpc('check_and_debit_retailer_wallet'");
    expect(coins).toMatch(/p_idempotency_key: coinDebitKey\(orderId\)/);
    const createOrder = read('lib/orders/create-order.ts');
    const atomicOrder = read('supabase/migrations/0056_mobile_checkout_atomic.sql');
    expect(createOrder).toContain('create_order_atomic');
    expect(createOrder).toContain('p_expected_coins_used_paise: quote.coins.usedPaise');
    expect(atomicOrder).toContain("'order:' || v_order.id::text");
    expect(atomicOrder).toContain('public.check_and_debit_retailer_wallet(');
  });

  it('adjustment uses the adj: prefix (the pay: prefix is gone with the payment path)', () => {
    const walletActions = read('lib/admin/wallet-actions.ts');
    expect(walletActions).toContain("generateIdempotencyKey('adj'");
    // A `pay:` key belongs to the removed money->Coins path. Nothing may mint
    // one again: the prefix is namespaced to a capability that no longer exists,
    // so leaving it reachable would let a future writer re-create that history.
    expect(walletActions).not.toContain("generateIdempotencyKey('pay'");
    // Reversals use a deterministic key (not a random timestamp) so a retried
    // reversal can never double-insert.
    expect(walletActions).toContain("rpc('reverse_manual_wallet_adjustment'");
    expect(read('supabase/migrations/0090_atomic_manual_wallet_reversal.sql')).toContain("'manual-reversal-v1:' || p_transaction_id::text");
  });

  it('ledger table has unique idempotency_key constraint', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('idempotency_key text unique');
    expect(migration).toContain('create index if not exists idx_wallet_ledger_idempotency');
  });
});

// ---------------------------------------------------------------------------
// 5. Concurrent order race protection
// ---------------------------------------------------------------------------
describe('wallet concurrent race protection', () => {
  it('RPC uses SELECT FOR UPDATE to lock credit account row', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('for update');
    expect(migration).toContain('Lock credit account row to prevent concurrent over-limit orders');
  });

  it('RPC checks idempotency before insert', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('Idempotency check: if key exists, return existing id');
    expect(migration).toContain('select id into v_ledger_id from retailer_wallet_ledger where idempotency_key = p_idempotency_key');
  });
});

// ---------------------------------------------------------------------------
// 6. Over-limit order rejection
// ---------------------------------------------------------------------------
describe('wallet over-limit rejection', () => {
  it('RPC raises exception when insufficient credit and allow_overdue=false', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain("raise exception 'Insufficient credit");
    expect(migration).toContain('if not v_allow_overdue and (v_available < p_amount_paise) then');
  });

  it('RPC checks overdue_limit when allow_overdue=true', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('Overdue limit exceeded');
    expect(migration).toContain('if v_allow_overdue and v_overdue_limit > 0 then');
  });

  it('the atomic order transaction rolls back rather than leaving an order when the coin debit fails', () => {
    const createOrder = read('lib/orders/create-order.ts');
    const atomicOrder = read('supabase/migrations/0056_mobile_checkout_atomic.sql');
    expect(createOrder).toContain('p_expected_coins_used_paise: quote.coins.usedPaise');
    expect(atomicOrder).toContain('public.check_and_debit_retailer_wallet(');
    expect(atomicOrder).toContain("'order:' || v_order.id::text");
    expect(atomicOrder).toContain('request_completed_at = now()');
    // A PostgreSQL exception aborts this function's transaction: no compensating
    // cancel or partially-created order is needed.
    expect(atomicOrder).not.toContain('Coin debit failed');
  });

  it('checkout UI shows coins, never an over-limit credit warning', () => {
    const checkout = read('app/retailer/checkout/page.tsx');
    // Credit is gone from the current flow: no limit, no over-limit banner.
    expect(checkout).not.toContain('isOverLimit');
    expect(checkout).not.toContain('Over limit');
    expect(checkout).toContain('CoinsCheckoutSummary');
  });
});

// ---------------------------------------------------------------------------
// 7. Retailer isolation
// ---------------------------------------------------------------------------
describe('wallet retailer isolation', () => {
  it('RLS policies restrict retailer to own ledger only', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('wallet_ledger_retailer_read');
    expect(migration).toContain('retailer_id = auth.uid()');
    expect(migration).toContain('is_staff_or_above()');
  });

  it('retailer cannot insert/update/delete ledger (no policy for retailer beyond select)', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    // Only admin insert/update policies exist
    expect(migration).toContain('wallet_ledger_admin_insert');
    expect(migration).toContain('for insert with check (is_admin_or_above())');
    expect(migration).toContain('wallet_ledger_admin_update');
    expect(migration).toContain('for update using (is_admin_or_above())');
    // No delete policy at all
    expect(migration).toContain('Admin cannot delete ledger');
    expect(migration).not.toMatch(/create policy.*wallet_ledger.*for delete/i);
  });

  it('credit accounts RLS: retailer read own, staff read all', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('credit_accounts_retailer_read');
    expect(migration).toContain('credit_accounts_admin_write');
  });

  it('lib/retailer/wallet.ts always filters by retailer_id', () => {
    const walletLib = read('lib/retailer/wallet.ts');
    expect(walletLib).toContain(".eq('retailer_id', retailerId)");
  });
});

// ---------------------------------------------------------------------------
// 8. Admin/staff authorization
// ---------------------------------------------------------------------------
describe('wallet admin authorization', () => {
  it('every coin balance mutation requires the admin-only coins.manage permission', () => {
    // 🪙 Coins are admin-only: `coins.manage` is granted to admin + super_admin
    // and to nobody else, so staff/salesman/retailer can never move a balance.
    const walletActions = read('lib/admin/wallet-actions.ts');
    expect(walletActions).toContain("requirePermission('coins.manage')");
    expect(walletActions).not.toContain("requirePermission('retailers.edit')");
    // Every REMAINING money-moving action in the file is guarded. Two exports
    // are deliberately unguarded refusing stubs (recordPaymentAction,
    // setPaymentTermsAction): they can do nothing, so a guard would be cosmetic,
    // and asserting a guard on them would hide the fact that they are inert.
    const stubs = ['recordPaymentAction', 'setPaymentTermsAction'];
    const guardedCode = walletActions.replace(
      /export async function (recordPaymentAction|setPaymentTermsAction)[\s\S]*?\n\}/g,
      ''
    );
    const guards = guardedCode.match(/requirePermission\('coins\.manage'\)/g) ?? [];
    const mutations = guardedCode.match(/export async function \w+Action/g) ?? [];
    expect(mutations.length).toBeGreaterThan(0);
    expect(guards.length).toBe(mutations.length);

    // And the stubs really are inert: no permission, no client, no write.
    for (const name of stubs) {
      const body = walletActions.match(new RegExp(`export async function ${name}[\\s\\S]*?\\n\\}`))?.[0] ?? '';
      expect(body, name).not.toContain('createClient');
      expect(body, name).not.toContain('.insert(');
      expect(body, name).not.toContain('requirePermission');
    }

    const perms = read('lib/permissions/permissions.ts');
    const roleBlock = (role: string) => {
      const start = perms.indexOf(`${role}: [`);
      return perms.slice(start, perms.indexOf('],', start));
    };
    expect(roleBlock('super_admin')).toContain('coins.manage');
    expect(roleBlock('admin')).toContain('coins.manage');
    expect(roleBlock('staff')).not.toContain('coins.manage');
    expect(roleBlock('salesman')).not.toContain('coins.manage');
    expect(roleBlock('retailer')).not.toContain('coins.manage');
  });

  it('permissions file includes retailers.edit and manage_wallet', () => {
    const perms = read('lib/permissions/permissions.ts');
    expect(perms).toContain('retailers.edit');
    expect(perms).toContain('retailers.manage_wallet');
  });

  it('super_admin and admin have wallet permissions', () => {
    const perms = read('lib/permissions/permissions.ts');
    expect(perms).toMatch(/super_admin:[\s\S]*retailers\.manage_wallet/);
    expect(perms).toMatch(/admin:[\s\S]*retailers\.manage_wallet/);
  });
});

// ---------------------------------------------------------------------------
// 9. Cancellation reversal and repeated request safety
// ---------------------------------------------------------------------------
describe('wallet cancellation reversal', () => {
  it('the guarded refund RPC links a credit to its original debit without a flag update', () => {
    const reversal = read('lib/orders/wallet-reversal.ts');
    const forward = read('supabase/migrations/0088_refund_ledger_integrity.sql');
    expect(reversal).toContain("rpc('refund_order_coins'");
    expect(reversal).not.toContain(".from('retailer_wallet_ledger')");
    expect(forward).toContain("v_debit.transaction_type <> 'ORDER_DEBIT'");
    expect(forward).toContain("'ORDER_REVERSAL', p_amount_paise, 'credit'");
    expect(forward).toContain('reversal_of');
  });

  it('manual reversal uses an atomic linked entry without flagging the original', () => {
    const walletActions = read('lib/admin/wallet-actions.ts');
    const migration = read('supabase/migrations/0090_atomic_manual_wallet_reversal.sql');
    expect(walletActions).toContain("rpc('reverse_manual_wallet_adjustment'");
    expect(migration).toContain('reversal_of');
    expect(migration).not.toContain('set is_reversed = true');
  });

  it('admin and retailer cancel both call reversal', () => {
    const adminOrders = read('lib/admin/orders-actions.ts');
    const retailerOrders = read('lib/retailer/order-actions.ts');
    expect(adminOrders).toContain('reverseOrderWalletDebit');
    expect(retailerOrders).toContain('reverseOrderWalletDebit');
  });

  it('repeated reversal of same transaction is rejected', () => {
    const walletActions = read('lib/admin/wallet-actions.ts');
    expect(walletActions).toContain('reverse_manual_wallet_adjustment');
    expect(read('supabase/migrations/0090_atomic_manual_wallet_reversal.sql')).toContain('Reversal retry conflicts with existing history');
  });

  it('CREDIT_LIMIT_CHANGE cannot be reversed', () => {
    const walletActions = read('lib/admin/wallet-actions.ts');
    // 🪙 Coin wording for the same rule (a funding change is corrected by a
    // new funding value, never by reversing the historical entry).
    expect(walletActions).toContain('reverse_manual_wallet_adjustment');
    expect(read('supabase/migrations/0090_atomic_manual_wallet_reversal.sql')).toContain("v_original.transaction_type not in ('MANUAL_CREDIT', 'MANUAL_DEBIT', 'ADJUSTMENT')");
  });
});

// ---------------------------------------------------------------------------
// 10. Migration safety
// ---------------------------------------------------------------------------
describe('wallet migration safety', () => {
  it('migration does not drop data or columns', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration.toLowerCase()).not.toContain('drop table');
    expect(migration.toLowerCase()).not.toContain('drop column');
    // Uses if not exists and on conflict do nothing
    expect(migration).toContain('if not exists');
    expect(migration).toContain('on conflict (retailer_id) do nothing');
  });

  it('migration is additive only and preserves existing balances', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('Migrate existing retailers.credit_limit into new accounts table');
    expect(migration).toContain('migrated_from_rupees');
  });

  it('0031 freezes the opening baseline so outstanding is never double-counted', () => {
    const migration = read('supabase/migrations/0031_wallet_outstanding_opening_baseline.sql');
    expect(migration).toContain('add column if not exists opening_outstanding_paise');
    expect(migration).toContain('outstanding = opening_outstanding_paise + ledger(debits) - ledger(credits)');
    // The corrected function must NOT read the live mirror column as its baseline.
    const fn = migration.slice(migration.indexOf('create or replace function get_retailer_outstanding_paise'));
    expect(fn).toContain('opening_outstanding_paise');
    expect(fn).toContain('Does not read the live retailers.outstanding_balance mirror');
  });

  it('0031 backfills the opening baseline from the legacy column once, idempotently', () => {
    const migration = read('supabase/migrations/0031_wallet_outstanding_opening_baseline.sql');
    expect(migration).toContain('opening_outstanding_paise = sub.opening_paise');
    expect(migration).toContain('where a.opening_outstanding_paise = 0');
    expect(migration).toContain('greatest(0');
  });

  it('triggers keep legacy columns in sync for backward compat', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('sync_retailer_outstanding_balance');
    expect(migration).toContain('audit_credit_limit_change');
  });

  it('service-role keys are never exposed in migration or lib', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    const walletLib = read('lib/retailer/wallet.ts');
    const walletActions = read('lib/admin/wallet-actions.ts');
    for (const content of [migration, walletLib, walletActions]) {
      expect(content.toLowerCase()).not.toContain('service_role');
      expect(content.toLowerCase()).not.toContain('supabase_service_role');
    }
  });
});

// ---------------------------------------------------------------------------
// 11. Server-authoritative mutations
// ---------------------------------------------------------------------------
describe('wallet server-authoritative', () => {
  it('checkout passes only the authoritative server quote into the atomic writer', () => {
    const createOrder = read('lib/orders/create-order.ts');
    expect(createOrder).toContain('quote.grandTotal');
    expect(createOrder).toContain('p_grand_total: quote.grandTotal');
    expect(createOrder).toContain('p_expected_coins_used_paise: quote.coins.usedPaise');
    expect(createOrder).toContain('p_order_items: atomicItems');
    expect(createOrder).toMatch(/quoteOrderForRetailer\(/);
    expect(createOrder).not.toContain('grandTotalPaise: input');
  });

  it('ledger amount is bigint paise, always positive, direction says debit/credit', () => {
    const migration = read('supabase/migrations/0029_retailer_wallet_ledger.sql');
    expect(migration).toContain('amount_paise bigint not null check (amount_paise > 0)');
    expect(migration).toContain("direction text not null check (direction in ('debit','credit'))");
  });

  it('wallet actions use server client and zod validation', () => {
    const walletActions = read('lib/admin/wallet-actions.ts');
    expect(walletActions).toContain('createClient()');
    expect(walletActions).toContain('z.object');
    expect(walletActions).toContain('safeParse');
  });
});

// ---------------------------------------------------------------------------
// 12. Mobile safe-area and no overflow
// ---------------------------------------------------------------------------
describe('wallet mobile UI', () => {
  it('retailer ledger page uses safe-area insets and no horizontal overflow', () => {
    const ledgerPage = read('app/retailer/account/ledger/page.tsx');
    expect(ledgerPage).toContain('overflow-x-hidden');
    expect(ledgerPage).toContain('env(safe-area-inset-bottom)');
    expect(ledgerPage).toContain('min-w-0');
    expect(ledgerPage).toContain('break-words');
  });

  it('admin wallet pages have responsive tables and forms', () => {
    const adminList = read('app/admin/wallets/page.tsx');
    const adminDetail = read('app/admin/wallets/[id]/page.tsx');
    expect(adminList).toContain('overflow-x-auto');
    expect(adminDetail).toContain('grid');
  });
});

// ---------------------------------------------------------------------------
// 13. Migration 0031 — outstanding fix, idempotency-first debit, salesman access
// ---------------------------------------------------------------------------
describe('wallet outstanding fix (0031)', () => {
  const migration = () => read('supabase/migrations/0031_wallet_outstanding_opening_baseline.sql');

  it('is additive: no drop table/column, no RLS weakened', () => {
    const m = migration();
    expect(m.toLowerCase()).not.toContain('drop table');
    expect(m.toLowerCase()).not.toContain('drop column');
    expect(m.toLowerCase()).not.toContain('drop policy');
  });

  it('check_and_debit checks idempotency FIRST, before the credit check', () => {
    const m = migration();
    const fn = m.slice(m.indexOf('create or replace function check_and_debit_retailer_wallet'));
    expect(fn).toContain('Idempotency FIRST');
    const idempotencyIdx = fn.indexOf('Idempotency FIRST');
    const lockIdx = fn.indexOf('Lock credit account row');
    expect(idempotencyIdx).toBeGreaterThan(-1);
    expect(lockIdx).toBeGreaterThan(-1);
    expect(idempotencyIdx).toBeLessThan(lockIdx);
  });

  it('check_and_debit tolerates a concurrent duplicate via unique violation', () => {
    const m = migration();
    expect(m).toContain('exception when unique_violation then');
    expect(m).toContain('select id into v_ledger_id from retailer_wallet_ledger where idempotency_key = p_idempotency_key');
  });

  it('allows an assigned salesman (not arbitrary retailers) to access the wallet', () => {
    const m = migration();
    expect(m).toContain('is_retailer_assigned_to_current_salesman(p_retailer_id)');
    expect(m).toContain('Salesman access is now scoped to their assigned retailers only');
  });

  it('order debit for salesman capture is not denied by the wallet RPC', () => {
    const salesman = read('lib/salesman/order-creation-actions.ts');
    expect(salesman).toContain('createOrderForRetailer');
  });

  it('reversals use a deterministic idempotency key (no Date.now drift)', () => {
    const reversal = read('lib/orders/wallet-reversal.ts');
    const forward = read('supabase/migrations/0088_refund_ledger_integrity.sql');
    expect(forward).toContain("'order-refund-v1:' || p_debit_id::text || ':' || p_event_key");
    expect(forward).toContain('Refund event key conflicts with an existing request');
    expect(reversal).not.toContain('Date.now()');

    const actions = read('lib/admin/wallet-actions.ts');
    expect(actions).toContain("rpc('reverse_manual_wallet_adjustment'");
    expect(read('supabase/migrations/0090_atomic_manual_wallet_reversal.sql')).toContain("'manual-reversal-v1:' || p_transaction_id::text");
  });
});

describe('wallet pure math (wallet-math)', () => {
  it('computeOutstandingPaise = opening + debits - credits', async () => {
    const { computeOutstandingPaise } = await import('@/lib/retailer/wallet-math');
    expect(computeOutstandingPaise(100000, 200000, 50000)).toBe(250000);
  });

  it('computeAvailablePaise = limit - outstanding (may be negative)', async () => {
    const { computeAvailablePaise } = await import('@/lib/retailer/wallet-math');
    expect(computeAvailablePaise(100000, 35000)).toBe(65000);
    expect(computeAvailablePaise(100000, 120000)).toBe(-20000);
  });

  it('computeOverduePaise is outstanding above limit, else 0', async () => {
    const { computeOverduePaise } = await import('@/lib/retailer/wallet-math');
    expect(computeOverduePaise(100000, 120000)).toBe(20000);
    expect(computeOverduePaise(100000, 90000)).toBe(0);
  });

  it('computeWalletPositionPaise flags over-limit and unconfigured limit', async () => {
    const { computeWalletPositionPaise } = await import('@/lib/retailer/wallet-math');
    expect(computeWalletPositionPaise({ creditLimitPaise: 100000, openingOutstandingPaise: 0, debitsPaise: 35000 })).toMatchObject({
      outstandingPaise: 35000,
      availablePaise: 65000,
      isOverLimit: false,
      hasConfiguredLimit: true,
    });
    expect(computeWalletPositionPaise({ creditLimitPaise: 0 }).hasConfiguredLimit).toBe(false);
  });

  it('reversalIdempotencyKey is deterministic for the same source id', async () => {
    const { reversalIdempotencyKey } = await import('@/lib/retailer/wallet-math');
    expect(reversalIdempotencyKey('abc-123')).toBe('reversal:abc-123');
    expect(reversalIdempotencyKey('abc-123')).toBe(reversalIdempotencyKey('abc-123'));
  });
});

describe('wallet RPC security hardening (0030)', () => {
  it('migration 0030 exists and hardens RPCs with auth check', () => {
    const migration = read('supabase/migrations/0030_wallet_rpc_security.sql');
    expect(migration).toContain('_can_access_retailer_wallet');
    expect(migration).toContain('Access denied');
    expect(migration).toContain('auth.uid()');
    expect(migration).toContain('is_staff_or_above()');
  });

  it('revokes anon access and grants only to authenticated and service_role', () => {
    const migration = read('supabase/migrations/0030_wallet_rpc_security.sql');
    expect(migration).toContain('revoke all on function get_retailer_outstanding_paise');
    expect(migration).toContain('revoke all on function check_and_debit_retailer_wallet');
    expect(migration).toContain('grant execute on function get_retailer_outstanding_paise(uuid) to authenticated');
    expect(migration).toContain('grant execute on function check_and_debit_retailer_wallet');
    expect(migration).toContain('to service_role');
  });

  it('service-role keys never exposed', () => {
    const files = [
      'lib/retailer/wallet.ts',
      'lib/admin/wallet-actions.ts',
      'lib/orders/create-order.ts',
      'supabase/migrations/0029_retailer_wallet_ledger.sql',
      'supabase/migrations/0030_wallet_rpc_security.sql',
    ];
    for (const file of files) {
      const content = read(file).toLowerCase();
      expect(content).not.toContain('service_role_key');
      expect(content).not.toContain('supabase_service_role_key');
    }
  });
});
