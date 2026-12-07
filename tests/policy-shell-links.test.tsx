import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AdminShell } from '@/components/layout/admin-shell';
import { StaffShell } from '@/components/layout/staff-shell';
import { SalesmanShell } from '@/components/layout/salesman-shell';
import { RetailerShell } from '@/components/layout/retailer-shell';

vi.mock('next/navigation', () => ({ usePathname: () => '/retailer/home', useRouter: () => ({}) }));
vi.mock('@/lib/auth/actions', () => ({ logoutAction: '/login' }));
vi.mock('@/components/layout/sidebar', () => ({ Sidebar: () => null }));
vi.mock('@/components/layout/topbar', () => ({ Topbar: () => null }));
vi.mock('@/components/retailer/search-field', () => ({ SearchField: () => null }));
const MANAGED_LINKS = vi.hoisted(() => [
  { href: '/legal/terms', label: 'Terms' },
  { href: '/legal/privacy', label: 'Privacy' },
  { href: '/legal/shipping', label: 'Delivery' },
  { href: '/legal/returns', label: 'Returns' },
  { href: '/legal/grievance', label: 'Grievance' },
  { href: '/legal/product-safety', label: 'Product safety' },
  { href: '/legal/business-disclosure', label: 'Business disclosure' },
]);
// The real loader reads managed content from Supabase; the fixture above stands
// in for what /admin/content publishes.
vi.mock('@/lib/site-content/nav', async () => {
  const actual = await vi.importActual<typeof import('@/lib/site-content/nav')>('@/lib/site-content/nav');
  return { ...actual, loadFooterLinks: vi.fn().mockResolvedValue(MANAGED_LINKS) };
});

const paths = ['/legal/terms', '/legal/privacy', '/legal/shipping', '/legal/returns', '/legal/grievance', '/legal/product-safety', '/legal/business-disclosure'];

function expectPolicyFooter(html: string) {
  const footer = html.match(/<footer\b[\s\S]*?<\/footer>/)?.[0];
  expect(footer).toBeDefined();
  for (const href of paths) expect(footer).toContain(`href="${href}"`);
  expect(footer).toContain('flex-wrap');
}

describe('policy links in role-specific shells', () => {
  it('renders all seven links in the admin footer', () => {
    expectPolicyFooter(renderToStaticMarkup(<AdminShell fullName="Fixture" role="admin" footerLinks={MANAGED_LINKS}>Content</AdminShell>));
  });
  it('renders all seven links in the staff footer', () => {
    expectPolicyFooter(renderToStaticMarkup(<StaffShell fullName="Fixture" role="staff" footerLinks={MANAGED_LINKS}>Content</StaffShell>));
  });
  it('renders all seven links in the salesman footer', () => {
    expectPolicyFooter(renderToStaticMarkup(<SalesmanShell fullName="Fixture" role="salesman" footerLinks={MANAGED_LINKS}>Content</SalesmanShell>));
  });
  it('renders all seven links in the retailer footer', () => {
    expectPolicyFooter(renderToStaticMarkup(<RetailerShell fullName="Fixture" role="retailer" footerLinks={MANAGED_LINKS}>Content</RetailerShell>));
  });
  it('renders the seller workspace shell without a private footer list', async () => {
    // 0126 restored the multi-seller marketplace, so the seller workspace exists
    // again. It has its OWN shell (a seller is not an admin, staff, salesman or
    // retailer), and it carries no footer links at all — which is stricter than
    // "renders only the managed links", and it means a seller shell can never
    // keep a private list to drift.
    const { existsSync, readFileSync } = await import('node:fs');
    expect(existsSync('app/seller/layout.tsx')).toBe(true);
    const shell = readFileSync('app/seller/layout.tsx', 'utf8');
    expect(shell).not.toMatch(/footerLinks|href="\/legal\//);
    // The seller nav is a fixed, closed set of four surfaces.
    expect(shell).toMatch(/\/seller\/dashboard/);
    expect(shell).toMatch(/\/seller\/offers/);
    expect(shell).toMatch(/\/seller\/orders/);
    expect(shell).toMatch(/\/seller\/profile/);
  });

  it('renders exactly the managed links, so no shell keeps a private list', () => {
    const managed = [{ href: '/legal/grievance', label: 'Grievance' }];
    for (const html of [
      renderToStaticMarkup(<AdminShell fullName="Fixture" role="admin" footerLinks={managed}>Content</AdminShell>),
      renderToStaticMarkup(<StaffShell fullName="Fixture" role="staff" footerLinks={managed}>Content</StaffShell>),
      renderToStaticMarkup(<SalesmanShell fullName="Fixture" role="salesman" footerLinks={managed}>Content</SalesmanShell>),
      renderToStaticMarkup(<RetailerShell fullName="Fixture" role="retailer" footerLinks={managed}>Content</RetailerShell>),
    ]) {
      const footer = html.match(/<footer\b[\s\S]*?<\/footer>/)?.[0];
      expect(footer).toBeDefined();
      expect(footer).toContain('href="/legal/grievance"');
      expect(footer).not.toContain('href="/legal/terms"');
      expect(footer).not.toContain('href="/legal/privacy"');
    }
  });
});
