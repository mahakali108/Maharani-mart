import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { as, createMigratedDb, createRetailer, createUser } from './helpers/pg-harness';
import { isBeautyCategory, resolveBeautyCategoryIds } from '@/lib/retailer/beauty-zone';
import { DEFAULT_HOME_SECTIONS, HOME_SECTION_KEYS } from '@/lib/storefront/experience';

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('Beauty Zone taxonomy classifier', () => {
  it('includes cosmetics compliance scope, beauty/personal-care names (EN & HI), and descendants while blocking food', () => {
    const categories = [
      { id: 'cat-cos', name: 'General Assortment', parent_id: null, compliance_scope: 'cosmetics' },
      { id: 'cat-child', name: 'Lipsticks & Gloss', parent_id: 'cat-cos', compliance_scope: 'unapproved' },
      { id: 'cat-skin', name: 'Skincare & Serums', parent_id: null, compliance_scope: 'fmcg' },
      { id: 'cat-hi', name: 'सौंदर्य और त्वचा देखभाल', parent_id: null, compliance_scope: 'fmcg' },
      { id: 'cat-home', name: 'Floor Cleaners & Mops', parent_id: null, compliance_scope: 'fmcg' },
      { id: 'cat-food', name: 'Herbal Beauty Tea', parent_id: null, compliance_scope: 'food_blocked' },
    ];

    const matched = resolveBeautyCategoryIds(categories);
    expect(matched.has('cat-cos')).toBe(true);
    expect(matched.has('cat-child')).toBe(true);
    expect(matched.has('cat-skin')).toBe(true);
    expect(matched.has('cat-hi')).toBe(true);
    expect(matched.has('cat-home')).toBe(false);
    // Food-blocked categories are strictly excluded even if the name contains "Beauty"
    expect(matched.has('cat-food')).toBe(false);
    expect(isBeautyCategory(categories[5]!)).toBe(false);
  });
});

describe('Migration 0112 preflight', () => {
  it('fails before creating objects when baseline prerequisites are missing', async () => {
    const db = new PGlite();
    try {
      await expect(db.exec(read('supabase/migrations/0112_maha_bazar_storefront_experience.sql')))
        .rejects.toMatchObject({ code: '55000' });
      await db.exec('rollback;');
      const { rows } = await db.query<{ name: string | null }>(
        `select to_regclass('public.storefront_home_sections')::text as name`,
      );
      expect(rows[0]?.name).toBeNull();
    } finally {
      await db.close();
    }
  }, 60_000);
});

describe('Super Admin Storefront Experience & 24-Module Governance (Migration 0112 + PGlite RLS/Audit)', () => {
  let db: PGlite;

  afterAll(async () => {
    await db?.close();
  });

  it('seeds all 12 homepage sections and default appearance row in PostgreSQL', async () => {
    db = await createMigratedDb();

    const { rows: sections } = await db.query<{ section_key: string; is_enabled: boolean }>(
      `select section_key, is_enabled from public.storefront_home_sections order by display_order`,
    );
    expect(sections).toHaveLength(HOME_SECTION_KEYS.length);
    expect(sections.map((r) => r.section_key)).toEqual(DEFAULT_HOME_SECTIONS.map((s) => s.sectionKey));

    const { rows: appearance } = await db.query<{
      singleton_key: string;
      default_theme_mode: string;
      default_locale: string;
      bilingual_enabled: boolean;
      beauty_zone_enabled: boolean;
      splash_tagline_en: string;
    }>(`select * from public.storefront_appearance_settings where singleton_key = 'default'`);
    expect(appearance).toHaveLength(1);
    expect(appearance[0]!.splash_tagline_en).toBe('Shop Smart. Live Better.');
    expect(appearance[0]!.bilingual_enabled).toBe(true);
    expect(appearance[0]!.beauty_zone_enabled).toBe(true);
  }, 60_000);

  it('denies ordinary Admin and Retailer from mutating storefront sections, appearance, or translations', async () => {
    const adminId = await createUser(db, 'admin', 'Ordinary Admin');
    const retailer = await createRetailer(db);

    await expect(
      as(db, adminId, (tx) =>
        tx.query(`select public.admin_save_storefront_section('beauty_zone', 'Beauty', 'ब्यूटी', 2, false)`),
      ),
    ).rejects.toThrow(/Super Admin/i);

    await expect(
      as(db, retailer.id, (tx) =>
        tx.query(`select public.admin_upsert_storefront_translation('home.heroTitle', 'Test', 'परीक्षण')`),
      ),
    ).rejects.toThrow(/Super Admin/i);

    // Direct table UPDATE privilege is also revoked from authenticated roles
    await expect(
      as(db, adminId, (tx) =>
        tx.query(
          `update public.storefront_home_sections set is_enabled = false where section_key = 'beauty_zone'`,
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it('allows Super Admin to save sections, appearance, and translations and records immutable audit_logs', async () => {
    const superAdminId = await createUser(db, 'super_admin', 'Owner Super Admin');

    await as(db, superAdminId, async (tx) => {
      await tx.query(
        `select public.admin_save_storefront_section('beauty_zone', 'Beauty Zone Picks', 'ब्यूटी ज़ोन विशेष', 2, true)`,
      );
      await tx.query(
        `select public.admin_save_storefront_appearance('dark', 'hi', true, true, '/logos/maha-bazar-logo.svg', null, null, 'Maha Bazar by Maharani', 'महा बाज़ार बाय महारानी', 'Shop Smart. Live Better.', 'स्मार्ट खरीदारी। बेहतर ज़िंदगी।')`,
      );
      await tx.query(
        `select public.admin_upsert_storefront_translation('home.heroTitle', 'Shop Smart. Live Better.', 'स्मार्ट खरीदारी। बेहतर ज़िंदगी।')`,
      );
    });

    const { rows: audits } = await db.query<{ table_name: string; action: string; changed_by: string }>(
      `select table_name, action, changed_by from public.audit_logs where changed_by = $1 order by created_at`,
      [superAdminId],
    );
    expect(audits.map((a) => a.table_name)).toEqual([
      'storefront_home_sections',
      'storefront_appearance_settings',
      'storefront_ui_translations',
    ]);
  });

  it('enforces requireSuperAdminPage on /admin/storefront and requireSuperAdmin on all server actions', () => {
    const pageSource = read('app/admin/storefront/page.tsx');
    const actionSource = read('lib/admin/storefront-experience-actions.ts');
    const pdpSource = read('app/retailer/catalog/[id]/page.tsx');
    expect(pageSource).toContain('requireSuperAdminPage()');
    expect(actionSource).toContain('requireSuperAdmin()');
    expect(pageSource).toContain('number: 24');
    expect(pdpSource).toContain('getMoreFromBrandCards');
  });

  it('guards 0112 rollback against accidental data loss and re-applies 0112 idempotently', async () => {
    const downSql = read('supabase/rollbacks/0112_maha_bazar_storefront_experience.down.sql');
    const upSql = read('supabase/migrations/0112_maha_bazar_storefront_experience.sql');

    // Without maharani.allow_data_loss = true, rollback refuses to drop customized Super Admin rows
    await expect(db.exec(downSql)).rejects.toThrow(/maharani\.allow_data_loss/i);
    await db.exec('rollback;');

    // With explicit operator authorization, rollback drops 0112 objects cleanly and 0112 re-applies
    await db.exec(`set maharani.allow_data_loss = 'true';\n${downSql}\nreset maharani.allow_data_loss;`);
    await db.exec(upSql);
    await db.exec(upSql); // idempotent replay

    const { rows } = await db.query<{ count: string }>(
      `select count(*)::text as count from public.storefront_home_sections`,
    );
    expect(Number(rows[0]!.count)).toBe(12);
  });
});
