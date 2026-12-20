/**
 * Product/catalogue reads and writes against Neon.
 *
 * Every function takes a `Queryable`, so the identical code path is executed by
 * the PGlite tests. Write functions that span more than one statement require
 * the caller to supply a TRANSACTION `Queryable` (`withTransaction`, or
 * `inTransaction` in tests) — a half-written product would otherwise be visible
 * to the storefront.
 *
 * BOUNDS
 *   * list queries are keyset-paginated and clamped (`clampLimit`);
 *   * search is a bound parameter with escaped wildcards (`likePattern`), never
 *     concatenated;
 *   * money is returned as a NUMBER for JSON but stored as NUMERIC, and no
 *     rounding happens here — the paise conversion belongs at the presentation
 *     boundary, exactly as the existing app does it.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import { clampLimit, decodeCursor, nextCursor } from '@/lib/db/pagination';
import { likePattern, toNumber } from '@/lib/db/sql';
import type { Queryable } from '@/lib/db/types';

export interface ProductSummary {
  id: string;
  skuCode: string | null;
  name: string;
  brandId: string | null;
  brandName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  unit: string;
  basePrice: number;
  gstPercent: number;
  isActive: boolean;
  createdAt: string;
}

export interface ProductPack {
  id: string;
  packName: string;
  packSkuCode: string;
  unitsPerCase: number;
  basePrice: number;
  casePrice: number;
  mrp: number | null;
  stockQuantity: number;
  moq: number;
  allowLoosePieces: boolean;
  isActive: boolean;
}

export interface ProductDetail extends ProductSummary {
  description: string | null;
  hsnCode: string | null;
  regulatoryClassification: string;
  packs: ProductPack[];
  images: { url: string; sortOrder: number }[];
}

export interface ProductListOptions {
  search?: string | null;
  categoryId?: string | null;
  isActive?: boolean | null;
  limit?: number;
  cursor?: string | null;
}

export interface ProductListResult {
  rows: ProductSummary[];
  nextCursor: string | null;
}

interface ProductRow {
  id: string;
  sku_code: string | null;
  name: string;
  brand_id: string | null;
  brand_name: string | null;
  category_id: string | null;
  category_name: string | null;
  unit: string;
  base_price: string | number;
  gst_percent: string | number;
  is_active: boolean;
  created_at: Date | string;
}

function mapProduct(row: ProductRow): ProductSummary {
  return {
    id: row.id,
    skuCode: row.sku_code,
    name: row.name,
    brandId: row.brand_id,
    brandName: row.brand_name,
    categoryId: row.category_id,
    categoryName: row.category_name,
    unit: row.unit,
    basePrice: toNumber(row.base_price),
    gstPercent: toNumber(row.gst_percent),
    isActive: row.is_active,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * One page of the catalogue.
 *
 * Keyset pagination on `(created_at, id)` DESC: stable while rows are inserted,
 * and it uses `products_created_keyset_idx`, so page 400 costs the same as
 * page 1. `search` matches name OR SKU with a bound, escaped pattern.
 */
export async function listProducts(db: Queryable, options: ProductListOptions = {}): Promise<ProductListResult> {
  const limit = clampLimit(options.limit);
  const cursor = decodeCursor(options.cursor);
  const search = options.search?.trim() ? likePattern(options.search.trim()) : null;

  const rows = await db.query<ProductRow>(
    `select p.id, p.sku_code, p.name, p.brand_id, b.name as brand_name,
            p.category_id, c.name as category_name, p.unit, p.base_price,
            p.gst_percent, p.is_active, p.created_at
       from business.products p
       left join business.brands b on b.id = p.brand_id
       left join business.categories c on c.id = p.category_id
      where ($1::text is null or p.name ilike $1 or p.sku_code ilike $1)
        and ($2::uuid is null or p.category_id = $2)
        and ($3::boolean is null or p.is_active = $3)
        and ($4::timestamptz is null or (p.created_at, p.id) < ($4::timestamptz, $5::uuid))
      order by p.created_at desc, p.id desc
      limit $6`,
    [search, options.categoryId ?? null, options.isActive ?? null, cursor?.at ?? null, cursor?.id ?? null, limit]
  );

  return {
    rows: rows.map(mapProduct),
    nextCursor: nextCursor(rows, (row) => row.created_at),
  };
}

/** A product with its packs and image metadata, or null when it does not exist. */
export async function getProduct(db: Queryable, productId: string): Promise<ProductDetail | null> {
  const [row] = await db.query<ProductRow & {
    description: string | null;
    hsn_code: string | null;
    regulatory_classification: string;
  }>(
    `select p.id, p.sku_code, p.name, p.brand_id, b.name as brand_name,
            p.category_id, c.name as category_name, p.unit, p.base_price,
            p.gst_percent, p.is_active, p.created_at, p.description, p.hsn_code,
            p.regulatory_classification
       from business.products p
       left join business.brands b on b.id = p.brand_id
       left join business.categories c on c.id = p.category_id
      where p.id = $1::uuid`,
    [productId]
  );
  if (!row) return null;

  const packs = await db.query<{
    id: string;
    pack_name: string;
    pack_sku_code: string;
    units_per_case: number;
    base_price: string | number;
    case_price: string | number;
    mrp: string | number | null;
    stock_quantity: number;
    moq: number;
    allow_loose_pieces: boolean;
    is_active: boolean;
  }>(
    `select id, pack_name, pack_sku_code, units_per_case, base_price, case_price,
            mrp, stock_quantity, moq, allow_loose_pieces, is_active
       from business.product_packs
      where product_id = $1::uuid
      order by sort_order, pack_name`,
    [productId]
  );

  const images = await db.query<{ image_url: string; sort_order: number }>(
    `select image_url, sort_order from business.product_images
      where product_id = $1::uuid order by sort_order, created_at`,
    [productId]
  );

  return {
    ...mapProduct(row),
    description: row.description,
    hsnCode: row.hsn_code,
    regulatoryClassification: row.regulatory_classification,
    packs: packs.map((pack) => ({
      id: pack.id,
      packName: pack.pack_name,
      packSkuCode: pack.pack_sku_code,
      unitsPerCase: pack.units_per_case,
      basePrice: toNumber(pack.base_price),
      casePrice: toNumber(pack.case_price),
      mrp: pack.mrp === null ? null : toNumber(pack.mrp),
      stockQuantity: pack.stock_quantity,
      moq: pack.moq,
      allowLoosePieces: pack.allow_loose_pieces,
      isActive: pack.is_active,
    })),
    images: images.map((image) => ({ url: image.image_url, sortOrder: image.sort_order })),
  };
}

export interface CreateProductInput {
  name: string;
  unit: string;
  basePrice: number;
  skuCode?: string | null;
  brandId?: string | null;
  categoryId?: string | null;
  description?: string | null;
  hsnCode?: string | null;
  gstPercent?: number;
  createdBy?: string | null;
  packs?: {
    packName: string;
    packSkuCode: string;
    basePrice: number;
    casePrice: number;
    unitsPerCase?: number;
    mrp?: number | null;
    stockQuantity?: number;
  }[];
}

/**
 * Creates a product and its packs. MUST run inside a transaction — otherwise a
 * pack insert failure leaves a product with no sellable pack.
 *
 * Validation is intentionally shallow HERE: the authoritative rules are the
 * table constraints (`products_non_negative_money`, `product_packs_*`), which
 * are verified by tests instead of being duplicated as drifting TypeScript.
 */
export async function createProduct(db: Queryable, input: CreateProductInput): Promise<{ id: string }> {
  const name = input.name.trim();
  const unit = input.unit.trim();
  if (!name) throw new BusinessRuleError('product_name_required', 'A product name is required.');
  if (!unit) throw new BusinessRuleError('product_unit_required', 'A selling unit is required.');
  if (!Number.isFinite(input.basePrice) || input.basePrice < 0) {
    throw new BusinessRuleError('product_price_invalid', 'The base price must be zero or more.');
  }

  const [product] = await db.query<{ id: string }>(
    `insert into business.products
       (name, unit, base_price, sku_code, brand_id, category_id, description, hsn_code, gst_percent, created_by)
     values ($1, $2, $3, $4, $5::uuid, $6::uuid, $7, $8, $9, $10::uuid)
     returning id`,
    [
      name,
      unit,
      input.basePrice,
      input.skuCode?.trim() || null,
      input.brandId ?? null,
      input.categoryId ?? null,
      input.description ?? null,
      input.hsnCode ?? null,
      input.gstPercent ?? 0,
      input.createdBy ?? null,
    ]
  );

  for (const pack of input.packs ?? []) {
    await db.query(
      `insert into business.product_packs
         (product_id, pack_name, pack_sku_code, units_per_case, base_price, case_price, mrp, stock_quantity, created_by)
       values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9::uuid)`,
      [
        product!.id,
        pack.packName.trim(),
        pack.packSkuCode.trim(),
        pack.unitsPerCase ?? 1,
        pack.basePrice,
        pack.casePrice,
        pack.mrp ?? null,
        pack.stockQuantity ?? 0,
        input.createdBy ?? null,
      ]
    );
  }

  return { id: product!.id };
}

/**
 * Updates the price of one pack.
 *
 * Deliberately does NOT accept `cost_price`: migration 0025/0107 restrict cost
 * visibility in the existing application, and a generic "update anything" call
 * would be a privilege-escalation surface. Cost changes get their own guarded
 * path when that requirement is implemented on Neon.
 */
export async function updatePackPrice(
  db: Queryable,
  input: { packId: string; basePrice: number; casePrice: number }
): Promise<number> {
  const rows = await db.query(
    `update business.product_packs
        set base_price = $2, case_price = $3
      where id = $1::uuid
      returning id`,
    [input.packId, input.basePrice, input.casePrice]
  );
  if (rows.length === 0) throw new BusinessRuleError('pack_not_found', 'That pack no longer exists.', 404);
  return rows.length;
}

export interface ProductOption {
  id: string;
  name: string;
}

/**
 * Active products as (id, name) options, bounded.
 *
 * Used by inventory pickers. Only `id` and `name` are selected: a dropdown has no
 * business knowing a cost price or a supplier, so it cannot leak one.
 */
export async function listActiveProductOptions(
  db: Queryable,
  options: { limit?: number } = {}
): Promise<ProductOption[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 500), 1000));
  return db.query<ProductOption>(
    `select id, name from business.products where is_active order by name limit $1`,
    [limit]
  );
}
