import { notFound } from 'next/navigation';
import { formatQuantitySummary, groupOrderLines, type OrderItemUnit} from '@/lib/orders/item-display';
import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth/session';
import { throwIfReadFailed } from '@/lib/supabase/read-guard';
import { can } from '@/lib/permissions/permissions';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminOrderActions } from '@/components/admin/order-actions-panel';
import { AdminSubOrderPanel, type SubOrderSummaryRow } from '@/components/admin/sub-order-panel';
import { DeliveryAssignmentPanel } from '@/components/admin/delivery-assignment-panel';
import { DeliveryStatusBadge } from '@/components/delivery/delivery-status-badge';
import { PaymentConfirmationPanel } from '@/components/admin/payment-confirmation-panel';
import { formatIndiaDateTime } from '@/lib/datetime/india';

interface OrderDetailRow {
  id: string;
  order_number: string;
  status: string;
  subtotal: number;
  gst_total: number;
  grand_total: number;
  notes: string | null;
  cancelled_reason: string | null;
  placed_at: string;
  retailers: { shop_name: string; address: string | null } | null;
}

interface OrderItemRow {
  id: string;
  product_id: string;
  pack_id: string | null;
  quantity: number;
  /** 'cases' | 'pieces' (null on lines billed before the case/loose split). */
  quantity_unit: OrderItemUnit | null;
  quantity_pieces: number | null;
  units_per_case: number | null;
  unit_price: number;
  line_total: number;
  products: { name: string } | null;
  product_packs: { pack_name: string; units_per_case: number } | null;
}

interface HistoryRow {
  id: string;
  status: string;
  note: string | null;
  created_at: string;
}

export default async function AdminOrderDetailPage({ params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  const user = await requireUser();
  const supabase = (await createClient());

  const [
    { data: order, error: orderError },
    { data: itemData },
    { data: historyData },
    { data: deliveryData },
    { data: staffData },
    { data: paymentConfirmation },
  ] = await Promise.all([
    supabase
      .from('orders')
      .select('id, order_number, status, subtotal, gst_total, grand_total, notes, cancelled_reason, placed_at, retailers ( shop_name, address )')
      .eq('id', params.id)
      .maybeSingle<OrderDetailRow>(),
    supabase
      .from('order_items')
      .select(
        'id, product_id, pack_id, quantity, quantity_unit, quantity_pieces, units_per_case, unit_price, line_total, products ( name ), product_packs ( pack_name, units_per_case )'
      )
      .eq('order_id', params.id),
    supabase.from('order_status_history').select('id, status, note, created_at').eq('order_id', params.id).order('created_at'),
    // Phase 4: the delivery task (exists once the order has been dispatched).
    supabase
      .from('order_deliveries')
      .select('id, delivery_status, assigned_staff_id')
      .eq('order_id', params.id)
      .maybeSingle<{ id: string; delivery_status: string; assigned_staff_id: string | null }>(),
    supabase
      .from('profiles')
      .select('id, full_name, role')
      .in('role', ['staff', 'salesman'])
      .eq('is_active', true)
      .order('full_name'),
    // PAYMENT state, read separately from ORDER state. A missing row is the
    // honest "the seller has not confirmed receiving payment", which is a
    // normal state — it must never be rendered as "paid".
    supabase
      .from('order_payment_confirmations')
      .select('id, method, amount_confirmed_paise, confirmed_at, reference_note, note')
      .eq('order_id', params.id)
      .maybeSingle<{
        id: string;
        method: string;
        amount_confirmed_paise: number;
        confirmed_at: string;
        reference_note: string | null;
        note: string;
      }>(),
  ]);

  // A failed read must not be reported as a missing order.
  throwIfReadFailed(orderError, 'Order');
  if (!order) notFound();

  const { data: subOrderData } = await supabase.rpc(
    'retailer_order_sub_orders' as never,
    { p_order_id: params.id } as never
  );
  const subOrders = Array.isArray(subOrderData) ? (subOrderData as SubOrderSummaryRow[]) : [];

  const items = (itemData ?? []) as unknown as OrderItemRow[];
  // One row per ordered pack: a cases row and its loose-piece row are folded
  // together, and the amount shown is the sum of the stored row totals.
  const orderLines = groupOrderLines(items);
  const history = (historyData ?? []) as HistoryRow[];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-mono text-xl font-semibold text-ink-950">{order.order_number}</h1>
        <p className="text-sm text-ink-500">{order.retailers?.shop_name}</p>
        <p className="text-xs text-ink-400">{formatIndiaDateTime(order.placed_at)}</p>
      </div>

      <AdminOrderActions orderId={order.id} status={order.status} />

      {/*
        PAYMENT vs FULFILMENT. This card is payment; the card above is the order
        lifecycle. They are deliberately separate: Maha Bazar never collects
        money, so nothing here can advance an order, and a delivered order can
        legitimately have no payment confirmation.
      */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Payment — recorded from the seller, never collected here</CardTitle>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              paymentConfirmation ? 'bg-mint-50 text-mint-700' : 'bg-ink-100 text-ink-600'
            }`}
          >
            {paymentConfirmation
              ? `Seller confirmed ₹${(paymentConfirmation.amount_confirmed_paise / 100).toFixed(2)}`
              : 'Not confirmed by the seller'}
          </span>
        </div>

        {paymentConfirmation ? (
          <div className="space-y-1 text-sm text-ink-600">
            <p>
              <strong>Method:</strong> {paymentConfirmation.method.replace(/_/g, ' ')}
            </p>
            <p>
              <strong>Recorded:</strong> {formatIndiaDateTime(paymentConfirmation.confirmed_at)}
            </p>
            {paymentConfirmation.reference_note ? (
              <p>
                <strong>Reference:</strong> {paymentConfirmation.reference_note}
              </p>
            ) : null}
            <p className="text-xs text-ink-500">{paymentConfirmation.note}</p>
            <p className="text-xs text-ink-400">
              Maha Bazar did not receive this payment. It is recorded as confirmation from Ajay General only.
            </p>
          </div>
        ) : null}

        <PaymentConfirmationPanel
          orderId={order.id}
          orderTotalRupees={Number(order.grand_total)}
          alreadyConfirmed={Boolean(paymentConfirmation)}
        />
      </Card>

      <AdminSubOrderPanel
        orderId={order.id}
        subOrders={subOrders}
        canManage={can(user.role, 'orders.return.manage')}
      />

      {deliveryData ? (
        <DeliveryAssignmentPanel
          orderId={order.id}
          deliveryStatus={deliveryData.delivery_status}
          currentAssigneeId={deliveryData.assigned_staff_id}
          staffOptions={((staffData ?? []) as { id: string; full_name: string; role: string }[]).map((s) => ({
            id: s.id,
            fullName: s.full_name,
            role: s.role,
          }))}
          canAssign={can(user.role, 'deliveries.assign')}
          canReturnToWarehouse={can(user.role, 'orders.return.manage')}
        />
      ) : null}

      {deliveryData && (order.status === 'dispatched' || order.status === 'delivered' || order.status === 'returned') ? (
        <p className="text-xs text-ink-400">
          Delivery task: <DeliveryStatusBadge status={deliveryData.delivery_status} />{' '}
          <a href={`/admin/delivered/${order.id}`} className="text-primary-600 hover:underline">
            Open the delivery record →
          </a>
        </p>
      ) : null}

      {order.cancelled_reason ? (
        <div className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-700">
          Cancelled: {order.cancelled_reason}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
        </CardHeader>
        <div className="space-y-2">
          {orderLines.map((line) => (
            <div key={line.key} className="flex min-w-0 justify-between gap-3 text-sm">
              <span className="min-w-0 break-words text-ink-700">
                {line.first.products?.name} ({line.first.product_packs?.pack_name}) ×{' '}
                {formatQuantitySummary(line.quantity)}
              </span>
              <span className="shrink-0 font-medium text-ink-900">₹{line.total.toFixed(2)}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 flex justify-between border-t border-ink-100 pt-3 text-base font-semibold text-ink-950">
          <span>Total</span>
          <span>₹{order.grand_total.toFixed(2)}</span>
        </div>
      </Card>

      {history.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Status history</CardTitle>
          </CardHeader>
          <ul className="space-y-2 text-sm">
            {history.map((h) => (
              <li key={h.id} className="flex min-w-0 justify-between gap-3">
                <span className="text-ink-700">{h.status.charAt(0).toUpperCase() + h.status.slice(1)}</span>
                <span className="text-xs text-ink-400">{formatIndiaDateTime(h.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
