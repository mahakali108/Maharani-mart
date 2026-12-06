import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

vi.mock('server-only', () => ({}));

import { checkAllowedCatalogCategory } from '@/lib/compliance/catalog-compliance';

const CATEGORY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/**
 * Stub of the exact chain the gate uses:
 * from('categories').select(cols).eq('id', id).maybeSingle()
 */
function categoryClient(row: unknown, error: { message: string } | null = null) {
  const captured: { columns?: string; filter?: [string, string] } = {};
  return {
    captured,
    client: {
      from: (table: 'categories') => {
        expect(table).toBe('categories');
        return {
          select: (columns: string) => {
            captured.columns = columns;
            return {
              eq: (column: 'id', value: string) => {
                captured.filter = [column, value];
                return { maybeSingle: async () => ({ data: row, error }) };
              },
            };
          },
        };
      },
    },
  };
}

describe('category compliance gate — readable, field-specific failures', () => {
  it('accepts a saleable Cosmetics category', async () => {
    const { client } = categoryClient({
      id: CATEGORY_ID,
      name: 'Serums',
      is_active: true,
      compliance_scope: 'cosmetics',
    });
    await expect(checkAllowedCatalogCategory(client as never, CATEGORY_ID)).resolves.toEqual({
      ok: true,
      scope: 'cosmetics',
    });
  });

  it('accepts a saleable non-food FMCG category', async () => {
    const { client } = categoryClient({
      id: CATEGORY_ID,
      name: 'Detergents',
      is_active: true,
      compliance_scope: 'fmcg',
    });
    await expect(checkAllowedCatalogCategory(client as never, CATEGORY_ID)).resolves.toEqual({
      ok: true,
      scope: 'fmcg',
    });
  });

  it('names categories.compliance_scope_reason when the category is unclassified', async () => {
    // This is the exact reported defect: an unclassified category produced the
    // generic “could not be verified for compliance” message.
    const { client } = categoryClient({
      id: CATEGORY_ID,
      name: 'General',
      is_active: true,
      compliance_scope: 'unapproved',
    });
    const result = await checkAllowedCatalogCategory(client as never, CATEGORY_ID);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.field).toBe('categories.compliance_scope_reason');
    expect(result.cause).toBe('unapproved_scope');
    expect(result.error).toContain('categories.compliance_scope');
    expect(result.error).toContain('A Super Admin must classify it');
    expect(result.error).not.toBe('The selected category could not be verified for compliance.');
  });

  it('treats a NULL scope as unclassified rather than as a read failure', async () => {
    const { client } = categoryClient({
      id: CATEGORY_ID,
      name: 'Legacy',
      is_active: true,
      compliance_scope: null,
    });
    const result = await checkAllowedCatalogCategory(client as never, CATEGORY_ID);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.cause).toBe('unapproved_scope');
  });

  it('refuses food with a food-specific explanation', async () => {
    const { client } = categoryClient({
      id: CATEGORY_ID,
      name: 'Beverages',
      is_active: true,
      compliance_scope: 'food_blocked',
    });
    const result = await checkAllowedCatalogCategory(client as never, CATEGORY_ID);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.cause).toBe('food_blocked');
    expect(result.error).toMatch(/food/i);
  });

  it('names categories.is_active when the category is inactive', async () => {
    const { client } = categoryClient({
      id: CATEGORY_ID,
      name: 'Retired',
      is_active: false,
      compliance_scope: 'fmcg',
    });
    const result = await checkAllowedCatalogCategory(client as never, CATEGORY_ID);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.field).toBe('categories.is_active');
    expect(result.cause).toBe('inactive');
  });

  it('reports a genuinely missing category as missing, not as a compliance failure', async () => {
    const { client } = categoryClient(null);
    const result = await checkAllowedCatalogCategory(client as never, CATEGORY_ID);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.cause).toBe('missing');
    expect(result.error).toMatch(/no longer exists/);
  });

  it('rejects a non-UUID category id before querying', async () => {
    // `from` is reached by the helper's typed-client scaffolding, so assert on
    // the actual read: no `select('...categories columns...')` may be issued.
    const select = vi.fn();
    const from = vi.fn(() => ({ select }));
    const result = await checkAllowedCatalogCategory({ from } as never, 'not-a-uuid');
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.field).toBe('categoryId');
    expect(select).not.toHaveBeenCalled();
  });

  it('surfaces the database message when the read itself fails', async () => {
    const { client } = categoryClient(null, { message: 'permission denied for table categories' });
    const result = await checkAllowedCatalogCategory(client as never, CATEGORY_ID);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected refusal');
    expect(result.cause).toBe('unreadable');
    expect(result.error).toContain('permission denied');
  });
});

describe('product creation path is not blocked by the retired dashboard', () => {
  it('createProductAction gates on the category, never on launch readiness', () => {
    const source = read('lib/admin/products-actions.ts');
    expect(source).toContain('checkAllowedCatalogCategory');
    expect(source).not.toContain('isOrderingReady');
    expect(source).not.toContain('ORDERING_NOT_ENABLED');
    expect(source).not.toContain('ordering_launch_readiness');
  });

  it('the product form lists active categories and does not pre-filter by scope', () => {
    // A category with a missing classification must still be visible so the
    // operator can select it and be told exactly what to fix; hiding it made the
    // cause invisible.
    const source = read('app/admin/products/new/page.tsx');
    expect(source).toContain("from('categories').select('id, name').eq('is_active', true)");
    expect(source).not.toContain('compliance_scope');
  });

  it('Super Admin can classify a category from the catalog edit screen', () => {
    const page = read('app/admin/catalog/categories/[id]/page.tsx');
    expect(page).toContain('CategoryComplianceScopeForm');
    expect(page).toContain("viewer.role === 'super_admin'");
    expect(page).toContain('compliance_scope_reason');

    const form = read('components/admin/category-compliance-scope-form.tsx');
    for (const scope of ['cosmetics', 'fmcg', 'food_blocked', 'unapproved']) {
      expect(form).toContain(`value: '${scope}'`);
    }
    expect(form).toContain('complianceScopeReason');
  });

  it('the classification action writes only the scope columns and requires a reason', () => {
    const source = read('lib/admin/master-data-actions.ts');
    const start = source.indexOf('export async function setCategoryComplianceScopeAction');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('export async function deleteCategoryAction'));
    expect(body).toContain("requirePermission('master_data.manage')");
    expect(body).toContain('compliance_scope_reason');
    // It must not invent tax data.
    expect(body).not.toContain('gst_percent');
    expect(body).not.toContain('hsn_code');
    expect(body).not.toContain('gstin');
    expect(body).toContain("reason.length < 3");
  });
});
