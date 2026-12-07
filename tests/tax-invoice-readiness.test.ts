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

  it('blocks every order carrying a seller line without naming another business as the issuer', () => {
    // Migration 0126 restored the marketplace, so this is no longer only a
    // HISTORICAL case: a current order can contain a seller line. The reason
    // code stays `marketplace_issuer_model_pending`, and the message must not
    // name AJAY GENERAL as the seller or issuer of goods it did not supply,
    // because no per-seller invoice configuration exists yet.
    const readiness = getTaxInvoiceReadiness({ hasMarketplaceSellerLine: true });
    expect(readiness).toMatchObject({
      ready: false,
      reason: 'marketplace_issuer_model_pending',
    });
    if (readiness.ready) throw new Error('expected the guard to refuse');
    expect(readiness.message).not.toMatch(/AJAY GENERAL is (?:the|its) (?:seller|issuer)/i);
    // One seller's particulars are never reused for another seller's supply.
    expect(readiness.message).toMatch(/seller/i);
  });

  it('refuses a seller offer line at the quote and order writer instead of pricing it as platform stock', () => {
    // The dangerous failure is silence: the pack exists, so a dropped
    // sellerOfferId returns a plausible quote at the PLATFORM's price for
    // ANOTHER seller's goods. Both entry points must refuse explicitly, and the
    // RPC agrees (SELLER_LINE_REQUIRES_SPLIT_WRITER, 0126 §5).
    const quote = read('lib/orders/quote-order.ts');
    expect(quote).toContain('sellerOfferId');
    expect(quote).toMatch(/lines\.some\(\(line\) => line\.sellerOfferId\)/);

    const create = read('lib/orders/create-order.ts');
    expect(create).toContain('sellerOfferId');
    expect(create).toMatch(/lines\.some\(\(line\) => line\.sellerOfferId\)/);

    const migration = read('supabase/migrations/0126_restore_multi_seller_marketplace.sql');
    expect(migration).toContain('SELLER_LINE_REQUIRES_SPLIT_WRITER');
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
