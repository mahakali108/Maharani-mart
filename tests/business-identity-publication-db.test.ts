/**
 * Owner-approved business identity publication script (non-production PGlite).
 *
 * Proves the SQL in supabase/publication/publish_business_identity_owner_confirmed.sql
 * is valid against the real schema and writes what the application expects.
 * The values are the owner-confirmed ones; nothing here is invented.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createMigratedDb, createUser, type Db } from './helpers/pg-harness';
import { businessProfileSchema, contactGrievanceSchema } from '@/lib/admin/business-settings/types';

const SCRIPT = path.join(
  __dirname,
  '..',
  'supabase',
  'publication',
  'publish_business_identity_owner_confirmed.sql',
);

describe('business identity publication script', () => {
  it('writes a stored business_profile and contact_grievance that the app schemas accept', async () => {
    const db: Db = await createMigratedDb();
    try {
      const admin = await createUser(db, 'super_admin');

      // Emulate the psql variables the script expects, then run its body
      // (the \set / `do $preflight$` wrapper is psql-specific and asserted
      // separately below).
      const sql = readFileSync(SCRIPT, 'utf8')
        .replace(/^\\set .*$/gm, '')
        .replace(/select set_config\('my\.actor_id', :'actor_id', true\);/, '');
      // Session-level (is_local = false) so the script's preflight block, which
      // runs as its own statement, can see the actor.
      await db.query(`select set_config('my.actor_id', $1, false)`, [admin]);
      await db.exec(sql.replace(/:'actor_id'/g, `'${admin}'`));

      const { rows } = await db.query<{ key: string; value: Record<string, unknown> }>(
        `select key, value from platform_settings where key in ('business_profile','contact_grievance')`,
      );
      const business = rows.find((r) => r.key === 'business_profile')!.value;
      const contact = rows.find((r) => r.key === 'contact_grievance')!.value;

      expect(business.gstin).toBe('10EGBPK4328A1Z8');
      expect(business.pan).toBe('EGBPK4328A');
      expect(business.legalEntityName).toBe('Ajay General');
      expect(business.publicBrandName).toBe('Maharani Traders');
      expect(business.registeredAddress).toBe('PLOT NO 231 BELAGANJ (GAYA JI ) BIHAR');
      // The script must NOT claim GST verification it cannot perform.
      expect(business.verificationStatus).toBe('pending_verification');
      expect(business.isGstRegistered).toBe(true);

      expect(contact.supportEmail).toBe('maakalienterprisesb2b@gmail.com');
      expect(contact.grievanceEmail).toBe('ayushsahu8987@gmail.com');
      expect(contact.grievanceOfficerName).toBe('Ayush sahu');
      expect(contact.grievanceAddress).toBe('ANDER BAZAR BELAGANJ (GAYA JI)');
      expect(contact.isConfigured).toBe(true);

      // The application parses these with strict zod schemas — prove the shapes
      // match, so the Super Admin page does not silently fall back to blanks.
      expect(businessProfileSchema.safeParse(business).success).toBe(true);
      expect(contactGrievanceSchema.safeParse(contact).success).toBe(true);
    } finally {
      await db.close();
    }
  }, 60_000);

  it('is not a migration and is never auto-applied', () => {
    // Supabase's `db push` only reads supabase/migrations. A publish step that
    // touches legal identity must stay outside that directory.
    expect(SCRIPT).toContain(`${path.sep}publication${path.sep}`);
    expect(SCRIPT).not.toContain(`${path.sep}migrations${path.sep}`);
  });

  it('keeps the ordering gate closed by not marking verification verified', () => {
    const sql = readFileSync(SCRIPT, 'utf8');
    expect(sql).toContain("'pending_verification'");
    expect(sql).not.toMatch(/'verificationStatus',\s*'verified'/);
  });
});
