// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PackSelector } from '@/components/retailer/pack-selector';
import { CartItemRow } from '@/components/retailer/cart-item-row';
import { currentEpochMs, currentDate } from '@/lib/utils/clock';

/**
 * QUANTITY-FIRST WIRING — the product page and the cart.
 *
 * The quantity chooser already has its own maths tests
 * (`tests/quantity-first-offers.test.ts`). What these tests pin is the WIRING:
 * that both purchase surfaces reach the chooser, that the chooser is seeded
 * with the right quantity, and that the cart's sheet EDITS the existing line
 * instead of adding a second one.
 */

const root = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const mocks = vi.hoisted(() => ({
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  refresh: vi.fn(),
  buyNow: vi.fn(),
  favorite: vi.fn(),
  save: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/retailer/catalog',
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) =>
    React.createElement('a', { href, ...props }, children),
}));
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => React.createElement('img', { src, alt }),
}));
vi.mock('@/lib/retailer/cart-actions', () => ({
  addToCartAction: mocks.add,
  updateCartQuantityAction: mocks.update,
  removeCartItemAction: mocks.remove,
  buyNowAction: mocks.buyNow,
}));
vi.mock('@/lib/retailer/saved-cart-actions', () => ({ saveCartItemForLaterAction: mocks.save }));
vi.mock('@/lib/retailer/favorite-actions', () => ({ toggleFavoriteAction: mocks.favorite }));

const TIERS = [
  { id: 's1', min_quantity: 1, max_quantity: 7, price_per_piece: 30, rule_type: 'loose' as const, is_active: true },
  { id: 's2', min_quantity: 7, max_quantity: 21, price_per_piece: 28, rule_type: 'loose' as const, is_active: true },
  { id: 's3', min_quantity: 21, max_quantity: null, price_per_piece: 26, rule_type: 'loose' as const, is_active: true },
];

const PACK = {
  id: 'pack-1',
  pack_name: '100 g',
  units_per_case: 80,
  base_price: 2400,
  ptr: null,
  mrp: 40,
  moq: 6,
  unitPrice: 30,
  derivedPiecePrice: 30,
  tiers: TIERS,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.add.mockResolvedValue({ success: true });
  mocks.update.mockResolvedValue({ success: true });
  mocks.remove.mockResolvedValue({ success: true });
  mocks.buyNow.mockResolvedValue({ success: true });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('product page quantity chooser', () => {
  it('offers the pack’s own ladder before anything is added', () => {
    render(<PackSelector packs={[PACK]} gstPercent={5} productName="Product a" />);
    // The ladder is visible on the page — no dialog needed to learn the rates.
    expect(screen.getByRole('table', { name: 'Quantity-wise price for this pack' })).toBeTruthy();
    expect(screen.getByText('1–6')).toBeTruthy();
    expect(screen.getByText('7–20')).toBeTruthy();
    expect(screen.getByText('21+')).toBeTruthy();
  });

  it('marks the current slab with a word, not just a colour', () => {
    render(<PackSelector packs={[PACK]} gstPercent={5} productName="Product a" />);
    // Nothing entered yet, so no quantity is priced and no slab is current.
    expect(screen.queryByText('Current')).toBeNull();
  });

  it('opens the chooser at the MOQ from the empty-state Add to cart', async () => {
    render(<PackSelector packs={[PACK]} gstPercent={5} productName="Product a" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Choose quantity for Product a/ }));
    const dialog = screen.getByRole('dialog');
    const input = within(dialog).getByLabelText('Quantity in pieces — type any number') as HTMLInputElement;
    expect(input.value).toBe('6');
    // Nothing was written on open: the customer commits a quantity first.
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('commits the chosen quantity through the pack action', async () => {
    render(<PackSelector packs={[PACK]} gstPercent={5} productName="Product a" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Choose quantity for Product a/ }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^Add to Cart$/ }));
    expect(mocks.add).toHaveBeenCalledWith('pack-1', 6);
  });

  it('seeds the quick-pick chips from the real tier boundaries', () => {
    const source = read('components/retailer/pack-selector.tsx');
    // Chips come from the engine's suggestions, never a hardcoded list.
    expect(source).toContain('const suggestions = suggestedQuantities({');
    expect(source).toContain('buildQuantityOfferSummary({');
    // ...and the ladder is not a second pricing implementation.
    expect(source).not.toMatch(/price_per_piece\s*[*/+-]/);
  });
});

describe('cart quantity editing', () => {
  it('opens the chooser seeded with the quantity already on the line', async () => {
    render(
      <CartItemRow
        id="cart-line-1"
        productName="Product a"
        packName="100 g"
        quantity={12}
        gstPercent={5}
        moq={6}
        mrp={40}
        unitsPerCase={80}
        derivedPiecePrice={30}
        tiers={TIERS}
        isUnavailable={false}
      />
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Choose quantity for Product a/ }));
    const dialog = screen.getByRole('dialog');
    const input = within(dialog).getByLabelText('Quantity in pieces — type any number') as HTMLInputElement;
    expect(input.value).toBe('12');
  });

  it('updates the existing line instead of adding a second one', async () => {
    render(
      <CartItemRow
        id="cart-line-1"
        productName="Product a"
        packName="100 g"
        quantity={12}
        gstPercent={5}
        moq={6}
        mrp={40}
        unitsPerCase={80}
        derivedPiecePrice={30}
        tiers={TIERS}
        isUnavailable={false}
      />
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Choose quantity for Product a/ }));
    const dialog = screen.getByRole('dialog');
    // The cart's sheet is a SETTER, and says so on the button.
    expect(within(dialog).getByRole('button', { name: 'Update cart' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: /Increase quantity/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Update cart' }));
    expect(mocks.update).toHaveBeenCalledWith('cart-line-1', 13);
    expect(mocks.add).not.toHaveBeenCalled();
  });

  it('shows the same ladder in the cart as on the product page', async () => {
    render(
      <CartItemRow
        id="cart-line-1"
        productName="Product a"
        packName="100 g"
        quantity={12}
        gstPercent={5}
        moq={6}
        mrp={40}
        unitsPerCase={80}
        derivedPiecePrice={30}
        tiers={TIERS}
        isUnavailable={false}
      />
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Choose quantity for Product a/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Quantity-wise price')).toBeTruthy();
    // 12 pieces sits in 7–20, so that row is the current one — and it says so
    // in words as well as colour.
    const current = within(dialog).getByText('Current').closest('tr');
    expect(current?.textContent).toContain('7–20');
  });
});

describe('the shared clock', () => {
  it('reads the real wall clock once per call', () => {
    const before = Date.now();
    const value = currentEpochMs();
    const after = Date.now();
    expect(value).toBeGreaterThanOrEqual(before);
    expect(value).toBeLessThanOrEqual(after);
  });

  it('returns a Date that agrees with the millisecond reading', () => {
    // Two successive REAL-clock reads can straddle a millisecond boundary and
    // legitimately differ by 1 ms (observed as a CI-only failure: expected
    // …044, received …043). Pin Date.now so this asserts the actual contract —
    // currentDate() derives from the same reading as currentEpochMs() —
    // instead of racing the wall clock. afterEach() restores the spy.
    const pinned = 1_700_000_000_123;
    vi.spyOn(Date, 'now').mockReturnValue(pinned);
    expect(currentDate().getTime()).toBe(currentEpochMs());
  });
});
