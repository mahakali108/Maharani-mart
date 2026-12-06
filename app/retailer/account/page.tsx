import { webRelease } from "@/lib/config/web-release";
import Link from 'next/link';
import {
  ArrowRight,
  BadgePercent,
  Bell,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  ClipboardList,
  Heart,
  LogOut,
  MapPin,
  MessageCircle,
  Phone,
  RotateCcw,
  Scale,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Ticket,
  UserRound,
  WalletCards,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { requireUser } from '@/lib/auth/session';
import { logoutAction } from '@/lib/auth/actions';
import { CoinsBalanceCard } from '@/components/retailer/coins-balance-card';
import { getRetailerWalletSummary } from '@/lib/retailer/wallet';
import { coinBalancePaise } from '@/lib/coins/math';
import { formatInr, paiseToRupees } from '@/lib/retailer/format';
import { computeProfileCompletion } from '@/lib/retailer/profile-completion';
import { AccountPreferencesPanel } from '@/components/retailer/account-preferences-panel';
import { KeyRound, MapPinned, NotebookText, PieChart, Settings2, Folders } from 'lucide-react';

interface RetailerAccountRow {
  shop_name: string;
  gstin: string | null;
  address: string | null;
  credit_limit: number;
  outstanding_balance: number;
  status: string;
  areas: { name: string; district: string } | null;
}

interface ProfileContactRow {
  phone: string;
}

const ACCOUNT_LINKS = [
  { href: '/retailer/account/edit', label: 'Edit profile', body: 'Shop, owner and contact details', icon: NotebookText, tone: 'bg-sky-50 text-sky-700' },
  { href: '/retailer/membership', label: 'Pricing Category & Points', body: 'Your assigned retailer price category and loyalty points', icon: ShieldCheck, tone: 'bg-primary-50 text-primary-700' },
  { href: '/retailer/account/addresses', label: 'Address book', body: 'Saved delivery addresses for checkout', icon: MapPinned, tone: 'bg-sky-50 text-sky-700' },
  { href: '/retailer/reports', label: 'Purchase reports', body: 'Monthly order totals, top products and statements; tax not reported', icon: PieChart, tone: 'bg-sky-50 text-sky-700' },
  { href: '/retailer/cart/saved', label: 'Saved carts', body: 'Your reusable order lists', icon: Folders, tone: 'bg-lavender-50 text-lavender-700' },
  { href: '/retailer/account/security', label: 'Security', body: 'Password, sessions and account requests', icon: KeyRound, tone: 'bg-error-50 text-error-700' },
  { href: '/retailer/account/notification-preferences', label: 'Notification settings', body: 'Choose which updates you receive', icon: Settings2, tone: 'bg-lavender-50 text-lavender-700' },
  { href: '#coins', label: '🪙 Coins', body: 'Your promotional coins and what they cover', icon: WalletCards, tone: 'bg-amber-50 text-amber-700' },
  { href: '/retailer/account/ledger', label: 'Coin history', body: 'Every coin added, spent and refunded, with dates', icon: Scale, tone: 'bg-slate-100 text-slate-700' },
  { href: '/retailer/orders', label: 'Orders', body: 'Track orders and deliveries; tax invoices are unavailable', icon: ClipboardList, tone: 'bg-sky-50 text-sky-700' },
  { href: '/retailer/home#home-reorder', label: 'Reorder', body: 'Your recently purchased packs, one tap away', icon: RotateCcw, tone: 'bg-violet-50 text-violet-700' },
  { href: '/retailer/quick-order', label: 'Quick order', body: 'Find products by name', icon: ShoppingBag, tone: 'bg-amber-50 text-amber-700' },
  { href: '/retailer/favorites', label: 'Favourites', body: 'Your saved products for faster restocking', icon: Heart, tone: 'bg-error-50 text-error-700' },
  { href: '/retailer/coupons', label: 'Coupons & offers', body: 'Your available codes and used offers', icon: Ticket, tone: 'bg-peach-50 text-peach-800' },
  { href: '/retailer/notifications', label: 'Notifications', body: 'Order and account updates', icon: Bell, tone: 'bg-violet-50 text-violet-700' },
  { href: '/retailer/schemes', label: 'Schemes & offers', body: 'Current retailer savings and offers', icon: BadgePercent, tone: 'bg-peach-50 text-peach-700' },
  { href: '/retailer/ai', label: 'Ask Maharani AI', body: 'Smart products, orders, coins and reorders', icon: Sparkles, tone: 'bg-sky-50 text-sky-700' },
  { href: '/retailer/beauty-zone', label: 'Beauty Zone', body: 'Cosmetics, makeup, skincare & personal care collection', icon: Sparkles, tone: 'bg-lavender-50 text-primary-700' },
  { href: '/retailer/support', label: 'Support tickets', body: 'Raise an issue and track every reply', icon: MessageCircle, tone: 'bg-mint-50 text-mint-700' },
  { href: '/retailer/help', label: 'Help centre', body: 'FAQs and support', icon: CircleHelp, tone: 'bg-sky-50 text-sky-700' },
  { href: '/about', label: 'About Maha Bazar', body: 'Ajay General (proprietorship), trading as Maharani Traders', icon: ShoppingBag, tone: 'bg-primary-50 text-primary-700' },
  { href: '/legal', label: 'Legal & policies', body: 'Published terms, privacy, returns and disclosures', icon: Scale, tone: 'bg-slate-100 text-slate-700' },
];

export default async function RetailerAccountPage() {
  const user = await requireUser();
  const supabase = (await createClient());

  const [retailerResult, profileResult, { count: orderCount }, { count: unreadCount }, walletSummary, { count: addressCount }] =
    await Promise.all([
      supabase
        .from('retailers')
        .select('shop_name, gstin, address, credit_limit, outstanding_balance, status, areas ( name, district )')
        .eq('id', user.id)
        .maybeSingle<RetailerAccountRow>(),
      supabase.from('profiles').select('phone').eq('id', user.id).maybeSingle<ProfileContactRow>(),
      supabase.from('orders').select('id', { count: 'exact', head: true }).eq('retailer_id', user.id),
      supabase
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('recipient_id', user.id)
        .eq('is_read', false),
      getRetailerWalletSummary(supabase, user.id),
      supabase
        .from('retailer_addresses')
        .select('id', { count: 'exact', head: true })
        .eq('retailer_id', user.id),
    ]);

  const retailer = retailerResult.data ?? null;
  const profile = profileResult.data ?? null;
  const detailsUnavailable = !!retailerResult.error || !!profileResult.error;

  const shopName = retailer?.shop_name ?? user.fullName;
  const area = retailer?.areas
    ? `${retailer.areas.name}${retailer.areas.district ? `, ${retailer.areas.district}` : ''}`
    : null;
  const initials = shopName
    .split(' ')
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const completion = computeProfileCompletion({
    fullName: user.fullName,
    phone: profile?.phone ?? null,
    shopName: retailer?.shop_name ?? null,
    address: retailer?.address ?? null,
    gstin: retailer?.gstin ?? null,
    addressCount: addressCount ?? 0,
  });

  return (
    <div className="space-y-6 sm:space-y-7">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500 sm:text-xs">
        <Link href="/retailer/home" className="hover:text-primary-600">
          Home
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-slate-800">Account</span>
      </div>

      <AccountPreferencesPanel />

      <section className="relative overflow-hidden rounded-2xl border border-slate-200 bg-lavender-50 p-5 shadow-sm sm:p-7">
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-primary-600 text-xl font-black text-white shadow-sm sm:h-20 sm:w-20 sm:text-2xl">
              {initials || 'MT'}
            </span>
            <div>
              <p className="flex items-center gap-1.5 shop-eyebrow">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" /> Your account
              </p>
              <h1 className="shop-heading mt-1 font-semibold tracking-tight text-slate-950">{shopName}</h1>
              <p className="mt-1 text-xs text-slate-600 sm:text-sm">
                Manage your shop profile, coins and order shortcuts.
              </p>
            </div>
          </div>
          <div className="flex flex-col items-start gap-2 sm:items-end">
            <span
              className={
                retailer?.status === 'active'
                  ? 'inline-flex w-fit items-center gap-1.5 rounded-full bg-mint-50 px-3 py-1.5 text-[10px] font-bold text-mint-700'
                  : 'inline-flex w-fit items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-[10px] font-bold text-amber-700'
              }
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />{' '}
              {retailer?.status === 'active'
                ? 'Account active & approved'
                : retailer?.status === 'pending_approval'
                  ? 'Awaiting approval'
                  : retailer?.status === 'suspended'
                    ? 'Account suspended'
                    : 'Retailer'}
            </span>
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1.5 text-[10px] font-bold text-amber-800">
              <WalletCards className="h-3.5 w-3.5" aria-hidden="true" /> 🪙 {formatInr(paiseToRupees(coinBalancePaise(walletSummary.creditLimitPaise, walletSummary.outstandingPaise)))} coins
            </span>
          </div>
        </div>

        {/* Profile completion — real fields only, computed server-side. */}
        <ProfileCompletionBar completion={completion} />
      </section>

      {detailsUnavailable ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-bold">Some account details could not be loaded.</span> Fields shown as “Not provided” could not be verified right now and are not estimated.
          </p>
        </div>
      ) : null}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-7">
        <div className="space-y-5">
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-4 sm:px-5">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-600">Your details</p>
                <h2 className="mt-0.5 text-base font-bold text-slate-900">Shop information</h2>
              </div>
              <UserRound className="h-5 w-5 text-primary-600" aria-hidden="true" />
            </div>
            <dl className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-2 sm:p-5">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Shop name</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">{shopName}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Contact person</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">{user.fullName}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">GSTIN</dt>
                <dd className="mt-1 font-mono text-sm font-semibold text-slate-900">{retailer?.gstin ?? 'Not provided'}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Email</dt>
                <dd className="mt-1 truncate text-sm font-semibold text-slate-900">{user.email ?? 'Not provided'}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Phone</dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Phone className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" /> {profile?.phone ?? 'Not provided'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Service area</dt>
                <dd className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" /> {area ?? 'Assigned area'}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Shop address</dt>
                <dd className="mt-1 text-sm font-semibold text-slate-900">{retailer?.address ?? 'Address not provided'}</dd>
              </div>
            </dl>
          </section>

          <section className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-600">Quick links</p>
                <h2 className="mt-0.5 text-base font-bold text-slate-900 sm:text-lg">Account shortcuts</h2>
              </div>
              {unreadCount && unreadCount > 0 ? (
                <span className="rounded-full bg-sky-50 px-2.5 py-1 text-[10px] font-bold text-sky-700">
                  {unreadCount} unread
                </span>
              ) : null}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {ACCOUNT_LINKS.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition hover:-translate-y-0.5 hover:border-primary-200 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 sm:p-4"
                  >
                    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.tone}`}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-slate-900">{item.label}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-slate-500">{item.body}</span>
                    </span>
                    <ArrowRight
                      className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-primary-600"
                      aria-hidden="true"
                    />
                  </Link>
                );
              })}
            </div>
          </section>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-36">
          <div id="coins" className="scroll-mt-36">
            <CoinsBalanceCard
              limitPaise={walletSummary.creditLimitPaise}
              outstandingPaise={walletSummary.outstandingPaise}
              title="🪙 Coins"
            />
          </div>
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-600">At a glance</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Link
                href="/retailer/orders"
                className="rounded-xl bg-slate-50 p-3 transition hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
              >
                <ClipboardList className="h-4 w-4 text-primary-600" aria-hidden="true" />
                <p className="mt-2 text-lg font-bold text-slate-900">{orderCount ?? 0}</p>
                <p className="text-[10px] text-slate-500">Orders placed</p>
              </Link>
              <Link
                href="/retailer/notifications"
                className="rounded-xl bg-slate-50 p-3 transition hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
              >
                <Bell className="h-4 w-4 text-primary-600" aria-hidden="true" />
                <p className="mt-2 text-lg font-bold text-slate-900">{unreadCount ?? 0}</p>
                <p className="text-[10px] text-slate-500">Unread updates</p>
              </Link>
            </div>
          </section>
          <Link
            href="/retailer/help"
            className="flex items-center gap-3 rounded-2xl border border-primary-100 bg-primary-50/60 p-4 transition hover:border-primary-200 hover:bg-primary-50"
          >
            <MessageCircle className="h-5 w-5 text-primary-600" aria-hidden="true" />
            <span className="flex-1">
              <span className="block text-xs font-bold text-primary-900">Need a hand?</span>
              <span className="mt-0.5 block text-[10px] text-primary-700">Visit the help centre</span>
            </span>
            <ArrowRight className="h-4 w-4 text-primary-700" aria-hidden="true" />
          </Link>
          <p className="text-xs text-slate-600">Maha Bazar · Web build label: <span className="break-all">{webRelease}</span></p>
          <form action={logoutAction}>
            <button
              type="submit"
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 shadow-sm transition hover:border-primary-200 hover:bg-primary-50 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" /> Logout
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}

function ProfileCompletionBar({ completion }: { completion: ReturnType<typeof computeProfileCompletion> }) {
  const done = completion.percent >= 100;
  return (
    <div className="relative mt-5 border-t border-slate-100 pt-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Profile completion</p>
        <p className={done ? 'text-[11px] font-bold text-mint-700' : 'text-[11px] font-bold text-primary-700'}>
          {completion.percent}%{done ? ' — complete' : ''}
        </p>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={completion.percent} aria-valuemin={0} aria-valuemax={100} aria-label="Profile completion">
        <div
          className={done ? 'h-full rounded-full bg-mint-500 transition-all' : 'h-full rounded-full bg-primary-500 transition-all'}
          style={{ width: `${Math.max(4, completion.percent)}%` }}
        />
      </div>
      {!done && completion.missing.length > 0 ? (
        <p className="mt-2 text-[10px] leading-4 text-slate-500">
          Missing: {completion.missing.join(', ')}. A complete profile speeds up approvals and delivery.
        </p>
      ) : null}
    </div>
  );
}
