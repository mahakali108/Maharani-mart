import type { Metadata } from 'next';
import { requireSuperAdminPage } from '@/lib/admin/control-center/guard';
import { createClient } from '@/lib/supabase/server';
import { pageTitle } from '@/lib/brand';
import { loadStorefrontExperience } from '@/lib/storefront/experience';
import {
  StorefrontExperienceConsole,
  type SuperAdminModuleCard,
} from '@/components/admin/storefront-experience-console';

export const metadata: Metadata = {
  title: pageTitle('Storefront & 24-Module Hub'),
};

export default async function AdminStorefrontPage({
  searchParams,
}: {
  searchParams?: Promise<{ tab?: string }>;
}) {
  await requireSuperAdminPage();
  const [supabase, resolvedSearch] = await Promise.all([
    createClient(),
    searchParams ? searchParams : Promise.resolve({} as { tab?: string }),
  ]);

  const [
    experience,
    { count: productCount },
    { count: categoryCount },
    { count: brandCount },
    { count: orderCount },
    { count: retailerCount },
    { count: bannerCount },
    { count: couponCount },
    { count: supportCount },
    { count: auditCount },
  ] = await Promise.all([
    loadStorefrontExperience(supabase),
    supabase.from('products').select('id', { count: 'exact', head: true }),
    supabase.from('categories').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('brands').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('orders').select('id', { count: 'exact', head: true }),
    supabase.from('retailers').select('id', { count: 'exact', head: true }),
    supabase.from('banners').select('id', { count: 'exact', head: true }),
    supabase.from('coupons').select('id', { count: 'exact', head: true }),
    supabase.from('support_tickets').select('id', { count: 'exact', head: true }),
    supabase.from('audit_logs').select('id', { count: 'exact', head: true }),
  ]);

  const metric = (n: number | null, suffix: string) =>
    typeof n === 'number' ? `${n} ${suffix}` : undefined;

  const modules: SuperAdminModuleCard[] = [
    { number: 1, title: 'Dashboard Overview', description: 'Live operational snapshot, order flow, and fulfilment status.', href: '/admin/dashboard' },
    { number: 2, title: 'Sales & Order Analytics', description: 'Verified revenue, category velocity, and regional reports.', href: '/admin/reports' },
    { number: 3, title: 'Product Management', description: 'Catalogue items, variants, packs, images, and non-food compliance.', href: '/admin/products', metricLabel: metric(productCount, 'products') },
    { number: 4, title: 'Inventory & Stock', description: 'Pack-level stock ledger, GRN inwarding, and warehouse balances.', href: '/admin/inventory' },
    { number: 5, title: 'Category Management', description: 'Cosmetics, Personal Care, Home Care, and permitted FMCG taxonomy.', href: '/admin/catalog/categories', metricLabel: metric(categoryCount, 'active') },
    { number: 6, title: 'Brand Management', description: 'Brand directory, logos, and brand-wise catalogue visibility.', href: '/admin/catalog/brands', metricLabel: metric(brandCount, 'active') },
    { number: 7, title: 'Pricing Management', description: 'MRP, selling prices, GST rates, and retailer tier overrides.', href: '/admin/pricing' },
    { number: 8, title: 'Wholesale Slabs & MOQ', description: 'Quantity slab pricing rules, pack sizes, and MOQ guardrails.', href: '/admin/pricing/wholesale' },
    { number: 9, title: 'Discount & Coupon Management', description: 'Promotional coupon codes, schemes, and eligibility rules.', href: '/admin/coupons', metricLabel: metric(couponCount, 'coupons') },
    { number: 10, title: 'Order Management', description: 'Confirm, pack, dispatch, deliver, cancel, and issue compliant invoices.', href: '/admin/orders', metricLabel: metric(orderCount, 'orders') },
    { number: 11, title: 'Customer Management', description: 'Approved retailers, shop applications, service areas, and status.', href: '/admin/retailers', metricLabel: metric(retailerCount, 'retailers') },
    { number: 12, title: 'Membership Management', description: 'Retailer membership plans, points, and upgrade approvals.', href: '/admin/memberships' },
    { number: 13, title: 'Homepage Banner Management', description: 'Scheduled promotional carousel banners and area targeting.', href: '/admin/banners', metricLabel: metric(bannerCount, 'banners') },
    { number: 14, title: 'Homepage Section Management', description: 'Enable, disable, and reorder customer homepage rails.', href: '/admin/storefront?tab=sections', metricLabel: `${experience.sections.filter((s) => s.isEnabled).length}/${experience.sections.length} active` },
    { number: 15, title: 'App Branding Management', description: 'Draft, preview, publish, and restore immutable brand revisions.', href: '/admin/branding' },
    { number: 16, title: 'Logo & Splash Management', description: 'Shopping Bag + Crown logo and Light/Dark splash configuration.', href: '/admin/storefront?tab=assets' },
    { number: 17, title: 'Theme & Appearance Settings', description: 'Theme 8 Pink+Purple defaults, Light/Dark/System & Beauty Zone.', href: '/admin/storefront?tab=appearance' },
    { number: 18, title: 'Language Content Management', description: 'Bilingual English & हिन्दी defaults and copy overrides.', href: '/admin/storefront?tab=localization', metricLabel: `${experience.translations.length} overrides` },
    { number: 19, title: 'Notification Management', description: 'Transactional & broadcast customer notifications.', href: '/admin/notifications' },
    { number: 20, title: 'Legal Page Management', description: 'Terms, Privacy, Returns, About, and statutory readiness.', href: '/admin/content' },
    { number: 21, title: 'Support & Complaints', description: 'Retailer support tickets, responses, and resolution tracking.', href: '/admin/support', metricLabel: metric(supportCount, 'tickets') },
    { number: 22, title: 'User & Role Permissions', description: 'Super Admin, Admin, Staff, and Salesman role governance.', href: '/admin/control-center' },
    { number: 23, title: 'Audit Logs', description: 'Immutable trail of Super Admin, pricing, order, and storefront actions.', href: '/admin/audit-logs', metricLabel: metric(auditCount, 'events') },
    { number: 24, title: 'Application Settings', description: 'Business profile, statutory readiness, areas, and maintenance gates.', href: '/admin/control-center' },
  ];

  const validTabs = ['directory', 'sections', 'appearance', 'assets', 'localization'] as const;
  type ValidTab = (typeof validTabs)[number];
  const rawTab = resolvedSearch?.tab;
  const initialTab: ValidTab = validTabs.includes(rawTab as ValidTab)
    ? (rawTab as ValidTab)
    : 'directory';

  return (
    <StorefrontExperienceConsole
      initialTab={initialTab}
      experience={experience}
      modules={modules}
    />
  );
}
