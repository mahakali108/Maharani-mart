'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Input as TextAreaInput } from '@/components/ui/input';
import { formatIndiaDate } from '@/lib/datetime/india';
import {
  approveProductDraftAction,
  createProductDraftAction,
  rejectProductDraftAction,
  submitProductDraftAction,
  updateProductDraftAction,
  type DraftPackInput,
} from '@/lib/products/draft-actions';

/**
 * Product drafts UI (migration 0130, owner decision D-07).
 *
 * The Business Admin sees only his own drafts, cannot see price/GST/HSN/cost
 * inputs at all, and gets no approve button. The Super Admin sees the review
 * panel. Neither view is the enforcement boundary — RLS and the workflow RPCs
 * are — but the UI must not offer a control that the database will refuse,
 * because that reads as a malfunction to the person using it.
 */

export interface DraftRowView {
  id: string;
  status: 'draft' | 'submitted' | 'approved' | 'rejected';
  name: string;
  unit: string;
  categoryName: string | null;
  brandName: string | null;
  description: string | null;
  packNotes: string | null;
  proposedHsnCode: string | null;
  proposedMrp: number | null;
  imageUrls: string[];
  categoryId: string | null;
  brandId: string | null;
  reviewNote: string | null;
  submittedAt: string | null;
  createdAt: string;
  isMine: boolean;
}

interface Option {
  id: string;
  name: string;
}

interface Props {
  drafts: DraftRowView[];
  categories: Option[];
  brands: Option[];
  canPublish: boolean;
}

// The design-system contract forbids red/rose/emerald utilities outright
// (tests/design-system-contract.test.ts): attention is amber, and the brand
// primary carries "done".
const STATUS_STYLE: Record<DraftRowView['status'], string> = {
  draft: 'bg-ink-100 text-ink-600',
  submitted: 'bg-amber-50 text-amber-700',
  approved: 'bg-primary-50 text-primary-700',
  rejected: 'bg-amber-100 text-amber-800',
};

const STATUS_LABEL: Record<DraftRowView['status'], string> = {
  draft: 'Draft',
  submitted: 'With the owner',
  approved: 'Published',
  rejected: 'Returned',
};

function emptyDraft() {
  return {
    name: '',
    categoryId: '',
    brandId: '',
    unit: 'pcs',
    description: '',
    packNotes: '',
    proposedHsnCode: '',
    proposedMrp: '',
    imageUrls: '',
  };
}

type DraftFormState = ReturnType<typeof emptyDraft>;

function DraftForm({
  categories,
  brands,
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  categories: Option[];
  brands: Option[];
  initial: DraftFormState;
  submitLabel: string;
  onSubmit: (state: DraftFormState) => Promise<void>;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<DraftFormState>(initial);
  const [pending, startTransition] = useTransition();
  const field = (key: keyof DraftFormState) => ({
    value: form[key],
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((prev) => ({ ...prev, [key]: event.target.value })),
  });

  return (
    <form
      className="grid grid-cols-1 gap-3 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(() => onSubmit(form));
      }}
    >
      <label className="text-sm font-medium text-ink-700 sm:col-span-2">
        Product name
        <Input className="mt-1" required maxLength={160} placeholder="e.g. Glow Up Vitamin C Face Wash 100ml" {...field('name')} />
      </label>
      <label className="text-sm font-medium text-ink-700">
        Category
        <Select className="mt-1" {...field('categoryId')}>
          <option value="">Choose a category…</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="text-sm font-medium text-ink-700">
        Brand
        <Select className="mt-1" {...field('brandId')}>
          <option value="">No brand</option>
          {brands.map((brand) => (
            <option key={brand.id} value={brand.id}>
              {brand.name}
            </option>
          ))}
        </Select>
      </label>
      <label className="text-sm font-medium text-ink-700">
        Unit
        <Input className="mt-1" maxLength={32} placeholder="pcs / box / carton" {...field('unit')} />
      </label>
      <label className="text-sm font-medium text-ink-700">
        Proposed MRP (₹) — for the owner to confirm
        <Input className="mt-1" inputMode="decimal" placeholder="e.g. 199" {...field('proposedMrp')} />
      </label>
      <label className="text-sm font-medium text-ink-700">
        Proposed HSN code — for the owner to confirm
        <Input className="mt-1" maxLength={20} placeholder="Leave blank if unsure" {...field('proposedHsnCode')} />
      </label>
      <label className="text-sm font-medium text-ink-700">
        Image links (comma separated)
        <Input className="mt-1" placeholder="https://…" {...field('imageUrls')} />
      </label>
      <label className="text-sm font-medium text-ink-700 sm:col-span-2">
        Description
        <TextAreaInput className="mt-1" maxLength={2000} {...field('description')} />
      </label>
      <label className="text-sm font-medium text-ink-700 sm:col-span-2">
        Pack notes for the owner
        <TextAreaInput className="mt-1" maxLength={2000} placeholder="e.g. 100ml tube and 200ml pump; 24 pcs per case" {...field('packNotes')} />
      </label>
      <p className="text-xs text-ink-500 sm:col-span-2">
        Price, GST rate, HSN and cost are set by the owner at approval. Anything you write above is a
        proposal only and is never copied onto the product automatically.
      </p>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="outline" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

function PackRow({
  index,
  pack,
  onChange,
  onRemove,
  canRemove,
}: {
  index: number;
  pack: DraftPackInput;
  onChange: (next: DraftPackInput) => void;
  onRemove: () => void;
  canRemove: boolean;
}) {
  const text = (key: keyof DraftPackInput) => ({
    value: (pack[key] ?? '').toString(),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      const raw = event.target.value;
      const numeric = ['unitsPerCase', 'basePrice', 'casePrice', 'mrp', 'ptr', 'wholesalePrice', 'costPrice', 'moq', 'stockQuantity'].includes(
        key as string
      );
      onChange({ ...pack, [key]: numeric ? raw : raw } as DraftPackInput);
    },
  });

  return (
    <div className="grid grid-cols-2 gap-2 rounded-xl border border-ink-200 p-3 sm:grid-cols-4">
      <label className="text-xs font-medium text-ink-600">
        Pack name
        <Input className="mt-1" placeholder="100ml" {...text('packName')} />
      </label>
      <label className="text-xs font-medium text-ink-600">
        Pack SKU
        <Input className="mt-1" placeholder="MK-NEW-100" {...text('packSkuCode')} />
      </label>
      <label className="text-xs font-medium text-ink-600">
        Units / case
        <Input className="mt-1" inputMode="numeric" {...text('unitsPerCase')} />
      </label>
      <label className="text-xs font-medium text-ink-600">
        Base price ₹
        <Input className="mt-1" inputMode="decimal" {...text('basePrice')} />
      </label>
      <label className="text-xs font-medium text-ink-600">
        Case price ₹
        <Input className="mt-1" inputMode="decimal" {...text('casePrice')} />
      </label>
      <label className="text-xs font-medium text-ink-600">
        MRP ₹
        <Input className="mt-1" inputMode="decimal" {...text('mrp')} />
      </label>
      <label className="text-xs font-medium text-ink-600">
        Cost ₹ (owner only)
        <Input className="mt-1" inputMode="decimal" {...text('costPrice')} />
      </label>
      <div className="flex items-end">
        {canRemove ? (
          <Button type="button" variant="outline" onClick={onRemove}>
            Remove
          </Button>
        ) : (
          <span className="text-xs text-ink-400">Pack {index + 1}</span>
        )}
      </div>
    </div>
  );
}

function ApprovePanel({ draft, onDone }: { draft: DraftRowView; onDone: (message: string, ok: boolean) => void }) {
  const [skuCode, setSkuCode] = useState('');
  const [basePrice, setBasePrice] = useState('');
  const [gstPercent, setGstPercent] = useState('');
  const [hsnCode, setHsnCode] = useState(draft.proposedHsnCode ?? '');
  const [costPrice, setCostPrice] = useState('');
  const [note, setNote] = useState('');
  const [packs, setPacks] = useState<DraftPackInput[]>([
    {
      packName: '',
      packSkuCode: '',
      unitsPerCase: 1,
      basePrice: 0,
      casePrice: 0,
      mrp: draft.proposedMrp ?? null,
    },
  ]);
  const [pending, startTransition] = useTransition();

  const num = (value: unknown): number | null => {
    const parsed = Number(String(value ?? '').trim());
    return String(value ?? '').trim() === '' || !Number.isFinite(parsed) ? null : parsed;
  };

  const approve = () => {
    startTransition(async () => {
      const result = await approveProductDraftAction({
        draftId: draft.id,
        skuCode,
        basePrice: num(basePrice) ?? Number.NaN,
        gstPercent: num(gstPercent) ?? Number.NaN,
        hsnCode,
        costPrice: num(costPrice),
        packs: packs.map((pack) => ({
          ...pack,
          unitsPerCase: num(pack.unitsPerCase) ?? 1,
          basePrice: num(pack.basePrice) ?? Number.NaN,
          casePrice: num(pack.casePrice) ?? Number.NaN,
          mrp: num(pack.mrp),
          ptr: num(pack.ptr),
          wholesalePrice: num(pack.wholesalePrice),
          costPrice: num(pack.costPrice),
          moq: num(pack.moq),
          stockQuantity: num(pack.stockQuantity),
        })),
      });
      onDone(result.error ?? result.message ?? 'Done.', result.success);
    });
  };

  const reject = () => {
    startTransition(async () => {
      const result = await rejectProductDraftAction(draft.id, note);
      onDone(result.error ?? result.message ?? 'Done.', result.success);
    });
  };

  return (
    <div className="mt-3 space-y-3 rounded-xl bg-ink-50 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Owner approval — sets the protected fields</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-xs font-medium text-ink-600">
          Product SKU
          <Input className="mt-1" value={skuCode} onChange={(event) => setSkuCode(event.target.value)} placeholder="MK-GLOW-100" />
        </label>
        <label className="text-xs font-medium text-ink-600">
          Base price ₹
          <Input className="mt-1" value={basePrice} onChange={(event) => setBasePrice(event.target.value)} inputMode="decimal" />
        </label>
        <label className="text-xs font-medium text-ink-600">
          GST %
          <Input className="mt-1" value={gstPercent} onChange={(event) => setGstPercent(event.target.value)} inputMode="decimal" />
        </label>
        <label className="text-xs font-medium text-ink-600">
          HSN code
          <Input className="mt-1" value={hsnCode} onChange={(event) => setHsnCode(event.target.value)} placeholder="Owner-confirmed only" />
        </label>
        <label className="text-xs font-medium text-ink-600">
          Cost price ₹
          <Input className="mt-1" value={costPrice} onChange={(event) => setCostPrice(event.target.value)} inputMode="decimal" />
        </label>
        <label className="text-xs font-medium text-ink-600">
          Note back to the author (used if you return it)
          <Input className="mt-1" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
      <div className="space-y-2">
        {packs.map((pack, index) => (
          <PackRow
            key={index}
            index={index}
            pack={pack}
            canRemove={packs.length > 1}
            onChange={(next) => setPacks((prev) => prev.map((item, i) => (i === index ? next : item)))}
            onRemove={() => setPacks((prev) => prev.filter((_, i) => i !== index))}
          />
        ))}
        <Button type="button" variant="outline" onClick={() => setPacks((prev) => [...prev, { packName: '', packSkuCode: '', unitsPerCase: 1, basePrice: 0, casePrice: 0 }])}>
          Add another pack
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={approve} disabled={pending}>
          {pending ? 'Working…' : 'Approve & publish'}
        </Button>
        <Button type="button" variant="outline" onClick={reject} disabled={pending}>
          Return to author
        </Button>
      </div>
      <p className="text-xs text-ink-500">
        Publishing adds the product to the catalogue as <strong>inactive</strong>. It becomes visible to retailers only
        after the Cosmetics/FMCG compliance review and activation.
      </p>
    </div>
  );
}

export function ProductDraftsPanel({ drafts, categories, brands, canPublish }: Props) {
  const router = useRouter();
  const [showCreate, setShowCreate] = useState(drafts.length === 0);
  const [editing, setEditing] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [, startTransition] = useTransition();

  const done = (message: string, ok: boolean) => {
    setFeedback({ ok, message });
    setReviewing(null);
    setEditing(null);
    router.refresh();
  };

  const create = async (form: DraftFormState) => {
    const result = await createProductDraftAction({
      name: form.name,
      categoryId: form.categoryId || null,
      brandId: form.brandId || null,
      unit: form.unit,
      description: form.description,
      packNotes: form.packNotes,
      proposedHsnCode: form.proposedHsnCode,
      proposedMrp: form.proposedMrp,
      imageUrls: form.imageUrls.split(',').map((url) => url.trim()).filter(Boolean),
    });
    if (result.success) {
      setShowCreate(false);
      setFeedback({ ok: true, message: result.message ?? 'Draft saved.' });
      router.refresh();
    } else {
      setFeedback({ ok: false, message: result.error ?? 'Could not save the draft.' });
    }
  };

  const update = async (id: string, form: DraftFormState) => {
    const result = await updateProductDraftAction({
      id,
      name: form.name,
      categoryId: form.categoryId || null,
      brandId: form.brandId || null,
      unit: form.unit,
      description: form.description,
      packNotes: form.packNotes,
      proposedHsnCode: form.proposedHsnCode,
      proposedMrp: form.proposedMrp,
      imageUrls: form.imageUrls.split(',').map((url) => url.trim()).filter(Boolean),
    });
    if (result.success) done(result.message ?? 'Draft updated.', true);
    else setFeedback({ ok: false, message: result.error ?? 'Could not update the draft.' });
  };

  const submit = (id: string) => {
    startTransition(async () => {
      const result = await submitProductDraftAction(id);
      done(result.error ?? result.message ?? 'Sent.', result.success);
    });
  };

  return (
    <div className="space-y-4">
      {feedback ? (
        <div
          className={
            feedback.ok
              ? 'rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-800'
              : 'rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800'
          }
          role="status"
        >
          {feedback.message}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-500">
          A draft is a proposal. Only the owner approves it, and only the owner sets price, GST, HSN, cost and SKUs.
        </p>
        <Button type="button" variant="outline" onClick={() => setShowCreate((open) => !open)}>
          {showCreate ? 'Hide new draft' : 'New draft'}
        </Button>
      </div>

      {showCreate ? (
        <Card>
          <h2 className="mb-3 text-base font-semibold text-ink-900">New product draft</h2>
          <DraftForm
            categories={categories}
            brands={brands}
            initial={emptyDraft()}
            submitLabel="Save draft"
            onSubmit={create}
            onCancel={() => setShowCreate(false)}
          />
        </Card>
      ) : null}

      {drafts.length === 0 ? (
        <Card>
          <p className="text-sm text-ink-500">No product drafts yet.</p>
        </Card>
      ) : null}

      {drafts.map((draft) => {
        const editable = draft.isMine && (draft.status === 'draft' || draft.status === 'rejected');
        return (
          <Card key={draft.id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-ink-900">{draft.name}</h3>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[draft.status]}`}>
                    {STATUS_LABEL[draft.status]}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink-500">
                  {[draft.categoryName, draft.brandName, draft.unit].filter(Boolean).join(' · ')} · created{' '}
                  {formatIndiaDate(draft.createdAt)}
                  {draft.submittedAt ? ` · submitted ${formatIndiaDate(draft.submittedAt)}` : ''}
                </p>
                {draft.packNotes ? <p className="mt-1 text-sm text-ink-600">{draft.packNotes}</p> : null}
                {draft.proposedHsnCode || draft.proposedMrp !== null ? (
                  <p className="mt-1 text-xs text-ink-500">
                    Author’s proposal (not applied):{' '}
                    {[draft.proposedHsnCode ? `HSN ${draft.proposedHsnCode}` : null, draft.proposedMrp !== null ? `MRP ₹${draft.proposedMrp}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                ) : null}
                {draft.reviewNote ? (
                  <p className="mt-1 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-800">Owner’s note: {draft.reviewNote}</p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {editable ? (
                  <Button type="button" variant="outline" onClick={() => setEditing(editing === draft.id ? null : draft.id)}>
                    {editing === draft.id ? 'Close' : 'Edit'}
                  </Button>
                ) : null}
                {editable ? (
                  <Button type="button" onClick={() => submit(draft.id)}>
                    Submit for review
                  </Button>
                ) : null}
                {canPublish && draft.status === 'submitted' ? (
                  <Button type="button" onClick={() => setReviewing(reviewing === draft.id ? null : draft.id)}>
                    {reviewing === draft.id ? 'Close review' : 'Review & publish'}
                  </Button>
                ) : null}
              </div>
            </div>

            {editing === draft.id ? (
              <div className="mt-3 border-t border-ink-100 pt-3">
                <DraftForm
                  categories={categories}
                  brands={brands}
                  initial={{
                    name: draft.name,
                    categoryId: draft.categoryId ?? '',
                    brandId: draft.brandId ?? '',
                    unit: draft.unit,
                    description: draft.description ?? '',
                    packNotes: draft.packNotes ?? '',
                    proposedHsnCode: draft.proposedHsnCode ?? '',
                    proposedMrp: draft.proposedMrp === null ? '' : String(draft.proposedMrp),
                    imageUrls: draft.imageUrls.join(', '),
                  }}
                  submitLabel="Save changes"
                  onSubmit={(form) => update(draft.id, form)}
                  onCancel={() => setEditing(null)}
                />
              </div>
            ) : null}

            {canPublish && reviewing === draft.id && draft.status === 'submitted' ? (
              <ApprovePanel draft={draft} onDone={done} />
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}
