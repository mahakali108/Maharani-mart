import { CommerceSteps } from '@/components/retailer/commerce-steps';
import Link from 'next/link';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock3,
  CreditCard,
  FileText,
  ImageOff,
  PackageCheck,
  ReceiptText,
  ShieldCheck,
  Truck,
  XCircle,
} from 'lucide-react';
import { formatQuantitySummary, formatRowQuantity, groupOrderLines, type OrderItemUnit} from '@/lib/orders/item-display';
import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth/session';
import { RetailerOrderActions } from '@/components/retailer/order-actions-panel';
import { DeliveryAddressCard } from '@/components/retailer/delivery-address-card';
import { formatInr } from '@/lib/retailer/format';
import { coinBalancePaise, COIN_SYMBOL } from '@/lib/coins/math';
import { getOrderCoinMovement } from '@/lib/coins/server';
import { paiseToRupees } from '@/lib/retailer/format';
import { rupeesToPaise } from '@/lib/retailer/wallet';
import { OrderStatusTimeline, type TrackedStatus, type StatusHistoryEntry } from '@/components/retailer/order-status-timeline';
import { formatIndiaRelativeDateTime } from '@/lib/datetime/india';
import { buildCanonicalProductName } from '@/lib/retailer/product-name';
import { DIRECT_PAYMENT_DISCLOSURE } from '@/lib/orders/customer-status';

type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'packed' | 'dispatched' | 'delivered' | 'cancelled' | 'returned';

const STATUS_META: Record<OrderStatus, { label: string; style: string; icon: typeof Clock3 }> = {
  pending: { label: 'Pending confirmation', style: 'bg-amber-50 text-amber-700 ring-amber-200', icon: Clock3 },
  confirmed: { label: 'Confirmed', style: 'bg-sky-50 text-sky-700 ring-sky-200', icon: CheckCircle2 },
  processing: { label: 'Processing', style: 'bg-sky-50 text-sky-700 ring-sky-200', icon: Clock3 },
  packed: { label: 'Packed', style: 'bg-violet-50 text-violet-700 ring-violet-200', icon: PackageCheck },
  dispatched: { label: 'On the way', style: 'bg-sky-50 text-sky-700 ring-sky-200', icon: Truck },
  delivered: { label: 'Delivered', style: 'bg-mint-50 text-mint-700 ring-mint-200', icon: CheckCircle2 },
  cancelled: { label: 'Cancelled', style: 'bg-primary-50 text-primary-700 ring-primary-200', icon: XCircle },
  returned: { label: 'Returned', style: 'bg-primary-50 text-primary-700 ring-primary-200', icon: XCircle },
};

interface OrderDetailRow {
  id: string;
  order_number: string;
  status: OrderStatus;
  subtotal: number;
  gst_total: number;
  discount_total: number;
  grand_total: number;
  notes: string | null;
  placed_at: string;
  dispatched_at: string | null;
  delivered_at: string | null;
  shipping_address: { line: string; label?: string; receiverName?: string; phone?: string } | null;
}

interface OrderItemRow {
  id: string;
  product_id: string;
  pack_id: string | null;
  quantity: number;
  /** 'cases' | 'pieces'; null on lines placed before the case/loose split. */
  quantity_unit: OrderItemUnit | null;
  /** Pieces this row covers (snapshot taken when the order was written). */
  quantity_pieces: number | null;
  /** Pack size at order time (snapshot), so later catalog edits can't shift it. */
  units_per_case: number | null;
  unit_price: number;
  gst_percent: number;
  line_total: number;
  products: { name: string; brands: { name: string } | null; product_images: { image_url: string; sort_order: number }[] } | null;
  product_packs: { pack_name: string; units_per_case: number } | null;
}

interface HistoryRow {
  id: string;
  status: OrderStatus;
  note: string | null;
  created_at: string;
}

interface OrderRetailerRow {
  shop_name: string;
  address: string | null;
  credit_limit: number;
  outstanding_balance: number;
  areas: { name: string; district: string | null } | null;
}

interface OrderProfileRow {
  full_name: string;
  phone: string | null;
}

export default async function OrderDetailPage({
  params: paramsPromise,
  searchParams: searchParamsPromise,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ placed?: string }>;
}) {
  const params = await paramsPromise;
  const searchParams = await searchParamsPromise;
  const user = await requireUser();
  const supabase = (await createClient());

  // Estimated delivery: the company's CONFIGURED delivery estimate (env), shown
  // only when it exists — there is no per-order ETA column, and nothing is
  // invented. Actual dispatch/delivery stamps come from the order record.
  const deliveryEstimate = process.env.COMPANY_DELIVERY_ESTIMATE?.trim() || null;

  const [
    { data: order },
    { data: itemData },
    { data: historyData },
    { data: retailer },
    { data: profile },
    coinMovement,
  ] = await Promise.all([
    supabase
      .from('orders')
      .select('id, order_number, status, subtotal, gst_total, discount_total, grand_total, notes, placed_at, dispatched_at, delivered_at, shipping_address')
      .eq('id', params.id)
      .eq('retailer_id', user.id)
      .maybeSingle<OrderDetailRow>(),
    supabase
      .from('order_items')
      .select(
        'id, product_id, pack_id, quantity, quantity_unit, quantity_pieces, units_per_case, unit_price, gst_percent, line_total, products ( name, brands ( name ), product_images ( image_url, sort_order ) ), product_packs ( pack_name, units_per_case )'
      )
      .eq('order_id', params.id),
    supabase
      .from('order_status_history')
      .select('id, status, note, created_at')
      .eq('order_id', params.id)
      .order('created_at', { ascending: true }),
    // The retailer's own account row and contact profile — RLS scopes both to
    // the caller, so this can never render another retailer's address or credit.
    supabase
      .from('retailers')
      .select('shop_name, address, credit_limit, outstanding_balance, areas ( name, district )')
      .eq('id', user.id)
      .maybeSingle<OrderRetailerRow>(),
    supabase.from('profiles').select('full_name, phone').eq('id', user.id).maybeSingle<OrderProfileRow>(),
    // 🪙 What this specific order spent, read from the ledger (no denormalised
    // column to drift): a cancelled order refunds the coins and reports 0.
    getOrderCoinMovement(supabase, params.id, user.id),
  ]);

  if (!order) notFound();

  // HISTORICAL ONLY. Orders placed while the marketplace existed can still have
  // sub-order children; newer orders have none because checkout writes a single
  // centrally-owned order. The projection is read here so a retailer can still
  // track an old shipment; no seller identity or contact detail is displayed.
  const { data: subOrderRows } = await supabase.rpc(
    'retailer_order_sub_orders' as never,
    { p_order_id: params.id } as never
  );
  const subOrders = Array.isArray(subOrderRows)
    ? (subOrderRows as {
        sub_order_id: string;
        seller_business_name: string;
        seller_gstin: string | null;
        fulfilment_type: 'seller' | 'maharani';
        status: string;
        gross_paise: number;
        payable_paise: number;
        shipment_status: string | null;
        courier: string | null;
        awb: string | null;
      }[])
    : [];

  const items = (itemData ?? []) as unknown as OrderItemRow[];
  const history = (historyData ?? []) as HistoryRow[];
  const meta = STATUS_META[order.status];
  const StatusIcon = meta.icon;
  /*
   * A mixed purchase (full cases + a loose remainder) is stored as two rows of
   * the same pack so each row reconciles exactly; `groupOrderLines` folds them
   * back into one card per ordered pack and sums the stored totals — it never
   * re-prices anything, so the order screen always agrees with the invoice.
   */
  const orderedLines = groupOrderLines(items);
  const totalQuantity = orderedLines.reduce((sum, line) => sum + line.quantity.pieces, 0);

  return (
    <div className="space-y-5 sm:space-y-6">
      {searchParams.placed === '1' ? <CommerceSteps current={3} /> : null}
      {searchParams.placed === '1' ? (
        <div className="space-y-3">
          <div className="flex items-start gap-3 rounded-2xl border border-mint-200 bg-mint-50 px-5 py-5 text-sm text-mint-800">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-bold">Order placed successfully</p>
              <p className="mt-0.5 text-xs">Your order is awaiting confirmation. Pricing, GST and coins were validated server-side.</p>
            </div>
          </div>
          {/*
            ORDER CONFIRMATION is one of the three places the payment disclosure
            must appear (checkout, order confirmation, order details). A customer
            who lands here straight from checkout must not have to hunt for who to
            pay: Maha Bazar takes no payment, so the seller does.
          */}
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-xs text-amber-900">
            <p className="font-semibold">{DIRECT_PAYMENT_DISCLOSURE.headline}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {DIRECT_PAYMENT_DISCLOSURE.body.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      <nav className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 sm:text-xs" aria-label="Breadcrumb">
        <Link href="/retailer/orders" className="flex items-center gap-1 hover:text-primary-600"><ArrowLeft className="h-3.5 w-3.5" /> My orders</Link>
        <ChevronRight className="h-3 w-3" />
        <span className="font-mono text-slate-800">{order.order_number}</span>
      </nav>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ring-1 ring-inset sm:h-14 sm:w-14 ${meta.style}`}><StatusIcon className="h-5 w-5 sm:h-6 sm:w-6" /></span>
            <div className="min-w-0">
              <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400">Order details</p>
              <h1 className="shop-heading mt-1 truncate font-mono text-base font-semibold text-slate-950">{order.order_number}</h1>
              <p className="mt-1 text-[10px] text-slate-500">Placed {formatIndiaRelativeDateTime(order.placed_at)}</p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <span className={`rounded-full px-3 py-1.5 text-[10px] font-bold ring-1 ring-inset ${meta.style}`}>{meta.label}</span>
            <Link href={`/retailer/orders/${order.id}/invoice`} className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-[10px] font-bold text-slate-700 transition hover:border-primary-200 hover:text-primary-600"><FileText className="h-4 w-4" /> Invoice</Link>
          </div>
        </div>
        <div className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-3 sm:divide-y-0 border-t border-slate-100 bg-slate-50/70">
          <div className="min-w-0 border-r border-slate-100 px-2 py-3 text-center sm:px-4"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Products</p><p className="mt-1 break-words text-xs font-bold text-slate-800">{items.length} line{items.length === 1 ? '' : 's'}</p></div>
          <div className="min-w-0 border-r border-slate-100 px-2 py-3 text-center sm:px-4"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Quantity</p><p className="mt-1 break-words text-xs font-bold text-slate-800">{totalQuantity} pc{totalQuantity === 1 ? '' : 's'}</p></div>
          <div className="min-w-0 px-2 py-3 text-center sm:px-4"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Order value</p><p className="mt-1 break-words text-xs font-bold text-slate-800">₹{order.grand_total.toFixed(2)}</p></div>
        </div>
      </section>

      {history.length > 0 ? (
        <OrderStatusTimeline
          status={order.status as TrackedStatus}
          history={history as StatusHistoryEntry[]}
          estimate={deliveryEstimate ? { label: 'company service estimate', value: deliveryEstimate } : null}
          actuals={{ dispatchedAt: order.dispatched_at, deliveredAt: order.delivered_at }}
        />
      ) : null}

      {subOrders.length > 0 ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3.5 sm:px-5">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Fulfilment &amp; Sub-Orders ({subOrders.length})</h2>
              <p className="mt-0.5 text-[10px] text-slate-500">
                Shipment and settlement breakdown for a historically split order
              </p>
            </div>
            <Truck className="h-4 w-4 text-primary-600" />
          </div>
          <div className="divide-y divide-slate-100 px-4 py-2 sm:px-5">
            {subOrders.map((sub) => (
              <div key={sub.sub_order_id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">
                      {sub.fulfilment_type === 'seller' ? 'Third-party fulfilment (historical)' : 'Maharani dispatch'}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                      {sub.status}
                    </span>
                  </div>
                  {sub.courier || sub.awb ? (
                    <p className="text-[11px] text-slate-600">
                      {sub.courier ? `Courier: ${sub.courier}` : ''}
                      {sub.courier && sub.awb ? ' · ' : ''}
                      {sub.awb ? `Tracking / AWB: ${sub.awb}` : ''}
                    </p>
                  ) : null}
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-bold text-slate-900">
                    {formatInr(paiseToRupees(Number(sub.payable_paise)))}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold uppercase text-slate-700">
                    {sub.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_350px] lg:gap-7">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 sm:px-5"><div><h2 className="text-sm font-bold text-slate-900">Items in this order</h2><p className="mt-0.5 text-[10px] text-slate-500">Prices captured when the order was placed</p></div><PackageCheck className="h-5 w-5 text-primary-600" /></div>
          <div className="divide-y divide-slate-100 px-3 sm:px-5">
            {orderedLines.map((line) => {
              const { first } = line;
              const images = [...(first.products?.product_images ?? [])].sort((a, b) => a.sort_order - b.sort_order);
              const canonical = buildCanonicalProductName({
                brandName: first.products?.brands?.name ?? null,
                productName: first.products?.name ?? null,
                packName: first.product_packs?.pack_name ?? null,
              });
              return (
                <div key={line.key} className="flex items-center gap-3 py-4 sm:gap-4">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-slate-50 sm:h-20 sm:w-20">
                    {images[0]?.image_url ? <Image src={images[0].image_url} alt={canonical} fill className="object-contain p-1.5" unoptimized /> : <div className="flex h-full items-center justify-center text-slate-300"><ImageOff className="h-5 w-5" /></div>}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words text-xs font-bold leading-4 text-slate-900 sm:text-sm">{canonical}</p>
                    <p className="mt-1 text-[10px] font-medium text-slate-500">
                      {first.product_packs?.pack_name ?? 'Pack'} · Qty {formatQuantitySummary(line.quantity)}
                    </p>
                    {/* Every price part as it was actually billed on the invoice */}
                    <ul className="mt-1 space-y-0.5">
                      {line.rows.map((row) => (
                        <li key={row.id} className="text-[9px] text-slate-400">
                          {formatRowQuantity(row)} × ₹{row.unit_price.toFixed(2)} = ₹{row.line_total.toFixed(2)} · GST{' '}
                          {row.gst_percent}% included
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="shrink-0 text-right"><p className="text-sm font-bold text-slate-950">₹{line.total.toFixed(2)}</p><p className="mt-0.5 text-[9px] text-slate-400">Line total</p></div>
                </div>
              );
            })}
          </div>
        </section>

        <aside className="space-y-4 lg:sticky lg:top-36">
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3.5"><ReceiptText className="h-4 w-4 text-primary-600" /><h2 className="text-sm font-bold text-slate-900">Payment summary</h2></div>
            <div className="space-y-3 p-4">
              <div className="flex justify-between text-xs text-slate-600"><span>Subtotal</span><span className="font-semibold text-slate-800">₹{order.subtotal.toFixed(2)}</span></div>
              <div className="flex justify-between text-xs text-slate-600"><span>GST</span><span className="font-semibold text-slate-800">₹{order.gst_total.toFixed(2)}</span></div>
              {order.discount_total > 0 ? <div className="flex justify-between text-xs text-mint-700"><span>Discount</span><span className="font-bold">−₹{order.discount_total.toFixed(2)}</span></div> : null}
              <div className="flex items-end justify-between border-t border-dashed border-slate-200 pt-4"><span className="text-sm font-bold text-slate-900">Total</span><span className="text-xl font-bold tracking-tight text-slate-950">₹{order.grand_total.toFixed(2)}</span></div>
              <div className="flex items-center justify-center gap-1.5 pt-1 text-[9px] text-slate-400"><ShieldCheck className="h-3.5 w-3.5 text-mint-600" /> Tax and totals recorded securely</div>
            </div>
          </section>

          {order.shipping_address?.line ? (
            <DeliveryAddressCard
              address={{
                shopName: order.shipping_address.label ?? retailer?.shop_name ?? null,
                contactName: order.shipping_address.receiverName ?? profile?.full_name ?? user.fullName,
                address: order.shipping_address.line,
                area: null,
                phone: order.shipping_address.phone ?? profile?.phone ?? null,
              }}
              note="Delivery address frozen when the order was placed — later profile changes do not affect it."
            />
          ) : retailer ? (
            <DeliveryAddressCard
              address={{
                shopName: retailer.shop_name ?? null,
                contactName: profile?.full_name ?? user.fullName,
                address: retailer.address ?? null,
                area: retailer.areas
                  ? `${retailer.areas.name}${retailer.areas.district ? `, ${retailer.areas.district}` : ''}`
                  : null,
                phone: profile?.phone ?? null,
              }}
              note="This is the registered shop address on your account. Orders placed before address snapshots use the profile address."
            />
          ) : null}

          {/*
            Settlement for this order, from real data only. `orders` has no
            payment_method column and no credit-terms model, so this reports the
            order's own recorded GST-inclusive total and the account's CURRENT
            coin position (clearly labelled as current, not as at order time).
          */}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-4 py-3.5">
              <CreditCard className="h-4 w-4 text-primary-600" aria-hidden="true" />
              <h2 className="text-sm font-bold text-slate-900">Settlement</h2>
            </div>
            <div className="space-y-2 p-4 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-600">Order total (incl. GST)</span>
                <span className="font-bold text-slate-900">{formatInr(order.grand_total)}</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-600">Method</span>
                <span className="font-bold text-slate-900">{COIN_SYMBOL} Coins + cash on delivery</span>
              </div>
              {/* The same disclosure the customer saw at checkout, repeated where
                  they return to check the order. */}
              <p className="text-[10px] leading-4 text-slate-500">
                {DIRECT_PAYMENT_DISCLOSURE.headline} {DIRECT_PAYMENT_DISCLOSURE.body[1]}
              </p>
              {retailer ? (
                <>
                  <div className="flex items-center justify-between gap-3 border-t border-dashed border-slate-200 pt-2">
                    <span className="text-slate-500">
                      {coinMovement.refunded ? 'Coins refunded for this order' : 'Coins used on this order'}
                    </span>
                    <span className="font-semibold text-slate-800">
                      {formatInr(paiseToRupees(coinMovement.refunded ? coinMovement.refundedPaise : coinMovement.spentPaise))}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500">{COIN_SYMBOL} Coins available now</span>
                    <span className="font-semibold text-slate-800">
                      {formatInr(
                        paiseToRupees(
                          coinBalancePaise(
                            rupeesToPaise(retailer.credit_limit ?? 0),
                            rupeesToPaise(retailer.outstanding_balance ?? 0)
                          )
                        )
                      )}
                    </span>
                  </div>
                </>
              ) : null}
              <Link
                href="/retailer/account/ledger"
                className="flex h-9 items-center justify-center rounded-lg border border-slate-200 text-[10px] font-bold text-slate-700 transition hover:border-primary-200 hover:text-primary-600"
              >
                View coin history
              </Link>
            </div>
          </section>

          {order.notes ? <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-400">Delivery notes</p><p className="mt-2 text-xs leading-5 text-slate-600">{order.notes}</p></section> : null}

          <RetailerOrderActions orderId={order.id} status={order.status} />
          {(order.status === 'dispatched' || order.status === 'delivered') ? (
            <Link
              href={`/retailer/orders/${order.id}/delivery`}
              className="flex h-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 shadow-sm hover:border-primary-200 hover:text-primary-600"
            >
              Delivery record &amp; OTP
            </Link>
          ) : null}
          <Link href={`/retailer/support/new?order=${order.id}`} className="flex h-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 shadow-sm hover:border-primary-200 hover:text-primary-600">
            Contact support about this order
          </Link>
        </aside>
      </div>
    </div>
  );
}
