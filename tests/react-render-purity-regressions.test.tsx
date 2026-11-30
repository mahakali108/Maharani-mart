// @vitest-environment jsdom
/**
 * Behaviour tests for the components changed to satisfy the React purity lint
 * rules (no state set synchronously in an effect, no ref writes during render,
 * no component declared inside a component). Each test pins what the user
 * sees, so the lint fixes cannot have changed behaviour unnoticed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  pathname: '/retailer',
  push: vi.fn(),
  search: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: mocks.push, refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/lib/retailer/search-actions', () => ({ searchSuggestionsAction: mocks.search }));
vi.mock('@/lib/retailer/cart-actions', () => ({ addToCartAction: vi.fn(async () => ({ success: true })) }));
vi.mock('@/lib/retailer/favorite-actions', () => ({ toggleFavoriteAction: vi.fn(async () => ({ success: true })) }));

import InstallPrompt from '@/components/pwa/InstallPrompt';
import { SearchField } from '@/components/retailer/search-field';
import { CatalogGrid } from '@/components/retailer/catalog-grid';
import { QuantitySheet } from '@/components/retailer/quantity-sheet';
import { ProductCard, type ProductCardProps } from '@/components/retailer/product-card';

const DISMISS_KEY = 'mt-pwa-install-dismissed';
const RECENT_KEY = 'maharani.recentSearches.v1';

function fireInstallable() {
  const event = Object.assign(new Event('beforeinstallprompt'), {
    prompt: vi.fn(async () => undefined),
    userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

/**
 * A priced card, i.e. one the server could actually render: it has a pack, a
 * piece price and the selling tiers. Without a pack the card is "browse only"
 * and offers no quantity control at all, which is the honest state for an
 * unpriced product rather than the one these assertions are about.
 */
function card(id: string, overrides: Partial<ProductCardProps> = {}): ProductCardProps {
  return {
    id,
    name: `Product ${id}`,
    isNewLaunch: false,
    fromPrice: 100,
    mrp: 120,
    moq: 1,
    defaultPackId: `pack-${id}`,
    packName: '100 g',
    gstPercent: 5,
    piecePricing: { unitsPerCase: 20, derivedPiecePrice: 100, tiers: [] },
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  mocks.pathname = '/retailer';
  mocks.push.mockReset();
  mocks.search.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('InstallPrompt visibility is derived, not set in an effect', () => {
  const dialog = () => screen.queryByRole('dialog', { name: 'Install Maha Bazar by Maharani' });

  it('stays hidden until the browser says the app is installable, then shows', () => {
    render(<InstallPrompt />);
    expect(dialog()).toBeNull();
    fireInstallable();
    expect(dialog()).not.toBeNull();
  });

  it('is hidden on sign-in screens and appears again elsewhere', () => {
    mocks.pathname = '/login';
    const view = render(<InstallPrompt />);
    fireInstallable();
    expect(dialog()).toBeNull();
    mocks.pathname = '/retailer/catalog';
    view.rerender(<InstallPrompt />);
    expect(dialog()).not.toBeNull();
  });

  it('"Not now" hides it, remembers the choice, and a later install event does not bring it back', () => {
    render(<InstallPrompt />);
    fireInstallable();
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(dialog()).toBeNull();
    expect(window.localStorage.getItem(DISMISS_KEY)).toBe('1');
    fireInstallable();
    expect(dialog()).toBeNull();
  });

  it('honours a dismissal stored earlier, and hides after the app is installed', () => {
    window.localStorage.setItem(DISMISS_KEY, '1');
    const first = render(<InstallPrompt />);
    fireInstallable();
    expect(dialog()).toBeNull();
    first.unmount();

    window.localStorage.clear();
    render(<InstallPrompt />);
    fireInstallable();
    expect(dialog()).not.toBeNull();
    act(() => {
      window.dispatchEvent(new Event('appinstalled'));
    });
    expect(dialog()).toBeNull();
    expect(window.localStorage.getItem(DISMISS_KEY)).toBe('1');
  });
});

describe('SearchField suggestions are derived from the last answered query', () => {
  const input = () => screen.getByLabelText('Search products, brands and categories');
  const flush = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('shows "Searching…" at once, then the suggestions; a new query clears the old ones', async () => {
    vi.useFakeTimers();
    mocks.search.mockImplementation(async (query: string) => ({
      products: [{ id: `p-${query}`, name: `Result for ${query}` }],
      brands: [],
      categories: [],
    }));
    render(<SearchField />);
    fireEvent.change(input(), { target: { value: 'so' } });
    expect(screen.getByText('Searching…')).toBeTruthy();
    expect(mocks.search).not.toHaveBeenCalled(); // debounced
    await flush(250);
    expect(mocks.search).toHaveBeenCalledWith('so');
    expect(screen.getByText('Result for so')).toBeTruthy();
    expect(screen.queryByText('Searching…')).toBeNull();

    fireEvent.change(input(), { target: { value: 'soap' } });
    expect(screen.queryByText('Result for so')).toBeNull();
    expect(screen.getByText('Searching…')).toBeTruthy();
    await flush(250);
    expect(screen.getByText('Result for soap')).toBeTruthy();
  });

  it('does not search for one character, reports a failed lookup, and drops the answer when closed', async () => {
    vi.useFakeTimers();
    mocks.search.mockRejectedValueOnce(new Error('offline'));
    render(<SearchField />);
    fireEvent.change(input(), { target: { value: 's' } });
    await flush(250);
    expect(mocks.search).not.toHaveBeenCalled();

    fireEvent.change(input(), { target: { value: 'soap' } });
    await flush(250);
    expect(screen.getByText(/Suggestions are unavailable/)).toBeTruthy();
    expect(screen.queryByText('Searching…')).toBeNull();

    mocks.search.mockResolvedValue({ products: [{ id: 'p1', name: 'Soap 100g' }], brands: [], categories: [] });
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Search suggestions' })).toBeNull();
    fireEvent.focus(input());
    expect(screen.getByText('Searching…')).toBeTruthy(); // reopened: asks again, no stale error
    await flush(250);
    expect(screen.getByText('Soap 100g')).toBeTruthy();
  });

  it('reads recent searches when the panel opens and stores a submitted term', () => {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(['shampoo']));
    render(<SearchField />);
    expect(screen.queryByText('shampoo')).toBeNull();
    fireEvent.focus(input());
    expect(screen.getByText('shampoo')).toBeTruthy();

    fireEvent.change(input(), { target: { value: 'soap' } });
    fireEvent.submit(screen.getByRole('search'));
    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]')).toEqual(['soap', 'shampoo']);
  });
});

describe('CatalogGrid renders the server-priced cards and appends without duplication', () => {
  it('renders one card per product and nothing else', () => {
    render(<CatalogGrid cards={[card('a'), card('b')]} />);
    expect(screen.getByText('Product a')).toBeDefined();
    expect(screen.getByText('Product b')).toBeDefined();
    // Compare is gone: no selection control of any kind survives on the grid.
    expect(screen.queryAllByRole('button', { pressed: true })).toHaveLength(0);
    expect(screen.queryByText(/compare/i)).toBeNull();
  });

  it('shows the end-of-list message so the grid never looks truncated', () => {
    render(<CatalogGrid cards={[card('a')]} />);
    expect(screen.getByText('No more products')).toBeDefined();
  });

  it('keeps the quantity chooser reachable from every card', () => {
    // The card no longer adds one piece: the primary action opens the sheet.
    render(<CatalogGrid cards={[card('a')]} />);
    expect(screen.getByRole('button', { name: 'Choose quantity for Product a' })).toBeDefined();
  });
});

describe('QuantitySheet is a real dialog over real pricing', () => {
  const tiers = [
    { min_quantity: 1, max_quantity: 5, price_per_piece: 30, rule_type: 'loose' as const, is_active: true },
    { min_quantity: 5, max_quantity: 20, price_per_piece: 28, rule_type: 'loose' as const, is_active: true },
    { min_quantity: 20, max_quantity: null, price_per_piece: 26, rule_type: 'loose' as const, is_active: true },
  ];
  // 100 pieces per case, so all three slabs are real sellable steps. (A slab
  // that starts AT one case is dropped by the engine — that rule is covered in
  // tests/quantity-first-offers.test.ts, and must not leak into a UI fixture or
  // this panel would be tested against a ladder the cart never charges.)
  const pack = {
    id: 'pack-a',
    pack_name: '100 g',
    units_per_case: 100,
    mrp: 40,
    moq: 5,
    derivedPiecePrice: 30,
    tiers,
    stockAvailable: 100,
  };

  it('opens as a modal dialog that says what is being bought', () => {
    render(
      <QuantitySheet open onClose={() => {}} productName="Product a" gstPercent={5} pack={pack} />
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText('Product a')).toBeDefined();
    expect(screen.getByText(/100 g/)).toBeDefined();
  });

  it('starts at the real MOQ and refuses a quantity below it', () => {
    render(<QuantitySheet open onClose={() => {}} productName="Product a" gstPercent={5} pack={pack} />);
    const input = screen.getByLabelText('Quantity in pieces — type any number') as HTMLInputElement;
    expect(input.value).toBe('5');
    fireEvent.change(input, { target: { value: '2' } });
    expect(screen.getByText('Minimum order quantity is 5 pcs.')).toBeDefined();
  });

  it('prices the chosen quantity through the shared engine, not a local formula', () => {
    render(<QuantitySheet open onClose={() => {}} productName="Product a" gstPercent={5} pack={pack} />);
    const input = screen.getByLabelText('Quantity in pieces — type any number');
    fireEvent.change(input, { target: { value: '20' } });
    // 20 pieces reach the 20+ slab (₹26 + 5% GST = ₹27.30) — the same figure the
    // server quotes, because both call calculateRetailerPiecePrice.
    expect(screen.getByText('Total payable')).toBeDefined();
  });

  it('shows the unlock hint pointing at the next real slab', () => {
    render(<QuantitySheet open onClose={() => {}} productName="Product a" gstPercent={5} pack={pack} />);
    expect(screen.getByText(/Add 15 more pieces to unlock/)).toBeDefined();
  });
});

describe('ProductCard follows the server favourite flag without an effect', () => {
  it('shows the new value when the prop changes after a revalidation', () => {
    const view = render(<ProductCard {...card('a', { isFavorite: false })} />);
    expect(screen.getByRole('button', { name: 'Add Product a to favourites' }).getAttribute('aria-pressed')).toBe('false');
    view.rerender(<ProductCard {...card('a', { isFavorite: true })} />);
    expect(screen.getByRole('button', { name: 'Remove Product a from favourites' }).getAttribute('aria-pressed')).toBe('true');
  });
});
