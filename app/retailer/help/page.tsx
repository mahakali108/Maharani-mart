import Link from 'next/link';
import {
  ChevronRight,
  CircleHelp,
  CreditCard,
  Headset,
  ListPlus,
  PackageSearch,
  Phone,
  Truck,
  WalletCards,
} from 'lucide-react';
import { BRAND } from '@/lib/brand';

const FAQ = [
  {
    q: 'How are wholesale prices calculated?',
    a: 'Maharani Traders applies your retailer or area price on the server. The price you see is a preview — checkout recalculates it and never trusts a browser-submitted amount.',
  },
  {
    q: 'Why can’t I add less than the MOQ?',
    a: 'Each pack has a minimum order quantity. The cart and checkout both re-check MOQ before an order is created.',
  },
  {
    q: 'How do coins work?',
    a: 'Coins are a promotional discount — 1 coin = ₹1. They are not money, a deposit or a payment balance, they cannot be bought, and Maha Bazar never adds them in exchange for a payment. At checkout the server applies as many coins as your balance covers; whatever is left is paid in cash on delivery directly to Ajay General, the seller. The coins used and the remaining payable are shown before you place the order and re-checked on the server.',
  },
  {
    q: 'Can I cancel or return an order?',
    a: 'Pending orders can be cancelled. Delivered orders can request a return. Both actions are checked against the real order status on the server.',
  },
  {
    q: 'Can I get a GST tax invoice?',
    a: 'GST tax invoice issuance is currently unavailable pending verified seller particulars, invoice numbering and CA-confirmed product tax treatment. An order confirmation or seller payment confirmation is not a tax invoice or platform payment receipt.',
  },
];

export default async function HelpPage({
  searchParams: searchParamsPromise,
}: {
  searchParams: Promise<{ topic?: string; order?: string }>;
}) {
  const searchParams = await searchParamsPromise;
  const phone = process.env.COMPANY_PHONE?.trim();
  const company = process.env.COMPANY_NAME?.trim() || BRAND.legalName;
  const topic = searchParams.topic ?? '';
  const orderNumber = searchParams.order ?? '';

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 sm:text-xs">
        <Link href="/retailer/home" className="hover:text-primary-600">Home</Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-slate-800">Help</span>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-lavender-50 p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:p-7">
        <p className="shop-eyebrow">Retailer support</p>
        <h1 className="shop-heading mt-2 font-semibold tracking-tight text-slate-950">Help centre</h1>
        <p className="mt-2 max-w-xl text-xs leading-5 text-slate-600 sm:text-sm">
          Get help with orders, payments, products and delivery — without leaving {BRAND.name}.
        </p>
      </section>

      {orderNumber ? (
        <div className="rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-800">
          Support request for order <span className="font-mono font-bold">{orderNumber}</span>. Share this number when you contact support.
        </div>
      ) : null}

      <section className="flex flex-col gap-4 rounded-2xl border border-primary-200 bg-primary-50/60 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-600 text-white shadow-sm">
            <ListPlus className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-primary-900">Create a support ticket</h2>
            <p className="mt-1 max-w-xl text-xs leading-5 text-primary-700">
              Raise an issue — order, payment, product, delivery or coins — and track every reply in one
              place. Our support team is notified automatically and the ticket keeps the full conversation.
            </p>
          </div>
        </div>
        <Link
          href={orderNumber ? `/retailer/support/new?order=${orderNumber}` : '/retailer/support/new'}
          className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-xs font-bold text-white transition hover:bg-primary-700"
        >
          <ListPlus className="h-4 w-4" aria-hidden="true" /> New ticket{orderNumber ? ' for this order' : ''}
        </Link>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { href: '/retailer/orders', icon: CircleHelp, title: 'Order issue', body: 'Track, review, reorder or cancel a pending order.' },
          { href: '/retailer/account/ledger', icon: WalletCards, title: 'Coins issue', body: 'Review your promotional coins and full coin history.' },
          { href: '/retailer/catalog', icon: PackageSearch, title: 'Product issue', body: 'Check pack size, current price or pending tax treatment.' },
          { href: '/retailer/orders?status=dispatched', icon: Truck, title: 'Delivery issue', body: 'Follow orders that are packed or on the way.' },
        ].map((item) => (
          <Link key={item.title} href={item.href} className={`rounded-2xl border bg-white p-4 shadow-sm transition hover:border-primary-200 ${topic && item.title.toLowerCase().includes(topic) ? 'border-primary-300 ring-1 ring-primary-200' : 'border-slate-200'}`}>
            <item.icon className="h-5 w-5 text-primary-600" />
            <h2 className="mt-3 text-sm font-bold text-slate-900">{item.title}</h2>
            <p className="mt-1 text-[11px] text-slate-500">{item.body}</p>
          </Link>
        ))}
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <Headset className="h-5 w-5 text-primary-600" />
          <h2 className="text-sm font-bold text-slate-900">Contact support</h2>
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          {company} support is handled by the Maha Bazar support team. Use the number below if it has been configured for this deployment.
        </p>
        {phone ? (
          <a href={`tel:${phone}`} className="mt-4 inline-flex h-11 items-center gap-2 rounded-xl bg-primary-600 px-4 text-xs font-bold text-white">
            <Phone className="h-4 w-4" /> Call {phone}
          </a>
        ) : (
          <p className="mt-4 rounded-xl bg-slate-50 px-3 py-3 text-xs text-slate-600">
            A support phone number has not been configured yet. Please use the support email or raise a ticket instead.
          </p>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-primary-600" />
          <h2 className="text-sm font-bold text-slate-900">Frequently asked questions</h2>
        </div>
        <div className="space-y-2">
          {FAQ.map((item) => (
            <article key={item.q} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="text-sm font-bold text-slate-900">{item.q}</h3>
              <p className="mt-1.5 text-xs leading-5 text-slate-500">{item.a}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
