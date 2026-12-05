import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireSuperAdmin: vi.fn(),
  createServiceRoleClient: vi.fn(),
  createClient: vi.fn(),
  revalidatePath: vi.fn(),
  invalidateSystemUsageCache: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({
  revalidatePath: mocks.revalidatePath,
}));
vi.mock('@/lib/admin/control-center/guard', () => ({
  requireSuperAdmin: mocks.requireSuperAdmin,
}));
vi.mock('@/lib/supabase/server', () => ({
  createServiceRoleClient: mocks.createServiceRoleClient,
  createClient: mocks.createClient,
}));
vi.mock('@/lib/system-usage/report', () => ({
  invalidateSystemUsageCache: mocks.invalidateSystemUsageCache,
}));

import {
  ALL_KNOWN_STORAGE_BUCKETS,
  PROTECTED_STORAGE_BUCKETS,
  classifyStorageFileForDeletion,
  columnValueMatchesStorageObject,
  findStorageDependencies,
  inspectStorageFileForDeletion,
  readExactStorageObject,
  validateExactStorageTarget,
} from '@/lib/system-usage/storage-delete';
import {
  deleteSingleStorageFileAction,
  inspectLargestFileForDeleteAction,
} from '@/lib/system-usage/actions';

interface FakeStorageState {
  objects: Map<string, { size: number; mimeType: string; updatedAt: string }>;
  removeCalls: Array<{ bucket: string; paths: string[] }>;
  removeError?: { message: string } | null;
  keepObjectAfterRemove?: boolean;
}

function makeFakeService(options?: {
  objects?: Array<{ bucket: string; path: string; size?: number; mimeType?: string }>;
  tables?: Record<string, { data: unknown; error?: { message: string } | null }>;
  removeError?: { message: string } | null;
  keepObjectAfterRemove?: boolean;
}) {
  const state: FakeStorageState = {
    objects: new Map(),
    removeCalls: [],
    removeError: options?.removeError ?? null,
    keepObjectAfterRemove: options?.keepObjectAfterRemove ?? false,
  };

  for (const obj of options?.objects ?? []) {
    state.objects.set(`${obj.bucket}::${obj.path}`, {
      size: obj.size ?? 1024 * 1024,
      mimeType: obj.mimeType ?? 'image/webp',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
  }

  const tables = options?.tables ?? {};

  const queryChain = (table: string) => {
    const result = tables[table] ?? { data: [], error: null };
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'neq', 'in', 'or', 'limit', 'maybeSingle', 'single']) {
      chain[method] = () => chain;
    }
    chain.then = (resolve: (v: unknown) => void) => {
      resolve(result);
      return chain;
    };
    return chain;
  };

  const service = {
    storage: {
      from: (bucket: string) => ({
        info: async (objectPath: string) => {
          const found = state.objects.get(`${bucket}::${objectPath}`);
          if (!found) {
            return { data: null, error: { message: 'Object not found', status: 404 } };
          }
          return {
            data: {
              id: 'obj-id-1',
              name: objectPath,
              size: found.size,
              contentType: found.mimeType,
              updatedAt: found.updatedAt,
            },
            error: null,
          };
        },
        list: async (folder: string) => {
          const prefix = folder ? `${folder}/` : '';
          const items: Array<Record<string, unknown>> = [];
          for (const [key, meta] of state.objects.entries()) {
            const [b, p] = key.split('::');
            if (b !== bucket || !p || !p.startsWith(prefix)) continue;
            const rest = p.slice(prefix.length);
            if (!rest || rest.includes('/')) continue;
            items.push({
              id: 'obj-id-1',
              name: rest,
              updated_at: meta.updatedAt,
              metadata: { size: meta.size, mimetype: meta.mimeType },
            });
          }
          return { data: items, error: null };
        },
        remove: async (paths: string[]) => {
          state.removeCalls.push({ bucket, paths: [...paths] });
          if (state.removeError) {
            return { data: null, error: state.removeError };
          }
          if (!state.keepObjectAfterRemove) {
            for (const p of paths) {
              state.objects.delete(`${bucket}::${p}`);
            }
          }
          return { data: paths.map((name) => ({ name })), error: null };
        },
      }),
    },
    from: (table: string) => queryChain(table),
  };

  return { service: service as never, state };
}

function makeFakeUserClient(options?: { auditError?: { message: string } | null }) {
  const insertedAuditRows: Array<Record<string, unknown>> = [];
  const client = {
    from: (table: string) => ({
      insert: async (payload: Record<string, unknown>) => {
        if (table === 'super_admin_audit_logs') {
          insertedAuditRows.push(payload);
        }
        return { data: null, error: options?.auditError ?? null };
      },
    }),
  };
  return { client, insertedAuditRows };
}

describe('System Usage — single storage file deletion safety & dependencies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireSuperAdmin.mockResolvedValue({
      id: '99999999-9999-4999-8999-999999999999',
      role: 'super_admin',
      email: 'super@maharanitraders.com',
    });
  });

  describe('validateExactStorageTarget', () => {
    it('accepts valid allowlisted buckets and exact single-file paths', () => {
      for (const bucket of ALL_KNOWN_STORAGE_BUCKETS) {
        const res = validateExactStorageTarget(bucket, 'folder/sub/file-01.webp');
        expect(res).toEqual({
          ok: true,
          bucket,
          path: 'folder/sub/file-01.webp',
          fileName: 'file-01.webp',
        });
      }
      expect(validateExactStorageTarget('product-images', 'root-image.jpg')).toEqual({
        ok: true,
        bucket: 'product-images',
        path: 'root-image.jpg',
        fileName: 'root-image.jpg',
      });
    });

    it('rejects empty paths, bucket-wide paths, folder prefixes, wildcards, traversal, URLs, and unknown buckets', () => {
      const invalidCases: Array<[unknown, unknown]> = [
        ['product-images', ''],
        ['product-images', '/'],
        ['product-images', 'banners/'],
        ['product-images', '/banners/hero.webp'],
        ['product-images', 'banners//hero.webp'],
        ['product-images', '../secret.webp'],
        ['product-images', 'banners/../secret.webp'],
        ['product-images', 'banners/*.webp'],
        ['product-images', 'banners/hero?.webp'],
        ['product-images', 'banners/[a-z].webp'],
        ['product-images', 'banners/.emptyFolderPlaceholder'],
        ['product-images', 'https://proj.supabase.co/storage/v1/object/public/product-images/a.webp'],
        ['unknown-bucket', 'hero.webp'],
        [' product-images', 'hero.webp'],
        ['', 'hero.webp'],
        [null, 'hero.webp'],
        ['product-images', null],
      ];

      for (const [b, p] of invalidCases) {
        const res = validateExactStorageTarget(b, p);
        expect(res.ok, `Expected failure for (${String(b)}, ${String(p)})`).toBe(false);
      }
    });
  });

  describe('columnValueMatchesStorageObject', () => {
    it('matches public URLs, signed URLs, render URLs, bare draft paths, and percent-encoded paths without substring false positives', () => {
      expect(
        columnValueMatchesStorageObject(
          'https://xyz.supabase.co/storage/v1/object/public/banners/home/hero%20banner.webp?t=123',
          'banners',
          'home/hero banner.webp',
        ),
      ).toBe(true);

      expect(
        columnValueMatchesStorageObject(
          'https://xyz.supabase.co/storage/v1/render/image/public/product-images/p1/main.jpg?width=400',
          'product-images',
          'p1/main.jpg',
        ),
      ).toBe(true);

      expect(
        columnValueMatchesStorageObject(
          'banners/_draft/abc-123.webp',
          'banner-drafts',
          'banners/_draft/abc-123.webp',
          { defaultBucketForBarePath: 'banner-drafts' },
        ),
      ).toBe(true);

      // Must NOT match different bucket or sibling filename prefix
      expect(
        columnValueMatchesStorageObject(
          'https://xyz.supabase.co/storage/v1/object/public/product-images/p1/main.jpg',
          'banners',
          'p1/main.jpg',
        ),
      ).toBe(false);
      expect(
        columnValueMatchesStorageObject(
          'https://xyz.supabase.co/storage/v1/object/public/product-images/p1/main.jpg.bak',
          'product-images',
          'p1/main.jpg',
        ),
      ).toBe(false);
    });
  });

  describe('readExactStorageObject', () => {
    it('falls back cleanly to list() when info() is unavailable', async () => {
      const { service } = makeFakeService({
        objects: [{ bucket: 'banners', path: 'hero/diwali.webp', size: 524288 }],
      });
      // Strip info() to exercise list() fallback
      const rawFrom = (service as unknown as { storage: { from: (b: string) => Record<string, unknown> } }).storage.from;
      const strippedService = {
        storage: {
          from: (b: string) => {
            const api = rawFrom(b);
            return { list: api.list };
          },
        },
      } as never;

      const found = await readExactStorageObject(strippedService, 'banners', 'hero/diwali.webp');
      expect(found).toEqual({
        ok: true,
        object: {
          exists: true,
          sizeBytes: 524288,
          mimeType: 'image/webp',
          updatedAt: '2026-12-01T10:00:00.000Z',
        },
      });
    });
  });

  describe('findStorageDependencies & classifyStorageFileForDeletion', () => {
    it('detects active banners, products, categories, and brands and requires explicit override confirmation', async () => {
      const publicBannerUrl =
        'https://proj.supabase.co/storage/v1/object/public/banners/campaigns/festive.webp';
      const { service } = makeFakeService({
        objects: [{ bucket: 'banners', path: 'campaigns/festive.webp', size: 2_400_000 }],
        tables: {
          banners: {
            data: [
              {
                id: 'b-1',
                title: 'Diwali Mega Sale',
                is_active: true,
                status: 'published',
                starts_at: null,
                ends_at: null,
                image_url: publicBannerUrl,
              },
            ],
          },
        },
      });

      const res = await inspectStorageFileForDeletion(service, 'banners', 'campaigns/festive.webp');
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.inspection.classification).toBe('active_dependency');
      expect(res.inspection.canDelete).toBe(true);
      expect(res.inspection.requiresForceConfirmation).toBe(true);
      expect(res.inspection.dependencies).toHaveLength(1);
      expect(res.inspection.dependencies[0]).toMatchObject({
        entityType: 'banner',
        entityName: 'Diwali Mega Sale',
        isActive: true,
      });
    });

    it('detects active product, category, and brand references accurately', async () => {
      const prodUrl = 'https://proj.supabase.co/storage/v1/object/public/product-images/items/atta.webp';
      const catUrl = 'https://proj.supabase.co/storage/v1/object/public/category-images/cat/grains.webp';
      const brandUrl = 'https://proj.supabase.co/storage/v1/object/public/brand-logos/brands/ashirvad.png';

      const { service } = makeFakeService({
        tables: {
          product_images: {
            data: [
              {
                id: 'img-1',
                product_id: 'prod-1',
                image_url: prodUrl,
                products: { id: 'prod-1', name: 'Chakki Fresh Atta 10kg', is_active: true },
              },
            ],
          },
          categories: {
            data: [{ id: 'cat-1', name: 'Staples & Grains', is_active: true, image_url: catUrl }],
          },
          brands: {
            data: [{ id: 'br-1', name: 'Maha Gold', is_active: true, logo_url: brandUrl, cover_url: null }],
          },
        },
      });

      const prodDeps = await findStorageDependencies(service, 'product-images', 'items/atta.webp');
      expect(prodDeps.ok && prodDeps.dependencies[0]?.entityType).toBe('product');
      expect(prodDeps.ok && prodDeps.dependencies[0]?.isActive).toBe(true);

      const catDeps = await findStorageDependencies(service, 'category-images', 'cat/grains.webp');
      expect(catDeps.ok && catDeps.dependencies[0]?.entityType).toBe('category');
      expect(catDeps.ok && catDeps.dependencies[0]?.isActive).toBe(true);

      const brandDeps = await findStorageDependencies(service, 'brand-logos', 'brands/ashirvad.png');
      expect(brandDeps.ok && brandDeps.dependencies[0]?.entityType).toBe('brand');
      expect(brandDeps.ok && brandDeps.dependencies[0]?.isActive).toBe(true);
    });

    it('classifies draft/expired/archived references as inactive_dependency (easy delete without override checkbox)', async () => {
      const { service } = makeFakeService({
        objects: [{ bucket: 'banner-drafts', path: 'banners/_draft/unused.webp', size: 900_000 }],
        tables: {
          banners: {
            data: [
              {
                id: 'b-draft',
                title: 'Draft Monsoon Promo',
                is_active: false,
                status: 'draft',
                draft_image_path: 'banners/_draft/unused.webp',
              },
            ],
          },
        },
      });

      const res = await inspectStorageFileForDeletion(
        service,
        'banner-drafts',
        'banners/_draft/unused.webp',
      );
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.inspection.classification).toBe('inactive_dependency');
      expect(res.inspection.canDelete).toBe(true);
      expect(res.inspection.requiresForceConfirmation).toBe(false);
    });

    it('blocks protected compliance/financial/KYC buckets from direct deletion', () => {
      for (const bucket of Object.keys(PROTECTED_STORAGE_BUCKETS)) {
        const c = classifyStorageFileForDeletion(bucket, []);
        expect(c.classification).toBe('protected');
        expect(c.canDelete).toBe(false);
        expect(c.blockReason).toBeTruthy();
      }
    });
  });

  describe('Server Actions — RBAC, guardrails, single-file delete, audit log, and cache refresh', () => {
    it('denies non-Super-Admin callers on both inspect and delete actions', async () => {
      mocks.requireSuperAdmin.mockRejectedValueOnce(new Error('Super Admin required'));
      const inspectRes = await inspectLargestFileForDeleteAction({
        bucket: 'product-images',
        path: 'orphan.webp',
      });
      expect(inspectRes).toEqual({
        ok: false,
        error: 'Access denied. Only Super Admin can inspect or delete storage files.',
      });

      mocks.requireSuperAdmin.mockRejectedValueOnce(new Error('Super Admin required'));
      const deleteRes = await deleteSingleStorageFileAction({
        bucket: 'product-images',
        path: 'orphan.webp',
      });
      expect(deleteRes.ok).toBe(false);
      if (!deleteRes.ok) {
        expect(deleteRes.code).toBe('UNAUTHORIZED');
      }
      expect(mocks.createServiceRoleClient).not.toHaveBeenCalled();
    });

    it('deletes an orphan/draft file easily, leaves sibling files untouched, logs Super Admin audit, and invalidates cache', async () => {
      const { service, state } = makeFakeService({
        objects: [
          { bucket: 'product-images', path: 'drafts/orphan-1.webp', size: 4_194_304 },
          { bucket: 'product-images', path: 'drafts/keep-sibling.webp', size: 2_097_152 },
        ],
      });
      const { client, insertedAuditRows } = makeFakeUserClient();
      mocks.createServiceRoleClient.mockReturnValue(service);
      mocks.createClient.mockResolvedValue(client);

      const res = await deleteSingleStorageFileAction({
        bucket: 'product-images',
        path: 'drafts/orphan-1.webp',
        reason: 'Removing unused draft upload',
      });

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.bucket).toBe('product-images');
        expect(res.path).toBe('drafts/orphan-1.webp');
        expect(res.sizeBytes).toBe(4_194_304);
      }

      // Exactly ONE single-element remove call for the exact chosen file
      expect(state.removeCalls).toEqual([
        { bucket: 'product-images', paths: ['drafts/orphan-1.webp'] },
      ]);
      // Sibling file remains completely untouched
      expect(state.objects.has('product-images::drafts/keep-sibling.webp')).toBe(true);
      expect(state.objects.has('product-images::drafts/orphan-1.webp')).toBe(false);

      // Recorded in super_admin_audit_logs
      expect(insertedAuditRows).toHaveLength(1);
      expect(insertedAuditRows[0]).toMatchObject({
        actor_id: '99999999-9999-4999-8999-999999999999',
        action: 'SYSTEM_USAGE_STORAGE_FILE_DELETED',
        before_data: expect.objectContaining({
          bucket: 'product-images',
          path: 'drafts/orphan-1.webp',
          file_name: 'orphan-1.webp',
          size_bytes: 4_194_304,
          classification: 'orphan_or_draft',
        }),
        after_data: expect.objectContaining({
          deleted: true,
        }),
      });
      expect(String(insertedAuditRows[0]?.reason)).toContain('Removing unused draft upload');

      // System usage cache invalidated + paths revalidated
      expect(mocks.invalidateSystemUsageCache).toHaveBeenCalledTimes(1);
      expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/system-usage');
      expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/control-center');
    });

    it('refuses to delete an active-dependency file without confirmActiveDependency, then succeeds when explicitly confirmed', async () => {
      const activeUrl =
        'https://proj.supabase.co/storage/v1/object/public/brand-logos/logos/active-brand.png';
      const { service, state } = makeFakeService({
        objects: [{ bucket: 'brand-logos', path: 'logos/active-brand.png', size: 512_000 }],
        tables: {
          brands: {
            data: [
              {
                id: 'brand-active-1',
                name: 'Maharani Royal',
                is_active: true,
                logo_url: activeUrl,
                cover_url: null,
              },
            ],
          },
        },
      });
      const { client, insertedAuditRows } = makeFakeUserClient();
      mocks.createServiceRoleClient.mockReturnValue(service);
      mocks.createClient.mockResolvedValue(client);

      // Attempt 1: without explicit confirmation -> blocked, zero storage remove calls
      const blocked = await deleteSingleStorageFileAction({
        bucket: 'brand-logos',
        path: 'logos/active-brand.png',
        confirmActiveDependency: false,
      });
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) {
        expect(blocked.code).toBe('ACTIVE_DEPENDENCY_CONFIRMATION_REQUIRED');
        expect(blocked.dependencies?.[0]?.entityName).toBe('Maharani Royal');
      }
      expect(state.removeCalls).toHaveLength(0);

      // Attempt 2: with explicit confirmation -> deletes exact file and records override in audit log
      const confirmed = await deleteSingleStorageFileAction({
        bucket: 'brand-logos',
        path: 'logos/active-brand.png',
        confirmActiveDependency: true,
      });
      expect(confirmed.ok).toBe(true);
      expect(state.removeCalls).toEqual([
        { bucket: 'brand-logos', paths: ['logos/active-brand.png'] },
      ]);
      expect(insertedAuditRows[0]?.before_data).toMatchObject({
        classification: 'active_dependency',
        active_dependency_override: true,
      });
    });

    it('returns a clear error message when Supabase Storage deletion fails', async () => {
      const { service } = makeFakeService({
        objects: [{ bucket: 'banners', path: 'promo/fail.webp', size: 1024 }],
        removeError: { message: 'Storage upstream timeout (504)' },
      });
      const { client, insertedAuditRows } = makeFakeUserClient();
      mocks.createServiceRoleClient.mockReturnValue(service);
      mocks.createClient.mockResolvedValue(client);

      const res = await deleteSingleStorageFileAction({
        bucket: 'banners',
        path: 'promo/fail.webp',
      });

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('STORAGE_DELETE_FAILED');
        expect(res.error).toContain('Storage upstream timeout (504)');
      }
      expect(insertedAuditRows).toHaveLength(0);
    });
  });
});
