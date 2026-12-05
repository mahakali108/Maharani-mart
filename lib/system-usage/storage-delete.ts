import 'server-only';

import { createServiceRoleClient } from '@/lib/supabase/server';
import { isSafeObjectPath, parseSupabasePublicUrl } from '@/lib/media/refs';
import { deriveBannerStatus } from '@/lib/storefront/banner-schedule';

/**
 * Known application storage buckets across all migrations:
 *  - 0003: product-images, banners, avatars, brand-logos
 *  - 0006: retailer-documents
 *  - 0016/0021: category-images
 *  - 0045: delivery-proofs, payment-proofs
 *  - 0077: banner-drafts
 *  - 0087: compliance-evidence
 *  - 0114: brand-covers
 *  - 0116: app-releases
 */
export const ALL_KNOWN_STORAGE_BUCKETS = [
  'product-images',
  'banners',
  'banner-drafts',
  'avatars',
  'brand-logos',
  'brand-covers',
  'category-images',
  'retailer-documents',
  'delivery-proofs',
  'payment-proofs',
  'compliance-evidence',
  'app-releases',
] as const;

/**
 * Buckets whose files belong to protected financial, legal, KYC, delivery or
 * release records. Deleting these directly from Storage without the owning
 * workflow would corrupt audit/compliance/release integrity, so direct file
 * deletion from System Usage is refused.
 */
export const PROTECTED_STORAGE_BUCKETS: Record<string, string> = {
  'retailer-documents':
    'KYC and retailer registration documents are protected records and cannot be deleted from System Usage.',
  'delivery-proofs':
    'Order delivery signatures and photo proofs are protected operational evidence and cannot be deleted manually.',
  'payment-proofs':
    'Payment collection proofs are protected financial records and cannot be deleted manually.',
  'compliance-evidence':
    'Regulatory compliance evidence files are protected and cannot be deleted from System Usage.',
};

export type StorageEntityType =
  | 'banner'
  | 'product'
  | 'category'
  | 'brand'
  | 'profile'
  | 'site_page'
  | 'app_release';

export interface StorageDependencyMatch {
  entityType: StorageEntityType;
  entityLabel: string;
  entityId: string;
  entityName: string;
  field: string;
  /** True when the referencing entity is currently active/published/live. */
  isActive: boolean;
  statusLabel: string;
}

export type StorageFileClassification =
  | 'protected'
  | 'active_dependency'
  | 'inactive_dependency'
  | 'orphan_or_draft';

export interface StorageFileInspection {
  bucket: string;
  /** Exact object path inside the bucket (e.g. `banners/_draft/uuid.webp`). */
  path: string;
  /** Basename for compact display (e.g. `uuid.webp`), while `path` is exact. */
  fileName: string;
  exists: boolean;
  sizeBytes: number | null;
  mimeType: string | null;
  updatedAt: string | null;
  classification: StorageFileClassification;
  canDelete: boolean;
  requiresForceConfirmation: boolean;
  blockReason: string | null;
  dependencies: StorageDependencyMatch[];
}

const BUCKET_NAME_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

/**
 * Strict validation of bucket + object path so an empty string, wildcard,
 * folder prefix, traversal segment, or URL can NEVER reach `storage.remove()`.
 */
export function validateExactStorageTarget(
  bucket: unknown,
  path: unknown,
): { ok: true; bucket: string; path: string; fileName: string } | { ok: false; error: string } {
  if (typeof bucket !== 'string' || typeof path !== 'string') {
    return { ok: false, error: 'Invalid storage bucket or file path.' };
  }
  const trimmedBucket = bucket.trim();
  if (trimmedBucket !== bucket || !BUCKET_NAME_RE.test(trimmedBucket)) {
    return { ok: false, error: 'Invalid storage bucket name.' };
  }
  if (!ALL_KNOWN_STORAGE_BUCKETS.includes(trimmedBucket as (typeof ALL_KNOWN_STORAGE_BUCKETS)[number])) {
    return { ok: false, error: `Bucket "${trimmedBucket}" is not an allowlisted application storage bucket.` };
  }
  if (path.length === 0 || path.length > 512 || !isSafeObjectPath(path)) {
    return { ok: false, error: 'Invalid or unsafe file path.' };
  }
  if (path.endsWith('/')) {
    return { ok: false, error: 'Folder paths cannot be deleted; specify an exact file.' };
  }
  if (/[\u0000-\u001f*?[\]]/.test(path)) {
    return { ok: false, error: 'Wildcards and control characters are not allowed in file paths.' };
  }
  const segments = path.split('/');
  if (segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..')) {
    return { ok: false, error: 'Invalid path segment in storage object path.' };
  }
  const fileName = segments[segments.length - 1]!;
  if (fileName === '.emptyFolderPlaceholder') {
    return { ok: false, error: 'Folder placeholder objects cannot be targeted here.' };
  }
  return { ok: true, bucket: trimmedBucket, path, fileName };
}

/**
 * Extract `(bucket, path)` from any Supabase Storage URL variant:
 *  - `/storage/v1/object/public/<bucket>/<path>`
 *  - `/storage/v1/object/sign/<bucket>/<path>`
 *  - `/storage/v1/object/authenticated/<bucket>/<path>`
 *  - `/storage/v1/render/image/public/<bucket>/<path>`
 *  - `/storage/v1/render/image/authenticated/<bucket>/<path>`
 */
function parseAnySupabaseStorageUrl(raw: string): { bucket: string; path: string } | null {
  const pub = parseSupabasePublicUrl(raw);
  if (pub) return pub;
  try {
    const parsed = new URL(raw, 'https://placeholder.supabase.co');
    const match = parsed.pathname.match(
      /^\/storage\/v1\/(?:object\/(?:public|sign|authenticated)|render\/image\/(?:public|authenticated))\/([^/]+)\/(.+)$/,
    );
    if (!match) return null;
    const bucket = decodeURIComponent(match[1] ?? '');
    const path = match[2] ?? '';
    if (!bucket || !path) return null;
    return { bucket, path };
  } catch {
    return null;
  }
}

/**
 * Does a stored DB column value (either a full Supabase URL or a bare
 * object path) point to the exact `(bucket, path)` object?
 *
 * Pure and exported for deterministic unit testing.
 */
export function columnValueMatchesStorageObject(
  columnValue: unknown,
  targetBucket: string,
  targetPath: string,
  options?: { defaultBucketForBarePath?: string },
): boolean {
  if (typeof columnValue !== 'string') return false;
  const trimmed = columnValue.trim();
  if (!trimmed) return false;

  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('/storage/v1/')
  ) {
    const parsed = parseAnySupabaseStorageUrl(trimmed);
    if (!parsed) return false;
    let decodedPath = parsed.path;
    try {
      decodedPath = decodeURIComponent(parsed.path);
    } catch {
      // Keep raw path when percent-decoding fails
    }
    return (
      parsed.bucket === targetBucket &&
      (parsed.path === targetPath || decodedPath === targetPath)
    );
  }

  // Strip query string / fragment from bare or relative paths
  const cleanBare = trimmed.split(/[?#]/)[0] ?? trimmed;

  // Bare object path (e.g. `banners/<id>/<uuid>.webp` in `banner-drafts`)
  if (options?.defaultBucketForBarePath && options.defaultBucketForBarePath === targetBucket) {
    if (cleanBare === targetPath) return true;
  }

  // `<bucket>/<path>` relative references (e.g. `banners/branding/logo.png`)
  if (cleanBare === `${targetBucket}/${targetPath}`) {
    return true;
  }

  return false;
}

type ServiceClient = ReturnType<typeof createServiceRoleClient>;

interface ExactObjectMetadata {
  exists: boolean;
  sizeBytes: number | null;
  mimeType: string | null;
  updatedAt: string | null;
}

function parseFiniteBytes(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) {
    return Number(raw);
  }
  return null;
}

/**
 * Verify that the exact object exists in `bucket` at `path`.
 *
 * Prefers `storage.from(bucket).info(path)` (direct single-object lookup that
 * cannot miss in folders with >100 files) when available, and falls back to
 * listing the parent folder and matching `entry.name === fileName && entry.id !== null`
 * (real object, never a folder prefix).
 */
export async function readExactStorageObject(
  service: ServiceClient,
  bucket: string,
  path: string,
): Promise<{ ok: true; object: ExactObjectMetadata } | { ok: false; error: string }> {
  const bucketApi = service.storage.from(bucket) as ReturnType<ServiceClient['storage']['from']> & {
    info?: (objectPath: string) => Promise<{
      data: Record<string, unknown> | null;
      error: { message: string; status?: number; statusCode?: string } | null;
    }>;
  };

  if (typeof bucketApi.info === 'function') {
    const infoRes = await bucketApi.info(path);
    if (!infoRes.error && infoRes.data) {
      const info = infoRes.data;
      const meta = (info.metadata ?? {}) as Record<string, unknown>;
      return {
        ok: true,
        object: {
          exists: true,
          sizeBytes: parseFiniteBytes(info.size ?? meta.size),
          mimeType:
            typeof info.contentType === 'string'
              ? info.contentType
              : typeof meta.mimetype === 'string'
                ? meta.mimetype
                : null,
          updatedAt:
            typeof info.lastModified === 'string'
              ? info.lastModified
              : typeof info.updatedAt === 'string'
                ? info.updatedAt
                : typeof info.createdAt === 'string'
                  ? info.createdAt
                  : null,
        },
      };
    }
    if (infoRes.error) {
      const status = infoRes.error.status ?? Number(infoRes.error.statusCode ?? NaN);
      const msg = infoRes.error.message.toLowerCase();
      if (status === 400 || status === 404 || msg.includes('not found') || msg.includes('object not found')) {
        return {
          ok: true,
          object: {
            exists: false,
            sizeBytes: null,
            mimeType: null,
            updatedAt: null,
          },
        };
      }
      // If `info()` failed for an unexpected transport/version reason, fall through to `list()`.
    }
  }

  const lastSlash = path.lastIndexOf('/');
  const folder = lastSlash === -1 ? '' : path.slice(0, lastSlash);
  const fileName = lastSlash === -1 ? path : path.slice(lastSlash + 1);

  const { data, error } = await bucketApi.list(folder, {
    limit: 1000,
    search: fileName,
  });

  if (error) {
    return { ok: false, error: `Could not inspect storage bucket "${bucket}": ${error.message}` };
  }

  const exact = (data ?? []).find((entry) => entry.name === fileName && entry.id !== null);
  if (!exact) {
    return {
      ok: true,
      object: {
        exists: false,
        sizeBytes: null,
        mimeType: null,
        updatedAt: null,
      },
    };
  }

  const meta = (exact.metadata ?? {}) as Record<string, unknown>;

  return {
    ok: true,
    object: {
      exists: true,
      sizeBytes: parseFiniteBytes(meta.size),
      mimeType: typeof meta.mimetype === 'string' ? meta.mimetype : null,
      updatedAt: exact.updated_at ?? exact.created_at ?? null,
    },
  };
}

/**
 * Escape `%`, `_` and `\` before building an `ilike` filter for pre-filtering
 * candidate rows in PostgREST. Every returned row is STILL verified in JS with
 * `columnValueMatchesStorageObject()` so false positives from substring matches
 * are impossible.
 */
function escapeIlike(value: string): string {
  return value.replace(/[%_\\]/g, (ch) => `\\${ch}`);
}

/**
 * Scan active & inactive domain entities (banners, products, product variants,
 * categories, brands, profiles, website pages) for references to `(bucket, path)`.
 */
export async function findStorageDependencies(
  service: ServiceClient,
  bucket: string,
  path: string,
): Promise<{ ok: true; dependencies: StorageDependencyMatch[] } | { ok: false; error: string }> {
  const dependencies: StorageDependencyMatch[] = [];
  const escapedPath = escapeIlike(path);
  const urlEncodedPath = escapeIlike(encodeURI(path));
  const patterns = [...new Set([`%${escapedPath}%`, `%${urlEncodedPath}%`])];

  // 1. Banners (`image_url`, `image_url_mobile`, `image_url_android`, `image_url_pwa`, `draft_image_path`, `draft_image_mobile_path`)
  try {
    const bannerColumns = [
      'image_url',
      'image_url_mobile',
      'image_url_android',
      'image_url_pwa',
      'draft_image_path',
      'draft_image_mobile_path',
    ] as const;
    const orClauses = bannerColumns.flatMap((col) => patterns.map((p) => `${col}.ilike.${p}`)).join(',');
    const { data, error } = await service
      .from('banners' as never)
      .select('id, title, is_active, status, starts_at, ends_at, recurring, image_url, image_url_mobile, image_url_android, image_url_pwa, draft_image_path, draft_image_mobile_path')
      .or(orClauses)
      .limit(200);
    if (error) {
      // Fallback if optional columns from newer migrations are absent: query base columns.
      const fallbackOr = ['image_url', 'image_url_mobile']
        .flatMap((col) => patterns.map((p) => `${col}.ilike.${p}`))
        .join(',');
      const fallback = await service
        .from('banners' as never)
        .select('id, title, is_active, status, starts_at, ends_at, image_url, image_url_mobile')
        .or(fallbackOr)
        .limit(200);
      if (fallback.error) {
        return { ok: false, error: `Dependency check failed on banners: ${fallback.error.message}` };
      }
      for (const row of (fallback.data ?? []) as Array<Record<string, unknown>>) {
        appendBannerMatches(row, bucket, path, dependencies);
      }
    } else {
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        appendBannerMatches(row, bucket, path, dependencies);
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: `Dependency check failed on banners: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  // 2. Product gallery (`product_images.image_url` -> `products`)
  try {
    const orClauses = patterns.map((p) => `image_url.ilike.${p}`).join(',');
    const { data, error } = await service
      .from('product_images' as never)
      .select('id, product_id, image_url, products(id, name, is_active)')
      .or(orClauses)
      .limit(200);
    if (error) {
      return { ok: false, error: `Dependency check failed on product images: ${error.message}` };
    }
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      if (columnValueMatchesStorageObject(row.image_url, bucket, path)) {
        const prod = unwrapJoined(row.products);
        const isActive = prod?.is_active !== false;
        dependencies.push({
          entityType: 'product',
          entityLabel: 'Product Gallery',
          entityId: String(prod?.id ?? row.product_id ?? row.id),
          entityName: typeof prod?.name === 'string' && prod.name ? prod.name : `Product ${String(row.product_id ?? '')}`,
          field: 'product_images.image_url',
          isActive,
          statusLabel: isActive ? 'Active product' : 'Inactive product',
        });
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: `Dependency check failed on product images: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  // 3. Product pack primary images (`product_packs.image_url` -> `products`)
  try {
    const orClauses = patterns.map((p) => `image_url.ilike.${p}`).join(',');
    const { data, error } = await service
      .from('product_packs' as never)
      .select('id, pack_name, is_active, image_url, product_id, products(id, name, is_active)')
      .or(orClauses)
      .limit(200);
    if (!error) {
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        if (columnValueMatchesStorageObject(row.image_url, bucket, path)) {
          const prod = unwrapJoined(row.products);
          const packActive = row.is_active !== false && prod?.is_active !== false;
          const prodName = typeof prod?.name === 'string' && prod.name ? prod.name : 'Product';
          const packName = typeof row.pack_name === 'string' && row.pack_name ? ` (${row.pack_name})` : '';
          dependencies.push({
            entityType: 'product',
            entityLabel: 'Product Variant',
            entityId: String(row.id),
            entityName: `${prodName}${packName}`,
            field: 'product_packs.image_url',
            isActive: packActive,
            statusLabel: packActive ? 'Active variant' : 'Inactive variant',
          });
        }
      }
    }
  } catch {
    // Optional column on older schema snapshots; product_images above is primary.
  }

  // 4. Product pack gallery (`product_pack_images.image_url` -> `product_packs`)
  try {
    const orClauses = patterns.map((p) => `image_url.ilike.${p}`).join(',');
    const { data, error } = await service
      .from('product_pack_images' as never)
      .select('id, product_pack_id, image_url, product_packs(id, pack_name, is_active, products(id, name, is_active))')
      .or(orClauses)
      .limit(200);
    if (!error) {
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        if (columnValueMatchesStorageObject(row.image_url, bucket, path)) {
          const pack = unwrapJoined(row.product_packs);
          const prod = unwrapJoined(pack?.products);
          const isActive = pack?.is_active !== false && prod?.is_active !== false;
          const prodName = typeof prod?.name === 'string' && prod.name ? prod.name : 'Product';
          const packName = typeof pack?.pack_name === 'string' && pack.pack_name ? ` (${pack.pack_name})` : '';
          dependencies.push({
            entityType: 'product',
            entityLabel: 'Product Variant Gallery',
            entityId: String(pack?.id ?? row.product_pack_id ?? row.id),
            entityName: `${prodName}${packName}`,
            field: 'product_pack_images.image_url',
            isActive,
            statusLabel: isActive ? 'Active variant' : 'Inactive variant',
          });
        }
      }
    }
  } catch {
    // Optional table if 0028 not applied; safe to ignore when absent.
  }

  // 5. Categories (`categories.image_url`)
  try {
    const orClauses = patterns.map((p) => `image_url.ilike.${p}`).join(',');
    const { data, error } = await service
      .from('categories' as never)
      .select('id, name, is_active, image_url')
      .or(orClauses)
      .limit(200);
    if (error) {
      return { ok: false, error: `Dependency check failed on categories: ${error.message}` };
    }
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      if (columnValueMatchesStorageObject(row.image_url, bucket, path)) {
        const isActive = row.is_active !== false;
        dependencies.push({
          entityType: 'category',
          entityLabel: 'Category',
          entityId: String(row.id),
          entityName: typeof row.name === 'string' && row.name ? row.name : String(row.id),
          field: 'categories.image_url',
          isActive,
          statusLabel: isActive ? 'Active category' : 'Inactive category',
        });
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: `Dependency check failed on categories: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  // 6. Brands (`brands.logo_url`, `brands.cover_url`)
  try {
    const orClauses = ['logo_url', 'cover_url']
      .flatMap((col) => patterns.map((p) => `${col}.ilike.${p}`))
      .join(',');
    const { data, error } = await service
      .from('brands' as never)
      .select('id, name, is_active, logo_url, cover_url')
      .or(orClauses)
      .limit(200);
    if (error) {
      // Fallback if cover_url (0114) is not present
      const fallbackOr = patterns.map((p) => `logo_url.ilike.${p}`).join(',');
      const fallback = await service
        .from('brands' as never)
        .select('id, name, is_active, logo_url')
        .or(fallbackOr)
        .limit(200);
      if (fallback.error) {
        return { ok: false, error: `Dependency check failed on brands: ${fallback.error.message}` };
      }
      for (const row of (fallback.data ?? []) as Array<Record<string, unknown>>) {
        appendBrandMatches(row, bucket, path, dependencies);
      }
    } else {
      for (const row of (data ?? []) as Array<Record<string, unknown>>) {
        appendBrandMatches(row, bucket, path, dependencies);
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: `Dependency check failed on brands: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  // 7. Profiles (`profiles.avatar_url`)
  try {
    const orClauses = patterns.map((p) => `avatar_url.ilike.${p}`).join(',');
    const { data } = await service
      .from('profiles' as never)
      .select('id, full_name, is_active, avatar_url')
      .or(orClauses)
      .limit(100);
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      if (columnValueMatchesStorageObject(row.avatar_url, bucket, path)) {
        const isActive = row.is_active !== false;
        dependencies.push({
          entityType: 'profile',
          entityLabel: 'User Profile Avatar',
          entityId: String(row.id),
          entityName: typeof row.full_name === 'string' && row.full_name ? row.full_name : String(row.id),
          field: 'profiles.avatar_url',
          isActive,
          statusLabel: isActive ? 'Active user' : 'Inactive user',
        });
      }
    }
  } catch {
    // Non-fatal if avatar_url check cannot run.
  }

  // 8. Website content pages (`site_pages.hero_image_url`, `site_page_sections.image_url`)
  try {
    const orClauses = patterns.map((p) => `hero_image_url.ilike.${p}`).join(',');
    const { data } = await service
      .from('site_pages' as never)
      .select('id, title, slug, status, hero_image_url')
      .or(orClauses)
      .limit(100);
    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      if (columnValueMatchesStorageObject(row.hero_image_url, bucket, path)) {
        const isPublished = row.status === 'published';
        dependencies.push({
          entityType: 'site_page',
          entityLabel: 'Website Page',
          entityId: String(row.id),
          entityName: typeof row.title === 'string' && row.title ? row.title : String(row.slug ?? row.id),
          field: 'site_pages.hero_image_url',
          isActive: isPublished,
          statusLabel: isPublished ? 'Published page' : 'Draft page',
        });
      }
    }

    const sectionOr = patterns.map((p) => `image_url.ilike.${p}`).join(',');
    const { data: sectionRows } = await service
      .from('site_page_sections' as never)
      .select('id, page_id, heading, is_visible, image_url, site_pages(id, title, slug, status)')
      .or(sectionOr)
      .limit(100);
    for (const row of (sectionRows ?? []) as Array<Record<string, unknown>>) {
      if (columnValueMatchesStorageObject(row.image_url, bucket, path)) {
        const page = unwrapJoined(row.site_pages);
        const isPublished = page?.status === 'published' && row.is_visible !== false;
        const pageTitle =
          typeof page?.title === 'string' && page.title
            ? page.title
            : typeof row.heading === 'string' && row.heading
              ? row.heading
              : String(row.page_id ?? row.id);
        dependencies.push({
          entityType: 'site_page',
          entityLabel: 'Website Page Section',
          entityId: String(page?.id ?? row.page_id ?? row.id),
          entityName: pageTitle,
          field: 'site_page_sections.image_url',
          isActive: isPublished,
          statusLabel: isPublished ? 'Published page section' : 'Draft/hidden page section',
        });
      }
    }
  } catch {
    // Optional tables (0104).
  }

  // 9. Storefront appearance branding assets (`storefront_appearance_settings`)
  try {
    const { data: appRow } = await service
      .from('storefront_appearance_settings' as never)
      .select('singleton_key, logo_asset_path, splash_light_asset_path, splash_dark_asset_path')
      .eq('singleton_key', 'default')
      .maybeSingle();
    if (appRow && typeof appRow === 'object') {
      const record = appRow as Record<string, unknown>;
      const appearanceFields: Array<{ col: string; label: string }> = [
        { col: 'logo_asset_path', label: 'storefront_appearance_settings.logo_asset_path' },
        { col: 'splash_light_asset_path', label: 'storefront_appearance_settings.splash_light_asset_path' },
        { col: 'splash_dark_asset_path', label: 'storefront_appearance_settings.splash_dark_asset_path' },
      ];
      for (const { col, label } of appearanceFields) {
        if (
          columnValueMatchesStorageObject(record[col], bucket, path, {
            defaultBucketForBarePath: bucket,
          })
        ) {
          dependencies.push({
            entityType: 'brand',
            entityLabel: 'Storefront Branding Asset',
            entityId: 'default',
            entityName: 'Active Storefront Appearance',
            field: label,
            isActive: true,
            statusLabel: 'Active storefront branding',
          });
        }
      }
    }
  } catch {
    // Optional table (0112).
  }

  // 10. Android App Releases (`app_releases`, `app_release_uploads` when bucket is `app-releases`)
  if (bucket === 'app-releases') {
    try {
      const { data: releaseRows } = await service
        .from('app_releases' as never)
        .select('id, version_name, version_code, release_title, status, is_current, storage_bucket, storage_path')
        .eq('storage_bucket', bucket)
        .eq('storage_path', path)
        .limit(20);
      for (const row of (releaseRows ?? []) as Array<Record<string, unknown>>) {
        const status = typeof row.status === 'string' ? row.status : 'draft';
        const isCurrent = row.is_current === true;
        const isLive = isCurrent || status === 'published';
        const ver = row.version_name ? `v${String(row.version_name)}` : String(row.id);
        dependencies.push({
          entityType: 'app_release',
          entityLabel: 'Android App Release',
          entityId: String(row.id),
          entityName: `${ver}${row.release_title ? ` — ${String(row.release_title)}` : ''}`,
          field: 'app_releases.storage_path',
          isActive: isLive,
          statusLabel: isCurrent
            ? 'Current published APK'
            : status === 'published'
              ? 'Published APK'
              : status === 'draft'
                ? 'Draft APK release'
                : 'Disabled APK release',
        });
      }
    } catch {
      // Optional table (0116).
    }
  }

  return { ok: true, dependencies: deduplicateDependencies(dependencies) };
}

function unwrapJoined(val: unknown): Record<string, unknown> | null {
  if (!val) return null;
  if (Array.isArray(val)) return (val[0] as Record<string, unknown> | undefined) ?? null;
  if (typeof val === 'object') return val as Record<string, unknown>;
  return null;
}

function appendBannerMatches(
  row: Record<string, unknown>,
  bucket: string,
  path: string,
  out: StorageDependencyMatch[],
) {
  const derived = deriveBannerStatus(
    {
      id: String(row.id ?? ''),
      area_id: null,
      is_active: typeof row.is_active === 'boolean' ? row.is_active : true,
      status: typeof row.status === 'string' ? row.status : 'published',
      starts_at: typeof row.starts_at === 'string' ? row.starts_at : null,
      ends_at: typeof row.ends_at === 'string' ? row.ends_at : null,
      recurring: row.recurring,
    },
    Date.now(),
  );
  const isLiveOrScheduled = derived === 'live' || derived === 'scheduled';
  const title = typeof row.title === 'string' && row.title ? row.title : String(row.id);

  const statusLabelMap: Record<typeof derived, string> = {
    live: 'Active live banner',
    scheduled: 'Scheduled active banner',
    expired: 'Expired banner',
    paused: 'Paused banner',
    draft: 'Draft banner',
    archived: 'Archived banner',
  };

  const publicFields: Array<{ col: string; label: string }> = [
    { col: 'image_url', label: 'banners.image_url' },
    { col: 'image_url_mobile', label: 'banners.image_url_mobile' },
    { col: 'image_url_android', label: 'banners.image_url_android' },
    { col: 'image_url_pwa', label: 'banners.image_url_pwa' },
  ];

  for (const { col, label } of publicFields) {
    if (columnValueMatchesStorageObject(row[col], bucket, path)) {
      out.push({
        entityType: 'banner',
        entityLabel: 'Banner',
        entityId: String(row.id),
        entityName: title,
        field: label,
        isActive: isLiveOrScheduled,
        statusLabel: statusLabelMap[derived],
      });
    }
  }

  const draftFields: Array<{ col: string; label: string }> = [
    { col: 'draft_image_path', label: 'banners.draft_image_path' },
    { col: 'draft_image_mobile_path', label: 'banners.draft_image_mobile_path' },
  ];

  for (const { col, label } of draftFields) {
    if (columnValueMatchesStorageObject(row[col], bucket, path, { defaultBucketForBarePath: 'banner-drafts' })) {
      out.push({
        entityType: 'banner',
        entityLabel: 'Banner Draft Artwork',
        entityId: String(row.id),
        entityName: title,
        field: label,
        isActive: isLiveOrScheduled,
        statusLabel: derived === 'draft' ? 'Draft banner' : `Pending draft on ${derived} banner`,
      });
    }
  }
}

function appendBrandMatches(
  row: Record<string, unknown>,
  bucket: string,
  path: string,
  out: StorageDependencyMatch[],
) {
  const isActive = row.is_active !== false;
  const name = typeof row.name === 'string' && row.name ? row.name : String(row.id);

  if (columnValueMatchesStorageObject(row.logo_url, bucket, path)) {
    out.push({
      entityType: 'brand',
      entityLabel: 'Brand Logo',
      entityId: String(row.id),
      entityName: name,
      field: 'brands.logo_url',
      isActive,
      statusLabel: isActive ? 'Active brand' : 'Inactive brand',
    });
  }
  if (columnValueMatchesStorageObject(row.cover_url, bucket, path)) {
    out.push({
      entityType: 'brand',
      entityLabel: 'Brand Cover',
      entityId: String(row.id),
      entityName: name,
      field: 'brands.cover_url',
      isActive,
      statusLabel: isActive ? 'Active brand' : 'Inactive brand',
    });
  }
}

function deduplicateDependencies(items: StorageDependencyMatch[]): StorageDependencyMatch[] {
  const seen = new Set<string>();
  const out: StorageDependencyMatch[] = [];
  for (const item of items) {
    const key = `${item.entityType}:${item.entityId}:${item.field}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * Pure classification helper given protected-bucket status and dependency matches.
 */
export function classifyStorageFileForDeletion(
  bucket: string,
  dependencies: StorageDependencyMatch[],
): {
  classification: StorageFileClassification;
  canDelete: boolean;
  requiresForceConfirmation: boolean;
  blockReason: string | null;
} {
  const protectedReason = PROTECTED_STORAGE_BUCKETS[bucket];
  if (protectedReason) {
    return {
      classification: 'protected',
      canDelete: false,
      requiresForceConfirmation: false,
      blockReason: protectedReason,
    };
  }

  if (dependencies.some((d) => d.isActive)) {
    return {
      classification: 'active_dependency',
      canDelete: true,
      requiresForceConfirmation: true,
      blockReason: null,
    };
  }

  if (dependencies.length > 0) {
    return {
      classification: 'inactive_dependency',
      canDelete: true,
      requiresForceConfirmation: false,
      blockReason: null,
    };
  }

  return {
    classification: 'orphan_or_draft',
    canDelete: true,
    requiresForceConfirmation: false,
    blockReason: null,
  };
}

/**
 * Full server-side inspection of a single file in Supabase Storage.
 */
export async function inspectStorageFileForDeletion(
  service: ServiceClient,
  bucket: string,
  path: string,
): Promise<{ ok: true; inspection: StorageFileInspection } | { ok: false; error: string }> {
  const validated = validateExactStorageTarget(bucket, path);
  if (!validated.ok) return validated;

  const objectRes = await readExactStorageObject(service, validated.bucket, validated.path);
  if (!objectRes.ok) return objectRes;

  const depRes = await findStorageDependencies(service, validated.bucket, validated.path);
  if (!depRes.ok) return depRes;

  const status = classifyStorageFileForDeletion(validated.bucket, depRes.dependencies);

  return {
    ok: true,
    inspection: {
      bucket: validated.bucket,
      path: validated.path,
      fileName: validated.fileName,
      exists: objectRes.object.exists,
      sizeBytes: objectRes.object.sizeBytes,
      mimeType: objectRes.object.mimeType,
      updatedAt: objectRes.object.updatedAt,
      classification: status.classification,
      canDelete: status.canDelete && objectRes.object.exists,
      requiresForceConfirmation: status.requiresForceConfirmation,
      blockReason: !objectRes.object.exists
        ? 'This file no longer exists in Supabase Storage. Refresh the dashboard to update the list.'
        : status.blockReason,
      dependencies: depRes.dependencies,
    },
  };
}
