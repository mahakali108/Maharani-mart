import 'server-only';
import { createClient } from '@/lib/supabase/server';

/**
 * Read side of the product compliance workflow.
 *
 * The point of this module is to answer ONE question the operator actually asks:
 * "why can I not publish this product yet, and what exactly is missing?" 0086
 * enforces approval in the database; this turns that enforcement into a
 * checklist instead of an opaque refusal.
 */

export interface EvidenceRow {
  evidence_type: string;
  file_name: string | null;
  created_at: string;
}

export interface ReviewRow {
  review_status: string;
  category_scope: string;
  applicability: Record<string, unknown>;
  applicability_reason: string;
  manufacturer_or_importer: string | null;
  country_of_origin: string | null;
  batch_identifier: string | null;
  expiry_date: string | null;
  net_contents: string | null;
  ingredients: string | null;
  warnings: string | null;
  manufacturing_licence_reference: string | null;
  import_registration_reference: string | null;
  supplier_invoice_reference: string | null;
  mrp: number | null;
  selling_price: number | null;
  net_quantity: string | null;
  uqc: string | null;
  pack_size: string | null;
  consumer_care_details: string | null;
  review_reason: string | null;
  expires_at: string | null;
}

export interface ComplianceGateReport {
  productId: string;
  productName: string;
  categoryName: string | null;
  categoryScope: string | null;
  /** products.regulatory_classification (0087). 'unclassified' blocks sale. */
  regulatoryClassification: string;
  review: ReviewRow | null;
  evidence: EvidenceRow[];
  saleEligible: boolean;
  /** Human-readable reasons the product cannot be published yet. Empty = ready. */
  blockers: string[];
  /** True when the product only needs its active toggle flipped. */
  readyToPublish: boolean;
  failed: boolean;
}

const REQUIRED_EVIDENCE: Record<'cosmetics' | 'fmcg', string[]> = {
  cosmetics: ['label_photo', 'supplier_invoice'],
  fmcg: ['label_photo'],
};

function nonEmpty(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function getProductComplianceGate(productId: string): Promise<ComplianceGateReport> {
  const supabase = await createClient();

  const [productRes, reviewRes, evidenceRes, eligibleRes] = await Promise.all([
    supabase
      .from('products' as never)
      .select('id, name, is_active, regulatory_classification, categories ( name, compliance_scope )')
      .eq('id', productId)
      .maybeSingle<{
        id: string;
        name: string;
        is_active: boolean;
        regulatory_classification: string;
        categories: { name: string; compliance_scope: string } | null;
      }>(),
    supabase
      .from('product_compliance_reviews' as never)
      .select(
        'review_status, category_scope, applicability, applicability_reason, manufacturer_or_importer, country_of_origin, batch_identifier, expiry_date, net_contents, ingredients, warnings, manufacturing_licence_reference, import_registration_reference, supplier_invoice_reference, mrp, selling_price, net_quantity, uqc, pack_size, consumer_care_details, review_reason, expires_at',
      )
      .eq('product_id', productId)
      .maybeSingle<ReviewRow>(),
    supabase
      .from('product_compliance_evidence' as never)
      .select('evidence_type, file_name, created_at')
      .eq('product_id', productId)
      .is('seller_id', null)
      .order('created_at', { ascending: false }),
    supabase.rpc('product_is_sale_eligible' as never, { p_product_id: productId } as never),
  ]);

  const product = productRes.data;
  const failed = Boolean(productRes.error || reviewRes.error);
  if (!product) {
    return {
      productId,
      productName: 'Unknown product',
      categoryName: null,
      categoryScope: null,
      regulatoryClassification: 'unclassified',
      review: null,
      evidence: [],
      saleEligible: false,
      blockers: ['The product could not be read.'],
      readyToPublish: false,
      failed: true,
    };
  }

  const categoryScope = product.categories?.compliance_scope ?? null;
  const review = reviewRes.data ?? null;
  const evidence = (evidenceRes.data ?? []) as EvidenceRow[];
  const eligible = eligibleRes.data === true;
  const blockers: string[] = [];

  if (!categoryScope || (categoryScope !== 'cosmetics' && categoryScope !== 'fmcg')) {
    blockers.push(
      'The category has no Cosmetics/FMCG compliance classification. Classify the category first.',
    );
  }
  const classification = product.regulatory_classification ?? 'unclassified';
  if (classification === 'unclassified') {
    blockers.push(
      'The product has no regulatory classification. Classify it as Cosmetics or Non-food FMCG — 0087 requires this before a product can be sold.',
    );
  } else if (classification === 'food_blocked') {
    blockers.push('The product is classified as food, which this business does not sell.');
  } else if (
    categoryScope === 'cosmetics' && classification !== 'cosmetics'
  ) {
    blockers.push('The product classification does not match its Cosmetics category.');
  } else if (
    categoryScope === 'fmcg' && classification !== 'non_food_fmcg'
  ) {
    blockers.push('The product classification does not match its FMCG category.');
  }
  if (!review) {
    blockers.push('No compliance review has been recorded for this product.');
  } else {
    if (review.review_status !== 'approved') {
      blockers.push(`The compliance review is "${review.review_status.replaceAll('_', ' ')}, not approved.`);
    }
    if (review.expires_at && new Date(review.expires_at).getTime() <= Date.now()) {
      blockers.push('The approved compliance review has expired and must be renewed.');
    }
    if (!nonEmpty(review.applicability_reason)) {
      blockers.push('The reviewer has not recorded an applicability reason.');
    }
    const scope = (categoryScope === 'cosmetics' || categoryScope === 'fmcg' ? categoryScope : null) as
      | 'cosmetics'
      | 'fmcg'
      | null;
    if (scope) {
      const uploaded = new Set(evidence.map((row) => row.evidence_type));
      for (const required of REQUIRED_EVIDENCE[scope]) {
        if (!uploaded.has(required)) {
          blockers.push(`Required evidence is missing: ${required.replaceAll('_', ' ')}.`);
        }
      }
      const flag = (key: string) => review.applicability?.[key] === true;
      if (scope === 'cosmetics') {
        if (flag('manufacturing_licence_required') && !uploaded.has('manufacturing_licence')) {
          blockers.push('A manufacturing licence is marked required but its evidence is missing.');
        }
        if (flag('import_registration_required') && !uploaded.has('import_registration')) {
          blockers.push('Import registration is marked required but its evidence is missing.');
        }
        if (flag('batch_expiry_required') && (!nonEmpty(review.batch_identifier) || !review.expiry_date)) {
          blockers.push('A current batch number and expiry date are required for this cosmetics product.');
        }
      }
      if (scope === 'fmcg') {
        if (flag('country_of_origin_required') && !uploaded.has('country_of_origin')) {
          blockers.push('Country of origin is marked required but its evidence is missing.');
        }
        if (review.mrp === null || review.selling_price === null) {
          blockers.push('MRP and selling price must be recorded on the review.');
        }
      }
    }
  }

  // The database function is the authority; if it disagrees with our checklist we
  // say so instead of claiming the product is ready.
  if (!eligible && blockers.length === 0) {
    blockers.push(
      'The database still reports this product as not sale-eligible. Check the category classification and that the review is approved and unexpired.',
    );
  }

  return {
    productId,
    productName: product.name,
    categoryName: product.categories?.name ?? null,
    categoryScope,
    regulatoryClassification: classification,
    review,
    evidence,
    saleEligible: eligible,
    blockers,
    readyToPublish: eligible && !product.is_active,
    failed,
  };
}
