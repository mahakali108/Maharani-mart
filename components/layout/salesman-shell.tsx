'use client';

import Link from 'next/link';
import { BellRing, ClipboardList, LayoutDashboard, PlusCircle, Sparkles, Store, Target, UserCircle, Wallet, Truck, BadgeIndianRupee } from 'lucide-react';
import { Topbar } from '@/components/layout/topbar';
import { PolicyLinks } from '@/components/legal/policy-links';
import { MobileBottomNav, type NavItem } from '@/components/layout/mobile-bottom-nav';
import type { UserRole } from '@/lib/auth/roles';
import type { FooterLink } from '@/lib/site-content/types';

const NAV_ITEMS: NavItem[] = [
  { label: 'Home', href: '/salesman/dashboard', icon: LayoutDashboard },
  { label: 'Retailers', href: '/salesman/retailers', icon: Store },
  { label: 'New Order', href: '/salesman/orders/new', icon: PlusCircle },
  { label: 'Orders', href: '/salesman/orders', icon: ClipboardList },
  { label: 'Deliveries', href: '/salesman/deliveries', icon: Truck },
  // History only: recording a collection is disabled (migration 0120).
  { label: 'Collections (history)', href: '/salesman/collections', icon: BadgeIndianRupee },
  { label: 'Reminders', href: '/salesman/follow-ups', icon: BellRing },
  { label: 'Targets', href: '/salesman/targets', icon: Target },
  { label: 'Commissions', href: '/salesman/commissions', icon: Wallet },
  { label: 'Profile', href: '/salesman/profile', icon: UserCircle },
];

export function SalesmanShell({
  fullName,
  role,
  footerLinks,
  children,
}: {
  fullName: string;
  role: UserRole;
  /** Footer navigation from managed website content (loadFooterLinks()). */
  footerLinks: FooterLink[];
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-ink-50 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-0">
      <Topbar fullName={fullName} role={role} />
      <div className="mx-auto flex w-full max-w-6xl justify-end px-4 pt-3 sm:px-6"><Link href="/salesman/ai" className="flex h-9 items-center gap-1.5 rounded-xl bg-sky-700 px-3 text-[10px] font-bold text-white shadow-sm"><Sparkles className="h-3.5 w-3.5" /> Sales Copilot</Link></div>
      <main className="mx-auto w-full min-w-0 max-w-6xl p-4 sm:p-6">{children}</main>
      <footer className="mx-auto max-w-6xl border-t border-ink-100 px-4 py-3 sm:px-6"><PolicyLinks links={footerLinks} /></footer>
      <MobileBottomNav navItems={NAV_ITEMS} />
    </div>
  );
}
