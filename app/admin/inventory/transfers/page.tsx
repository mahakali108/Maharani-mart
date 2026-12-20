import { ArrowLeftRight } from 'lucide-react';
import { loadTransfersPageData } from '@/lib/inventory/loaders';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminEmptyState } from '@/components/admin/empty-state';
import { InventoryNav } from '@/components/admin/inventory-nav';
import { TransferForm, type BatchOption } from '@/components/admin/transfer-form';
import { TransferActionButtons } from '@/components/admin/transfer-action-buttons';
import { StatusBadge } from '@/components/admin/status-badge';
import type { StockTransferRow } from '@/types/inventory.types';
import { formatIndiaDateTime } from '@/lib/datetime/india';

interface TransferListRow extends StockTransferRow {
  source: { name: string } | null;
  destination: { name: string } | null;
  stock_transfer_items: { id: string; quantity: number; inventory_batches: { batch_number: string; products: { name: string } | null } | null }[];
}

export default async function TransfersPage() {
  await requirePagePermission('inventory.view');
  // Loader decides the source; on the Neon path it also authorizes inventory.read.
  const loaded = await loadTransfersPageData();
  const transfers = loaded.transfers as unknown as TransferListRow[];
  const warehouses = loaded.warehouses;
  const batches = loaded.batches.map<BatchOption>((b) => ({
    id: b.id,
    batch_number: b.batch_number,
    product_name: b.product_name,
    warehouse_id: b.warehouse_id,
    available: b.available,
    expiry_date: b.expiry_date,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-950">Warehouse Transfers</h1>
        <p className="mt-1 text-sm text-ink-500">
          Move batches between warehouses. Executing a transfer books paired TRANSFER_OUT / TRANSFER_IN movements
          under one reference and can never move more than available (non-reserved) stock.
        </p>
      </div>

      <InventoryNav />

      <Card>
        <CardHeader>
          <CardTitle>New transfer</CardTitle>
        </CardHeader>
        <TransferForm warehouses={warehouses} batches={batches} />
      </Card>

      {transfers.length === 0 ? (
        <AdminEmptyState
          icon={ArrowLeftRight}
          title="No transfers yet"
          body="Create a transfer above to move stock between warehouses."
        />
      ) : (
        <div className="space-y-4">
          {transfers.map((t) => (
            <Card key={t.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-mono font-medium text-ink-900">{t.transfer_number}</p>
                  <p className="mt-0.5 text-sm text-ink-600">
                    {t.source?.name ?? '—'} → {t.destination?.name ?? '—'} ·{' '}
                    {formatIndiaDateTime(t.created_at)}
                  </p>
                  <ul className="mt-2 space-y-1 text-sm text-ink-600">
                    {t.stock_transfer_items.map((item) => (
                      <li key={item.id}>
                        <span className="font-mono text-xs text-ink-400">{item.inventory_batches?.batch_number}</span>{' '}
                        {item.inventory_batches?.products?.name ?? '—'} × {item.quantity}
                      </li>
                    ))}
                  </ul>
                  {t.notes ? <p className="mt-2 text-xs text-ink-400">{t.notes}</p> : null}
                </div>
                <div className="flex flex-col items-end gap-2">
                  <StatusBadge status={t.status} />
                  {t.status === 'pending' ? <TransferActionButtons transferId={t.id} /> : null}
                  {t.status === 'completed' && t.completed_at ? (
                    <p className="text-xs text-ink-400">Executed {formatIndiaDateTime(t.completed_at)}</p>
                  ) : null}
                  {t.status === 'cancelled' && t.cancellation_reason ? (
                    <p className="text-xs text-ink-400">{t.cancellation_reason}</p>
                  ) : null}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
