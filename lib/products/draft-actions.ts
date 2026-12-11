'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';
import { humaniseDraftError } from '@/lib/products/draft-errors';

/**
 * Product-draft workflow actions (migration 0130, owner decision D-07).
 *
 * WHO MAY CALL WHAT
 *   * `products.draft`   — Super Admin and Business Admin (Ajay). Writes a draft:
 *                          name, category, brand, unit, description, pack notes,
 *                          images, and *proposals* for HSN / MRP. Nothing here
 *                          can touch `products` or `product_packs`.
 *   * `products.publish` — Super Admin only. Approves a submitted draft and is
 *                          the single code path that creates `products` rows.
 *
 * WHY THE ACTION GUARD IS NOT THE ENFORCEMENT
 *   `requirePermission` gives a readable error instead of a raw RLS denial, but
 *   the truth lives in the database: RLS on `product_drafts`, the write guard
 *   trigger (status/reviewer/publication are RPC-only, drafts lock once
 *   submitted), and the SECURITY DEFINER RPCs that assert
 *   `is_business_admin()` / `is_super_admin()` themselves. A Business Admin who
 *   replayed `approve_product_draft` by hand would be refused by the RPC.
 */

export interface DraftActionState {
  success: boolean;
  error?: string;
  draftId?: string;
  productId?: string;
  message?: string;
}

export interface ProductDraftInput {
  id?: string;
  name: string;
  brandId?: string | null;
  categoryId?: string | null;
  unit?: string;
  description?: string | null;
  packNotes?: string | null;
  imageUrls?: string[];
  /** Proposal only — never written to products.hsn_code without owner approval. */
  proposedHsnCode?: string | null;
  /** Proposal only — never written to product_packs.mrp without owner approval. */
  proposedMrp?: string | null;
}

export interface DraftPackInput {
  packName: string;
  packSkuCode: string;
  unitsPerCase: number;
  basePrice: number;
  casePrice: number;
  mrp?: number | null;
  ptr?: number | null;
  wholesalePrice?: number | null;
  costPrice?: number | null;
  moq?: number | null;
  stockQuantity?: number | null;
  allowLoosePieces?: boolean;
  imageUrl?: string | null;
}

export interface ApproveDraftInput {
  draftId: string;
  skuCode: string;
  basePrice: number;
  gstPercent: number;
  hsnCode?: string | null;
  costPrice?: number | null;
  packs: DraftPackInput[];
}

function cleanText(value: string | null | undefined, max: number): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function cleanMoney(value: string | null | undefined, field: string): number | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Enter a valid ${field}.`);
  }
  return parsed;
}

function draftRow(input: ProductDraftInput) {
  const name = (input.name ?? '').trim();
  if (!name) throw new Error('Enter a product name.');
  if (name.length > 160) throw new Error('Product name must be 160 characters or fewer.');

  const images = (input.imageUrls ?? []).map((url) => url.trim()).filter(Boolean);
  if (images.length > 8) throw new Error('Add at most 8 images.');

  return {
    name,
    brand_id: input.brandId || null,
    category_id: input.categoryId || null,
    unit: (input.unit ?? 'pcs').trim() || 'pcs',
    description: cleanText(input.description, 2000),
    pack_notes: cleanText(input.packNotes, 2000),
    image_urls: images,
    proposed_hsn_code: cleanText(input.proposedHsnCode, 20),
    proposed_mrp: cleanMoney(input.proposedMrp, 'proposed MRP'),
  };
}

export async function createProductDraftAction(input: ProductDraftInput): Promise<DraftActionState> {
  let row: ReturnType<typeof draftRow>;
  try {
    row = draftRow(input);
  } catch (error) {
    return { success: false, error: (error as Error).message };
  }

  const user = await requirePermission('products.draft');
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('product_drafts')
    // `as unknown as never`: this repository's supabase-js version (2.119)
    // rejects every `.insert()` payload against the hand-written Database type
    // (see lib/admin/master-data-actions.ts, 134 call sites). The payload's
    // shape is what the column list above pins down, and 0130's RLS + guard
    // trigger are the real check.
    .insert({ ...row, created_by: user.id } as unknown as never)
    .select('id')
    .single<{ id: string }>();

  if (error) {
    return { success: false, error: humaniseDraftError(error.message) };
  }

  revalidatePath('/admin/products/drafts');
  return { success: true, draftId: data?.id, message: 'Draft saved.' };
}

export async function updateProductDraftAction(input: ProductDraftInput): Promise<DraftActionState> {
  if (!input.id) return { success: false, error: 'Missing draft id.' };

  let row: ReturnType<typeof draftRow>;
  try {
    row = draftRow(input);
  } catch (error) {
    return { success: false, error: (error as Error).message };
  }

  const user = await requirePermission('products.draft');
  const supabase = await createClient();

  // The author filter is explicit: an RLS denial would be a silent 0-row
  // update, and a silent no-op that looks like success is worse than an error.
  const { data, error } = await supabase
    .from('product_drafts')
    .update(row as unknown as never)
    .eq('id', input.id)
    .eq('created_by', user.id)
    .in('status', ['draft', 'rejected'])
    .select('id')
    .maybeSingle<{ id: string }>();

  if (error) {
    return { success: false, error: humaniseDraftError(error.message) };
  }
  if (!data) {
    return {
      success: false,
      error: 'That draft could not be updated — it may have already been submitted, or it belongs to another account.',
    };
  }

  revalidatePath('/admin/products/drafts');
  return { success: true, draftId: data.id, message: 'Draft updated.' };
}

export async function submitProductDraftAction(draftId: string): Promise<DraftActionState> {
  if (!draftId) return { success: false, error: 'Missing draft id.' };

  await requirePermission('products.draft');
  const supabase = await createClient();

  const { error } = await supabase.rpc('submit_product_draft' as never, { p_draft_id: draftId } as never);
  if (error) {
    return { success: false, error: humaniseDraftError(error.message) };
  }

  revalidatePath('/admin/products/drafts');
  return { success: true, draftId, message: 'Sent to the owner for review.' };
}

export async function approveProductDraftAction(input: ApproveDraftInput): Promise<DraftActionState> {
  if (!input.draftId) return { success: false, error: 'Missing draft id.' };
  if (!input.skuCode?.trim()) return { success: false, error: 'Enter the SKU code for the published product.' };
  if (!Number.isFinite(input.basePrice) || input.basePrice < 0) {
    return { success: false, error: 'Enter a valid base price.' };
  }
  if (!Number.isFinite(input.gstPercent) || input.gstPercent < 0) {
    return { success: false, error: 'Enter a valid GST rate.' };
  }
  if (!Array.isArray(input.packs) || input.packs.length === 0) {
    return { success: false, error: 'Add at least one pack before publishing.' };
  }

  await requirePermission('products.publish');
  const supabase = await createClient();

  const packs = input.packs.map((pack) => ({
    pack_name: pack.packName,
    pack_sku_code: pack.packSkuCode,
    units_per_case: pack.unitsPerCase,
    base_price: pack.basePrice,
    case_price: pack.casePrice,
    mrp: pack.mrp ?? null,
    ptr: pack.ptr ?? null,
    wholesale_price: pack.wholesalePrice ?? null,
    cost_price: pack.costPrice ?? null,
    moq: pack.moq ?? null,
    stock_quantity: pack.stockQuantity ?? null,
    allow_loose_pieces: pack.allowLoosePieces ?? false,
    image_url: pack.imageUrl ?? null,
  }));

  const { data, error } = await supabase.rpc('approve_product_draft' as never, {
    p_draft_id: input.draftId,
    p_sku_code: input.skuCode.trim(),
    p_base_price: input.basePrice,
    p_gst_percent: input.gstPercent,
    p_hsn_code: input.hsnCode?.trim() || null,
    p_cost_price: input.costPrice ?? null,
    p_packs: packs,
  } as never);

  if (error) {
    return { success: false, error: humaniseDraftError(error.message) };
  }

  const result = (data ?? {}) as { productId?: string; packs?: number };
  revalidatePath('/admin/products/drafts');
  revalidatePath('/admin/products');
  return {
    success: true,
    draftId: input.draftId,
    productId: result.productId,
    message: `Published to the catalogue as inactive (${result.packs ?? packs.length} pack(s)). It goes live after the compliance review.`,
  };
}

export async function rejectProductDraftAction(draftId: string, note: string): Promise<DraftActionState> {
  if (!draftId) return { success: false, error: 'Missing draft id.' };

  await requirePermission('products.publish');
  const supabase = await createClient();

  const { error } = await supabase.rpc('reject_product_draft' as never, {
    p_draft_id: draftId,
    p_note: note,
  } as never);
  if (error) {
    return { success: false, error: humaniseDraftError(error.message) };
  }

  revalidatePath('/admin/products/drafts');
  return { success: true, draftId, message: 'Draft returned to the author.' };
}
