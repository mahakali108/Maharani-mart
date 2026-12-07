import 'server-only';

import type { createClient } from '@/lib/supabase/server';

/**
 * CATEGORY / PRODUCT SALE-SCOPE GATE
 * ----------------------------------
 * The owner reported: “The selected category could not be verified for
 * compliance.” That single string was returned for THREE unrelated situations:
 *
 *   (a) the category row genuinely does not exist (or the read failed);
 *   (b) the category exists but its compliance scope has not been decided;
 *   (c) the caller's session could not read the category at all.
 *
 * The product form told the operator “could not be verified”, which is not
 * actionable and looks like a broken product form even when the real cause is
 * “this category has no classification yet”. This module reports the exact
 * missing field, and — importantly — treats an unclassified category as a
 * *configuration* problem the Super Admin fixes in the catalog screen, not as
 * a reason to refuse unrelated products.
 *
 * Nothing here infers a scope from a category or product name. A name is not a
 * legal classification; `food_blocked` is refused absolutely.
 */

/** The only product scopes that may contain saleable retail products. */
export const ALLOWED_CATALOG_SCOPES = ['cosmetics', 'fmcg'] as const;
export type AllowedCatalogScope = (typeof ALLOWED_CATALOG_SCOPES)[number];

export type CategoryScopeDecision =
  | 'cosmetics'
  | 'fmcg'
  | 'food_blocked'
  | 'unapproved';

export const CATEGORY_SCOPE_LABELS: Record<CategoryScopeDecision, string> = {
  cosmetics: 'Cosmetics',
  fmcg: 'FMCG (non-food)',
  food_blocked: 'Food — not sold on this platform',
  unapproved: 'Not classified yet',
};

export const CATEGORY_SCOPE_HINTS: Record<CategoryScopeDecision, string> = {
  cosmetics: 'Cosmetics and personal-care categories. Requires a recorded scope reason.',
  fmcg: 'Non-food fast-moving consumer goods. Requires a recorded scope reason.',
  food_blocked: 'Food and beverages are outside this marketplace’s stated scope.',
  unapproved: 'Draft taxonomy. A Super Admin must classify it before products can be published.',
};

type CategoryComplianceRow = {
  id: string;
  name: string | null;
  is_active: boolean;
  compliance_scope: string | null;
};

export type ComplianceGate =
  | { ok: true; scope: AllowedCatalogScope }
  | {
      ok: false;
      error: string;
      /** The exact column the operator must fix, for a field-level message. */
      field:
        | 'categoryId'
        | 'categories.compliance_scope'
        | 'categories.is_active'
        | 'categories.compliance_scope_reason';
      /** Machine-readable cause so the UI can offer the fix, not just complain. */
      cause: 'missing' | 'inactive' | 'unapproved_scope' | 'food_blocked' | 'unsupported_scope' | 'unreadable';
    };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Friendly server-action guard for product form/import callers.
 *
 * Database triggers in 0086 remain the final authority; this only turns a raw
 * Postgres refusal into a message naming the field that is actually missing.
 */
export async function checkAllowedCatalogCategory(
  supabase: Awaited<ReturnType<typeof createClient>>,
  categoryId: string
): Promise<ComplianceGate> {
  // The typed client's builder is narrowed locally so this module does not
  // depend on the generated database types for a three-column read.
  const categories = supabase.from('categories' as never) as unknown as {
    select: (columns: string) => {
      eq: (column: 'id', value: string) => {
        maybeSingle: <T>() => Promise<{ data: T | null; error: { message: string } | null }>;
      };
    };
  };
  const id = (categoryId ?? '').trim();
  if (!id) {
    return {
      ok: false,
      error: 'Select a category before saving the product.',
      field: 'categoryId',
      cause: 'missing',
    };
  }
  // A non-UUID id can never match a row; say so instead of reporting a failed
  // compliance lookup, which sent operators hunting for a configuration bug.
  if (!UUID_RE.test(id)) {
    return {
      ok: false,
      error: 'The selected category identifier is not valid. Reload the product form and pick the category again.',
      field: 'categoryId',
      cause: 'missing',
    };
  }

  const { data, error } = await categories
    .select('id, name, is_active, compliance_scope')
    .eq('id', id)
    .maybeSingle<CategoryComplianceRow>();

  if (error) {
    return {
      ok: false,
      error: `The category could not be read (${error.message}). Check that the category still exists and try again.`,
      field: 'categories.compliance_scope',
      cause: 'unreadable',
    };
  }
  if (!data) {
    return {
      ok: false,
      error: 'That category no longer exists. Pick another category.',
      field: 'categories.compliance_scope',
      cause: 'missing',
    };
  }
  if (!data.is_active) {
    return {
      ok: false,
      error: `The category “${data.name ?? data.id}” is inactive. Activate it in Categories & Brands, or pick another category.`,
      field: 'categories.is_active',
      cause: 'inactive',
    };
  }

  const scope = (data.compliance_scope ?? 'unapproved') as CategoryScopeDecision;
  if (scope === 'food_blocked') {
    return {
      ok: false,
      error: `“${data.name ?? data.id}” is classified as food, which this marketplace does not sell. Choose a cosmetics or non-food FMCG category.`,
      field: 'categories.compliance_scope',
      cause: 'food_blocked',
    };
  }
  if (scope === 'unapproved') {
    return {
      ok: false,
      error: `The category “${data.name ?? data.id}” has no compliance classification yet (comment: categories.compliance_scope is “unapproved”, and categories.compliance_scope_reason is empty). A Super Admin must classify it as Cosmetics or FMCG, with a reason, on the category’s edit screen.`,
      field: 'categories.compliance_scope_reason',
      cause: 'unapproved_scope',
    };
  }
  if (!ALLOWED_CATALOG_SCOPES.includes(scope as AllowedCatalogScope)) {
    return {
      ok: false,
      error: `The category “${data.name ?? data.id}” has an unrecognised compliance scope (“${scope}”). A Super Admin must set it to Cosmetics or FMCG.`,
      field: 'categories.compliance_scope',
      cause: 'unsupported_scope',
    };
  }

  return { ok: true, scope: scope as AllowedCatalogScope };
}

/**
 * Publication preflight. It is intentionally duplicated by the product
 * trigger so direct PostgREST, import, mobile, service-role and future APIs
 * cannot bypass it. The message now says which review is missing rather than
 * asserting a generic "compliance" failure.
 */
export async function checkProductCanBeSold(
  supabase: Awaited<ReturnType<typeof createClient>>,
  productId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rpc = supabase.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: unknown | null }>;
  const { data, error } = await rpc('product_is_sale_eligible', { p_product_id: productId });
  if (error || data !== true) {
    return {
      ok: false,
      error:
        'This product cannot be published yet. It needs (1) a category classified as Cosmetics or FMCG by a Super Admin and (2) an approved, unexpired product compliance review on the product page. Both are recorded there, not in a platform-wide checklist.',
    };
  }
  return { ok: true };
}

/** Same preflight for offer writers; activation/moderation/order triggers remain authoritative. */
export async function checkSellerCanTrade(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sellerId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rpc = supabase.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>
  ) => Promise<{ data: unknown; error: unknown | null }>;
  const { data, error } = await rpc('seller_is_trade_eligible', { p_seller_id: sellerId });
  if (error || data !== true) {
    return {
      ok: false,
      error: 'This seller has no approved, unexpired seller compliance review, so it cannot publish or fulfil new marketplace offers.',
    };
  }
  return { ok: true };
}
