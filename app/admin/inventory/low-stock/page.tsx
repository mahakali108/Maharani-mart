import Link from 'next/link';
import { AlertTriangle, TrendingUp } from 'lucide-react';
import { loadLowStockPageData } from '@/lib/inventory/loaders';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminEmptyState } from '@/components/admin/empty-state';
import { InventoryNav } from '@/components/admin/inventory-nav';
import type { LowStockItem } from '@/lib/inventory/loaders';

export default async function LowStockPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ product?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  const highlight = searchParams.product ?? '';
  // ONE loader: it authorizes inventory.read on the Neon path and returns the same
  // three buckets either way.
  const { outOfStock, lowStock, movers } = await loadLowStockPageData();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-950">Low Stock Alerts</h1>
        <p className="mt-1 text-sm text-ink-500">
          Products at or below their configured reorder level. Set thresholds on the Products tab or a product&apos;s
          detail page — alerts notify admins at most once per cooldown window per product.
        </p>
      </div>

      <InventoryNav />

      <Card className="p-0 overflow-hidden">
        <CardHeader>
          <CardTitle>
            <AlertTriangle className="mr-2 inline h-4 w-4 text-primary-600" />
            Out of stock ({outOfStock.length})
          </CardTitle>
        </CardHeader>
        {outOfStock.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-ink-500">Nothing is out of stock. 🎉</p>
        ) : (
          <ul className="divide-y divide-ink-100">
            {outOfStock.map((t) => (
              <Row key={t.product_id} t={t} highlight={highlight} />
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-0 overflow-hidden">
        <CardHeader>
          <CardTitle>Below reorder level ({lowStock.length})</CardTitle>
        </CardHeader>
        {lowStock.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-ink-500">No products are below their reorder level.</p>
        ) : (
          <ul className="divide-y divide-ink-100">
            {lowStock.map((t) => (
              <Row key={t.product_id} t={t} highlight={highlight} />
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-0 overflow-hidden">
        <CardHeader>
          <CardTitle>
            <TrendingUp className="mr-2 inline h-4 w-4 text-primary-600" />
            Fast movers (last 30 days)
          </CardTitle>
        </CardHeader>
        {movers.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-ink-500">
            Sales velocity appears here once delivered orders exist (computed nightly from real order data).
          </p>
        ) : (
          <ul className="divide-y divide-ink-100">
            {movers.map((m) => {
              return (
                <li key={m.product_id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                  <span className="min-w-0 break-words font-medium text-ink-900">
                    {m.name} <span className="font-mono text-xs text-ink-400">{m.sku_code}</span>
                  </span>
                  <span className="text-ink-600">
                    {m.qty_sold} sold · ₹{Number(m.revenue).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {outOfStock.length + lowStock.length === 0 ? (
        <AdminEmptyState
          icon={AlertTriangle}
          title="All stock levels are healthy"
          body="Configure reorder levels per product to start receiving low-stock alerts."
        />
      ) : null}
    </div>
  );
}

function Row({ t, highlight }: { t: LowStockItem; highlight: string }) {
  const isHighlight = highlight === t.product_id;
  return (
    <li className={`flex min-w-0 flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm ${isHighlight ? 'bg-primary-50' : ''}`}>
      <div className="min-w-0 break-words">
        <Link href={`/admin/products/${t.product_id}`} className="font-medium text-ink-900 hover:text-primary-600">
          {t.product_name}
        </Link>{' '}
        <span className="font-mono text-xs text-ink-400">{t.sku_code}</span>
        {t.reorder_level > 0 ? (
          <span className="ml-2 text-xs text-ink-400">reorder at {t.reorder_level}</span>
        ) : null}
      </div>
      <span className={`font-semibold ${t.available_quantity <= 0 ? 'text-primary-600' : 'text-amber-600'}`}>
        {t.available_quantity} available
      </span>
    </li>
  );
}
