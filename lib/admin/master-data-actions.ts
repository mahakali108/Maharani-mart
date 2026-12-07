'use server';

import { areaSchema } from '@/lib/areas/district';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';
import { deleteMedia, isRenderableMediaRef } from '@/lib/media';
import {
  categoryParentChainHits,
  findBrandNameDuplicate,
  findCategoryNameDuplicate,
} from '@/lib/admin/taxonomy-data';
import { resolveBannerTarget } from '@/lib/retailer/banner-target';
import type { Database } from '@/types/database.types';

/**
 * Revalidate every surface that renders the categories/brands master data.
 *
 * Both taxonomies are read by the admin lists AND by the retailer catalog
 * (web + the mobile API's taxonomy reads), so a create/edit/toggle has to
 * invalidate all of them together. Revalidating only `/admin/catalog*` — which
 * is what these actions used to do — is how an admin could create a category
 * successfully and still not see it in the catalog.
 *
 * The retailer pages are dynamic (they read the session cookie), so this is
 * belt-and-braces there; it matters for any cached/ISR render of the same
 * routes and keeps the two families in one place.
 */
function revalidateTaxonomyConsumers() {
  revalidatePath('/admin/catalog');
  revalidatePath('/admin/catalog/categories');
  revalidatePath('/admin/catalog/brands');
  revalidatePath('/retailer/home');
  revalidatePath('/retailer/catalog');
  revalidatePath('/retailer/categories');
  revalidatePath('/retailer/brands');
}

/**
 * The state every master-data form renders. `error` and `success` are mutually
 * exclusive; a successful write ALWAYS answers with a confirmation naming the
 * row that was saved, so an operator can tell "the button worked" from "the
 * click did nothing" without reloading the page.
 */
export type MasterDataFormState = { error?: string; success?: string } | null;

/**
 * Optional media reference for `brands.logo_url` / `categories.image_url`.
 * Accepts a Supabase Storage public URL or a legacy absolute URL. An empty
 * string clears the column.
 */
const optionalMediaRefSchema = z
  .string()
  .optional()
  .or(z.literal(''))
  .refine((value) => {
    if (!value) return true;
    return isRenderableMediaRef(value);
  }, 'That image could not be attached. Upload it again.');

// ----------------------------------------------------------------------------
// Areas
// ----------------------------------------------------------------------------


type AreaInsert = Database['public']['Tables']['areas']['Insert'];

export async function createAreaAction(
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');

  const parsed = areaSchema.safeParse({
    name: formData.get('name'),
    district: formData.get('district'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());
  const payload: AreaInsert = { name: parsed.data.name, district: parsed.data.district };
  const { error } = await supabase.from('areas').insert(payload as unknown as never);
  if (error) return { error: error.message.includes('duplicate') ? 'An area with this name already exists.' : error.message };

  revalidatePath('/admin/areas');
  revalidatePath('/register-retailer');
  revalidatePath('/admin/retailers', 'layout');
  revalidatePath('/retailer', 'layout');
  return { success: 'Area added. Retailers can now select it in its district.' };
}

export async function toggleAreaActiveAction(areaId: string, isActive: boolean) {
  await requirePermission('master_data.manage');
  const supabase = (await createClient());
  const { error } = await supabase.from('areas').update({ is_active: isActive } as unknown as never).eq('id', areaId);
  if (error) throw new Error(error.message);
  revalidatePath('/admin/areas');
  revalidatePath('/register-retailer');
  revalidatePath('/admin/retailers', 'layout');
  revalidatePath('/retailer', 'layout');
}

export async function updateAreaAction(
  areaId: string,
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');
  if (!z.string().uuid().safeParse(areaId).success) return { error: 'Invalid area.' };

  const parsed = areaSchema.safeParse({
    name: formData.get('name'),
    district: formData.get('district'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());
  const payload: Partial<AreaInsert> = { name: parsed.data.name, district: parsed.data.district };
  const { data: updated, error } = await supabase.from('areas').update(payload as unknown as never).eq('id', areaId).select('id').maybeSingle<{ id: string }>();
  if (error) {
    return { error: error.message.includes('duplicate') ? 'An area with this name already exists.' : error.message };
  }

  if (!updated) return { error: 'Area not found or not permitted.' };
  revalidatePath('/admin/areas');
  revalidatePath('/register-retailer');
  revalidatePath('/admin/retailers', 'layout');
  revalidatePath('/retailer', 'layout');
  redirect('/admin/areas');
}

export async function deleteAreaAction(areaId: string) {
  await requirePermission('master_data.manage');
  const supabase = (await createClient());
  const { error } = await supabase.from('areas').delete().eq('id', areaId);
  if (error) {
    if (error.message.includes('foreign key') || error.message.includes('violates')) {
      throw new Error('This area is in use (by a warehouse, retailer, or route) and cannot be deleted. Deactivate it instead.');
    }
    throw new Error(error.message);
  }
  revalidatePath('/admin/areas');
  revalidatePath('/register-retailer');
  revalidatePath('/admin/retailers', 'layout');
  revalidatePath('/retailer', 'layout');
}

// ----------------------------------------------------------------------------
// Warehouses
// ----------------------------------------------------------------------------

const warehouseSchema = z.object({
  name: z.string().min(2, 'Enter a warehouse name.'),
  areaId: z.string().uuid().optional().or(z.literal('')),
  address: z.string().optional(),
});

type WarehouseInsert = Database['public']['Tables']['warehouses']['Insert'];

export async function createWarehouseAction(
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('inventory.manage');

  const parsed = warehouseSchema.safeParse({
    name: formData.get('name'),
    areaId: formData.get('areaId'),
    address: formData.get('address'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());
  const payload: WarehouseInsert = {
    name: parsed.data.name,
    area_id: parsed.data.areaId || null,
    address: parsed.data.address || null,
  };
  const { error } = await supabase.from('warehouses').insert(payload as unknown as never);
  if (error) return { error: error.message };

  revalidatePath('/admin/warehouses');
  return null;
}

export async function toggleWarehouseActiveAction(warehouseId: string, isActive: boolean) {
  await requirePermission('inventory.manage');
  const supabase = (await createClient());
  const { error } = await supabase
    .from('warehouses')
    .update({ is_active: isActive } as unknown as never)
    .eq('id', warehouseId);
  if (error) throw new Error(error.message);
  revalidatePath('/admin/warehouses');
}

export async function updateWarehouseAction(
  warehouseId: string,
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('inventory.manage');

  const parsed = warehouseSchema.safeParse({
    name: formData.get('name'),
    areaId: formData.get('areaId'),
    address: formData.get('address'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());
  const payload: Partial<WarehouseInsert> = {
    name: parsed.data.name,
    area_id: parsed.data.areaId || null,
    address: parsed.data.address || null,
  };
  const { error } = await supabase.from('warehouses').update(payload as unknown as never).eq('id', warehouseId);
  if (error) return { error: error.message };

  revalidatePath('/admin/warehouses');
  redirect('/admin/warehouses');
}

export async function deleteWarehouseAction(warehouseId: string) {
  await requirePermission('inventory.manage');
  const supabase = (await createClient());
  const { error } = await supabase.from('warehouses').delete().eq('id', warehouseId);
  if (error) {
    if (error.message.includes('foreign key') || error.message.includes('violates')) {
      throw new Error('This warehouse has inventory or orders linked to it and cannot be deleted. Deactivate it instead.');
    }
    throw new Error(error.message);
  }
  revalidatePath('/admin/warehouses');
}

// ----------------------------------------------------------------------------
// Brands
// ----------------------------------------------------------------------------

/**
 * Brand presentation (0113 + PART 2 of the storefront brief).
 *
 * Every field is optional: the existing "add a brand" form still posts only a
 * name, and a brand created that way renders exactly as it did before. Adding a
 * cover, description, feature flag or display order is what turns it into a
 * premium showcase entry.
 */
const brandSchema = z.object({
  name: z.string().trim().min(2, 'Enter a brand name.').max(80, 'Keep the name under 80 characters.'),
  logoUrl: optionalMediaRefSchema,
  coverUrl: optionalMediaRefSchema,
  description: z.string().trim().max(1200, 'Keep the description under 1200 characters.').optional(),
  isFeatured: z.string().optional(),
  displayOrder: z.coerce.number().int().min(0).max(9999).optional(),
  promoHeadline: z.string().trim().max(90, 'Keep the headline under 90 characters.').optional(),
  promoBody: z.string().trim().max(280, 'Keep the promotional copy under 280 characters.').optional(),
  promoCtaLabel: z.string().trim().max(40, 'Keep the button label under 40 characters.').optional(),
  promoLinkUrl: z.string().trim().max(500).optional(),
});

/** Presentation columns only — read from a form that offers them. */
function brandPresentation(formData: FormData) {
  const coverUrl = optionalField(formData, 'coverUrl');
  return {
    coverUrl,
    description: optionalField(formData, 'description') || null,
    is_featured: formData.get('isFeatured') === 'on',
    display_order: Number(formData.get('displayOrder') ?? 0) || 0,
    promo_headline: optionalField(formData, 'promoHeadline') || null,
    promo_body: optionalField(formData, 'promoBody') || null,
    promo_cta_label: optionalField(formData, 'promoCtaLabel') || null,
    // A promotional CTA must point somewhere the shop can open, or it is not
    // rendered at all; the same resolver the banner studio uses decides.
    promo_link_url: (() => {
      const raw = optionalField(formData, 'promoLinkUrl');
      if (!raw) return null;
      return resolveBannerTarget(raw)?.href ?? null;
    })(),
    updated_at: new Date().toISOString(),
  };
}

type BrandInsert = Database['public']['Tables']['brands']['Insert'];

export async function createBrandAction(
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');

  const parsed = brandSchema.safeParse({
    name: optionalField(formData, 'name'),
    logoUrl: optionalField(formData, 'logoUrl'),
    coverUrl: optionalField(formData, 'coverUrl'),
    description: optionalField(formData, 'description'),
    displayOrder: optionalField(formData, 'displayOrder'),
    promoHeadline: optionalField(formData, 'promoHeadline'),
    promoBody: optionalField(formData, 'promoBody'),
    promoCtaLabel: optionalField(formData, 'promoCtaLabel'),
    promoLinkUrl: optionalField(formData, 'promoLinkUrl'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());

  // Case-insensitive duplicate pre-check. `brands.name` has only a
  // case-sensitive unique constraint (0001), so "Tata" and "tata" would
  // otherwise coexist. The constraint remains the backstop for races.
  const duplicate = await findBrandNameDuplicate(supabase, parsed.data.name);
  if (duplicate) {
    return { error: `A brand with this name already exists (“${duplicate.name}”).` };
  }

  const presentation = brandPresentation(formData);
  const payload = {
    name: parsed.data.name,
    logo_url: parsed.data.logoUrl || null,
    cover_url: presentation.coverUrl || null,
    description: presentation.description,
    is_featured: presentation.is_featured,
    display_order: presentation.display_order,
    promo_headline: presentation.promo_headline,
    promo_body: presentation.promo_body,
    promo_cta_label: presentation.promo_cta_label,
    promo_link_url: presentation.promo_link_url,
    updated_at: presentation.updated_at,
  } as unknown as BrandInsert;
  const { error } = await supabase.from('brands').insert(payload as unknown as never);
  if (error) {
    return {
      error: error.message.includes('duplicate')
        ? 'A brand with this name already exists.'
        : `The brand could not be saved: ${error.message}`,
    };
  }

  // The retailer surfaces read the same `brands` rows, so they are revalidated
  // with the admin list: a brand created here is visible in the catalog on the
  // very next request, with no cache to go stale behind.
  revalidateTaxonomyConsumers();
  return { success: `“${parsed.data.name}” was added to the brand list.` };
}

export async function toggleBrandActiveAction(brandId: string, isActive: boolean) {
  await requirePermission('master_data.manage');
  const supabase = (await createClient());
  const { error } = await supabase.from('brands').update({ is_active: isActive } as unknown as never).eq('id', brandId);
  if (error) throw new Error(error.message);
  revalidateTaxonomyConsumers();
}

export async function updateBrandAction(
  brandId: string,
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');

  const parsed = brandSchema.safeParse({
    name: optionalField(formData, 'name'),
    logoUrl: optionalField(formData, 'logoUrl'),
    coverUrl: optionalField(formData, 'coverUrl'),
    description: optionalField(formData, 'description'),
    displayOrder: optionalField(formData, 'displayOrder'),
    promoHeadline: optionalField(formData, 'promoHeadline'),
    promoBody: optionalField(formData, 'promoBody'),
    promoCtaLabel: optionalField(formData, 'promoCtaLabel'),
    promoLinkUrl: optionalField(formData, 'promoLinkUrl'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());

  // Same duplicate rule as create, ignoring the brand's own current name.
  const duplicate = await findBrandNameDuplicate(supabase, parsed.data.name, brandId);
  if (duplicate) {
    return { error: `A brand with this name already exists (“${duplicate.name}”).` };
  }

  // If the logo was replaced, remember the previous reference so the old
  // file can be cleaned up after the row update succeeds.
  const { data: existing } = await supabase
    .from('brands')
    .select('logo_url')
    .eq('id', brandId)
    .maybeSingle<{ logo_url: string | null }>();

  const presentation = brandPresentation(formData);
  const payload = {
    name: parsed.data.name,
    logo_url: parsed.data.logoUrl || null,
    cover_url: presentation.coverUrl || null,
    description: presentation.description,
    is_featured: presentation.is_featured,
    display_order: presentation.display_order,
    promo_headline: presentation.promo_headline,
    promo_body: presentation.promo_body,
    promo_cta_label: presentation.promo_cta_label,
    promo_link_url: presentation.promo_link_url,
    updated_at: presentation.updated_at,
  } as unknown as Partial<BrandInsert>;
  const { error } = await supabase.from('brands').update(payload as unknown as never).eq('id', brandId);
  if (error) {
    return { error: error.message.includes('duplicate') ? 'A brand with this name already exists.' : error.message };
  }

  if (existing?.logo_url && existing.logo_url !== payload.logo_url) {
    await deleteMedia(existing.logo_url);
  }

  revalidateTaxonomyConsumers();
  redirect('/admin/catalog/brands');
}

export async function deleteBrandAction(brandId: string) {
  await requirePermission('master_data.manage');
  const supabase = (await createClient());

  const { data, error } = await supabase
    .from('brands')
    .delete()
    .eq('id', brandId)
    .select('logo_url')
    .maybeSingle<{ logo_url: string | null }>();
  if (error) {
    if (error.message.includes('foreign key') || error.message.includes('violates')) {
      throw new Error('This brand is assigned to one or more products and cannot be deleted. Deactivate it instead.');
    }
    throw new Error(error.message);
  }

  if (data?.logo_url) await deleteMedia(data.logo_url);

  revalidateTaxonomyConsumers();
}

// ----------------------------------------------------------------------------
// Categories
// ----------------------------------------------------------------------------

const categorySchema = z.object({
  name: z.string().trim().min(2, 'Enter a category name.'),
  // Both optional fields are also coerced from a MISSING form field to '': a
  // disabled/absent `<select>` or `<input type=hidden>` submits nothing, and
  // `null` used to fail the schema with the useless message "Invalid input."
  // (the create then wrote nothing even though the name was perfectly valid).
  parentId: z.string().uuid().optional().or(z.literal('')),
  imageUrl: optionalMediaRefSchema,
});

/** A missing optional form field is the empty string, never `null`. */
function optionalField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

type CategoryInsert = Database['public']['Tables']['categories']['Insert'];

/** Postgres unique/FK violation text → an operator-readable message. */
function categoryWriteError(error: { message: string }): string {
  if (error.message.includes('duplicate')) {
    return 'This category already exists under the selected parent.';
  }
  if (error.message.includes('foreign key') || error.message.includes('violates')) {
    return 'The selected parent category no longer exists.';
  }
  return error.message;
}

export async function createCategoryAction(
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');

  const parsed = categorySchema.safeParse({
    name: optionalField(formData, 'name'),
    parentId: optionalField(formData, 'parentId'),
    imageUrl: optionalField(formData, 'imageUrl'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }

  const supabase = (await createClient());
  const parentId = parsed.data.parentId || null;

  // Pre-check mirrors categories_name_parent_ci_uq (0027): same parent,
  // case-insensitive name. The index remains the backstop for races.
  const duplicate = await findCategoryNameDuplicate(supabase, parsed.data.name, parentId);
  if (duplicate) {
    return { error: `This category already exists under the selected parent (“${duplicate.name}”).` };
  }

  const payload: CategoryInsert = {
    name: parsed.data.name,
    parent_id: parentId,
    image_url: parsed.data.imageUrl || null,
  };
  const { error } = await supabase.from('categories').insert(payload as unknown as never);
  if (error) return { error: categoryWriteError(error) };

  revalidateTaxonomyConsumers();
  return {
    success: `“${parsed.data.name}” was added${parentId ? ' under the selected parent category' : ' as a top-level category'}.`,
  };
}

export async function toggleCategoryActiveAction(categoryId: string, isActive: boolean) {
  await requirePermission('master_data.manage');
  const supabase = (await createClient());
  const { error } = await supabase
    .from('categories')
    .update({ is_active: isActive } as unknown as never)
    .eq('id', categoryId);
  if (error) throw new Error(error.message);
  revalidateTaxonomyConsumers();
}

export async function updateCategoryAction(
  categoryId: string,
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');

  const parsed = categorySchema.safeParse({
    name: optionalField(formData, 'name'),
    parentId: optionalField(formData, 'parentId'),
    imageUrl: optionalField(formData, 'imageUrl'),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Invalid input.' };
  }
  if (parsed.data.parentId === categoryId) {
    return { error: 'A category cannot be its own parent.' };
  }

  const supabase = (await createClient());
  const parentId = parsed.data.parentId || null;

  // Same duplicate rule as create, ignoring the category's own current name.
  const duplicate = await findCategoryNameDuplicate(supabase, parsed.data.name, parentId, categoryId);
  if (duplicate) {
    return { error: `This category already exists under the selected parent (“${duplicate.name}”).` };
  }

  // A parent must not be the category itself or any of its descendants,
  // otherwise A → B → A silently disappears from the retailer directory
  // (which renders top-level categories and their children).
  if (parentId && (await categoryParentChainHits(supabase, categoryId, parentId))) {
    return { error: 'That parent would create a circular category chain. Pick a top-level category instead.' };
  }

  const { data: existing } = await supabase
    .from('categories')
    .select('image_url')
    .eq('id', categoryId)
    .maybeSingle<{ image_url: string | null }>();

  const payload: Partial<CategoryInsert> = {
    name: parsed.data.name,
    parent_id: parentId,
    image_url: parsed.data.imageUrl || null,
  };
  const { error } = await supabase.from('categories').update(payload as unknown as never).eq('id', categoryId);
  if (error) {
    return { error: categoryWriteError(error) };
  }

  if (existing?.image_url && existing.image_url !== payload.image_url) {
    await deleteMedia(existing.image_url);
  }

  revalidateTaxonomyConsumers();
  redirect('/admin/catalog/categories');
}

/**
 * Super Admin classification of a catalogue category (migration 0086).
 *
 * WHY THIS EXISTS
 *   0086 made `categories.compliance_scope` the authority for whether a
 *   category may contain saleable products, and its trigger allows ONLY a
 *   Super Admin to set it to `cosmetics` or `fmcg` with a reason. The repository
 *   shipped no UI for that write, so in practice every category stayed
 *   `unapproved` and every product creation failed with “the selected category
 *   could not be verified for compliance”. The gate was correct; the
 *   configuration path was missing.
 *
 * SAFETY
 *   * Still requires `master_data.manage`; 0086 additionally requires a real
 *     `super_admin` profile, so a non-Super-Admin call is refused by the
 *     database even if this check were bypassed.
 *   * `food_blocked` is a permitted decision (food is out of scope) but it can
 *     never hold products; `unapproved` reverts a classification deliberately.
 *   * A reason of at least 3 characters is required for cosmetics/fmcg, which
 *     the trigger also enforces — the duplicate check is for a readable error.
 *   * It never writes a GST rate, HSN code or approval reference, and it does
 *     not touch product reviews.
 */
export async function setCategoryComplianceScopeAction(
  categoryId: string,
  _prevState: MasterDataFormState,
  formData: FormData
): Promise<MasterDataFormState> {
  await requirePermission('master_data.manage');
  if (!z.string().uuid().safeParse(categoryId).success) {
    return { error: 'Invalid category.' };
  }

  const scope = optionalField(formData, 'complianceScope').trim();
  const reason = optionalField(formData, 'complianceScopeReason').trim();
  const allowed = ['cosmetics', 'fmcg', 'food_blocked', 'unapproved'] as const;
  if (!allowed.includes(scope as (typeof allowed)[number])) {
    return { error: 'Choose a compliance scope: Cosmetics, FMCG (non-food), Food (not sold), or Not classified.' };
  }
  if (scope === 'cosmetics' || scope === 'fmcg') {
    if (reason.length < 3) {
      return {
        error: `Record a reason for classifying this category as ${scope === 'cosmetics' ? 'Cosmetics' : 'FMCG'} (categories.compliance_scope_reason is required).`,
      };
    }
    if (reason.length > 1000) {
      return { error: 'The classification reason must be 1000 characters or fewer.' };
    }
  }

  const supabase = (await createClient());
  const payload: Record<string, unknown> = {
    compliance_scope: scope,
    compliance_scope_reason: scope === 'unapproved' ? null : reason || null,
  };
  const { error } = await supabase
    .from('categories')
    .update(payload as unknown as never)
    .eq('id', categoryId);
  if (error) {
    // The 0086 trigger raises a meaningful message for a non-Super-Admin
    // caller, a missing reason, or a food word inside a cosmetics/FMCG name.
    return { error: `The classification was not saved: ${error.message}` };
  }

  revalidateTaxonomyConsumers();
  revalidatePath('/admin/products/new');
  return {
    success:
      scope === 'cosmetics' || scope === 'fmcg'
        ? `Category classified as ${scope === 'cosmetics' ? 'Cosmetics' : 'FMCG'}. Products can now be created in it, and each product still needs its own approved compliance review before publishing.`
        : scope === 'food_blocked'
          ? 'Category marked as food. It will not accept saleable products on this platform.'
          : 'Category returned to “not classified”. Products in it cannot be published until it is classified.',
  };
}

export async function deleteCategoryAction(categoryId: string) {
  await requirePermission('master_data.manage');
  const supabase = (await createClient());

  const { data, error } = await supabase
    .from('categories')
    .delete()
    .eq('id', categoryId)
    .select('image_url')
    .maybeSingle<{ image_url: string | null }>();
  if (error) {
    if (error.message.includes('foreign key') || error.message.includes('violates')) {
      throw new Error('This category has products or subcategories linked to it and cannot be deleted. Deactivate it instead.');
    }
    throw new Error(error.message);
  }

  if (data?.image_url) await deleteMedia(data.image_url);

  revalidateTaxonomyConsumers();
}
