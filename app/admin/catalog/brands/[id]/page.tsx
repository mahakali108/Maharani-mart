import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ExternalLink, ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { throwIfReadFailed } from '@/lib/supabase/read-guard';
import { requirePagePermission } from '@/lib/admin/guard';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { BrandShowcaseForm } from '@/components/admin/brand-showcase-form';

interface BrandDetail {
  id: string;
  name: string;
  logo_url: string | null;
  cover_url: string | null;
  description: string | null;
  is_featured: boolean | null;
  display_order: number | null;
  promo_headline: string | null;
  promo_body: string | null;
  promo_cta_label: string | null;
  promo_link_url: string | null;
  is_active: boolean;
}

/**
 * Brand editor (PART 2) — identity, artwork, showcase position and promotion.
 *
 * Guarded by `master_data.manage`, which is the same permission the brand
 * mutations require on the server and the same one RLS enforces on `brands` for
 * staff. A retailer hitting this URL is refused before any row is read.
 *
 * The "preview" link opens the real storefront brand page, so an operator can
 * check the result without guessing — but only when the brand is active, because
 * an inactive brand is (correctly) 404 to shoppers.
 */
export default async function EditBrandPage({ params: paramsPromise }: { params: Promise<{ id: string }> }) {
  const params = await paramsPromise;
  await requirePagePermission('master_data.manage');
  const supabase = await createClient();
  const { data: brand, error: brandError } = await supabase
    .from('brands')
    .select(
      'id, name, logo_url, cover_url, description, is_featured, display_order, promo_headline, promo_body, promo_cta_label, promo_link_url, is_active'
    )
    .eq('id', params.id)
    .single<BrandDetail>();

  // `.single()` also fails when the row is missing (PGRST116); a broken read
  // must not be reported to the operator as a deleted brand.
  throwIfReadFailed(brandError, 'Brand');
  if (!brand) notFound();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href="/admin/catalog/brands" className="text-xs font-semibold text-ink-500 hover:text-ink-800">
            ← All brands
          </Link>
          <h1 className="mt-1 truncate text-2xl font-semibold text-ink-950">{brand.name}</h1>
          <p className="mt-1 text-sm text-ink-500">
            {brand.is_active ? 'Active — visible in the storefront brand showcase.' : 'Inactive — hidden from shoppers.'}
          </p>
        </div>
        {brand.is_active ? (
          <Link
            href={`/retailer/brands/${brand.id}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 text-xs font-semibold text-ink-700 transition hover:border-primary-200 hover:text-primary-700"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open the live brand page
          </Link>
        ) : (
          <p className="inline-flex items-center gap-1.5 rounded-lg bg-ink-100 px-3 py-2 text-[11px] font-medium text-ink-600">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" /> Activate the brand to preview it on the storefront.
          </p>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Brand details</CardTitle>
        </CardHeader>
        <div className="p-4 pt-0 sm:p-5 sm:pt-0">
          <BrandShowcaseForm
            mode="edit"
            brandId={brand.id}
            values={{
              name: brand.name,
              logoUrl: brand.logo_url,
              coverUrl: brand.cover_url,
              description: brand.description,
              isFeatured: brand.is_featured,
              displayOrder: brand.display_order,
              promoHeadline: brand.promo_headline,
              promoBody: brand.promo_body,
              promoCtaLabel: brand.promo_cta_label,
              promoLinkUrl: brand.promo_link_url,
            }}
          />
        </div>
      </Card>
    </div>
  );
}
