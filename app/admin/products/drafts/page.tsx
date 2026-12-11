import { createClient } from '@/lib/supabase/server';
import { requirePagePermission } from '@/lib/admin/guard';
import { can } from '@/lib/permissions/permissions';
import { ReadFailureNotice } from '@/components/ui/read-failure-notice';
import { ProductDraftsPanel, type DraftRowView } from '@/components/admin/product-drafts-panel';

/**
 * /admin/products/drafts — the Business Admin's proposal queue (0130, D-07).
 *
 * SUPER ADMIN  sees every draft, plus the review panel that is the only way a
 *              product is published.
 * BUSINESS ADMIN sees only his own drafts (RLS enforces that too) and has no
 *              approval control.
 * ANY OTHER ROLE is redirected to /unauthorized by `requirePagePermission`.
 */
export const dynamic = 'force-dynamic';

/** Row shapes are asserted explicitly: this repo's supabase-js build resolves
 * `from()` row types to `never` (see the `as unknown as never` casts in
 * lib/admin/*), so a cast next to the query is the house style. */
interface LookupRow {
  id: string;
  name: string;
}

interface DraftQueryRow {
  id: string;
  status: DraftRowView['status'];
  name: string;
  unit: string;
  description: string | null;
  pack_notes: string | null;
  proposed_hsn_code: string | null;
  proposed_mrp: number | null;
  image_urls: string[] | null;
  category_id: string | null;
  brand_id: string | null;
  review_note: string | null;
  submitted_at: string | null;
  created_at: string;
  created_by: string;
  categories: { name: string } | null;
  brands: { name: string } | null;
}

export default async function ProductDraftsPage() {
  const user = await requirePagePermission('products.draft');
  const canPublish = can(user.role, 'products.publish');
  const supabase = await createClient();

  const allDrafts = supabase
    .from('product_drafts')
    .select(
      'id, status, name, unit, description, pack_notes, proposed_hsn_code, proposed_mrp, image_urls, category_id, brand_id, review_note, submitted_at, created_at, created_by, categories:category_id(name), brands:brand_id(name)'
    )
    .order('created_at', { ascending: false })
    .limit(50);

  // Belt-and-braces with RLS: the Business Admin's query is scoped to him.
  const query = canPublish ? allDrafts : allDrafts.eq('created_by', user.id);

  // Awaited one by one on purpose: destructuring a Promise.all tuple here loses
  // the row types on this supabase-js version, and an untyped row is how a
  // column rename turns into a blank page instead of a build error.
  const { data: draftRows, error: draftError } = await query;
  const { data: categoryRows } = await supabase
    .from('categories')
    .select('id, name')
    .in('compliance_scope', ['cosmetics', 'fmcg'])
    .order('name');
  const { data: brandRows } = await supabase.from('brands').select('id, name').order('name');

  const drafts: DraftRowView[] = ((draftRows ?? []) as unknown as DraftQueryRow[]).map((row) => ({
    id: row.id,
    status: row.status,
    name: row.name,
    unit: row.unit,
    categoryName: row.categories?.name ?? null,
    brandName: row.brands?.name ?? null,
    description: row.description,
    packNotes: row.pack_notes,
    proposedHsnCode: row.proposed_hsn_code,
    proposedMrp: row.proposed_mrp,
    imageUrls: row.image_urls ?? [],
    categoryId: row.category_id,
    brandId: row.brand_id,
    reviewNote: row.review_note,
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
    isMine: row.created_by === user.id,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-ink-950">Product drafts</h1>
        <p className="mt-1 text-sm text-ink-500">
          {canPublish
            ? 'Proposals sent to you for approval. Approving publishes the product with the price, GST, HSN, cost and SKUs you set here — the author cannot set them.'
            : 'Propose a new product here. The owner sets the price, GST rate, HSN, cost and SKUs and publishes it; you can keep editing until you submit.'}
        </p>
      </div>

      {draftError ? <ReadFailureNotice what="product drafts" /> : null}

      <ProductDraftsPanel
        drafts={drafts}
        categories={((categoryRows ?? []) as unknown as LookupRow[]).map((row) => ({ id: row.id, name: row.name }))}
        brands={((brandRows ?? []) as unknown as LookupRow[]).map((row) => ({ id: row.id, name: row.name }))}
        canPublish={canPublish}
      />
    </div>
  );
}
