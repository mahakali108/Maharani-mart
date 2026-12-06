import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getTaxInvoiceReadiness } from '@/lib/retailer/tax-invoice-readiness';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

const plausibleButUnverifiedEnvironment = {
  COMPANY_NAME: 'AJAY GENERAL',
  COMPANY_GSTIN: '10ABCDE1234F1Z5',
  COMPANY_ADDRESS: 'Registered address supplied in environment',
  COMPANY_PHONE: '9876543210',
  COMPANY_INVOICE_PREFIX: 'AG/2026-27',
  COMPANY_CA_HSN_APPROVAL: 'CA-REFERENCE-ONLY',
};

describe('tax-invoice publication guard', () => {
  it('rejects plausible environment configuration without verified owner and CA evidence', () => {
    // This is the negative acceptance test: env values and a CA reference string
    // are not evidence of GST registration or an applicable HSN-wise rate.
    expect(getTaxInvoiceReadiness({
      hasMarketplaceSellerLine: false,
      environment: plausibleButUnverifiedEnvironment,
    })).toMatchObject({
      ready: false,
      reason: 'tax_configuration_pending',
    });
    expect(getTaxInvoiceReadiness({ hasMarketplaceSellerLine: false })).toHaveProperty(
      'message',
      expect.stringContaining('not a tax invoice')
    );
    expect(plausibleButUnverifiedEnvironment.COMPANY_CA_HSN_APPROVAL).toBe('CA-REFERENCE-ONLY');
  });

  it('blocks historical third-party orders without misidentifying AJAY GENERAL as the issuer', () => {
    expect(getTaxInvoiceReadiness({ hasMarketplaceSellerLine: true })).toMatchObject({
      ready: false,
      reason: 'marketplace_issuer_model_pending',
    });
  });

  it('uses the same fail-closed guard for web, downloadable, and mobile invoice paths', () => {
    for (const path of [
      'app/retailer/orders/[id]/invoice/page.tsx',
      'app/retailer/orders/[id]/invoice/download/route.ts',
      'app/api/mobile/v1/orders/[id]/invoice/route.ts',
    ]) {
      const source = read(path);
      expect(source).toContain('getTaxInvoiceReadiness');
      expect(source).toContain('hasMarketplaceSellerLine');
    }
  });

  it('does not describe order confirmations or seller payment attestations as tax invoices', () => {
    const guard = read('lib/retailer/tax-invoice-readiness.ts');
    expect(guard).toContain('order confirmation or payment');
    expect(guard).toContain('not a tax invoice');
  });
});
