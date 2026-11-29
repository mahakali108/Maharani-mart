'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/admin/guard';
import { deleteMedia, isRenderableMediaRef } from '@/lib/media';
import { bannerScheduleInstants } from '@/lib/retailer/banner-target';
import {
  bannerStudioSchema,
  checklistPasses,
  checkBannerDestination,
  duplicateBannerFields,
  publishChecklist,
  readLayout,
  readRecurring,
  restoreStatus,
} from '@/lib/admin/banner-studio';
import { isBannerPlacement } from '@/lib/storefront/banner-placements';
import type { Database } from '@/types/database.types';

export type BannerFormState = {
  error?: string;
  /** Form field that caused the error, for inline highlighting. */
  field?: string;
  /** Non-fatal notes from the design parser (a value was replaced by its default). */
  layoutWarnings?: string[];
} | null;

type BannerInsert = Database['public']['Tables']['banners']['Insert'];
type BannerUpdate = Database['public']['Tables']['banners']['Update'];

/**
 * Every banner mutation from the Super Admin studio.
 *
 * THE INVARIANTS THIS FILE KEEPS
 *   - every action re-checks `banners.manage` (admin + super_admin) before it
 *     touches a row. RLS is the real wall; this is the readable error message.
 *   - a "publish" is a validated transition, not an update: the checklist must
 *     pass, so an image-less or link-broken banner cannot go live (req. 104–106).
 *   - a delete also removes the underlying artwork, but only objects this module
 *     can confidently identify (`deleteMedia`).
 *   - an archive is reversible; a delete is confirmed by the caller.
 *   - nothing writes analytics. Figures come only from `banner_events`.
 */

const LIST_PATH = '/admin/banners';
const STOREFRONT_PATHS = ['/retailer/home', '/retailer/catalog', '/retailer/brands', '/retailer/beauty-zone'];

function revalidateBanners(bannerId?: string) {
  revalidatePath(LIST_PATH);
  if (bannerId) revalidatePath(`${LIST_PATH}/${bannerId}`);
  for (const path of STOREFRONT_PATHS) revalidatePath(path);
}

/** Split a comma-separated placement field into canonical keys. */
function placementValue(raw: string): string {
  const keys = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => isBannerPlacement(entry));
  return keys.length ? [...new Set(keys)].join(',') : 'homepage_hero';
}

function deviceValue(raw: string): string[] {
  const values = raw.split(',');
  const cleaned = values.map((value) => value.trim()).filter(Boolean);
  return cleaned.length ? cleaned : ['mobile', 'tablet', 'desktop'];
}

interface ParsedForm {
  ok: true;
  data: ReturnType<typeof bannerStudioSchema.parse>;
  layoutWarnings: string[];
}
interface ParsedFailure {
  ok: false;
  error: string;
  field?: string;
}

function parseBannerForm(formData: FormData): ParsedForm | ParsedFailure {
  const parsed = bannerStudioSchema.safeParse({
    title: formData.get('title') ?? '',
    subtitle: formData.get('subtitle') ?? undefined,
    description: formData.get('description') ?? undefined,
    badgeText: formData.get('badgeText') ?? undefined,
    altText: formData.get('altText') ?? undefined,
    campaignName: formData.get('campaignName') ?? undefined,
    status: formData.get('status') ?? 'draft',
    imageUrl: formData.get('imageUrl') ?? '',
    imageUrlMobile: formData.get('imageUrlMobile') || undefined,
    imageUrlAndroid: formData.get('imageUrlAndroid') || undefined,
    imageUrlPwa: formData.get('imageUrlPwa') || undefined,
    linkUrl: formData.get('linkUrl') || undefined,
    ctaLabel: formData.get('ctaLabel') || undefined,
    placement: formData.get('placement') ?? 'homepage_hero',
    secondaryPosition: formData.get('secondaryPosition') || undefined,
    sortOrder: formData.get('sortOrder') ?? 0,
    areaId: formData.get('areaId') || undefined,
    audience: formData.get('audience') ?? 'all',
    devices: (formData.getAll('devices') as string[]).join(','),
    categoryIds: (formData.getAll('categoryIds') as string[]).join(','),
    brandIds: (formData.getAll('brandIds') as string[]).join(','),
    productIds: (formData.getAll('productIds') as string[]).join(','),
    retailerIds: (formData.getAll('retailerIds') as string[]).join(','),
    startsAt: formData.get('startsAt') ?? undefined,
    endsAt: formData.get('endsAt') ?? undefined,
    timezone: formData.get('timezone') || 'Asia/Kolkata',
    showCountdown: formData.get('showCountdown') === 'on',
    variantsEnabled: formData.get('variantsEnabled') === 'on',
    bgColor: formData.get('bgColor') ?? undefined,
    textColor: formData.get('textColor') ?? undefined,
    gradientFrom: formData.get('gradientFrom') ?? undefined,
    gradientTo: formData.get('gradientTo') ?? undefined,
    overlayOpacity: formData.get('overlayOpacity') ?? 0,
    internalNote: formData.get('internalNote') ?? undefined,
    layout: formData.get('layout') ?? undefined,
    recurring: formData.get('recurring') ?? undefined,
  });

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      error: issue?.message ?? 'That banner could not be saved.',
      field: typeof issue?.path[0] === 'string' ? issue.path[0] : undefined,
    };
  }
  const layout = readLayout(parsed.data.layout, parsed.data.placement as never);
  return { ok: true, data: parsed.data, layoutWarnings: layout.warnings };
}

/**
 * The row written to `banners`.
 *
 * Exported so a test can assert that EVERY field the form collects actually
 * reaches the payload. That is not busywork: `image_url_android` and
 * `image_url_pwa` were missing from this object for a whole commit, so the
 * pickers rendered, the schema validated, and the upload was silently discarded
 * on save. A type cannot catch a missing key in a hand-built object.
 */
export function buildPayload(
  data: ParsedForm['data'],
  options: { userId: string; status: 'draft' | 'scheduled' | 'published' }
): Record<string, unknown> {
  const schedule = bannerScheduleInstants(data.startsAt, data.endsAt);
  const layout = readLayout(data.layout, data.placement as never).layout;
  return {
    title: data.title,
    subtitle: data.subtitle || null,
    description: data.description || null,
    badge_text: data.badgeText || null,
    alt_text: data.altText || data.title,
    campaign_name: data.campaignName || null,
    image_url: data.imageUrl,
    image_url_mobile: data.imageUrlMobile || null,
    // Per-surface renditions (0115). Nullable REFERENCES to a file already in the
    // `banners` bucket — not a second copy. Omitting these from the payload was a
    // real bug: the pickers rendered, the schema accepted the value, and the row
    // never changed, so an operator could "save" Android artwork that was
    // silently discarded.
    image_url_android: data.imageUrlAndroid || null,
    image_url_pwa: data.imageUrlPwa || null,
    cta_label: data.ctaLabel || null,
    link_url: checkBannerDestination(data.linkUrl).href,
    area_id: data.areaId || null,
    sort_order: data.sortOrder,
    secondary_position: data.secondaryPosition ?? null,
    placement: placementValue(data.placement),
    target_devices: deviceValue(data.devices.join(',')),
    target_audience: data.audience,
    target_category_ids: data.categoryIds,
    target_brand_ids: data.brandIds,
    target_product_ids: data.productIds,
    // Per-retailer scope (0115). An empty array means every retailer.
    target_retailer_ids: data.retailerIds,
    starts_at: schedule.startsAt,
    ends_at: schedule.endsAt,
    timezone: data.timezone,
    show_countdown: !!data.showCountdown,
    variants_enabled: data.variantsEnabled !== false,
    bg_color: data.bgColor || null,
    text_color: data.textColor || null,
    gradient_from: data.gradientFrom || null,
    gradient_to: data.gradientTo || null,
    overlay_opacity: data.overlayOpacity,
    layout,
    recurring: readRecurring(data.recurring) ?? {},
    status: options.status,
    updated_by: options.userId,
    updated_at: new Date().toISOString(),
  };
}

/** Upsert the internal note in its own admin-only table. */
async function saveInternalNote(bannerId: string, note: string | undefined, userId: string): Promise<void> {
  const supabase = await createClient();
  const trimmed = (note ?? '').trim();
  if (!trimmed) {
    await supabase.from('banner_admin_notes').delete().eq('banner_id', bannerId);
    return;
  }
  await supabase
    .from('banner_admin_notes')
    .upsert(
      { banner_id: bannerId, note: trimmed, updated_by: userId, updated_at: new Date().toISOString() } as never,
      { onConflict: 'banner_id' }
    );
}

/* -------------------------------------------------------------------------- */
/* Completion state helpers (the review screen)                                */
/* -------------------------------------------------------------------------- */

interface CompletionRow {
  id: string;
  title: string;
  image_url: string;
  image_url_mobile: string | null;
  link_url: string | null;
  starts_at: string | null;
  ends_at: string | null;
  placement: string | null;
  status: string;
  is_active: boolean;
  status_before_archive: string | null;
}

/* -------------------------------------------------------------------------- */
/* Create / update                                                             */
/* -------------------------------------------------------------------------- */

export async function createBannerAction(_prev: BannerFormState, formData: FormData): Promise<BannerFormState> {
  const user = await requirePermission('banners.manage');
  const parsed = parseBannerForm(formData);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };

  // A brand-new banner can never be created directly as archived; the archive
  // transition only exists for a row that already has history to preserve.
  const requested = parsed.data.status as 'draft' | 'scheduled' | 'published' | 'archived';
  const status: 'draft' | 'scheduled' | 'published' = requested === 'archived' ? 'draft' : requested;

  if (status !== 'draft') {
    const checklist = publishChecklist({
      title: parsed.data.title,
      imageUrl: parsed.data.imageUrl,
      imageUrlMobile: parsed.data.imageUrlMobile,
      linkUrl: parsed.data.linkUrl,
      startsAt: parsed.data.startsAt,
      endsAt: parsed.data.endsAt,
      placement: parsed.data.placement,
      status,
    });
    if (!checklistPasses(checklist)) {
      const failed = checklist.find((item) => !item.ok);
      return {
        error: failed ? `${failed.label}: ${failed.detail}` : 'This banner is not ready to publish.',
        field: failed?.key,
        layoutWarnings: parsed.layoutWarnings,
      };
    }
  }

  const supabase = await createClient();
  const payload = buildPayload(parsed.data, { userId: user.id, status });
  const insert: BannerInsert = { ...payload, created_by: user.id } as unknown as BannerInsert;

  const { data, error } = await supabase
    .from('banners')
    .insert(insert as never)
    .select('id')
    .single<{ id: string }>();
  if (error) return { error: error.message };

  if (data?.id) await saveInternalNote(data.id, parsed.data.internalNote, user.id);
  revalidateBanners(data?.id);
  redirect(LIST_PATH);
}

export async function updateBannerAction(
  bannerId: string,
  _prev: BannerFormState,
  formData: FormData
): Promise<BannerFormState> {
  const user = await requirePermission('banners.manage');
  const parsed = parseBannerForm(formData);
  if (!parsed.ok) return { error: parsed.error, field: parsed.field };

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from('banners')
    .select('id, status, status_before_archive')
    .eq('id', bannerId)
    .maybeSingle<{ id: string; status: string; status_before_archive: string | null }>();
  if (!existing) return { error: 'That banner no longer exists.' };

  const requested = parsed.data.status as 'draft' | 'scheduled' | 'published' | 'archived';
  const status = requested;

  if (status === 'published' || status === 'scheduled') {
    const checklist = publishChecklist({
      title: parsed.data.title,
      imageUrl: parsed.data.imageUrl,
      imageUrlMobile: parsed.data.imageUrlMobile,
      linkUrl: parsed.data.linkUrl,
      startsAt: parsed.data.startsAt,
      endsAt: parsed.data.endsAt,
      placement: parsed.data.placement,
      status,
    });
    if (!checklistPasses(checklist)) {
      const failed = checklist.find((item) => !item.ok);
      return {
        error: failed ? `${failed.label}: ${failed.detail}` : 'This banner is not ready to publish.',
        field: failed?.key,
        layoutWarnings: parsed.layoutWarnings,
      };
    }
  }

  const payload = buildPayload(parsed.data, {
    userId: user.id,
    status: status === 'archived' ? 'draft' : status,
  }) as Record<string, unknown>;

  if (status === 'archived') {
    // Remember what to restore. Archiving a published banner and un-archiving it
    // must not silently demote it to a draft.
    payload.status = 'archived';
    payload.status_before_archive = existing.status === 'archived' ? existing.status_before_archive : existing.status;
  } else {
    payload.status = status;
    payload.status_before_archive = null;
  }

  const { error } = await supabase.from('banners').update(payload as unknown as BannerUpdate as never).eq('id', bannerId);
  if (error) return { error: error.message };

  await saveInternalNote(bannerId, parsed.data.internalNote, user.id);
  revalidateBanners(bannerId);
  redirect(LIST_PATH);
}

/* -------------------------------------------------------------------------- */
/* Lifecycle transitions                                                       */
/* -------------------------------------------------------------------------- */

async function loadBannerForTransition(bannerId: string): Promise<CompletionRow> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('banners')
    .select('id, title, image_url, image_url_mobile, link_url, starts_at, ends_at, placement, status, is_active, status_before_archive')
    .eq('id', bannerId)
    .maybeSingle<CompletionRow>();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('That banner no longer exists.');
  return data;
}

/**
 * Publish (requirement 6). Validated, never a blind update: the same checklist
 * the form shows is re-run against the STORED row, because a banner may have
 * been edited since it was previewed.
 */
export async function publishBannerAction(bannerId: string): Promise<void> {
  const user = await requirePermission('banners.manage');
  const banner = await loadBannerForTransition(bannerId);
  const checklist = publishChecklist({
    title: banner.title,
    imageUrl: banner.image_url,
    imageUrlMobile: banner.image_url_mobile,
    linkUrl: banner.link_url,
    startsAt: banner.starts_at,
    endsAt: banner.ends_at,
    placement: banner.placement ?? 'homepage_hero',
    status: 'published',
  });
  if (!checklistPasses(checklist)) {
    const failed = checklist.find((item) => !item.ok);
    throw new Error(failed ? `Cannot publish — ${failed.label}: ${failed.detail}` : 'This banner is not ready to publish.');
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from('banners')
    .update({ status: 'published', is_active: true, updated_by: user.id, updated_at: new Date().toISOString() } as never)
    .eq('id', bannerId);
  if (error) throw new Error(error.message);
  revalidateBanners(bannerId);
}

/**
 * Backwards-compatible single entry point for a status flip.
 *
 * Kept because the row actions and the edit page both offer "publish / move to
 * draft" as one control; it delegates so the checklist is never bypassed.
 */
export async function setBannerStatusAction(bannerId: string, status: 'draft' | 'published'): Promise<void> {
  if (status === 'published') return publishBannerAction(bannerId);
  return unpublishBannerAction(bannerId);
}

/** Unpublish (requirement 7): back to a draft, immediately invisible. */
export async function unpublishBannerAction(bannerId: string): Promise<void> {
  const user = await requirePermission('banners.manage');
  const supabase = await createClient();
  const { error } = await supabase
    .from('banners')
    .update({ status: 'draft', updated_by: user.id, updated_at: new Date().toISOString() } as never)
    .eq('id', bannerId);
  if (error) throw new Error(error.message);
  revalidateBanners(bannerId);
}

/** Archive (requirement 8). Reversible. */
export async function archiveBannerAction(bannerId: string): Promise<void> {
  const user = await requirePermission('banners.manage');
  const banner = await loadBannerForTransition(bannerId);
  const supabase = await createClient();
  const { error } = await supabase
    .from('banners')
    .update({
      status: 'archived',
      status_before_archive: banner.status === 'archived' ? banner.status_before_archive : banner.status,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    } as never)
    .eq('id', bannerId);
  if (error) throw new Error(error.message);
  revalidateBanners(bannerId);
}

/** Restore from the archive (requirement 9), to the status it left. */
export async function restoreBannerAction(bannerId: string): Promise<void> {
  const user = await requirePermission('banners.manage');
  const banner = await loadBannerForTransition(bannerId);
  const supabase = await createClient();
  const { error } = await supabase
    .from('banners')
    .update({
      status: restoreStatus(banner.status_before_archive),
      status_before_archive: null,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    } as never)
    .eq('id', bannerId);
  if (error) throw new Error(error.message);
  revalidateBanners(bannerId);
}

/** Pause / resume a campaign (requirements 55–56, 60). */
export async function toggleBannerActiveAction(bannerId: string, isActive: boolean): Promise<void> {
  const user = await requirePermission('banners.manage');
  const supabase = await createClient();
  const { error } = await supabase
    .from('banners')
    .update({ is_active: isActive, updated_by: user.id, updated_at: new Date().toISOString() } as never)
    .eq('id', bannerId);
  if (error) throw new Error(error.message);
  revalidateBanners(bannerId);
}

/** Duplicate as a DRAFT (requirement 4) — never a live clone. */
export async function duplicateBannerAction(bannerId: string): Promise<void> {
  const user = await requirePermission('banners.manage');
  const supabase = await createClient();
  const { data: row, error } = await supabase.from('banners').select('*').eq('id', bannerId).maybeSingle<Record<string, unknown>>();
  if (error) throw new Error(error.message);
  if (!row) throw new Error('That banner no longer exists.');

  const fields = duplicateBannerFields(row as never);
  const { data: created, error: insertError } = await supabase
    .from('banners')
    .insert({ ...fields, created_by: user.id, updated_by: user.id } as never)
    .select('id')
    .single<{ id: string }>();
  if (insertError) throw new Error(insertError.message);

  // The internal note is copied too: it explains the campaign the copy belongs to.
  const { data: note } = await supabase
    .from('banner_admin_notes')
    .select('note')
    .eq('banner_id', bannerId)
    .maybeSingle<{ note: string }>();
  if (note?.note && created?.id) await saveInternalNote(created.id, note.note, user.id);

  revalidateBanners(created?.id);
  if (created?.id) redirect(`${LIST_PATH}/${created.id}`);
}

/** Move a banner up or down in its placement (requirements 59, 34). */
export async function reorderBannerAction(bannerId: string, direction: 'up' | 'down'): Promise<void> {
  const user = await requirePermission('banners.manage');
  const supabase = await createClient();
  const { data: current } = await supabase
    .from('banners')
    .select('id, placement')
    .eq('id', bannerId)
    .maybeSingle<{ id: string; placement: string | null }>();
  if (!current) return;

  const placement = current.placement ?? 'homepage_hero';
  const { data } = await supabase
    .from('banners')
    .select('id, sort_order')
    .eq('placement', placement)
    .neq('status', 'archived')
    .order('sort_order')
    .order('id');
  const rows = (data ?? []) as unknown as { id: string; sort_order: number }[];
  const index = rows.findIndex((row) => row.id === bannerId);
  if (index === -1) return;
  const swapIndex = direction === 'up' ? index - 1 : index + 1;
  if (swapIndex < 0 || swapIndex >= rows.length) return;

  const reordered = [...rows];
  const a = reordered[index]!;
  const b = reordered[swapIndex]!;
  reordered[index] = b;
  reordered[swapIndex] = a;

  await Promise.all(
    reordered.map((row, position) =>
      supabase
        .from('banners')
        .update({ sort_order: position * 10, updated_by: user.id, updated_at: new Date().toISOString() } as never)
        .eq('id', row.id)
    )
  );
  revalidateBanners(bannerId);
}

/**
 * Delete (requirement 3). Permanently removes the row and its artwork.
 *
 * Soft recovery exists through Archive; this is the deliberate hard delete the
 * confirmation dialog warns about.
 */
export async function deleteBannerAction(bannerId: string): Promise<void> {
  await requirePermission('banners.manage');
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('banners')
    .delete()
    .eq('id', bannerId)
    .select('image_url, image_url_mobile')
    .single<{ image_url: string; image_url_mobile: string | null }>();
  if (error) throw new Error(error.message);

  if (data) {
    const refs = new Set([data.image_url, data.image_url_mobile].filter((ref): ref is string => !!ref && isRenderableMediaRef(ref)));
    await Promise.all([...refs].map((ref) => deleteMedia(ref)));
  }
  revalidateBanners();
}

async function bannerTitleFor(bannerId: string): Promise<string> {
  const supabase = await createClient();
  const { data } = await supabase.from('banners').select('title').eq('id', bannerId).maybeSingle<{ title: string }>();
  return data?.title ?? bannerId.slice(0, 8);
}

/** Bulk pause/resume/archive/publish, with per-row results (no silent skipping). */
export async function bulkBannerAction(
  bannerIds: string[],
  action: 'publish' | 'unpublish' | 'pause' | 'resume' | 'archive' | 'restore'
): Promise<{ succeeded: number; failed: { id: string; title: string; message: string }[] }> {
  await requirePermission('banners.manage');
  const failed: { id: string; title: string; message: string }[] = [];
  let succeeded = 0;
  for (const bannerId of bannerIds.slice(0, 50)) {
    try {
      if (action === 'publish') await publishBannerAction(bannerId);
      else if (action === 'unpublish') await unpublishBannerAction(bannerId);
      else if (action === 'pause') await toggleBannerActiveAction(bannerId, false);
      else if (action === 'resume') await toggleBannerActiveAction(bannerId, true);
      else if (action === 'archive') await archiveBannerAction(bannerId);
      else await restoreBannerAction(bannerId);
      succeeded += 1;
    } catch (cause) {
      // Message-only failures are useless to an operator looking at 40 selected
      // rows, so the title travels with the reason.
      failed.push({
        id: bannerId,
        title: await bannerTitleFor(bannerId),
        message: cause instanceof Error ? cause.message : 'Failed.',
      });
    }
  }
  return { succeeded, failed };
}
