import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/**
 * The 6 December 2026 owner authorization removed the “India Compliance
 * Readiness” dashboard from the console and from the order gate. These
 * assertions exist so the removed UI cannot quietly come back as an order
 * precondition, and so nobody “fixes” the redirect by re-adding a gate.
 */
describe('retired India Compliance Readiness dashboard', () => {
  it('no longer links the dashboard from the admin navigation', () => {
    const navigation = read('components/layout/admin-shell.tsx');
    expect(navigation).not.toContain("href: '/admin/compliance'");
  });

  it('keeps the old route as a redirect instead of a rendered dashboard', () => {
    const page = read('app/admin/compliance/page.tsx');
    expect(page).toContain("redirect('/admin/catalog')");
    expect(page).not.toContain('getAuthoritativeOrderingLaunchReadiness');
    expect(page).not.toContain('readinessAllowsOrdering');
    expect(page).not.toContain('India Compliance Readiness</h1>');
  });

  it('does not reintroduce a readiness widget on the control center', () => {
    const controlCenter = read('app/admin/control-center/page.tsx');
    expect(controlCenter).not.toContain('COMPLIANCE_CHECKLIST');
    expect(controlCenter).not.toContain('/admin/compliance');
  });

  it('does not reference readiness in the AI quick actions', () => {
    expect(read('app/admin/ai/page.tsx')).not.toContain('Compliance Gaps');
  });

  it('never asks a customer-facing page to display readiness', () => {
    // Customer surfaces must describe delivery/payment, not internal audits.
    for (const path of ['app/retailer/checkout/page.tsx', 'components/retailer/checkout-form.tsx']) {
      expect(read(path).toLowerCase()).not.toContain('compliance readiness');
    }
  });
});
