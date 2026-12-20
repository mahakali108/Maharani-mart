import Link from 'next/link';
import { Layers } from 'lucide-react';
import { loadBatchList, loadWarehouseOptions, type BatchListRow } from '@/lib/inventory/loaders';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { AdminEmptyState } from '@/components/admin/empty-state';
import { InventoryNav } from '@/components/admin/inventory-nav';
import { BatchLossForm } from '@/components/admin/batch-loss-form';
import {
  InfiniteScrollProvider,
  InfiniteScrollRows,
  InfiniteScrollStatus,
  InfiniteScrollTableSkeleton,
  type InfiniteScrollBatch,
} from '@/components/ui/infinite-scroll';
import { indiaDiffDays, indiaTodayDateKey } from '@/lib/datetime/india';
import { readCursor } from '@/lib/infinite-scroll/keyset';

/** Row shape is defined by the loader so both sources produce the same table. */
type BatchRow = BatchListRow;

function expiryBadge(expiry: string | null): { label: string; cls: string } {
  if (!expiry) return { label: 'No expiry', cls: 'bg-ink-100 text-ink-500' };
  // Compare India calendar days (expiry_date is a date-only value).
  const diff = indiaDiffDays(indiaTodayDateKey(), expiry);
  if (diff === null) return { label: expiry, cls: 'bg-mint-50 text-mint-700' };
  if (diff < 0) return { label: `Expired ${-diff}d ago`, cls: 'bg-primary-50 text-primary-700' };
  if (diff <= 7) return { label: `${diff}d left`, cls: 'bg-amber-50 text-amber-700' };
  if (diff <= 30) return { label: `${diff}d left`, cls: 'bg-amber-50 text-amber-700' };
  return { label: expiry, cls: 'bg-mint-50 text-mint-700' };
}

interface BatchFilters {
  q: string;
  warehouse: string;
  expiry: string;
}

function renderBatchRows(rows: BatchRow[]) {
  return rows.map((b) => {
    const badge = expiryBadge(b.expiry_date);
    const available = b.current_quantity - b.reserved_quantity;
    return (
      <tr key={b.id}>
        <td className="px-5 py-3">
          <Link href={`/admin/products/${b.products?.id}`} className="font-medium text-ink-900 hover:text-primary-600">
            {b.products?.name ?? '—'}
          </Link>
          <p className="font-mono text-xs text-ink-400">{b.batch_number}</p>
        </td>
        <td className="px-5 py-3 text-ink-600">{b.warehouses?.name ?? '—'}</td>
        <td className="px-5 py-3">
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.cls}`}>{badge.label}</span>
        </td>
        <td className="px-5 py-3 text-right font-medium text-ink-900">{b.current_quantity}</td>
        <td className="px-5 py-3 text-right text-ink-600">{b.reserved_quantity}</td>
        <td className="px-5 py-3 text-right font-semibold text-ink-900">{available}</td>
        <td className="px-5 py-3 text-right text-ink-500">{b.damaged_quantity + b.expired_quantity}</td>
        <td className="px-5 py-3">
          {available > 0 ? (
            <div className="flex gap-2">
              <BatchLossForm batchId={b.id} lossType="damage" maxQuantity={available} />
              <BatchLossForm batchId={b.id} lossType="expiry" maxQuantity={available} />
            </div>
          ) : (
            <span className="text-xs text-ink-400">Fully reserved</span>
          )}
        </td>
      </tr>
    );
  });
}

export default async function InventoryBatchesPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ q?: string; warehouse?: string; expiry?: string }>;
}) {
  const searchParams = await searchParamsPromise;

  const filters: BatchFilters = {
    q: (searchParams.q ?? '').trim(),
    warehouse: searchParams.warehouse ?? '',
    expiry: searchParams.expiry ?? '',
  };

  const [firstBatch, warehouses] = await Promise.all([
    loadBatchList(filters, null),
    loadWarehouseOptions(),
  ]);
  const batches = firstBatch.items;

  async function loadMoreBatches(cursor: string | null): Promise<InfiniteScrollBatch> {
    'use server';
    const batch = await loadBatchList(filters, readCursor(cursor));
    return { rows: renderBatchRows(batch.items), nextCursor: batch.nextCursor };
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-950">Batches</h1>
        <p className="mt-1 text-sm text-ink-500">
          Every live batch with expiry and FEFO order. Reserved units are committed to approved orders and cannot be
          written off until those orders are cancelled.
        </p>
      </div>

      <InventoryNav />

      <Card>
        <form method="get" className="flex flex-wrap gap-2">
          <Input name="q" defaultValue={filters.q} placeholder="Search product / SKU / batch…" className="max-w-xs" />
          <Select name="warehouse" defaultValue={filters.warehouse} className="max-w-[180px]">
            <option value="">All warehouses</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </Select>
          <Select name="expiry" defaultValue={filters.expiry} className="max-w-[180px]">
            <option value="">All expiry</option>
            <option value="expired">Expired</option>
            <option value="critical">≤ 7 days</option>
            <option value="warning">8–30 days</option>
          </Select>
          <Button type="submit" size="sm" variant="outline">
            Filter
          </Button>
        </form>
      </Card>

      {batches.length === 0 ? (
        <AdminEmptyState icon={Layers} title="No batches found" body="Confirm a GRN to create batches with expiry tracking." />
      ) : (
        <InfiniteScrollProvider
          loader={loadMoreBatches}
          initialCursor={firstBatch.nextCursor}
          initialHasMore={Boolean(firstBatch.nextCursor)}
          resetKey={`${filters.q}|${filters.warehouse}|${filters.expiry}`}
        >
          <Card className="overflow-x-auto p-0">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="border-b border-ink-100 bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500">
                <tr>
                  <th className="px-5 py-3 font-medium">Product / Batch</th>
                  <th className="px-5 py-3 font-medium">Warehouse</th>
                  <th className="px-5 py-3 font-medium">Expiry</th>
                  <th className="px-5 py-3 text-right font-medium">On Hand</th>
                  <th className="px-5 py-3 text-right font-medium">Reserved</th>
                  <th className="px-5 py-3 text-right font-medium">Available</th>
                  <th className="px-5 py-3 text-right font-medium">Damaged</th>
                  <th className="px-5 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                <InfiniteScrollRows skeleton={<InfiniteScrollTableSkeleton columns={8} />}>
                  {renderBatchRows(batches)}
                </InfiniteScrollRows>
              </tbody>
            </table>
          </Card>

          <InfiniteScrollStatus endLabel="No more batches" loadingLabel="Loading more…" />
        </InfiniteScrollProvider>
      )}
    </div>
  );
}
