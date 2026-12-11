/**
 * Product-draft Server Actions (0130, owner decision D-07) — the application
 * half of the permission split.
 *
 * WHAT THIS LOCKS DOWN
 *   * A Business Admin can create, edit, submit — and NOT approve or reject.
 *   * The approval action is reachable only with `products.publish`, and the
 *     approval payload always carries the owner-supplied price/GST/HSN/cost as
 *     numbers and the packs in the RPC's snake_case shape (a camelCase leak here
 *     would be a silent `null` price in the database).
 *   * Draft edits are scoped to the author and to draft/rejected rows, and a
 *     0-row update is reported as an error rather than as success.
 *   * Database refusals (DRAFT_FORBIDDEN, DRAFT_STATE, PRODUCT_COMPLIANCE_REQUIRED)
 *     reach the operator as plain English, not as a raw Postgres string.
 *
 * The real enforcement is RLS + the RPCs (see product-drafts-db.test.ts); these
 * tests cover the code path a browser can actually reach.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approveProductDraftAction,
  createProductDraftAction,
  rejectProductDraftAction,
  submitProductDraftAction,
  updateProductDraftAction,
} from '@/lib/products/draft-actions';
import { humaniseDraftError } from '@/lib/products/draft-errors';
import { can } from '@/lib/permissions/permissions';
import type { UserRole } from '@/lib/auth/roles';
import { supabaseFixture } from './helpers/supabase-fixture';

const mocks = vi.hoisted(() => ({ client: vi.fn(), permission: vi.fn(), revalidate: vi.fn() }));

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.client }));
vi.mock('@/lib/admin/guard', () => ({ requirePermission: mocks.permission }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));

const OWNER = 'aaaaaa-0000-4000-8000-000000000001';
const AJAY = 'bbbbbb-0000-4000-8000-000000000002';
const DRAFT_ID = 'cccccc-0000-4000-8000-000000000003';
const PRODUCT_ID = 'dddddd-0000-4000-8000-000000000004';

/** Real permission table, mocked session: proves action + matrix agree. */
function sessionAs(role: UserRole, id: string) {
  mocks.permission.mockImplementation(async (permission: Parameters<typeof can>[1]) => {
    if (!can(role, permission)) {
      throw new Error(`You don't have permission to do that (requires "${permission}").`);
    }
    return { id, role, fullName: `${role} fixture`, email: null };
  });
}

const validDraft = {
  name: 'Glow Up Vitamin C Face Wash 100ml',
  categoryId: 'eeeeee-0000-4000-8000-000000000005',
  brandId: 'ffffff-0000-4000-8000-000000000006',
  unit: 'pcs',
  description: 'Brightening daily face wash',
  packNotes: '100ml tube, 24 per case',
  imageUrls: ['https://cdn.example.com/a.jpg'],
  proposedHsnCode: '340130',
  proposedMrp: '199',
};

beforeEach(() => {
  vi.resetAllMocks();
  sessionAs('business_admin', AJAY);
});

describe('createProductDraftAction', () => {
  it('stores the draft under the signed-in author, with proposals, and nothing else', async () => {
    const fixture = supabaseFixture({ product_drafts: [] });
    mocks.client.mockReturnValue(fixture);

    const result = await createProductDraftAction(validDraft);
    expect(result.success).toBe(true);
    expect(result.message).toBe('Draft saved.');
    expect(typeof result.draftId).toBe('string');

    const insert = fixture.queries.find((query) => query.operation === 'insert' && query.table === 'product_drafts');
    expect(insert?.payload).toEqual({
      name: 'Glow Up Vitamin C Face Wash 100ml',
      brand_id: 'ffffff-0000-4000-8000-000000000006',
      category_id: 'eeeeee-0000-4000-8000-000000000005',
      unit: 'pcs',
      description: 'Brightening daily face wash',
      pack_notes: '100ml tube, 24 per case',
      image_urls: ['https://cdn.example.com/a.jpg'],
      proposed_hsn_code: '340130',
      proposed_mrp: 199,
      created_by: AJAY,
    });
    // The protected fields are absent by construction — an author cannot even
    // express a price, GST rate, HSN-on-product or SKU through this action.
    expect(Object.keys(insert?.payload ?? {})).not.toContain('base_price');
    expect(Object.keys(insert?.payload ?? {})).not.toContain('gst_percent');
    expect(Object.keys(insert?.payload ?? {})).not.toContain('sku_code');
    expect(mocks.revalidate).toHaveBeenCalledWith('/admin/products/drafts');
  });

  it.each(['retailer', 'staff', 'salesman', 'chartered_accountant', 'admin'] as UserRole[])(
    'is refused for a %s session',
    async (role) => {
      sessionAs(role, AJAY);
      const fixture = supabaseFixture({ product_drafts: [] });
      mocks.client.mockReturnValue(fixture);
      await expect(createProductDraftAction(validDraft)).rejects.toThrow(/permission/i);
      expect(fixture.queries).toHaveLength(0);
    }
  );

  it('validates before it talks to the database', async () => {
    const fixture = supabaseFixture({ product_drafts: [] });
    mocks.client.mockReturnValue(fixture);
    expect(await createProductDraftAction({ ...validDraft, name: '   ' })).toEqual({
      success: false,
      error: 'Enter a product name.',
    });
    expect(await createProductDraftAction({ ...validDraft, proposedMrp: '-5' })).toEqual({
      success: false,
      error: 'Enter a valid proposed MRP.',
    });
    expect(fixture.queries).toHaveLength(0);
  });

  it('returns the database’s refusal in plain English', async () => {
    const fixture = supabaseFixture({ product_drafts: [] }, {
      'product_drafts:insert': 'new row violates row-level security policy for table "product_drafts"',
    });
    mocks.client.mockReturnValue(fixture);
    const result = await createProductDraftAction(validDraft);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/row-level security/i);
  });
});

describe('updateProductDraftAction', () => {
  it('scopes the update to the author and to editable states', async () => {
    const fixture = supabaseFixture({
      product_drafts: [{ id: DRAFT_ID, created_by: AJAY, status: 'draft' }],
    });
    mocks.client.mockReturnValue(fixture);

    expect(await updateProductDraftAction({ ...validDraft, id: DRAFT_ID })).toEqual({
      success: true,
      draftId: DRAFT_ID,
      message: 'Draft updated.',
    });

    const update = fixture.queries.find((query) => query.operation === 'update');
    expect(update?.filters).toEqual(
      expect.arrayContaining([
        { op: 'eq', column: 'id', value: DRAFT_ID },
        { op: 'eq', column: 'created_by', value: AJAY },
        { op: 'in', column: 'status', value: ['draft', 'rejected'] },
      ])
    );
  });

  it('reports a 0-row update as an error instead of a silent success', async () => {
    // A submitted draft the author may no longer edit: the fixture applies the
    // same filters the action sends, so this is a genuine 0-row update.
    const fixture = supabaseFixture({
      product_drafts: [{ id: DRAFT_ID, created_by: AJAY, status: 'submitted' }],
    });
    mocks.client.mockReturnValue(fixture);

    const result = await updateProductDraftAction({ ...validDraft, id: DRAFT_ID });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/already been submitted|another account/);
  });
});

describe('submitProductDraftAction', () => {
  it('calls the submit RPC for a Business Admin', async () => {
    const fixture = supabaseFixture({ product_drafts: [] });
    mocks.client.mockReturnValue(fixture);

    expect(await submitProductDraftAction(DRAFT_ID)).toEqual({
      success: true,
      draftId: DRAFT_ID,
      message: 'Sent to the owner for review.',
    });
    expect(fixture.rpcs).toEqual([{ name: 'submit_product_draft', args: { p_draft_id: DRAFT_ID } }]);
  });

  it('surfaces the database’s role refusal', async () => {
    const fixture = supabaseFixture({ product_drafts: [] }, {
      'rpc:submit_product_draft':
        'DRAFT_FORBIDDEN: only the Business Admin (or the Super Admin) may submit a product draft.',
    });
    mocks.client.mockReturnValue(fixture);

    const result = await submitProductDraftAction(DRAFT_ID);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/belongs to the Super Admin/i);
  });
});

describe('approveProductDraftAction', () => {
  const approval = {
    draftId: DRAFT_ID,
    skuCode: 'MK-GLOW-100',
    basePrice: 149,
    gstPercent: 18,
    hsnCode: '340130',
    costPrice: 90,
    packs: [
      {
        packName: '100ml',
        packSkuCode: 'MK-GLOW-100-P1',
        unitsPerCase: 24,
        basePrice: 149,
        casePrice: 3576,
        mrp: 199,
        costPrice: 90,
      },
    ],
  };

  it('is a Super Admin action and forwards exactly the RPC’s shape', async () => {
    sessionAs('super_admin', OWNER);
    // The fixture returns its third argument as the RPC's `data`; the real
    // approve_product_draft() returns a JSON object, so that is what we hand it.
    const fixture = supabaseFixture(
      { product_drafts: [] },
      {},
      [{ productId: PRODUCT_ID, packs: 1 }] as unknown as object[]
    );
    const rpcData = { productId: PRODUCT_ID, packs: 1 };
    fixture.rpc = (async (name: string, args: Record<string, unknown>) => {
      fixture.rpcs.push({ name, args });
      return { data: rpcData, error: null };
    }) as unknown as typeof fixture.rpc;
    mocks.client.mockReturnValue(fixture);

    const result = await approveProductDraftAction(approval);
    expect(result.success).toBe(true);
    expect(result.productId).toBe(PRODUCT_ID);
    expect(result.message).toMatch(/inactive/);

    expect(fixture.rpcs).toEqual([
      {
        name: 'approve_product_draft',
        args: {
          p_draft_id: DRAFT_ID,
          p_sku_code: 'MK-GLOW-100',
          p_base_price: 149,
          p_gst_percent: 18,
          p_hsn_code: '340130',
          p_cost_price: 90,
          p_packs: [
            {
              pack_name: '100ml',
              pack_sku_code: 'MK-GLOW-100-P1',
              units_per_case: 24,
              base_price: 149,
              case_price: 3576,
              mrp: 199,
              ptr: null,
              wholesale_price: null,
              cost_price: 90,
              moq: null,
              stock_quantity: null,
              allow_loose_pieces: false,
              image_url: null,
            },
          ],
        },
      },
    ]);
    expect(mocks.revalidate).toHaveBeenCalledWith('/admin/products/drafts');
    expect(mocks.revalidate).toHaveBeenCalledWith('/admin/products');
  });

  it.each(['business_admin', 'admin', 'staff', 'salesman', 'retailer', 'chartered_accountant'] as UserRole[])(
    'refuses a %s session before reaching the database',
    async (role) => {
      sessionAs(role, AJAY);
      const fixture = supabaseFixture({ product_drafts: [] });
      mocks.client.mockReturnValue(fixture);
      await expect(approveProductDraftAction(approval)).rejects.toThrow(/permission/i);
      expect(fixture.rpcs).toHaveLength(0);
    }
  );

  it('requires SKU, price, GST and at least one pack', async () => {
    sessionAs('super_admin', OWNER);
    const fixture = supabaseFixture({ product_drafts: [] });
    mocks.client.mockReturnValue(fixture);

    expect((await approveProductDraftAction({ ...approval, skuCode: ' ' })).error).toMatch(/SKU/);
    expect((await approveProductDraftAction({ ...approval, gstPercent: Number.NaN })).error).toMatch(/GST/);
    expect((await approveProductDraftAction({ ...approval, packs: [] })).error).toMatch(/at least one pack/);
    expect(fixture.rpcs).toHaveLength(0);
  });

  it('explains the compliance gate instead of leaking PRODUCT_COMPLIANCE_REQUIRED', async () => {
    sessionAs('super_admin', OWNER);
    const fixture = supabaseFixture({ product_drafts: [] }, {
      'rpc:approve_product_draft':
        'PRODUCT_COMPLIANCE_REQUIRED: product publication requires an approved, unexpired Cosmetics/FMCG compliance review.',
    });
    mocks.client.mockReturnValue(fixture);

    const result = await approveProductDraftAction(approval);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/compliance review/i);
    expect(result.error).not.toMatch(/23514|PRODUCT_COMPLIANCE_REQUIRED/);
  });

  it('turns a duplicate SKU into an instruction', async () => {
    sessionAs('super_admin', OWNER);
    const fixture = supabaseFixture({ product_drafts: [] }, {
      'rpc:approve_product_draft': 'duplicate key value violates unique constraint "products_sku_code_key"',
    });
    mocks.client.mockReturnValue(fixture);

    const result = await approveProductDraftAction(approval);
    expect(result.error).toMatch(/SKU code already exists/);
  });
});

describe('rejectProductDraftAction', () => {
  it('is Super-Admin-only and forwards the note', async () => {
    sessionAs('super_admin', OWNER);
    const fixture = supabaseFixture({ product_drafts: [] });
    mocks.client.mockReturnValue(fixture);

    expect(await rejectProductDraftAction(DRAFT_ID, 'Confirm the pack size')).toEqual({
      success: true,
      draftId: DRAFT_ID,
      message: 'Draft returned to the author.',
    });
    expect(fixture.rpcs).toEqual([
      { name: 'reject_product_draft', args: { p_draft_id: DRAFT_ID, p_note: 'Confirm the pack size' } },
    ]);
  });

  it('refuses a Business Admin', async () => {
    sessionAs('business_admin', AJAY);
    const fixture = supabaseFixture({ product_drafts: [] });
    mocks.client.mockReturnValue(fixture);
    await expect(rejectProductDraftAction(DRAFT_ID, 'nope')).rejects.toThrow(/permission/i);
    expect(fixture.rpcs).toHaveLength(0);
  });
});

describe('humaniseDraftError', () => {
  it('maps every workflow code to plain English and leaves unknown errors intact', () => {
    expect(humaniseDraftError('DRAFT_FORBIDDEN: nope')).toMatch(/Super Admin/);
    expect(humaniseDraftError('DRAFT_WORKFLOW_RPC_ONLY: nope')).toMatch(/cannot approve or publish itself/);
    expect(humaniseDraftError('DRAFT_LOCKED: nope')).toMatch(/read-only/);
    expect(humaniseDraftError('DRAFT_STATE: nope')).toMatch(/current state/);
    expect(humaniseDraftError('CATALOG_CATEGORY_BLOCKED: nope')).toMatch(/Cosmetics and non-food FMCG/);
    expect(humaniseDraftError('DRAFT_PACKS_REQUIRED: nope')).toMatch(/pack needs a name/);
    expect(humaniseDraftError('some other database error')).toBe('some other database error');
    expect(humaniseDraftError(undefined)).toMatch(/Something went wrong/);
  });
});
