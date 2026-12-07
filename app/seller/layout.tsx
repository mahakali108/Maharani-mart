import Link from 'next/link';
import type { ReactNode } from 'react';
import { Store } from 'lucide-react';
import { getSellerContext } from '@/lib/seller/context';
import { ROLE_LABELS } from '@/lib/auth/roles';

/**
 * Seller workspace shell (multi-seller marketplace, 0126).
 *
 * Deliberately minimal. A seller's workspace has four surfaces and no more,
 * because every extra surface is another way to reach data that belongs to
 * somebody else: dashboard, offers & stock, orders, profile.
 */
export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  const seller = await getSellerContext();

  const nav: { href: string; label: string }[] = [
    { href: '/seller/dashboard', label: 'Dashboard' },
    { href: '/seller/offers', label: 'Products & stock' },
    { href: '/seller/orders', label: 'Orders' },
    { href: '/seller/profile', label: 'Business profile' },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <Store className="h-5 w-5 text-primary-600" />
            <div>
              <p className="text-sm font-bold text-slate-900">{seller.businessName}</p>
              <p className="text-[11px] text-slate-500">
                {ROLE_LABELS.seller} on Maha Bazar by Maharani ·{' '}
                {seller.tradeEligible ? 'verified and trading' : 'not able to trade yet'}
              </p>
            </div>
          </div>
          <nav className="flex flex-wrap gap-1">
            {nav.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-md px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}

export function SellerNotice({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'success';
  title: string;
  children?: ReactNode;
}) {
  const styles = {
    info: 'border-slate-200 bg-white text-slate-700',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    success: 'border-mint-200 bg-mint-50 text-mint-900',
  } as const;
  return (
    <div className={`rounded-lg border px-4 py-3 ${styles[tone]}`}>
      <p className="text-sm font-semibold">{title}</p>
      {children ? <div className="mt-1 text-xs leading-5">{children}</div> : null}
    </div>
  );
}
