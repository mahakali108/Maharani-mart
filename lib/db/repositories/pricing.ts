/**
 * Pricing configuration (Neon `business.schemes`, `price_lists`,
 * `product_tier_prices`).
 *
 * THE PRICE RESOLUTION ORDER IS THE SOURCE'S ORDER — NOT A NEW POLICY
 * -------------------------------------------------------------------
 * `resolveEffectivePrice()` re-implements `get_effective_price()` from
 * supabase/migrations/0001_init.sql exactly:
 *
 *     retailer-specific  →  scheme|festival  →  area  →  base  →  products.base_price
 *
 * Each tier picks the highest `priority` and only looks at rows that are active
 * AND currently inside their validity window (`valid_from … coalesce(valid_to,
 * infinity)`). Two behaviours are deliberate:
 *
 *   - the query is ONE statement, so a price cannot be half-resolved from two
 *     different snapshots;
 *   - if no override exists the answer is `null` (caller falls back to the base
 *     price it already has) rather than an invented number. This module never
 *     computes tax, discounts or rounding.
 *
 * WRITES ARE GUARDED BY THE DATABASE, TOO
 *   Negative prices and reversed validity windows are rejected by CHECK
 *   constraints (neon/migrations/0009_pricing.sql), and a second active override
 *   for the same (product, scope, target) is rejected by a partial unique index.
 *   So a concurrent double-insert becomes a unique violation, not two prices.
 */
import { BusinessRuleError } from '@/lib/db/errors';
import type { Queryable } from '@/lib/db/types';

export type PriceScope = 'base' | 'area' | 'retailer' | 'scheme' | 'festival';
export type RetailerCategory = 'general' | 'silver' | 'gold';

export interface PriceListRow {
  id: string;
  productId: string;
  scope: PriceScope;
  areaId: string | null;
  retailerId: string | null;
  schemeId: string | null;
  price: number;
  priority: number;
  validFrom: string;
  validTo: string | null;
  isActive: boolean;
}

const PRICE_LIST_COLUMNS = `id,
  product_id as "productId",
  scope,
  area_id as "areaId",
  retailer_id as "retailerId",
  scheme_id as "schemeId",
  price::float8 as price,
  priority,
  valid_from as "validFrom",
  valid_to as "validTo",
  is_active as "isActive"`;

export interface ListPriceListsFilter {
  productId?: string;
  scope?: PriceScope;
  activeOnly?: boolean;
  limit?: number;
}

/** Bounded listing for the pricing screen (never unbounded). */
export async function listPriceLists(
  db: Queryable,
  filter: ListPriceListsFilter = {}
): Promise<PriceListRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(filter.limit ?? 100), 500));
  // Static SQL with nullable predicates: no WHERE fragment is ever concatenated,
  // so there is no path by which a filter value becomes SQL text.
  return db.query<PriceListRow>(
    `select ${PRICE_LIST_COLUMNS}
       from business.price_lists
      where ($1::uuid is null or product_id = $1::uuid)
        and ($2::business.price_scope is null or scope = $2::business.price_scope)
        and ($3::boolean or is_active)
      order by priority desc, valid_from desc
      limit $4`,
    [filter.productId ?? null, filter.scope ?? null, filter.activeOnly === false, limit]
  );
}

export interface CreatePriceListInput {
  productId: string;
  scope: PriceScope;
  price: number;
  areaId?: string | null;
  retailerId?: string | null;
  schemeId?: string | null;
  priority?: number;
  validFrom?: Date | null;
  validTo?: Date | null;
  createdBy?: string | null;
}

/**
 * Creates one price override.
 *
 * Validation happens here for a clear message AND in the database for
 * correctness; `BusinessRuleError` is what the action layer turns into a form
 * error, so the two lines cannot drift into different rules.
 */
export async function createPriceList(
  db: Queryable,
  input: CreatePriceListInput
): Promise<{ id: string }> {
  if (!Number.isFinite(input.price) || input.price < 0) {
    throw new BusinessRuleError('invalid_price', 'A price must be zero or a positive amount.');
  }
  if (input.scope === 'area' && !input.areaId) {
    throw new BusinessRuleError('missing_price_target', 'An area price needs an area.');
  }
  if (input.scope === 'retailer' && !input.retailerId) {
    throw new BusinessRuleError('missing_price_target', 'A retailer price needs a retailer.');
  }
  if (input.scope === 'scheme' || input.scope === 'festival') {
    if (!input.schemeId) {
      throw new BusinessRuleError('missing_price_target', 'A scheme price needs a scheme.');
    }
  }
  if (input.validTo && input.validFrom && input.validTo <= input.validFrom) {
    throw new BusinessRuleError('invalid_price_window', 'The price must end after it starts.');
  }

  const [row] = await db.query<{ id: string }>(
    `insert into business.price_lists
       (product_id, scope, price, area_id, retailer_id, scheme_id, priority,
        valid_from, valid_to, created_by)
     values ($1::uuid, $2::business.price_scope, $3, $4::uuid, $5::uuid, $6::uuid,
             $7, coalesce($8::timestamptz, now()), $9::timestamptz, $10::uuid)
     returning id`,
    [
      input.productId,
      input.scope,
      input.price,
      input.areaId ?? null,
      input.retailerId ?? null,
      input.schemeId ?? null,
      Math.trunc(input.priority ?? 0),
      input.validFrom ?? null,
      input.validTo ?? null,
      input.createdBy ?? null,
    ]
  );
  if (!row) throw new Error('price list insert returned no row');
  return { id: row.id };
}

/**
 * Deactivates a price override. Rows are never deleted, because an order placed
 * yesterday must still be explainable tomorrow.
 */
export async function deactivatePriceList(
  db: Queryable,
  id: string,
  actorId?: string | null
): Promise<boolean> {
  const rows = await db.query<{ id: string }>(
    `update business.price_lists
        set is_active = false
      where id = $1::uuid and is_active
    returning id`,
    [id]
  );
  if (rows.length === 0) return false;
  // actorId is accepted for the audit entry written by the caller; the row itself
  // has no updated_by column in the source schema, so none is invented here.
  void actorId;
  return true;
}

export interface EffectivePrice {
  price: number | null;
  source: 'retailer' | 'scheme' | 'area' | 'base' | 'none';
}

/**
 * Resolves the price the retailer would be charged, using the source priority.
 *
 * Implemented as a single `coalesce` over four lateral sub-queries so the answer
 * is a consistent snapshot. `source` is returned for the admin preview screen,
 * which must be able to explain WHICH row produced the number.
 */
export async function resolveEffectivePrice(
  db: Queryable,
  input: { productId: string; retailerId: string; at?: Date | null }
): Promise<EffectivePrice> {
  const [row] = await db.query<{
    retailer_price: number | null;
    scheme_price: number | null;
    area_price: number | null;
    base_price: number | null;
  }>(
    `with retailer as (
       select area_id from business.retailers where id = $2::uuid
     ), candidate as (
       select
         (select p.price::float8 from business.price_lists p
           where p.product_id = $1::uuid and p.scope = 'retailer'
             and p.retailer_id = $2::uuid and p.is_active
             and coalesce($3::timestamptz, now()) >= p.valid_from
             and coalesce($3::timestamptz, now()) < coalesce(p.valid_to, 'infinity'::timestamptz)
           order by p.priority desc, p.valid_from desc limit 1) as retailer_price,
         (select p.price::float8 from business.price_lists p
           where p.product_id = $1::uuid and p.scope in ('scheme','festival') and p.is_active
             and coalesce($3::timestamptz, now()) >= p.valid_from
             and coalesce($3::timestamptz, now()) < coalesce(p.valid_to, 'infinity'::timestamptz)
           order by p.priority desc, p.valid_from desc limit 1) as scheme_price,
         (select p.price::float8 from business.price_lists p
           where p.product_id = $1::uuid and p.scope = 'area'
             and p.area_id = (select area_id from retailer) and p.is_active
             and coalesce($3::timestamptz, now()) >= p.valid_from
             and coalesce($3::timestamptz, now()) < coalesce(p.valid_to, 'infinity'::timestamptz)
           order by p.priority desc, p.valid_from desc limit 1) as area_price,
         (select p.price::float8 from business.price_lists p
           where p.product_id = $1::uuid and p.scope = 'base' and p.is_active
             and coalesce($3::timestamptz, now()) >= p.valid_from
             and coalesce($3::timestamptz, now()) < coalesce(p.valid_to, 'infinity'::timestamptz)
           order by p.priority desc, p.valid_from desc limit 1) as base_price
     )
     select retailer_price, scheme_price, area_price, base_price from candidate`,
    [input.productId, input.retailerId, input.at ?? null]
  );

  if (!row) return { price: null, source: 'none' };
  if (row.retailer_price !== null) return { price: row.retailer_price, source: 'retailer' };
  if (row.scheme_price !== null) return { price: row.scheme_price, source: 'scheme' };
  if (row.area_price !== null) return { price: row.area_price, source: 'area' };
  if (row.base_price !== null) return { price: row.base_price, source: 'base' };
  return { price: null, source: 'none' };
}

// ---------------------------------------------------------------------------
// Category tier prices (per pack)
// ---------------------------------------------------------------------------

export interface TierPriceRow {
  id: string;
  productPackId: string;
  retailerCategory: RetailerCategory;
  pricePerPiece: number;
  isActive: boolean;
}

export async function listTierPrices(db: Queryable, productPackId: string): Promise<TierPriceRow[]> {
  return db.query<TierPriceRow>(
    `select id, product_pack_id as "productPackId",
            retailer_category as "retailerCategory",
            price_per_piece::float8 as "pricePerPiece", is_active as "isActive"
       from business.product_tier_prices
      where product_pack_id = $1::uuid
      order by retailer_category`,
    [productPackId]
  );
}

export interface UpsertTierPriceInput {
  productPackId: string;
  retailerCategory: RetailerCategory;
  pricePerPiece: number;
  createdBy?: string | null;
}

/**
 * Inserts or updates one (pack, category) price.
 *
 * Concurrency: the unique index on (product_pack_id, retailer_category) makes two
 * simultaneous upserts serialise on the same row; the later one wins, and neither
 * can create a duplicate. The check constraint rejects a negative price.
 */
export async function upsertTierPrice(
  db: Queryable,
  input: UpsertTierPriceInput
): Promise<{ id: string }> {
  if (!Number.isFinite(input.pricePerPiece) || input.pricePerPiece < 0) {
    throw new BusinessRuleError('invalid_price', 'A price must be zero or a positive amount.');
  }
  const [row] = await db.query<{ id: string }>(
    `insert into business.product_tier_prices
       (product_pack_id, retailer_category, price_per_piece, created_by)
     values ($1::uuid, $2::business.retailer_category, $3, $4::uuid)
     on conflict (product_pack_id, retailer_category) do update
       set price_per_piece = excluded.price_per_piece,
           is_active = true,
           updated_by = excluded.created_by,
           updated_at = now()
     returning id`,
    [input.productPackId, input.retailerCategory, input.pricePerPiece, input.createdBy ?? null]
  );
  if (!row) throw new Error('tier price upsert returned no row');
  return { id: row.id };
}

// ---------------------------------------------------------------------------
// Schemes
// ---------------------------------------------------------------------------

export interface SchemeRow {
  id: string;
  name: string;
  description: string | null;
  isFestival: boolean;
  startsAt: string;
  endsAt: string;
  isActive: boolean;
}

export interface CreateSchemeInput {
  name: string;
  description?: string | null;
  isFestival?: boolean;
  startsAt: Date;
  endsAt: Date;
  createdBy?: string | null;
}

export async function listSchemes(
  db: Queryable,
  options: { activeOnly?: boolean; limit?: number } = {}
): Promise<SchemeRow[]> {
  const limit = Math.max(1, Math.min(Math.floor(options.limit ?? 50), 200));
  return db.query<SchemeRow>(
    `select id, name, description, is_festival as "isFestival",
            starts_at as "startsAt", ends_at as "endsAt", is_active as "isActive"
       from business.schemes
      where ($2::boolean or is_active)
      order by starts_at desc
      limit $1`,
    [limit, options.activeOnly === false]
  );
}

export async function createScheme(db: Queryable, input: CreateSchemeInput): Promise<{ id: string }> {
  if (input.endsAt <= input.startsAt) {
    throw new BusinessRuleError('invalid_scheme_window', 'A scheme must end after it starts.');
  }
  const [row] = await db.query<{ id: string }>(
    `insert into business.schemes
       (name, description, is_festival, starts_at, ends_at, created_by)
     values ($1, $2, $3, $4, $5, $6::uuid)
     returning id`,
    [
      input.name.trim(),
      input.description ?? null,
      input.isFestival ?? false,
      input.startsAt,
      input.endsAt,
      input.createdBy ?? null,
    ]
  );
  if (!row) throw new Error('scheme insert returned no row');
  return { id: row.id };
}
