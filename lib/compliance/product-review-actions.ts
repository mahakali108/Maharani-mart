'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requireSuperAdmin } from '@/lib/admin/control-center/guard';
import {
  buildProductEvidenceObjectKey,
  uploadComplianceEvidenceObject,
  validateComplianceEvidenceFile,
  type ProductEvidenceType,
} from '@/lib/compliance/evidence-storage';

/**
 * Product compliance review — the workflow that was MISSING.
 *
 * THE DEFECT THIS FIXES
 *   0086 gates publication on `product_is_sale_eligible()`, which is true only
 *   when an APPROVED, unexpired `product_compliance_reviews` row exists. The
 *   repository had no way to create that row and no evidence upload UI, so a
 *   product created in Super Admin was permanently stuck as a draft: the form
 *   saved it with `is_active: false` and the publish toggle refused it. Nothing
 *   in the UI explained that, because the reason lived only in a database
 *   function.
 *
 * SECURITY MODEL (unchanged, inherited from 0086)
 *   - Every action calls requireSuperAdmin() first; 0086 additionally enforces
 *     Super Admin on any review-state change, so a direct PostgREST call is
 *     refused too. The application check is defence-in-depth, not the boundary.
 *   - Approval completeness is enforced by `assert_product_compliance_approvable`
 *     inside the database. This module does NOT duplicate or weaken it: it
 *     surfaces the database's own refusal message.
 *   - Evidence goes to the private `compliance-evidence` bucket through the
 *     existing caller-scoped upload primitive, which asks the database for
 *     write authorization and never upserts.
 *   - A review must start `pending`/`submitted` (0086 trigger). Approval is a
 *     separate, explicit step, so nothing here can self-approve in one click.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ComplianceActionState {
  error?: string;
  success?: string;
}

function text(formData: FormData, key: string): string | null {
  const raw = formData.get(key);
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function bool(formData: FormData, key: string): boolean | null {
  const raw = formData.get(key);
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return null;
}

function numberOrNull(formData: FormData, key: string): number | null {
  const raw = text(formData, key);
  if (raw === null) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Resolve the product's owner-classified compliance scope, or explain why not. */
async function resolveScope(
  supabase: Awaited<ReturnType<typeof createClient>>,
  productId: string,
): Promise<{ ok: true; scope: 'cosmetics' | 'fmcg'; categoryId: string } | { ok: false; error: string }> {
  const { data, error } = await supabase
    .from('products' as never)
    .select('id, category_id, categories ( id, is_active, compliance_scope )')
    .eq('id', productId)
    .maybeSingle<{
      id: string;
      category_id: string;
      categories: { id: string; is_active: boolean; compliance_scope: string } | null;
    }>();

  if (error || !data) return { ok: false, error: 'The product could not be found.' };
  const category = data.categories;
  if (!category) return { ok: false, error: 'This product has no category, so it cannot be reviewed.' };
  if (!category.is_active) return { ok: false, error: 'The product category is inactive.' };
  if (category.compliance_scope === 'food_blocked') {
    return { ok: false, error: 'Food products are not supported by this business scope.' };
  }
  if (category.compliance_scope !== 'cosmetics' && category.compliance_scope !== 'fmcg') {
    return {
      ok: false,
      error:
        'This category has no compliance classification. Set the category scope to Cosmetics or FMCG first (Categories → compliance scope).',
    };
  }
  return { ok: true, scope: category.compliance_scope, categoryId: data.category_id };
}

/**
 * Create or refresh the review record as `submitted`, so a Super Admin can then
 * approve it. Deliberately cannot write `approved`: 0086 rejects an insert in
 * any state other than pending/submitted.
 */
export async function saveProductComplianceReviewAction(
  productId: string,
  formData: FormData,
): Promise<ComplianceActionState> {
  await requireSuperAdmin();
  if (!UUID.test(productId)) return { error: 'Invalid product id.' };

  const supabase = await createClient();
  const scope = await resolveScope(supabase, productId);
  if (!scope.ok) return { error: scope.error };

  const applicability: Record<string, boolean> = {};
  const keys =
    scope.scope === 'cosmetics'
      ? ['batch_expiry_required', 'manufacturing_licence_required', 'import_registration_required']
      : ['country_of_origin_required'];
  for (const key of keys) {
    const value = bool(formData, `applicability_${key}`);
    if (value === null) {
      return {
        error:
          'Every applicability question must be answered Yes or No before the review can be recorded — an unanswered question cannot be approved later.',
      };
    }
    applicability[key] = value;
  }

  const applicabilityReason = text(formData, 'applicability_reason');
  if (!applicabilityReason || applicabilityReason.length < 3) {
    return { error: 'Record why these declarations apply (at least 3 characters).' };
  }
  if (applicabilityReason.length > 2000) {
    return { error: 'The applicability reason must be 2000 characters or fewer.' };
  }

  const payload = {
    product_id: productId,
    category_scope: scope.scope,
    review_status: 'submitted' as const,
    applicability,
    applicability_reason: applicabilityReason,
    manufacturer_or_importer: text(formData, 'manufacturer_or_importer'),
    country_of_origin: text(formData, 'country_of_origin'),
    batch_identifier: text(formData, 'batch_identifier'),
    expiry_date: text(formData, 'expiry_date'),
    net_contents: text(formData, 'net_contents'),
    ingredients: text(formData, 'ingredients'),
    warnings: text(formData, 'warnings'),
    manufacturing_licence_reference: text(formData, 'manufacturing_licence_reference'),
    import_registration_reference: text(formData, 'import_registration_reference'),
    supplier_invoice_reference: text(formData, 'supplier_invoice_reference'),
    mrp: numberOrNull(formData, 'mrp'),
    selling_price: numberOrNull(formData, 'selling_price'),
    net_quantity: text(formData, 'net_quantity'),
    uqc: text(formData, 'uqc'),
    pack_size: text(formData, 'pack_size'),
    consumer_care_details: text(formData, 'consumer_care_details'),
    evidence_reference: text(formData, 'evidence_reference'),
  };

  const { error } = await supabase
    .from('product_compliance_reviews' as never)
    .upsert(payload as never, { onConflict: 'product_id' });

  if (error) {
    // 0086 refuses edits to an already-approved review; say so plainly rather
    // than echoing a constraint name.
    if (/back to submitted/i.test(error.message)) {
      return {
        error:
          'This review is already approved. Set it back to "submitted" before changing its compliance facts (0086 requires that re-review).',
      };
    }
    return { error: error.message };
  }

  revalidatePath('/admin/products');
  revalidatePath(`/admin/products/${productId}`);
  revalidatePath('/admin/compliance');
  return { success: 'Compliance review recorded as submitted. It can now be approved once the evidence is uploaded.' };
}

/** Move a review between the states a Super Admin is allowed to set. */
export async function setProductComplianceStatusAction(
  productId: string,
  status: 'submitted' | 'approved' | 'rejected' | 'correction_required' | 'expired',
  reason?: string,
): Promise<ComplianceActionState> {
  await requireSuperAdmin();
  if (!UUID.test(productId)) return { error: 'Invalid product id.' };

  const supabase = await createClient();
  const trimmedReason = reason?.trim() ?? '';
  if ((status === 'rejected' || status === 'correction_required') && trimmedReason.length < 3) {
    return { error: 'A rejection or correction request needs a reason (at least 3 characters).' };
  }

  const { error } = await supabase
    .from('product_compliance_reviews' as never)
    .update({
      review_status: status,
      ...(trimmedReason ? { review_reason: trimmedReason } : {}),
    } as never)
    .eq('product_id', productId);

  if (error) return { error: error.message };

  revalidatePath('/admin/products');
  revalidatePath(`/admin/products/${productId}`);
  revalidatePath('/admin/compliance');
  return {
    success:
      status === 'approved'
        ? 'Review approved. The product can now be published (toggle it active on the product page).'
        : `Review status set to ${status.replace('_', ' ')}.`,
  };
}

/**
 * Upload one evidence file and register it. Order matters: bytes first, then the
 * metadata row. A metadata row pointing at a missing object would make an
 * approval look supported when it is not.
 */
export async function uploadProductEvidenceAction(
  productId: string,
  evidenceType: ProductEvidenceType,
  formData: FormData,
): Promise<ComplianceActionState> {
  const user = await requireSuperAdmin();
  if (!UUID.test(productId)) return { error: 'Invalid product id.' };

  const file = formData.get('evidence');
  if (!(file instanceof File) || file.size === 0) return { error: 'Choose a file to upload.' };

  let contentType: string;
  try {
    contentType = validateComplianceEvidenceFile({ name: file.name, type: file.type, size: file.size });
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That file cannot be accepted.' };
  }

  const supabase = await createClient();
  const objectId = crypto.randomUUID();
  const objectKey = buildProductEvidenceObjectKey({
    productId,
    evidenceType,
    objectId,
    contentType: contentType as never,
    sellerId: null,
  });

  try {
    await uploadComplianceEvidenceObject({ objectKey, file }, supabase);
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The evidence upload failed.' };
  }

  const { error } = await supabase.from('product_compliance_evidence' as never).insert({
    product_id: productId,
    seller_id: null,
    evidence_type: evidenceType,
    // 0087 requires the bucket id, an allowed MIME, a file name and a key
    // extension matching the MIME. Omitting the bucket made every upload fail
    // its storage-binding trigger, which is exactly the kind of silent breakage
    // the compliance gate would have hidden.
    storage_bucket_id: 'compliance-evidence',
    storage_object_key: objectKey,
    file_name: file.name,
    content_type: contentType,
    uploaded_by: user.id,
  } as never);

  if (error) {
    return {
      error: `The file uploaded but its record could not be saved (${error.message}). Do not treat this evidence as registered.`,
    };
  }

  revalidatePath(`/admin/products/${productId}`);
  return { success: `Evidence "${evidenceType.replaceAll('_', ' ')}" uploaded.` };
}

/**
 * Classify the product's regulatory scope (0087).
 *
 * WHY THIS IS HERE: 0087 made sale eligibility depend on
 * `products.regulatory_classification` matching the category scope, and on the
 * Super Admin having reviewed that classification. Nothing in the application
 * ever wrote those columns, so even a perfectly approved compliance review could
 * never make a product sale-eligible. This action closes that gap.
 *
 * The trigger `enforce_product_regulatory_classification` requires a Super Admin
 * and a reason of at least 3 characters, and stamps the reviewer id/time itself.
 */
export async function classifyProductAction(
  productId: string,
  classification: 'cosmetics' | 'non_food_fmcg' | 'food_blocked',
  reason: string,
): Promise<ComplianceActionState> {
  await requireSuperAdmin();
  if (!UUID.test(productId)) return { error: 'Invalid product id.' };
  const trimmed = reason.trim();
  if (trimmed.length < 3) {
    return { error: 'Record why this classification applies (at least 3 characters).' };
  }
  if (trimmed.length > 1000) {
    return { error: 'The classification reason must be 1000 characters or fewer.' };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from('products' as never)
    .update({
      regulatory_classification: classification,
      regulatory_classification_reason: trimmed,
    } as never)
    .eq('id', productId);

  if (error) {
    // The database also refuses a classification that contradicts the category.
    return { error: error.message };
  }

  revalidatePath('/admin/products');
  revalidatePath(`/admin/products/${productId}`);
  return {
    success:
      classification === 'food_blocked'
        ? 'Product classified as food-blocked. It cannot be sold in this business scope.'
        : 'Regulatory classification recorded.',
  };
}
