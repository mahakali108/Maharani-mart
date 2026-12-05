'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, FileUp, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import {
  classifyProductAction,
  saveProductComplianceReviewAction,
  setProductComplianceStatusAction,
  uploadProductEvidenceAction,
} from '@/lib/compliance/product-review-actions';
import type { ComplianceGateReport } from '@/lib/compliance/product-review-query';

/**
 * Compliance gate for one product. Renders the database's actual sale-eligibility
 * verdict and the exact missing items — the product form cannot publish without
 * this, so a stuck draft is explained instead of silently refused.
 *
 * Wording rule: this panel never says "compliant" or "legal". It reports what the
 * platform has recorded and what a reviewer still has to supply.
 */

const EVIDENCE_TYPES = [
  'label_photo',
  'supplier_invoice',
  'source_authorization',
  'manufacturing_licence',
  'import_registration',
  'country_of_origin',
  'product_source_evidence',
] as const;

function label(value: string): string {
  return value.replaceAll('_', ' ');
}

export function ProductCompliancePanel({ report }: { report: ComplianceGateReport }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [evidenceType, setEvidenceType] = useState<string>('label_photo');
  const [reason, setReason] = useState('');
  const [classification, setClassification] = useState<'cosmetics' | 'non_food_fmcg' | 'food_blocked'>(
    report.regulatoryClassification === 'cosmetics'
      ? 'cosmetics'
      : report.regulatoryClassification === 'food_blocked'
        ? 'food_blocked'
        : 'non_food_fmcg',
  );
  const [classifyReason, setClassifyReason] = useState('');

  const scope = report.categoryScope === 'cosmetics' || report.categoryScope === 'fmcg' ? report.categoryScope : null;
  const review = report.review;

  const run = (fn: () => Promise<{ error?: string; success?: string }>) => {
    setMessage(null);
    startTransition(async () => {
      const result = await fn();
      if (result.error) setMessage({ type: 'error', text: result.error });
      else {
        setMessage({ type: 'success', text: result.success ?? 'Saved.' });
        router.refresh();
      }
    });
  };

  const onSubmitReview = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    run(() => saveProductComplianceReviewAction(report.productId, formData));
  };

  const onUpload = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    run(() => uploadProductEvidenceAction(report.productId, evidenceType as never, formData));
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4 text-primary-700" aria-hidden />
            Compliance gate — publication readiness
          </CardTitle>
        </CardHeader>
        <div className="space-y-3 p-4 pt-0 text-sm">
          <div className="grid gap-2 sm:grid-cols-2">
            <p className="text-ink-700">
              Category: <span className="font-medium text-ink-950">{report.categoryName ?? 'None'}</span>
            </p>
            <p className="text-ink-700">
              Scope:{' '}
              <span className="font-medium text-ink-950">
                {scope ? label(scope) : 'Not classified'}
              </span>
            </p>
            <p className="text-ink-700">
              Review: <span className="font-medium text-ink-950">{review ? label(review.review_status) : 'None recorded'}</span>
            </p>
            <p className="text-ink-700">
              Database verdict:{' '}
              <span className={report.saleEligible ? 'font-medium text-mint-700' : 'font-medium text-amber-700'}>
                {report.saleEligible ? 'sale-eligible' : 'not sale-eligible'}
              </span>
            </p>
          </div>

          {report.readyToPublish ? (
            <div className="rounded-lg border border-mint-200 bg-mint-50 p-3 text-mint-800">
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Ready to publish
              </p>
              <p className="mt-1 text-mint-700">
                The review is approved and the evidence is in place. Use the product&apos;s active toggle to publish it.
              </p>
            </div>
          ) : report.blockers.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-800">
              <p className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4" aria-hidden /> This product cannot be published yet
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-700">
                {report.blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Regulatory classification</CardTitle>
        </CardHeader>
        <div className="space-y-3 p-4 pt-0 text-sm">
          <p className="text-ink-600">
            Current: <strong>{label(report.regulatoryClassification)}</strong>. Sale eligibility requires
            this to match the category scope — Cosmetics or Non-food FMCG.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block">
              <span className="font-medium text-ink-900">Classification</span>
              <select
                value={classification}
                onChange={(event) => setClassification(event.target.value as typeof classification)}
                className="mt-1 w-full rounded-lg border border-ink-200 p-2"
              >
                <option value="cosmetics">Cosmetics</option>
                <option value="non_food_fmcg">Non-food FMCG</option>
                <option value="food_blocked">Food (blocked)</option>
              </select>
            </label>
            <label className="block flex-1">
              <span className="font-medium text-ink-900">Reason</span>
              <input
                value={classifyReason}
                onChange={(event) => setClassifyReason(event.target.value)}
                placeholder="Why this classification applies"
                className="mt-1 w-full rounded-lg border border-ink-200 p-2"
              />
            </label>
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={() => run(() => classifyProductAction(report.productId, classification, classifyReason))}
            >
              Save classification
            </Button>
          </div>
          <p className="text-xs text-ink-500">
            This is the platform record of the owner&apos;s classification decision, not a legal determination.
          </p>
        </div>
      </Card>

      {!scope ? (
        <Card>
          <div className="p-4 text-sm text-ink-600">
            Classify this product&apos;s category as <strong>Cosmetics</strong> or <strong>FMCG</strong> in
            Categories before a compliance review can be recorded.
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Record the compliance review</CardTitle>
          </CardHeader>
          <form onSubmit={onSubmitReview} className="space-y-4 p-4 pt-0 text-sm">
            <p className="text-ink-600">
              Saving marks the review <strong>submitted</strong>. Approval is a separate step and is checked
              against the evidence below by the database.
            </p>

            <fieldset className="space-y-2">
              <legend className="font-medium text-ink-900">Applicability</legend>
              {scope === 'cosmetics' ? (
                <>
                  <YesNo name="applicability_batch_expiry_required" label="Batch number and expiry declared on the pack?" />
                  <YesNo name="applicability_manufacturing_licence_required" label="Manufacturing licence applicable?" />
                  <YesNo name="applicability_import_registration_required" label="Imported product (import registration applicable)?" />
                </>
              ) : (
                <YesNo name="applicability_country_of_origin_required" label="Country of origin declared on the pack?" />
              )}
            </fieldset>

            <label className="block">
              <span className="font-medium text-ink-900">Why do these declarations apply?</span>
              <textarea
                name="applicability_reason"
                required
                minLength={3}
                maxLength={2000}
                rows={2}
                defaultValue={review?.applicability_reason ?? ''}
                className="mt-1 w-full rounded-lg border border-ink-200 p-2"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field name="manufacturer_or_importer" label="Manufacturer / importer" defaultValue={review?.manufacturer_or_importer} />
              <Field name="country_of_origin" label="Country of origin" defaultValue={review?.country_of_origin} />
              <Field name="batch_identifier" label="Batch identifier" defaultValue={review?.batch_identifier} />
              <Field name="expiry_date" label="Expiry date" type="date" defaultValue={review?.expiry_date ?? undefined} />
              <Field name="net_contents" label="Net contents" defaultValue={review?.net_contents} />
              <Field name="pack_size" label="Pack size" defaultValue={review?.pack_size} />
              <Field name="net_quantity" label="Net quantity" defaultValue={review?.net_quantity} />
              <Field name="uqc" label="Unit (UQC)" defaultValue={review?.uqc} />
              <Field name="mrp" label="MRP" type="number" defaultValue={review?.mrp ?? undefined} />
              <Field name="selling_price" label="Selling price" type="number" defaultValue={review?.selling_price ?? undefined} />
              <Field name="manufacturing_licence_reference" label="Manufacturing licence reference" defaultValue={review?.manufacturing_licence_reference} />
              <Field name="import_registration_reference" label="Import registration reference" defaultValue={review?.import_registration_reference} />
              <Field name="supplier_invoice_reference" label="Supplier invoice reference" defaultValue={review?.supplier_invoice_reference} />
              <Field name="consumer_care_details" label="Consumer care details" defaultValue={review?.consumer_care_details} />
            </div>

            <label className="block">
              <span className="font-medium text-ink-900">Ingredients</span>
              <textarea name="ingredients" rows={2} defaultValue={review?.ingredients ?? ''} className="mt-1 w-full rounded-lg border border-ink-200 p-2" />
            </label>
            <label className="block">
              <span className="font-medium text-ink-900">Warnings / declarations on pack</span>
              <textarea name="warnings" rows={2} defaultValue={review?.warnings ?? ''} className="mt-1 w-full rounded-lg border border-ink-200 p-2" />
            </label>

            <Button type="submit" disabled={isPending}>
              {isPending ? 'Saving…' : 'Save review as submitted'}
            </Button>
          </form>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Evidence files</CardTitle>
        </CardHeader>
        <div className="space-y-3 p-4 pt-0 text-sm">
          <p className="text-ink-600">
            Files are stored in the private <code>compliance-evidence</code> bucket, never publicly. PNG, JPEG,
            WebP or PDF up to 10 MB.
          </p>
          {report.evidence.length > 0 ? (
            <ul className="divide-y divide-ink-100 rounded-lg border border-ink-100">
              {report.evidence.map((row) => (
                <li key={`${row.evidence_type}-${row.created_at}`} className="flex flex-wrap justify-between gap-2 p-2">
                  <span className="font-medium text-ink-900">{label(row.evidence_type)}</span>
                  <span className="text-ink-500">{row.file_name ?? 'file'}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-500">No evidence uploaded yet.</p>
          )}

          <form onSubmit={onUpload} className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block">
              <span className="font-medium text-ink-900">Evidence type</span>
              <select
                value={evidenceType}
                onChange={(event) => setEvidenceType(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ink-200 p-2"
              >
                {EVIDENCE_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {label(type)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block flex-1">
              <span className="font-medium text-ink-900">File</span>
              <input type="file" name="evidence" required accept="image/png,image/jpeg,image/webp,application/pdf" className="mt-1 w-full rounded-lg border border-ink-200 p-2" />
            </label>
            <Button type="submit" variant="outline" disabled={isPending}>
              <FileUp className="mr-2 h-4 w-4" aria-hidden />
              Upload
            </Button>
          </form>
        </div>
      </Card>

      {review ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Reviewer decision</CardTitle>
          </CardHeader>
          <div className="space-y-3 p-4 pt-0 text-sm">
            <label className="block">
              <span className="font-medium text-ink-900">Reason (required for reject / correction)</span>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                className="mt-1 w-full rounded-lg border border-ink-200 p-2"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={isPending} onClick={() => run(() => setProductComplianceStatusAction(report.productId, 'submitted', reason))}>
                Back to submitted
              </Button>
              <Button type="button" disabled={isPending} onClick={() => run(() => setProductComplianceStatusAction(report.productId, 'approved', reason))}>
                Approve
              </Button>
              <Button type="button" variant="outline" disabled={isPending} onClick={() => run(() => setProductComplianceStatusAction(report.productId, 'correction_required', reason))}>
                Request correction
              </Button>
              <Button type="button" variant="outline" disabled={isPending} onClick={() => run(() => setProductComplianceStatusAction(report.productId, 'rejected', reason))}>
                Reject
              </Button>
            </div>
            <p className="text-xs text-ink-500">
              Approval is validated by the database against the recorded declarations and uploaded evidence. A
              refusal here is the database&apos;s own message, not a UI preference.
            </p>
          </div>
        </Card>
      ) : null}

      {message ? (
        <div
          role="status"
          className={
            message.type === 'error'
              ? 'rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800'
              : 'rounded-lg border border-mint-200 bg-mint-50 p-3 text-sm text-mint-800'
          }
        >
          {message.text}
        </div>
      ) : null}
    </div>
  );
}

function YesNo({ name, label: text }: { name: string; label: string }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-100 p-2">
      <span className="text-ink-800">{text}</span>
      <select name={name} required defaultValue="" className="rounded-lg border border-ink-200 p-1">
        <option value="" disabled>
          Choose…
        </option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    </label>
  );
}

function Field({
  name,
  label: text,
  type = 'text',
  defaultValue,
}: {
  name: string;
  label: string;
  type?: string;
  defaultValue?: string | number | null;
}) {
  return (
    <label className="block">
      <span className="font-medium text-ink-900">{text}</span>
      <input
        name={name}
        type={type}
        step={type === 'number' ? '0.01' : undefined}
        defaultValue={defaultValue ?? undefined}
        className="mt-1 w-full rounded-lg border border-ink-200 p-2"
      />
    </label>
  );
}
