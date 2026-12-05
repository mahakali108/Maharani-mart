-- ============================================================================
-- 0124: Correct the GST/TCS policy draft without publishing it.
--
-- Migration 0105 is already applied and is immutable. This migration updates
-- only the known, unedited GST policy section rows on DRAFT site pages. It does
-- not alter a published snapshot, publish/unpublish a page, change any order,
-- alter tax fields, or record an approval. If an administrator has customized
-- a draft section, its text is left untouched for manual review.
--
-- Rollback: supabase/rollbacks/0124_correct_tax_policy_draft.down.sql
-- ============================================================================

begin;

do $migration$
declare
  v_page_id uuid;
  v_old_gst text[] := array[
    'Where GST applies, it is charged at the rate that applies to the product and is shown in the order summary and on the invoice.',
    'If you want your GSTIN on the invoice, add the correct GSTIN and registered business name to your account before placing the order. We cannot add or change a GSTIN on an invoice that has already been issued, except as the GST law allows.'
  ]::text[];
  v_old_invoice text[] := array[
    'An invoice or bill is issued for every delivered order by the seller of the goods. There is one seller on this website, Ajay General, so one order is invoiced by that seller and you will not receive invoices from more than one seller for a single order.',
    'The app shows a tax invoice only when the registration and tax details needed for a valid tax invoice are complete. Until then the document is marked as an order summary and is not a tax invoice.',
    'For returns and price corrections, a credit note or revised document is issued as the GST law requires.'
  ]::text[];
begin
  select p.id into v_page_id
    from public.site_pages p
    join public.site_page_admin_notes n on n.page_id = p.id
   where p.slug = 'gst-pricing-invoice'
     and p.status = 'draft'
     and n.review_status = 'owner_review_pending';
  if v_page_id is null then
    raise notice '0124: no GST policy draft found; no content changed.';
    return;
  end if;

  -- Change only the exact seed wording from 0105; owner-customized text is not
  -- overwritten. New wording stays in draft for Super Admin/legal review.
  update public.site_page_sections
     set heading = 'Tax treatment is pending confirmation',
         body = array[
           'The platform does not assert a GST registration status or a GST rate for any product. HSN declarations alone do not establish the applicable rate, and a product name is never used to infer one. Product tax fields are not evidence of a CA-confirmed tax determination.',
           'Until AJAY GENERAL supplies verified issuer particulars and the applicable HSN/product-category rates are documented by its Chartered Accountant and approved through the controlled process, the platform does not issue a GST tax invoice. Existing order amounts remain order records and must not be treated as evidence that a stated GST amount was correctly charged or reported.'
         ]::text[],
         updated_at = now()
   where page_id = v_page_id
     and heading = 'GST'
     and body = v_old_gst;

  update public.site_page_sections
     set heading = 'Order records and tax invoices are different documents',
         body = array[
           'An order confirmation records an order request. A seller payment confirmation records the seller’s own attestation that it received payment directly. Neither document is a tax invoice, a platform payment receipt, proof of GST registration, or an e-invoice acknowledgement.',
           'The seller and proposed invoice issuer is AJAY GENERAL. Maha Bazar by Maharani is the platform identity and is not the seller or invoice issuer. AJAY GENERAL’s registered address, GSTIN, invoice series and all mandatory invoice particulars must be verified before statutory invoice issuance is enabled.',
           'The platform has no GSTN or e-invoice/IRP integration. It does not generate an IRN, e-invoice QR code, or acknowledgement.'
         ]::text[],
         updated_at = now()
   where page_id = v_page_id
     and heading = 'Invoices'
     and body = v_old_invoice;

  update public.site_page_admin_notes
     set owner_decisions = array[
       'Owner input: AJAY GENERAL’s verified GSTIN, registered business address, invoice series/prefix and mandatory particulars, or confirmation that a particular item is not applicable.',
       'CA evidence: written confirmation of applicable GST treatment/rate for each HSN or product category. A CA reference field by itself is not evidence of a written opinion.',
       'Written CA determination of Section 52 TCS applicability, rate, effective date, collection/settlement implementation and filing responsibility. Direct customer payment to AJAY GENERAL does not by itself establish that TCS is inapplicable.',
       'Legal review of these policy terms before any Super Admin publishes them.'
     ]::text[],
     review_status = 'owner_review_pending',
     reviewed_by = null,
     reviewed_at = null,
     updated_at = now()
   where page_id = v_page_id
     and review_status = 'owner_review_pending'
     and owner_decisions = array[
       'GSTIN of the business (the owner reports GST registration; the number has not been supplied, so no tax invoice can be issued yet).',
       'Invoice numbering series and financial-year prefix.',
       'HSN codes and GST rates for every product, confirmed by a Chartered Accountant.',
       'TCS/TDS applicability: the owner and a Chartered Accountant must confirm whether any tax is collectible or deductible at source. TCS under s.52 CGST and TDS under s.194-O arise on third-party marketplace sales, and this website has no third-party sales, so neither should apply — but that conclusion is the CA’s to confirm, not the application’s. Do not assume GST is unnecessary merely because the platform collects no payment.'
     ]::text[];
end;
$migration$;

commit;
