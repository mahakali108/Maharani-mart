'use client';

import { useState } from 'react';
import { useFormState } from 'react-dom';
import { BadgeCheck, Eye, Image as ImageIcon, Sparkles } from 'lucide-react';
import { MediaUploadField } from '@/components/media/media-upload-field';
import { StoredImage } from '@/components/media/stored-image';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SubmitButton } from '@/components/ui/submit-button';
import { createBrandAction, updateBrandAction, type MasterDataFormState } from '@/lib/admin/master-data-actions';
import { brandMonogram } from '@/lib/retailer/brand-showcase';
import { checkBannerDestination } from '@/lib/admin/banner-studio';
import { cn } from '@/lib/utils/cn';

const initialState: MasterDataFormState = null;

export interface BrandShowcaseValues {
  name: string;
  logoUrl?: string | null;
  coverUrl?: string | null;
  description?: string | null;
  isFeatured?: boolean | null;
  displayOrder?: number | null;
  promoHeadline?: string | null;
  promoBody?: string | null;
  promoCtaLabel?: string | null;
  promoLinkUrl?: string | null;
}

/**
 * Brand editor — identity plus the presentation fields the storefront showcase
 * reads.
 *
 * The preview on the right is the REAL card and header layout at the sizes the
 * shop renders, so an operator judges the crop and the copy before saving. Every
 * asset is uploaded by hand: there is no logo generator and no placeholder mark,
 * because a made-up logo would be worse than a monogram of the brand's own
 * initials.
 *
 * The promotional link is validated with the same resolver the banner studio
 * uses; a control that cannot point anywhere is not offered.
 */
export function BrandShowcaseForm({
  mode,
  brandId,
  values,
}: {
  mode: 'create' | 'edit';
  brandId?: string;
  values?: BrandShowcaseValues;
}) {
  const action = mode === 'edit' && brandId ? updateBrandAction.bind(null, brandId) : createBrandAction;
  const [state, formAction] = useFormState(action, initialState);

  const [name, setName] = useState(values?.name ?? '');
  const [logoRef, setLogoRef] = useState(values?.logoUrl ?? '');
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [coverRef, setCoverRef] = useState(values?.coverUrl ?? '');
  const [coverPreview, setCoverPreview] = useState<string | null>(null);
  const [description, setDescription] = useState(values?.description ?? '');
  const [isFeatured, setIsFeatured] = useState(!!values?.isFeatured);
  const [displayOrder, setDisplayOrder] = useState(String(values?.displayOrder ?? 0));
  const [promoHeadline, setPromoHeadline] = useState(values?.promoHeadline ?? '');
  const [promoBody, setPromoBody] = useState(values?.promoBody ?? '');
  const [promoCtaLabel, setPromoCtaLabel] = useState(values?.promoCtaLabel ?? '');
  const [promoLinkUrl, setPromoLinkUrl] = useState(values?.promoLinkUrl ?? '');
  const [logoPickerKey, setLogoPickerKey] = useState(0);
  const [coverPickerKey, setCoverPickerKey] = useState(0);

  const destination = checkBannerDestination(promoLinkUrl);
  const logo = logoPreview ?? logoRef;
  const cover = coverPreview ?? coverRef;
  const monogram = brandMonogram(name || 'Brand');

  return (
    <form action={formAction} className="space-y-5">
      {state?.error ? (
        <div role="alert" className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-700">
          {state.error}
        </div>
      ) : null}
      {state?.success ? (
        <div role="status" className="rounded-xl border border-mint-200 bg-mint-50 px-4 py-3 text-sm text-mint-700">
          {state.success}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
        <div className="space-y-4">
          <section className="rounded-xl border border-ink-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-ink-950">Identity</h2>
            <div className="mt-3 space-y-3">
              <div>
                <Label htmlFor="name">Brand name</Label>
                <Input
                  id="name"
                  name="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Amul, Tata, Parle"
                  minLength={2}
                  maxLength={80}
                  required
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label>Logo</Label>
                  <input type="hidden" name="logoUrl" value={logoRef} />
                  <p className="mb-2 text-[11px] leading-4 text-ink-400">
                    Square-ish PNG/JPG/WebP, up to 2 MB. Shown inside a fixed tile so every brand card lines up.
                  </p>
                  <div className="flex items-center gap-3">
                    <span className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-ink-200 bg-white">
                      {logo ? (
                        <StoredImage src={logo} alt={name || 'Brand logo'} fill sizes="64px" className="object-contain p-1.5" />
                      ) : (
                        <span className="text-sm font-black text-ink-400">{monogram}</span>
                      )}
                    </span>
                    <div className="flex flex-col items-start gap-1">
                      <MediaUploadField
                        key={`logo-${logoPickerKey}`}
                        kind="brand-logo"
                        ownerId={brandId ?? null}
                        label="Upload logo"
                        replaceLabel="Replace logo"
                        hasExisting={logoRef !== ''}
                        onUploaded={(media) => {
                          setLogoRef(media.ref);
                          setLogoPreview(media.url ?? null);
                        }}
                        onPreviewUrls={(urls) => setLogoPreview(urls[0] ?? null)}
                      />
                      {logoRef ? (
                        <button
                          type="button"
                          onClick={() => {
                            setLogoRef('');
                            setLogoPreview(null);
                            setLogoPickerKey((key) => key + 1);
                          }}
                          className="text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                        >
                          Remove logo
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>

                <div>
                  <Label>Cover artwork</Label>
                  <input type="hidden" name="coverUrl" value={coverRef} />
                  <p className="mb-2 text-[11px] leading-4 text-ink-400">
                    Wide banner art for the brand page header, up to 4 MB. Optional.
                  </p>
                  <div className="flex items-center gap-3">
                    <span className="relative flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-ink-200 bg-ink-50">
                      {cover ? (
                        <StoredImage src={cover} alt="Brand cover" fill sizes="96px" className="object-cover" />
                      ) : (
                        <ImageIcon className="h-5 w-5 text-ink-300" aria-hidden="true" />
                      )}
                    </span>
                    <div className="flex flex-col items-start gap-1">
                      <MediaUploadField
                        key={`cover-${coverPickerKey}`}
                        kind="brand-cover"
                        ownerId={brandId ?? null}
                        label="Upload cover"
                        replaceLabel="Replace cover"
                        hasExisting={coverRef !== ''}
                        onUploaded={(media) => {
                          setCoverRef(media.ref);
                          setCoverPreview(media.url ?? null);
                        }}
                        onPreviewUrls={(urls) => setCoverPreview(urls[0] ?? null)}
                      />
                      {coverRef ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCoverRef('');
                            setCoverPreview(null);
                            setCoverPickerKey((key) => key + 1);
                          }}
                          className="text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                        >
                          Remove cover
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <Label htmlFor="description">Description</Label>
                <textarea
                  id="description"
                  name="description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={3}
                  maxLength={1200}
                  placeholder="What this brand is known for — shown on the brand page."
                  className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
                />
                <p className="mt-1 text-[11px] text-ink-400">{description.length}/1200 · optional</p>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-ink-200 bg-white p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-950">
              <BadgeCheck className="h-4 w-4" aria-hidden="true" /> Showcase position
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="displayOrder">Display order</Label>
                <Input
                  id="displayOrder"
                  name="displayOrder"
                  type="number"
                  min={0}
                  max={9999}
                  value={displayOrder}
                  onChange={(event) => setDisplayOrder(event.target.value)}
                />
                <p className="mt-1 text-[11px] leading-4 text-ink-400">
                  Lower numbers come first. Featured brands always lead their own rail.
                </p>
              </div>
              <div>
                <Label>Featured</Label>
                <label
                  className={cn(
                    'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm transition',
                    isFeatured ? 'border-primary-300 bg-primary-50 text-primary-800' : 'border-ink-200 bg-white text-ink-700'
                  )}
                >
                  <input
                    type="checkbox"
                    name="isFeatured"
                    checked={isFeatured}
                    onChange={(event) => setIsFeatured(event.target.checked)}
                    className="h-4 w-4 rounded border-ink-300 text-primary-600"
                  />
                  Show in the Featured brands rail
                </label>
                <p className="mt-1 text-[11px] leading-4 text-ink-400">
                  A real flag on the row — no popularity score is calculated.
                </p>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-ink-200 bg-white p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-ink-950">
              <Sparkles className="h-4 w-4" aria-hidden="true" /> Promotional content (optional)
            </h2>
            <p className="mt-1 text-[11px] leading-4 text-ink-400">
              Shown in the brand page header. Leave blank to show the description alone.
            </p>
            <div className="mt-3 space-y-3">
              <div>
                <Label htmlFor="promoHeadline">Headline</Label>
                <Input
                  id="promoHeadline"
                  name="promoHeadline"
                  value={promoHeadline}
                  onChange={(event) => setPromoHeadline(event.target.value)}
                  maxLength={90}
                  placeholder="e.g. Winter care, up to 25% off"
                />
              </div>
              <div>
                <Label htmlFor="promoBody">Supporting copy</Label>
                <textarea
                  id="promoBody"
                  name="promoBody"
                  value={promoBody}
                  onChange={(event) => setPromoBody(event.target.value)}
                  rows={2}
                  maxLength={280}
                  className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="promoCtaLabel">Button label</Label>
                  <Input
                    id="promoCtaLabel"
                    name="promoCtaLabel"
                    value={promoCtaLabel}
                    onChange={(event) => setPromoCtaLabel(event.target.value)}
                    maxLength={40}
                    placeholder="Shop this brand"
                  />
                </div>
                <div>
                  <Label htmlFor="promoLinkUrl">Button destination</Label>
                  <Input
                    id="promoLinkUrl"
                    name="promoLinkUrl"
                    value={promoLinkUrl}
                    onChange={(event) => setPromoLinkUrl(event.target.value)}
                    placeholder="/retailer/catalog?brand=…"
                  />
                  {promoLinkUrl && !destination.ok ? (
                    <p className="mt-1 text-[11px] font-medium text-amber-800">
                      {destination.message ?? 'That is not a valid destination.'} The button is hidden until it is fixed.
                    </p>
                  ) : promoLinkUrl ? (
                    <p className="mt-1 text-[11px] text-ink-400">Opens {destination.href}</p>
                  ) : null}
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* -------------------------------- PREVIEW ------------------------------- */}
        <div className="lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl border border-ink-200 bg-white p-3">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-800">
              <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Storefront preview
            </p>

            <p className="text-[10px] font-bold uppercase tracking-wide text-ink-400">Brand card</p>
            <div className="mt-1 flex items-start gap-2.5 rounded-xl border border-ink-200 bg-white p-2.5">
              <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-ink-100 bg-ink-50">
                {logo ? (
                  <StoredImage src={logo} alt="" fill sizes="48px" className="object-contain p-1" />
                ) : (
                  <span className="text-xs font-black text-ink-400">{monogram}</span>
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-ink-900">{name || 'Brand name'}</p>
                <p className="line-clamp-2 text-[10px] leading-3 text-ink-500">
                  {promoHeadline || description || 'No description yet.'}
                </p>
              </div>
              {isFeatured ? <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-primary-600" aria-hidden="true" /> : null}
            </div>

            <p className="mt-3 text-[10px] font-bold uppercase tracking-wide text-ink-400">Brand page header</p>
            <div className="mt-1 overflow-hidden rounded-xl border border-ink-200 bg-white">
              <div className="relative h-16 w-full bg-ink-100">
                {cover ? <StoredImage src={cover} alt="" fill sizes="300px" className="object-cover" /> : null}
              </div>
              <div className="flex items-start gap-2 p-2.5">
                <span className="relative -mt-6 flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border-2 border-white bg-white shadow-sm">
                  {logo ? (
                    <StoredImage src={logo} alt="" fill sizes="40px" className="object-contain p-1" />
                  ) : (
                    <span className="text-[10px] font-black text-ink-400">{monogram}</span>
                  )}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-ink-900">{name || 'Brand name'}</p>
                  <p className="line-clamp-2 text-[10px] leading-3 text-ink-500">
                    {description || 'No description yet.'}
                  </p>
                </div>
              </div>
              {promoHeadline || promoBody ? (
                <div className="mx-2.5 mb-2.5 rounded-lg bg-primary-50 px-2 py-1.5">
                  {promoHeadline ? <p className="text-[10px] font-bold text-primary-800">{promoHeadline}</p> : null}
                  {promoBody ? <p className="line-clamp-2 text-[10px] leading-3 text-ink-600">{promoBody}</p> : null}
                  {promoCtaLabel && destination.ok ? (
                    <span className="mt-1 inline-flex rounded-md bg-primary-600 px-2 py-0.5 text-[9px] font-bold text-white">
                      {promoCtaLabel}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>

            <p className="mt-2 text-[10px] leading-4 text-ink-400">
              The monogram is the brand&apos;s own initials — no substitute logo is ever drawn.
            </p>
          </div>
        </div>
      </div>

      <SubmitButton pendingLabel={mode === 'edit' ? 'Saving…' : 'Creating…'}>
        {mode === 'edit' ? 'Save brand' : 'Create brand'}
      </SubmitButton>
    </form>
  );
}
