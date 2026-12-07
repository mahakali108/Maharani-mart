'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useFormState } from 'react-dom';
import { AlertTriangle, CheckCircle2, Download } from 'lucide-react';
import { bulkCatalogAction } from '@/lib/admin/products-bulk-actions';
import type { BulkResult } from '@/lib/admin/products-bulk-shared';
import { toggleProductActiveAction, deleteProductAction } from '@/lib/admin/products-actions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { InfiniteScrollStatus, useInfiniteList } from '@/components/ui/infinite-scroll';
import { cn } from '@/lib/utils/cn';
import { VALID_GST_RATES } from '@/lib/admin/catalog-validation';
import type { ResolvedAdminProduct } from '@/lib/admin/catalog-data';

interface Option {
  id: string;
  name: string;
}

/** Serialisable subset of the resolved row the table needs. */
export interface BulkPanelProduct {
  id: string;
  name: string;
  base_price: number;
  gst_percent: number;
  hsn_code: string | null;
  barcode: string | null;
  stockUnit: string;
  is_active: boolean;
  is_new_launch: boolean;
  updated_at: string;
  brands: { name: string } | null;
  categories: { name: string } | null;
  imageUrl: string | null;
  moq: number | null;
  packStocks: {
    packId: string;
    packName: string;
    skuCode: string;
    price: number;
    quantity: number | null;
    status: 'in_stock' | 'out_of_stock' | 'unknown';
    active: boolean;
  }[];
  units30d: number | null;
  margin: number | null;
}

/** Flatten the resolved server row into props a Client Component can receive. */
export function toBulkPanelProduct(row: ResolvedAdminProduct): BulkPanelProduct {
  return {
    id: row.id,
    name: row.name,
    base_price: row.base_price,
    gst_percent: row.gst_percent,
    hsn_code: row.hsn_code,
    barcode: row.barcode,
    stockUnit: row.unit,
    is_active: row.is_active,
    is_new_launch: row.is_new_launch,
    updated_at: row.updated_at,
    brands: row.brands,
    categories: row.categories,
    imageUrl: row.product_images[0]?.image_url ?? null,
    moq: row.moq,
    packStocks: row.packStocks,
    units30d: row.sales?.units30d ?? null,
    margin: row.margin,
  };
}

const STOCK_BADGE: Record<'in_stock' | 'out_of_stock', { label: string; className: string }> = {
  in_stock: { label: 'In Stock', className: 'bg-mint-50 text-mint-700' },
  out_of_stock: { label: 'Out of Stock', className: 'bg-slate-100 text-slate-700' },
};

type BulkKind = 'activate' | 'deactivate' | 'category' | 'brand' | 'gst' | 'moq' | 'price';

const initialState: BulkResult | null = null;

/**
 * Admin product table + bulk toolbar.
 *
 * Selection lives here (not in the URL) because a selection is transient: it is
 * meaningless after a filter change and must not survive a reload into a bulk
 * action the operator did not re-confirm. The checkboxes and the toolbar are in
 * the SAME <form> so `productIds` reaches the server action without any hidden
 * state duplication.
 */
export function ProductBulkPanel({
  products,
  brands,
  categories,
  canEdit,
  canDelete,
  canManagePricing,
  canViewCost,
  exportHref,
  loader,
  initialCursor,
  initialHasMore,
  resetKey,
}: {
  products: ResolvedAdminProduct[];
  brands: Option[];
  categories: Option[];
  canEdit: boolean;
  canDelete: boolean;
  canManagePricing: boolean;
  canViewCost: boolean;
  exportHref: string;
  /** Server Action returning the next batch of rows; omit for a fixed list. */
  loader?: (cursor: string | null) => Promise<{ items: BulkPanelProduct[]; nextCursor: string | null }>;
  initialCursor?: string | null;
  initialHasMore?: boolean;
  resetKey?: string;
}) {
  // Rows carry selection state and per-row actions, so this list owns its rows
  // and appends DATA rather than pre-rendered markup. Same state machine every
  // other scrolling list in the app uses.
  const list = useInfiniteList<BulkPanelProduct>({
    loader: loader ?? (async () => ({ items: [], nextCursor: null })),
    initialCursor,
    initialHasMore,
    resetKey,
  });

  const rows = useMemo(() => {
    const merged = products.map(toBulkPanelProduct);
    const seen = new Set(merged.map((row) => row.id));
    // Keyset/offset batches are already disjoint; this is belt-and-braces
    // against a row appearing in two batches after an ordering change.
    for (const row of list.items) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
    return merged;
  }, [products, list.items]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkKind, setBulkKind] = useState<BulkKind>('activate');
  const [exporting, startExport] = useTransition();
  const [state, formAction] = useFormState(bulkCatalogAction, initialState);
  const [rowPending, startRowTransition] = useTransition();

  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));
  const ids = [...selected];

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((row) => row.id)));
  }

  /** POST the selection so a 200-id export never has to ride in a URL. */
  async function exportSelected() {
    startExport(async () => {
      const response = await fetch('/admin/products/export', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids }),
      });
      if (!response.ok) return;
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `maharani-products-${new Date().toISOString().slice(0, 10)}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
    });
  }

  const needsTarget = bulkKind === 'category' || bulkKind === 'brand';
  const actions: { value: BulkKind; label: string; allowed: boolean }[] = [
    { value: 'activate', label: 'Activate', allowed: canEdit },
    { value: 'deactivate', label: 'Deactivate', allowed: canEdit },
    { value: 'category', label: 'Set category', allowed: canEdit },
    { value: 'brand', label: 'Set brand', allowed: canEdit },
    { value: 'gst', label: 'Set GST', allowed: canEdit },
    { value: 'moq', label: 'Set MOQ', allowed: canEdit },
    { value: 'price', label: 'Adjust price', allowed: canManagePricing },
  ];
  const availableActions = actions.filter((action) => action.allowed);

  return (
    <div className="space-y-3">
      {state ? (
        <div
          className={cn(
            'rounded-xl border px-4 py-3 text-sm',
            state.ok ? 'border-mint-200 bg-mint-50 text-mint-800' : 'border-error-200 bg-error-50 text-error-700'
          )}
          role="status"
        >
          <p className="flex items-start gap-2">
            {state.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{state.ok ? state.message : state.error}</span>
          </p>
          {state.ok && state.skipped.length > 0 ? (
            <ul className="mt-2 list-disc space-y-0.5 pl-6 text-xs">
              {state.skipped.slice(0, 6).map((skip) => (
                <li key={skip.id}>
                  <span className="font-semibold">{skip.name}</span> — {skip.reason}
                </li>
              ))}
              {state.skipped.length > 6 ? <li>+{state.skipped.length - 6} more</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}

      <form action={formAction} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-ink-100 bg-white p-3">
          <span className="text-xs font-semibold text-ink-500">
            {ids.length} selected
          </span>

          {availableActions.length > 0 ? (
            <>
              <Select
                name="bulkAction"
                value={bulkKind}
                onChange={(event) => setBulkKind(event.target.value as BulkKind)}
                className="h-9 w-auto min-w-[9rem]"
                aria-label="Bulk action"
              >
                {availableActions.map((action) => (
                  <option key={action.value} value={action.value}>
                    {action.label}
                  </option>
                ))}
              </Select>

              {needsTarget ? (
                <Select name="targetId" className="h-9 w-auto min-w-[10rem]" aria-label="Target">
                  <option value="">{bulkKind === 'category' ? '— Category —' : '— Brand —'}</option>
                  {(bulkKind === 'category' ? categories : brands).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </Select>
              ) : null}

              {bulkKind === 'gst' ? (
                <Select name="gstPercent" className="h-9 w-auto" aria-label="GST rate">
                  {VALID_GST_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate}%
                    </option>
                  ))}
                </Select>
              ) : null}

              {bulkKind === 'moq' ? (
                <Input
                  name="moq"
                  type="number"
                  min={1}
                  step={1}
                  placeholder="MOQ in pcs"
                  className="h-9 w-28"
                  aria-label="MOQ in pieces"
                />
              ) : null}

              {bulkKind === 'price' ? (
                <>
                  <Select name="mode" className="h-9 w-auto" aria-label="Adjustment type">
                    <option value="percent">By %</option>
                    <option value="flat">By ₹ per case</option>
                  </Select>
                  <Input
                    name="delta"
                    type="number"
                    step="0.01"
                    placeholder="e.g. 5 or -2.5"
                    className="h-9 w-32"
                    aria-label="Price adjustment amount"
                  />
                </>
              ) : null}

              <Button type="submit" size="sm" variant="secondary" disabled={ids.length === 0}>
                Apply to {ids.length || '…'}
              </Button>
            </>
          ) : (
            <span className="text-xs text-ink-400">Your role can view the catalog but not change it in bulk.</span>
          )}

          <span className="ml-auto flex items-center gap-2">
            <Button type="button" size="sm" variant="ghost" disabled={ids.length === 0 || exporting} onClick={exportSelected}>
              <Download className="h-3.5 w-3.5" /> Export selected
            </Button>
            <Link href={exportHref}>
              <Button type="button" size="sm" variant="ghost">
                <Download className="h-3.5 w-3.5" /> Export this view
              </Button>
            </Link>
          </span>
        </div>

        {/*
          The selection is carried by hidden inputs rather than by the visible
          checkboxes, so the SAME set of ids is submitted whichever layout is on
          screen. Rendering a `name="productIds"` checkbox in both the table and
          the cards would submit every id twice on a narrow viewport.
        */}
        {ids.map((id) => (
          <input key={id} type="hidden" name="productIds" value={id} />
        ))}

        <div className="flex items-center gap-3 px-1 lg:px-0">
          <label className="flex items-center gap-2 text-xs font-semibold text-ink-500">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              aria-label="Select all products on this page"
              className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-600"
            />
            Select all ({rows.length})
          </label>
        </div>

        {/* ==================== DESKTOP: TABLE (lg and up) ==================== */}
        <div className="hidden overflow-hidden rounded-xl border border-ink-100 bg-white lg:block">
          <div className="table-scroll">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="border-b border-ink-100 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-3 py-3 font-medium">Sel.</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Brand</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">MRP / pc</th>
                  {canViewCost ? <th className="px-4 py-3 font-medium">Margin</th> : null}
                  <th className="px-4 py-3 font-medium">GST</th>
                  <th className="px-4 py-3 font-medium">HSN</th>
                  <th className="px-4 py-3 font-medium">MOQ</th>
                  <th className="px-4 py-3 font-medium">Pack</th>
                  <th className="px-4 py-3 font-medium">SKU</th>
                  <th className="px-4 py-3 font-medium">Price</th>
                  <th className="px-4 py-3 font-medium">Stock</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Product status</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {rows.map((row) => {
                  return (
                    <tr key={row.id} className={cn(selected.has(row.id) && 'bg-primary-50/40')}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selected.has(row.id)}
                          onChange={() => toggle(row.id)}
                          aria-label={`Select ${row.name}`}
                          className="h-4 w-4 rounded border-ink-300 text-primary-600 focus:ring-primary-600"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <Link href={`/admin/products/${row.id}`} className="font-medium text-ink-900 hover:text-primary-600">
                          {row.name}
                        </Link>
                        {row.is_new_launch ? (
                          <span className="ml-2 rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-primary-600">
                            New
                          </span>
                        ) : null}
                        {row.barcode ? <p className="mt-0.5 font-mono text-[11px] text-ink-400">{row.barcode}</p> : null}
                      </td>
                      <td className="px-4 py-3 text-ink-600">{row.brands?.name ?? '—'}</td>
                      <td className="px-4 py-3 text-ink-600">{row.categories?.name ?? '—'}</td>
                      <td className="px-4 py-3 text-ink-600">₹{row.base_price.toFixed(2)}</td>
                      {canViewCost ? (
                        <td className="px-4 py-3 text-ink-600">
                          {row.margin === null ? (
                            <span className="text-ink-300">—</span>
                          ) : (
                            <span className={cn(row.margin < 0 && 'font-semibold text-error-600')}>
                              {row.margin.toFixed(2)}%
                            </span>
                          )}
                        </td>
                      ) : null}
                      <td className="px-4 py-3 text-ink-600">{row.gst_percent}%</td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-500">{row.hsn_code ?? '—'}</td>
                      <td className="px-4 py-3 text-ink-600">{row.moq ?? '—'}</td>
                      <td className="px-4 py-3">
                        <div className="space-y-3">
                          {row.packStocks.length > 0 ? row.packStocks.map((pack) => (
                            <div key={pack.packId} className="min-w-[7rem]">
                              <p className="font-semibold text-ink-800">{pack.packName}</p>
                              {!pack.active ? <span className="text-[10px] text-ink-400">Inactive pack</span> : null}
                            </div>
                          )) : <span className="text-ink-300">No packs</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-3">
                          {row.packStocks.length > 0 ? row.packStocks.map((pack) => (
                            <p key={pack.packId} className="whitespace-nowrap font-mono text-xs text-ink-600">{pack.skuCode || '—'}</p>
                          )) : <span className="text-ink-300">—</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-3">
                          {row.packStocks.length > 0 ? row.packStocks.map((pack) => (
                            <p key={pack.packId} className="whitespace-nowrap text-xs text-ink-600">₹{pack.price.toFixed(2)}</p>
                          )) : <span className="text-ink-300">—</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-3">
                          {row.packStocks.length > 0 ? row.packStocks.map((pack) => (
                            <p key={pack.packId} className="whitespace-nowrap font-semibold text-ink-800">
                              {pack.quantity !== null ? `${pack.quantity} ${row.stockUnit.trim().toUpperCase() || 'PCS'}` : 'Admin-only count'}
                            </p>
                          )) : <span className="text-ink-300">—</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="space-y-3">
                          {row.packStocks.length > 0 ? row.packStocks.map((pack) => {
                            const badge = pack.status === 'unknown' ? null : STOCK_BADGE[pack.status];
                            return (
                              <p key={pack.packId} className="whitespace-nowrap">
                                {badge ? (
                                  <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold', badge.className)}>{badge.label}</span>
                                ) : <span className="text-xs text-ink-300">—</span>}
                              </p>
                            );
                          }) : <span className="text-ink-300">—</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-[10px] font-bold',
                            row.is_active ? 'bg-mint-50 text-mint-700' : 'bg-ink-100 text-ink-500'
                          )}
                        >
                          {row.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canEdit ? (
                          <button
                            type="button"
                            disabled={rowPending}
                            onClick={() => startRowTransition(() => toggleProductActiveAction(row.id, !row.is_active))}
                            className="mr-2 text-xs font-medium text-primary-600 hover:text-primary-700 disabled:opacity-50"
                          >
                            {row.is_active ? 'Deactivate' : 'Activate'}
                          </button>
                        ) : null}
                        {canDelete ? (
                          <button
                            type="button"
                            disabled={rowPending}
                            onClick={() => {
                              if (confirm(`Delete “${row.name}” permanently? This cannot be undone.`)) {
                                startRowTransition(() => deleteProductAction(row.id));
                              }
                            }}
                            className="text-xs font-medium text-error-600 hover:text-error-700 disabled:opacity-50"
                          >
                            Delete
                          </button>
                        ) : null}
                        <Link
                          href={`/admin/products/${row.id}`}
                          className="ml-2 text-xs font-medium text-ink-500 hover:text-ink-800"
                        >
                          Edit
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/*
          ==================== MOBILE / TABLET: CARDS (below lg) ====================
          A 900px table on a phone is a horizontal scrollbar, not a layout. Below
          `lg` the same rows render as cards carrying the same real values and
          the same actions — no data is dropped to make it fit.
        */}
        <ul className="space-y-2.5 lg:hidden">
          {rows.map((row) => {
            const isSelected = selected.has(row.id);
            return (
              <li
                key={row.id}
                className={cn(
                  'rounded-xl border bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
                  isSelected ? 'border-primary-300 bg-primary-50/40' : 'border-ink-100'
                )}
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggle(row.id)}
                    aria-label={`Select ${row.name}`}
                    className="mt-1 h-4 w-4 shrink-0 rounded border-ink-300 text-primary-600 focus:ring-primary-600"
                  />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/admin/products/${row.id}`}
                      className="block truncate text-sm font-semibold text-ink-900 hover:text-primary-600"
                    >
                      {row.name}
                    </Link>
                    <p className="mt-0.5 truncate text-xs text-ink-500">
                      {row.brands?.name ?? 'No brand'} · {row.categories?.name ?? 'No category'}
                    </p>
                    {row.barcode ? <p className="mt-0.5 font-mono text-[11px] text-ink-400">EAN {row.barcode}</p> : null}
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold',
                      row.is_active ? 'bg-mint-50 text-mint-700' : 'bg-ink-100 text-ink-500'
                    )}
                  >
                    {row.is_active ? 'Active' : 'Inactive'}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-ink-400">MRP / pc</dt>
                    <dd className="font-semibold text-ink-800">₹{row.base_price.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-400">GST</dt>
                    <dd className="font-semibold text-ink-800">{row.gst_percent}%</dd>
                  </div>
                  <div>
                    <dt className="text-ink-400">MOQ</dt>
                    <dd className="font-semibold text-ink-800">{row.moq ?? '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-400">HSN</dt>
                    <dd className="font-mono font-semibold text-ink-800">{row.hsn_code ?? '—'}</dd>
                  </div>
                  {canViewCost ? (
                    <div>
                      <dt className="text-ink-400">Margin</dt>
                      <dd className={cn('font-semibold', row.margin !== null && row.margin < 0 ? 'text-error-600' : 'text-ink-800')}>
                        {row.margin === null ? '—' : `${row.margin.toFixed(2)}%`}
                      </dd>
                    </div>
                  ) : null}
                </dl>

                <section aria-label={`Pack stock for ${row.name}`} className="mt-3 space-y-2">
                  <h3 className="text-[10px] font-bold uppercase tracking-wide text-ink-400">Pack stock</h3>
                  {row.packStocks.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-ink-200 p-2 text-xs text-ink-400">No packs configured.</p>
                  ) : row.packStocks.map((pack) => {
                    const badge = pack.status === 'unknown' ? null : STOCK_BADGE[pack.status];
                    return (
                      <div key={pack.packId} className="rounded-lg border border-ink-100 bg-ink-50/50 p-2.5">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <p className="truncate text-xs font-semibold text-ink-800">{pack.packName}</p>
                          <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold', pack.active ? 'bg-mint-50 text-mint-700' : 'bg-ink-100 text-ink-500')}>
                            {pack.active ? 'Active' : 'Inactive'}
                          </span>
                        </div>
                        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[10px] sm:grid-cols-4">
                          <div><dt className="text-ink-400">SKU</dt><dd className="truncate font-mono font-semibold text-ink-700">{pack.skuCode || '—'}</dd></div>
                          <div><dt className="text-ink-400">Price</dt><dd className="font-semibold text-ink-700">₹{pack.price.toFixed(2)}</dd></div>
                          <div><dt className="text-ink-400">Stock</dt><dd className="font-semibold text-ink-700">{pack.quantity !== null ? `${pack.quantity} ${row.stockUnit.trim().toUpperCase() || 'PCS'}` : 'Admin-only count'}</dd></div>
                          <div><dt className="text-ink-400">Status</dt><dd>{badge ? <span className={cn('rounded-full px-1.5 py-0.5 font-bold', badge.className)}>{badge.label}</span> : <span className="text-ink-300">—</span>}</dd></div>
                        </dl>
                      </div>
                    );
                  })}
                </section>

                {row.units30d !== null ? (
                  <p className="mt-2 text-[10px] text-ink-400">{row.units30d} sold in the last 30 days</p>
                ) : null}

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink-100 pt-2.5">
                  {canEdit ? (
                    <button
                      type="button"
                      disabled={rowPending}
                      onClick={() => startRowTransition(() => toggleProductActiveAction(row.id, !row.is_active))}
                      className="text-xs font-medium text-primary-600 hover:text-primary-700 disabled:opacity-50"
                    >
                      {row.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  ) : null}
                  {canDelete ? (
                    <button
                      type="button"
                      disabled={rowPending}
                      onClick={() => {
                        if (confirm(`Delete “${row.name}” permanently? This cannot be undone.`)) {
                          startRowTransition(() => deleteProductAction(row.id));
                        }
                      }}
                      className="text-xs font-medium text-error-600 hover:text-error-700 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  ) : null}
                  <Link
                    href={`/admin/products/${row.id}`}
                    className="ml-auto text-xs font-medium text-ink-500 hover:text-ink-800"
                  >
                    Edit →
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      </form>

      {loader ? (
        <InfiniteScrollStatus
          state={list}
          endLabel="No more products"
          loadingLabel="Loading more products…"
        />
      ) : null}
    </div>
  );
}
