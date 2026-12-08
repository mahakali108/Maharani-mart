import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS, NOT_APPLICABLE_DOCUMENTS, REQUIRED_ACCEPTANCE, legalDocumentByKey } from '@/lib/legal/documents';
import { POLICY_CONTENT } from '@/lib/legal/content';

/**
 * The registry's job has narrowed since migration 0104: it is no longer the text
 * of the pages (that is Super Admin managed content). It remains the register of
 * WHICH documents exist, the acceptance keys, and the default version used by
 * `record_legal_acceptance` when the database has no current-version row.
 *
 * Page rendering is covered by site-content-public.test.tsx and the seed by
 * site-content-seed.test.ts; nothing here asserts a page's wording.
 */
describe('legal document registry', () => {
  it('covers documents A–Q once each, with R explicitly not applicable', () => {
    expect(LEGAL_DOCUMENTS.map((doc) => doc.ref).join('')).toBe('ABCDEFGHIJKLMNOPQ');
    expect(NOT_APPLICABLE_DOCUMENTS.map((doc) => doc.ref)).toEqual(['R']);
    expect(new Set(LEGAL_DOCUMENTS.map((doc) => doc.key)).size).toBe(LEGAL_DOCUMENTS.length);
    expect(new Set(LEGAL_DOCUMENTS.map((doc) => doc.href)).size).toBe(LEGAL_DOCUMENTS.length);
  });

  it('gives every document a version, an effective date and a summary', () => {
    for (const doc of LEGAL_DOCUMENTS) {
      expect(doc.version).toMatch(/^\d+\.\d+$/);
      expect(doc.effectiveDate).toMatch(/^\d{2} [A-Z][a-z]+ \d{4}$/);
      expect(doc.lastUpdated).toMatch(/^\d{2} [A-Z][a-z]+ \d{4}$/);
      expect(doc.summary.length).toBeGreaterThan(20);
      // The key is also the public address, and the seeded page slug.
      expect(doc.href).toBe(`/legal/${doc.key}`);
    }
  });

  it('only requires acceptance of documents that exist', () => {
    for (const keys of Object.values(REQUIRED_ACCEPTANCE)) {
      for (const key of keys) expect(legalDocumentByKey(key), key).toBeDefined();
    }
  });

  it('requires acceptance only from retailers, because no seller can register', () => {
    // The single-seller model: there is no seller onboarding, so there is no
    // seller acceptance flow. Asserting the ABSENCE is the point — adding a
    // `seller` audience back would re-open a path this business model removed.
    expect(Object.keys(REQUIRED_ACCEPTANCE)).toEqual(['retailer']);
    expect(REQUIRED_ACCEPTANCE.retailer).toEqual(['terms', 'privacy', 'retailer-terms']);
  });

  it('keeps the seller agreement readable as a public explanation', () => {
    // The document key still exists (old links and historic acceptance records
    // point at it), and it stays written for everyone rather than for sellers.
    // Migration 0127 returned the business to a SINGLE seller, so the page
    // explains why there is no seller agreement to accept rather than offering
    // one.
    const doc = legalDocumentByKey('seller-agreement');
    expect(doc).toBeDefined();
    expect(doc!.audience).toBe('everyone');
    expect(doc!.summary).toMatch(/invitation-only|no public (seller )?(agreement|signup|programme)/i);
    expect(POLICY_CONTENT['seller-agreement']!.intro).toMatch(
      /not (published|a signup|as terms the public can accept)/i,
    );
  });

  it('still contains no invented GSTIN or absolute claim in the starter wording', () => {
    const all = JSON.stringify(POLICY_CONTENT);
    expect(all).not.toMatch(/\b\d{2}[A-Z]{5}\d{4}[A-Z]\d[A-Z]\d\b/);
    expect(all).not.toMatch(/100% (secure|safe|genuine|compliant)|fully compliant|guaranteed? delivery|bank-grade/i);
  });

  it('keeps the no-food rule and states that no seller can register itself', () => {
    expect(JSON.stringify(POLICY_CONTENT['prohibited-products'])).toMatch(/Food and drink of any kind/);
    // 0127 retired the marketplace for the single-seller model: AJAY GENERAL is
    // the only seller, so there is no seller programme and no seller signup of
    // any kind. The public page must say exactly that.
    const agreement = JSON.stringify(POLICY_CONTENT['seller-agreement']);
    expect(agreement).toMatch(/cannot register itself|no public seller programme|no seller signup/i);
    expect(agreement).toMatch(/AJAY GENERAL/);
    // Under 0127 the single-seller statement is the correct posture, not a
    // retired claim: proving the seller identity is part of the public copy.
    expect(agreement).toMatch(/single-seller store|only seller/i);
    // No seller invitation/registration flow is described, because none exists.
    expect(agreement).not.toMatch(/sellers? can (apply|register|be invited)/i);
  });
});
