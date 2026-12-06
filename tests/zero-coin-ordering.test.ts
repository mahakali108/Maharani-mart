import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeCoinPayment, coinBalancePaise } from '@/lib/coins/math';

/**
 * ZERO-COIN ORDERING — regression suite (owner authorization, 6 Dec 2026)
 * ----------------------------------------------------------------------
 * Requirement: “A customer with ZERO Maha Bazar Coins must be able to place a
 * normal eligible order. Coins are optional. Membership is not compulsory. Coin
 * redemption is optional. Zero balance must not block checkout. Android and PWA
 * must behave identically.”
 *
 * These cases pin the arithmetic, the server default, both API surfaces, and
 * the database RPC contract. They are the part of the flow that can be tested
 * without a production write; the live Android/Web E2E remains an owner-run
 * step and is recorded as such in the PR evidence, not claimed here.
 */

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('zero-coin balance arithmetic', () => {
  it('computes a zero balance for a customer who never received Coins', () => {
    expect(coinBalancePaise(0, 0)).toBe(0);
    // A wallet that has spent everything it was granted is also zero, not
    // negative.
    expect(coinBalancePaise(5000, 5000)).toBe(0);
    // An outstanding amount larger than the granted limit is clamped, never
    // allowed to make the balance negative (which would read as debt).
    expect(coinBalancePaise(1000, 9000)).toBe(0);
  });

  it('pays zero coins on a full-value order and leaves the full amount payable', () => {
    const payment = computeCoinPayment({ orderTotalPaise: 11800, balancePaise: 0 });
    expect(payment.usedPaise).toBe(0);
    expect(payment.remainingPaise).toBe(11800);
    expect(payment.balanceAfterPaise).toBe(0);
    expect(payment.partial).toBe(true);
  });

  it('never produces a negative deduction or a negative remaining amount', () => {
    for (const [total, balance] of [
      [0, 0],
      [1, 0],
      [0, 5000],
      [-100, -100],
      [11800, 11800],
      [11800, 999999],
    ] as const) {
      const payment = computeCoinPayment({ orderTotalPaise: total, balancePaise: balance });
      expect(payment.usedPaise).toBeGreaterThanOrEqual(0);
      expect(payment.usedPaise).toBeLessThanOrEqual(Math.max(0, total));
      expect(payment.remainingPaise).toBeGreaterThanOrEqual(0);
      expect(payment.balanceAfterPaise).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('server defaults treat Coins as opt-in', () => {
  it('defaults useCoins to false in the order service', () => {
    const source = read('lib/orders/create-order.ts');
    expect(source).toMatch(/useCoins = false/);
  });

  it('defaults useCoins to false in the quote engine and does not read the wallet', () => {
    const source = read('lib/orders/quote-order.ts');
    expect(source).toMatch(/useCoins = false/);
    // The wallet read must be inside the opt-in branch: a zero-coin customer's
    // quote cannot depend on wallet availability.
    const branch = source.indexOf('if (useCoins) {');
    const walletRead = source.indexOf('getRetailerWalletPosition(supabase, retailer.id)');
    expect(branch).toBeGreaterThan(-1);
    expect(walletRead).toBeGreaterThan(branch);
  });

  it('defaults the checkout form to Coins OFF', () => {
    expect(read('components/retailer/checkout-form.tsx')).toMatch(/useState\(false\)/);
  });

  it('defaults the mobile order payload to useCoins: false', () => {
    const route = read('app/api/mobile/v1/orders/route.ts');
    expect(route).toMatch(/useCoins:\s*z\.boolean\(\)\.default\(false\)/);
  });

  it('does not require membership anywhere in the checkout path', () => {
    for (const path of [
      'lib/retailer/checkout-actions.ts',
      'lib/orders/create-order.ts',
      'app/api/mobile/v1/orders/route.ts',
    ]) {
      const source = read(path).toLowerCase();
      expect(source).not.toContain('membership_required');
      expect(source).not.toContain('membership is required');
      expect(source).not.toContain('coin_balance_required');
    }
  });
});

describe('web and mobile reach the same order writer with the same coin flag', () => {
  it('web checkout passes useCoins through without gating on balance', () => {
    const source = read('lib/retailer/checkout-actions.ts');
    expect(source).toContain('useCoins: useCoins === true');
    expect(source).toContain('createOrderForRetailer');
    expect(source).not.toMatch(/if\s*\(\s*useCoins\s*\)\s*\{[^}]*return \{ error/);
  });

  it('mobile orders pass the parsed flag into the same service', () => {
    const source = read('app/api/mobile/v1/orders/route.ts');
    expect(source).toContain('createOrderForRetailer');
    expect(source).toContain('useCoins: parsed.data.useCoins');
  });

  it('zero-coin customers get no coins-based refusal on the server path', () => {
    // The old blanket gate returned ordering_not_enabled for every request. A
    // zero-balance order must now fail (if at all) for a real reason only, and
    // a zero balance can never be the reason.
    const source = read('lib/orders/create-order.ts');
    expect(source).toContain("code: 'product_not_eligible'");
    expect(source).not.toMatch(/code:\s*'insufficient_coins'/);
    expect(source).not.toMatch(/return \{ error: [^}]*[Cc]oin balance[^}]*\}/);
  });
});

describe('database RPC keeps zero-coin orders instant', () => {
  const migration = read('supabase/migrations/0125_optional_coins_redemption.sql');

  it('skips the wallet debit entirely when the expected coin amount is zero', () => {
    // The replacement body initialises the used amount to zero and only then
    // (conditionally) reads the balance and debits the ledger. Both wallet calls
    // must sit AFTER that guard, so a zero request touches neither.
    const guard = migration.indexOf('if p_expected_coins_used_paise > 0 then');
    expect(guard).toBeGreaterThan(-1);
    const debit = migration.indexOf('check_and_debit_retailer_wallet', guard);
    const balanceRead = migration.indexOf('public.get_retailer_available_credit_paise', guard);
    expect(debit).toBeGreaterThan(guard);
    expect(balanceRead).toBeGreaterThan(guard);
    expect(migration).toContain('v_coins_used_paise := 0;');
  });

  it('records coins_balance_after_paise as null (not zero) when no coins were used', () => {
    expect(migration).toContain('v_coins_balance_after_paise := null;');
  });
});
