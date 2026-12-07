import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMigratedDb, type Db } from './helpers/pg-harness';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('0123 business-profile evidence guard', () => {
  let db: Db;

  beforeAll(async () => {
    db = await createMigratedDb();
  }, 180_000);
  afterAll(async () => { await db.close(); });

  it('rejects a new verified status without an evidence-backed workflow', async () => {
    await expect(db.query(
      `insert into public.platform_settings (key, value, description)
       values ('business_profile', '{"verificationStatus":"verified"}'::jsonb, 'test')`
    )).rejects.toThrow(/BUSINESS_PROFILE_EVIDENCE_REQUIRED/);
    const { rows } = await db.query<{ count: string }>(
      `select count(*)::text as count from public.platform_settings where key='business_profile'`
    );
    expect(rows[0]?.count).toBe('0');
  });

  it('allows pending owner input but does not mark it approved', async () => {
    await db.query(
      `insert into public.platform_settings (key, value, description)
       values ('business_profile', '{"verificationStatus":"pending_verification"}'::jsonb, 'test')`
    );
    const { rows } = await db.query<{ status: string }>(
      `select value->>'verificationStatus' as status from public.platform_settings where key='business_profile'`
    );
    expect(rows[0]?.status).toBe('pending_verification');
  });

  it('states the safeguards in the application and audit copy', () => {
    const action = read('lib/admin/business-settings/actions.ts');
    const invoiceGuard = read('lib/retailer/tax-invoice-readiness.ts');
    const tcsSql = read('supabase/migrations/0056_mobile_checkout_atomic.sql');
    const tcsWrite = read('lib/admin/business-settings/actions.ts');
    expect(action).toContain('Business verification cannot be marked complete');
    expect(invoiceGuard).toContain('CA-approved HSN-wise tax');
    expect(invoiceGuard).toContain("reason: 'tax_configuration_pending'");
    expect(tcsSql).not.toMatch(/tcsDeductionPercent|tcs_percent|tcs_amount/i);
    expect(tcsWrite).toContain('Seller-funded discounts are not supported');
  });
});
