'use client';

import { useMemo, useState } from 'react';
import { useFormState } from 'react-dom';
import {
  CalendarClock,
  ChevronDown,
  Image as ImageIcon,
  LayoutTemplate,
  MapPin,
  Megaphone,
  Palette,
  ShieldCheck,
  Sparkles,
  Target,
  Type as TypeIcon,
} from 'lucide-react';
import { MediaUploadField } from '@/components/media/media-upload-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { BannerCanvasPreview } from '@/components/admin/banner-canvas-preview';
import { currentEpochMs } from '@/lib/utils/clock';
import { createBannerAction, updateBannerAction, type BannerFormState } from '@/lib/admin/banners-actions';
import {
  ASPECT_PRESETS,
  DEFAULT_BANNER_LAYOUT,
  type BannerLayout,
} from '@/lib/storefront/banner-design';
import {
  BANNER_AUDIENCE_LABELS,
  BANNER_AUDIENCES,
  BANNER_DEVICE_LABELS,
  BANNER_PLACEMENT_OPTIONS,
  BANNER_TARGET_DEVICES,
  isBannerPlacement,
  type BannerPlacement,
} from '@/lib/storefront/banner-placements';
import { CAMPAIGN_TEMPLATES, campaignTemplateSchedule } from '@/lib/storefront/banner-schedule';
import { BANNER_STANDARD, MOBILE_BANNER_STANDARD, toBannerDateTimeLocal } from '@/lib/retailer/banner-target';
import { cn } from '@/lib/utils/cn';

const initialState: BannerFormState = null;

export interface BannerStudioValues {
  title: string;
  subtitle?: string | null;
  description?: string | null;
  badgeText?: string | null;
  altText?: string | null;
  campaignName?: string | null;
  status?: string;
  imageUrl?: string | null;
  imageUrlMobile?: string | null;
  /** Optional per-surface renditions (0115). */
  imageUrlAndroid?: string | null;
  imageUrlPwa?: string | null;
  linkUrl?: string | null;
  ctaLabel?: string | null;
  placement?: string | null;
  secondaryPosition?: number | null;
  sortOrder?: number;
  areaId?: string | null;
  audience?: string | null;
  devices?: string[] | null;
  categoryIds?: string[] | null;
  brandIds?: string[] | null;
  productIds?: string[] | null;
  /** Per-retailer scope (0115). Empty = every retailer. */
  retailerIds?: string[] | null;
  startsAt?: string | null;
  endsAt?: string | null;
  timezone?: string | null;
  showCountdown?: boolean | null;
  variantsEnabled?: boolean | null;
  bgColor?: string | null;
  textColor?: string | null;
  gradientFrom?: string | null;
  gradientTo?: string | null;
  overlayOpacity?: number | null;
  internalNote?: string | null;
  layout?: BannerLayout | null;
  updatedLabel?: string | null;
  updatedByLabel?: string | null;
  createdLabel?: string | null;
}

interface Option {
  id: string;
  name: string;
}

/**
 * The banner studio editor.
 *
 * One form, five grouped panels — Content, Placement, Design, Schedule, Notes —
 * plus a live canvas to the right. The canvas draws the SAME `layout` object the
 * storefront consumes, so what an operator approves here is what ships.
 *
 * Design controls post as one hidden JSON field (`layout`). That is deliberate:
 * adding a control later never needs a migration, and the server validates the
 * whole object with the same parser the storefront uses, so a malformed value
 * degrades to the documented default instead of an arbitrary CSS string.
 */
export function BannerStudioForm({
  mode,
  bannerId,
  values,
  areas,
  categories,
  brands,
  products,
  retailers = [],
  defaultPriority = 0,
}: {
  mode: 'create' | 'edit';
  bannerId?: string;
  values?: BannerStudioValues;
  areas: Option[];
  categories: Option[];
  brands: Option[];
  products: Option[];
  /** Approved retailers, for the per-retailer scope picker (0115). */
  retailers?: Option[];
  defaultPriority?: number;
}) {
  const action = mode === 'edit' && bannerId ? updateBannerAction.bind(null, bannerId) : createBannerAction;
  const [state, formAction] = useFormState(action, initialState);

  const [title, setTitle] = useState(values?.title ?? '');
  const [subtitle, setSubtitle] = useState(values?.subtitle ?? '');
  const [description, setDescription] = useState(values?.description ?? '');
  const [badgeText, setBadgeText] = useState(values?.badgeText ?? '');
  const [altText, setAltText] = useState(values?.altText ?? '');
  const [campaignName, setCampaignName] = useState(values?.campaignName ?? '');
  const [ctaLabel, setCtaLabel] = useState(values?.ctaLabel ?? '');
  const [linkUrl, setLinkUrl] = useState(values?.linkUrl ?? '');
  const [imageRef, setImageRef] = useState(values?.imageUrl ?? '');
  const [imageMobileRef, setImageMobileRef] = useState(values?.imageUrlMobile ?? '');
  const [imageAndroidRef, setImageAndroidRef] = useState(values?.imageUrlAndroid ?? '');
  const [imagePwaRef, setImagePwaRef] = useState(values?.imageUrlPwa ?? '');
  const [androidPickerKey, setAndroidPickerKey] = useState(0);
  const [pwaPickerKey, setPwaPickerKey] = useState(0);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imageMobilePreviewUrl, setImageMobilePreviewUrl] = useState<string | null>(null);
  const [imagePickerKey, setImagePickerKey] = useState(0);
  const [mobilePickerKey, setMobilePickerKey] = useState(0);

  const [placement, setPlacement] = useState<BannerPlacement>(
    isBannerPlacement(values?.placement) ? values.placement : 'homepage_hero'
  );
  const [statusValue, setStatusValue] = useState(values?.status ?? 'draft');
  const [sortOrder, setSortOrder] = useState(String(values?.sortOrder ?? defaultPriority));
  const [areaId, setAreaId] = useState(values?.areaId ?? '');
  const [audience, setAudience] = useState(values?.audience ?? 'all');
  const [secondaryPosition, setSecondaryPosition] = useState(String(values?.secondaryPosition ?? ''));
  const [devices, setDevices] = useState<string[]>(values?.devices ?? []);
  const [categoryIds, setCategoryIds] = useState<string[]>(values?.categoryIds ?? []);
  const [brandIds, setBrandIds] = useState<string[]>(values?.brandIds ?? []);
  const [productIds, setProductIds] = useState<string[]>(values?.productIds ?? []);
  const [retailerIds, setRetailerIds] = useState<string[]>(values?.retailerIds ?? []);

  const [startsAt, setStartsAt] = useState(toBannerDateTimeLocal(values?.startsAt ?? null, 'start'));
  const [endsAt, setEndsAt] = useState(toBannerDateTimeLocal(values?.endsAt ?? null, 'end'));
  const [timezone, setTimezone] = useState(values?.timezone ?? 'Asia/Kolkata');
  const [showCountdown, setShowCountdown] = useState(!!values?.showCountdown);
  const [variantsEnabled, setVariantsEnabled] = useState(values?.variantsEnabled !== false);

  const [bgColor, setBgColor] = useState(values?.bgColor ?? '');
  const [textColor, setTextColor] = useState(values?.textColor ?? '');
  const [gradientFrom, setGradientFrom] = useState(values?.gradientFrom ?? '');
  const [gradientTo, setGradientTo] = useState(values?.gradientTo ?? '');
  const [overlayOpacity, setOverlayOpacity] = useState(String(values?.overlayOpacity ?? 0));
  const [layout, setLayout] = useState<BannerLayout>(values?.layout ?? DEFAULT_BANNER_LAYOUT);
  const [internalNote, setInternalNote] = useState(values?.internalNote ?? '');

  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'tablet' | 'desktop'>('desktop');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // The preview shows the freshly uploaded blob immediately, then the stored URL.
  const desktopArtwork = imagePreviewUrl ?? imageRef;
  const mobileArtwork = imageMobilePreviewUrl ?? imageMobileRef;

  function patchLayout(patch: Partial<BannerLayout>) {
    setLayout((current) => ({ ...current, ...patch }));
  }

  function toggleDevice(device: string) {
    setDevices((current) => (current.includes(device) ? current.filter((entry) => entry !== device) : [...current, device]));
  }

  function toggleTarget(list: 'category' | 'brand' | 'product', id: string) {
    const setter = list === 'category' ? setCategoryIds : list === 'brand' ? setBrandIds : setProductIds;
    setter((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  }

  const scheduleWarning = useMemo(() => {
    if (!startsAt || !endsAt) return null;
    const start = Date.parse(startsAt);
    const end = Date.parse(endsAt);
    if (Number.isNaN(start) || Number.isNaN(end)) return null;
    if (end <= start) return 'The end must be after the start — the server will reject this.';
    if (statusValue === 'published' && end < currentEpochMs()) return 'This end date is already in the past.';
    return null;
  }, [startsAt, endsAt, statusValue]);

  function applyTemplate(templateId: string) {
    const template = CAMPAIGN_TEMPLATES.find((entry) => entry.key === templateId);
    if (!template) return;
    // A template only writes real dates into the real columns; nothing is
    // published, and every value stays editable afterwards.
    // An event handler, not render: reading the clock here is correct.
    const { startsAt: start, endsAt: end } = campaignTemplateSchedule(template, currentEpochMs());
    setCampaignName((current) => (current.trim() ? current : template.campaignName));
    setStartsAt(toBannerDateTimeLocal(start.toISOString(), 'start'));
    setEndsAt(toBannerDateTimeLocal(end.toISOString(), 'end'));
    setShowCountdown(template.showCountdown);
  }

  const fieldError = (name: string) => (state?.field === name ? state.error : null);

  return (
    <form action={formAction} className="space-y-5" key={imagePickerKey === 0 ? 'form' : `form-${imagePickerKey}`}>
      {state?.error && !state.field ? (
        <div role="alert" className="rounded-xl border border-primary-200 bg-primary-50 px-4 py-3 text-sm text-primary-700">
          {state.error}
        </div>
      ) : null}
      {state?.layoutWarnings && state.layoutWarnings.length > 0 ? (
        <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <p className="font-semibold">Some design values were replaced with defaults</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">
            {state.layoutWarnings.map((warning: string) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* Everything the server reads is a real form field; the panels only group them. */}
      <input type="hidden" name="imageUrl" value={imageRef} />
      <input type="hidden" name="imageUrlMobile" value={imageMobileRef} />
      <input type="hidden" name="imageUrlAndroid" value={imageAndroidRef} />
      <input type="hidden" name="imageUrlPwa" value={imagePwaRef} />
      <input type="hidden" name="layout" value={JSON.stringify(layout)} />
      {devices.map((device) => (
        <input key={device} type="hidden" name="devices" value={device} />
      ))}
      {categoryIds.map((id) => (
        <input key={`cat-${id}`} type="hidden" name="categoryIds" value={id} />
      ))}
      {brandIds.map((id) => (
        <input key={`brand-${id}`} type="hidden" name="brandIds" value={id} />
      ))}
      {productIds.map((id) => (
        <input key={`product-${id}`} type="hidden" name="productIds" value={id} />
      ))}
      {retailerIds.map((id) => (
        <input key={`retailer-${id}`} type="hidden" name="retailerIds" value={id} />
      ))}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <div className="space-y-4">
          {/* ------------------------------ CONTENT ------------------------------ */}
          <Panel icon={Megaphone} title="Content" description="What the shopper reads on the banner.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Title" htmlFor="title" required error={fieldError('title')} hint={`${title.length}/140`}>
                <Input
                  id="title"
                  name="title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  maxLength={140}
                  placeholder="e.g. Diwali Dhamaka — up to 20% off"
                  required
                />
              </Field>
              <Field label="Campaign name (internal)" htmlFor="campaignName" hint="Groups banners in reports.">
                <Input
                  id="campaignName"
                  name="campaignName"
                  value={campaignName}
                  onChange={(event) => setCampaignName(event.target.value)}
                  maxLength={120}
                  placeholder="e.g. Diwali 2026"
                />
              </Field>
              <Field label="Subtitle" htmlFor="subtitle" hint="One supporting line.">
                <Input id="subtitle" name="subtitle" value={subtitle} onChange={(event) => setSubtitle(event.target.value)} maxLength={300} />
              </Field>
              <Field label="Badge" htmlFor="badgeText" hint="A short tag such as NEW or 20% OFF.">
                <Input id="badgeText" name="badgeText" value={badgeText} onChange={(event) => setBadgeText(event.target.value)} maxLength={30} />
              </Field>
            </div>
            <Field label="Description" htmlFor="description" hint="Optional detail line for larger surfaces.">
              <textarea
                id="description"
                name="description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={1000}
                rows={2}
                className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
              />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Button label" htmlFor="ctaLabel" hint="Hidden if the link is not a valid destination.">
                <Input id="ctaLabel" name="ctaLabel" value={ctaLabel} onChange={(event) => setCtaLabel(event.target.value)} maxLength={60} placeholder="Shop the offer" />
              </Field>
              <Field label="Button destination" htmlFor="linkUrl" hint="An in-app route (/retailer/…) or an https:// link.">
                <Input
                  id="linkUrl"
                  name="linkUrl"
                  value={linkUrl}
                  onChange={(event) => setLinkUrl(event.target.value)}
                  placeholder="/retailer/catalog or https://…"
                />
              </Field>
            </div>
            <Field label="Alt text (accessibility)" htmlFor="altText" hint="Defaults to the title when left empty.">
              <Input id="altText" name="altText" value={altText} onChange={(event) => setAltText(event.target.value)} maxLength={200} />
            </Field>
          </Panel>

          {/* ------------------------------ ARTWORK ------------------------------ */}
          <Panel icon={ImageIcon} title="Artwork" description="JPG, PNG or WebP. The box crops, never stretches.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="flex items-center justify-between">
                  <Label>Desktop artwork</Label>
                  {imageRef ? (
                    <button
                      type="button"
                      onClick={() => {
                        setImageRef('');
                        setImagePickerKey((key) => key + 1);
                      }}
                      className="text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 text-[11px] leading-4 text-ink-400">
                  Recommended {BANNER_STANDARD.width} × {BANNER_STANDARD.height} px (3:1) — max 5 MB.
                </p>
                <MediaUploadField
                  key={`desktop-${imagePickerKey}`}
                  kind="banner"
                  ownerId={null}
                  hasExisting={imageRef !== ''}
                  onUploaded={(media) => {
                    setImageRef(media.ref);
                    setImagePreviewUrl(media.url ?? null);
                  }}
                  onPreviewUrls={(urls) => setImagePreviewUrl(urls[0] ?? null)}
                />
                {fieldError('imageUrl') ? <p className="mt-1 text-[11px] font-medium text-amber-800">{fieldError('imageUrl')}</p> : null}
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label>Mobile artwork (optional)</Label>
                  {imageMobileRef ? (
                    <button
                      type="button"
                      onClick={() => {
                        setImageMobileRef('');
                        setMobilePickerKey((key) => key + 1);
                      }}
                      className="text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 text-[11px] leading-4 text-ink-400">
                  Recommended {MOBILE_BANNER_STANDARD.width} × {MOBILE_BANNER_STANDARD.height} px (4:3). Shown below 768 px;
                  the desktop image is the fallback.
                </p>
                <MediaUploadField
                  key={`mobile-${mobilePickerKey}`}
                  kind="banner"
                  ownerId={null}
                  hasExisting={imageMobileRef !== ''}
                  onUploaded={(media) => {
                    setImageMobileRef(media.ref);
                    setImageMobilePreviewUrl(media.url ?? null);
                  }}
                  onPreviewUrls={(urls) => setImageMobilePreviewUrl(urls[0] ?? null)}
                />
              </div>

              {/* Per-surface renditions. Both are OPTIONAL references to a file
                  that already lives in the `banners` bucket — the same uploader,
                  the same validation, no second copy of the bytes unless the
                  operator uploads a different crop. Leaving them empty is the
                  default and keeps the breakpoint behaviour above. */}
              <div>
                <div className="flex items-center justify-between">
                  <Label>Android artwork (optional)</Label>
                  {imageAndroidRef ? (
                    <button
                      type="button"
                      onClick={() => {
                        setImageAndroidRef('');
                        setAndroidPickerKey((key) => key + 1);
                      }}
                      className="text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 text-[11px] leading-4 text-ink-400">
                  Used by the native app only. Empty falls back to the mobile artwork, then the desktop image.
                </p>
                <MediaUploadField
                  key={`android-${androidPickerKey}`}
                  kind="banner"
                  ownerId={null}
                  hasExisting={imageAndroidRef !== ''}
                  onUploaded={(media) => setImageAndroidRef(media.ref)}
                />
                {fieldError('imageUrlAndroid') ? (
                  <p className="mt-1 text-[11px] font-medium text-amber-800">{fieldError('imageUrlAndroid')}</p>
                ) : null}
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <Label>App (PWA) artwork (optional)</Label>
                  {imagePwaRef ? (
                    <button
                      type="button"
                      onClick={() => {
                        setImagePwaRef('');
                        setPwaPickerKey((key) => key + 1);
                      }}
                      className="text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                    >
                      Remove
                    </button>
                  ) : null}
                </div>
                <p className="mb-2 text-[11px] leading-4 text-ink-400">
                  Used by the installed web app on every screen size, instead of the breakpoint pair.
                </p>
                <MediaUploadField
                  key={`pwa-${pwaPickerKey}`}
                  kind="banner"
                  ownerId={null}
                  hasExisting={imagePwaRef !== ''}
                  onUploaded={(media) => setImagePwaRef(media.ref)}
                />
                {fieldError('imageUrlPwa') ? (
                  <p className="mt-1 text-[11px] font-medium text-amber-800">{fieldError('imageUrlPwa')}</p>
                ) : null}
              </div>
            </div>
          </Panel>

          {/* ----------------------------- PLACEMENT ----------------------------- */}
          <Panel icon={MapPin} title="Placement & targeting" description="Where it appears, and to whom.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Placement" htmlFor="placement" required>
                <Select
                  id="placement"
                  name="placement"
                  value={placement}
                  onChange={(event) => setPlacement(event.target.value as BannerPlacement)}
                >
                  {BANNER_PLACEMENT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
                <p className="mt-1 text-[11px] leading-4 text-ink-400">
                  {BANNER_PLACEMENT_OPTIONS.find((option) => option.value === placement)?.surface}
                </p>
              </Field>
              <Field label="Priority" htmlFor="sortOrder" required hint="Lower numbers appear first.">
                <Input
                  id="sortOrder"
                  name="sortOrder"
                  type="number"
                  min={0}
                  max={1000000}
                  value={sortOrder}
                  onChange={(event) => setSortOrder(event.target.value)}
                />
              </Field>
              <Field label="Secondary slot order" htmlFor="secondaryPosition" hint="For strips that stack more than one banner.">
                <Input
                  id="secondaryPosition"
                  name="secondaryPosition"
                  type="number"
                  min={0}
                  max={999}
                  value={secondaryPosition}
                  onChange={(event) => setSecondaryPosition(event.target.value)}
                />
              </Field>
              <Field label="Audience" htmlFor="audience" hint="Retailers only, guests only, or everyone.">
                <Select id="audience" name="audience" value={audience} onChange={(event) => setAudience(event.target.value)}>
                  {BANNER_AUDIENCES.map((value) => (
                    <option key={value} value={value}>
                      {BANNER_AUDIENCE_LABELS[value]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Area" htmlFor="areaId" hint="Restrict to one delivery area, or all areas.">
                <Select id="areaId" name="areaId" value={areaId} onChange={(event) => setAreaId(event.target.value)}>
                  <option value="">All areas</option>
                  {areas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <div>
                <Label>Devices</Label>
                <p className="mb-1.5 text-[11px] leading-4 text-ink-400">Leave all unticked to show on every device.</p>
                <div className="flex flex-wrap gap-1.5">
                  {BANNER_TARGET_DEVICES.map((device) => {
                    const active = devices.includes(device);
                    return (
                      <button
                        key={device}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleDevice(device)}
                        className={cn(
                          'inline-flex h-8 items-center rounded-full border px-3 text-xs font-semibold transition',
                          active
                            ? 'border-primary-600 bg-primary-600 text-white'
                            : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300'
                        )}
                      >
                        {BANNER_DEVICE_LABELS[device as keyof typeof BANNER_DEVICE_LABELS] ?? device}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Targeting lists depend on the placement: publishing a category
                banner cannot select products (the schema refuses it too). */}
            {placement === 'category' || placement === 'product' || placement === 'deals' ? (
              <TargetPicker
                label="Target categories"
                hint="Leave empty to appear on every category page."
                options={categories}
                selected={categoryIds}
                onToggle={(id) => toggleTarget('category', id)}
              />
            ) : null}
            {placement === 'brand' || placement === 'product' ? (
              <TargetPicker
                label="Target brands"
                hint="Leave empty to appear on every brand page."
                options={brands}
                selected={brandIds}
                onToggle={(id) => toggleTarget('brand', id)}
              />
            ) : null}
            {placement === 'product' ? (
              <TargetPicker
                label="Target products"
                hint="Show this banner on the chosen product pages."
                options={products}
                selected={productIds}
                onToggle={(id) => toggleTarget('product', id)}
              />
            ) : null}

            {/* Per-retailer scope (0115). Empty means "every retailer", which is
                what every banner did before this control existed, so an operator
                who ignores it changes nothing. */}
            <TargetPicker
              label="Limit to specific retailers"
              hint="Leave empty for every shop. Selecting shops limits this banner to them on the web home and the app."
              options={retailers}
              selected={retailerIds}
              onToggle={(id) => setRetailerIds((current) => (current.includes(id) ? current.filter((x) => x !== id) : [...current, id]))}
            />

            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-ink-50 px-3 py-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-ink-700">
                <input
                  type="checkbox"
                  name="variantsEnabled"
                  checked={variantsEnabled}
                  onChange={(event) => setVariantsEnabled(event.target.checked)}
                  className="h-4 w-4 rounded border-ink-300 text-primary-600"
                />
                Allow desktop/mobile artwork variants
              </label>
              <span className="text-[11px] text-ink-400">When off, only the desktop artwork is served everywhere.</span>
            </div>
          </Panel>

          {/* ------------------------------- DESIGN ------------------------------ */}
          <Panel icon={Palette} title="Design controls" description="Crop, ratio, corners, typography and the CTA.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Desktop ratio" hint="Applied to the artwork box.">
                <Select
                  value={String(layout.desktopAspect)}
                  onChange={(event) => patchLayout({ desktopAspect: Number(event.target.value) })}
                >
                  {ASPECT_PRESETS.map((preset) => (
                    <option key={preset.label} value={String(preset.value)}>
                      {preset.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Mobile ratio">
                <Select
                  value={String(layout.mobileAspect)}
                  onChange={(event) => patchLayout({ mobileAspect: Number(event.target.value) })}
                >
                  {ASPECT_PRESETS.map((preset) => (
                    <option key={preset.label} value={String(preset.value)}>
                      {preset.label}
                    </option>
                  ))}
                </Select>
              </Field>
              {/* Click-to-set focal point.

                  The two sliders below still exist for keyboard users and for
                  fine adjustment, but "pick the part of the photo that must not
                  be cropped away" is a POINTING task, not a numeric one: an
                  operator drags nothing and types nothing — they tap the face,
                  the product or the logo and it stays in frame at every ratio.
                  The result is stored as the same focalX/focalY percentages the
                  sliders write, so there is one source of truth, and the server
                  contract is unchanged. */}
              <Field label="Focal point — tap the part that must stay in frame">
                <div
                  className="relative mt-1 overflow-hidden rounded-xl border border-ink-200 bg-ink-50"
                  style={{ aspectRatio: '3 / 1' }}
                  onPointerDown={(event) => {
                    const box = event.currentTarget.getBoundingClientRect();
                    if (box.width <= 0 || box.height <= 0) return;
                    const x = Math.round(((event.clientX - box.left) / box.width) * 100);
                    const y = Math.round(((event.clientY - box.top) / box.height) * 100);
                    patchLayout({
                      focalX: Math.max(0, Math.min(100, x)),
                      focalY: Math.max(0, Math.min(100, y)),
                    });
                  }}
                >
                  {imageRef ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={desktopArtwork}
                      alt=""
                      className="absolute inset-0 h-full w-full select-none"
                      style={{
                        objectFit: 'cover',
                        objectPosition: `${layout.focalX}% ${layout.focalY}%`,
                        transform: layout.zoom > 100 ? `scale(${layout.zoom / 100})` : undefined,
                      }}
                      draggable={false}
                    />
                  ) : (
                    <p className="absolute inset-0 flex items-center justify-center px-3 text-center text-[11px] text-ink-500">
                      Upload artwork above, then tap here to choose the focal point.
                    </p>
                  )}
                  {/* The marker is drawn for sighted operators; the percentages
                      below carry the same information for everyone else. */}
                  {imageRef ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary-600 shadow"
                      style={{ left: `${layout.focalX}%`, top: `${layout.focalY}%` }}
                    />
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-ink-500">
                  Focus: {layout.focalX}% across, {layout.focalY}% down · zoom {layout.zoom}%
                </p>
              </Field>

              <Field label={`Focal point — horizontal ${layout.focalX}%`}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={layout.focalX}
                  onChange={(event) => patchLayout({ focalX: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Focal point horizontal position"
                />
              </Field>
              <Field label={`Focal point — vertical ${layout.focalY}%`}>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={layout.focalY}
                  onChange={(event) => patchLayout({ focalY: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Focal point vertical position"
                />
              </Field>
              <Field label={`Crop zoom ${layout.zoom}%`}>
                <input
                  type="range"
                  min={100}
                  max={200}
                  step={5}
                  value={layout.zoom}
                  onChange={(event) => patchLayout({ zoom: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Crop zoom"
                />
              </Field>
              <Field label={`Corner radius ${layout.radiusPx}px`}>
                <input
                  type="range"
                  min={0}
                  max={40}
                  step={2}
                  value={layout.radiusPx}
                  onChange={(event) => patchLayout({ radiusPx: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Corner radius"
                />
              </Field>
              <Field label={`Border width ${layout.borderPx}px`}>
                <input
                  type="range"
                  min={0}
                  max={8}
                  step={1}
                  value={layout.borderPx}
                  onChange={(event) => patchLayout({ borderPx: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Border width"
                />
              </Field>
              <Field label="Shadow">
                <Select value={layout.shadow} onChange={(event) => patchLayout({ shadow: event.target.value as BannerLayout['shadow'] })}>
                  <option value="none">None</option>
                  <option value="sm">Soft</option>
                  <option value="md">Medium</option>
                  <option value="lg">Strong</option>
                </Select>
              </Field>
              <Field label={`Title size ${layout.titleSizePx}px`}>
                <input
                  type="range"
                  min={12}
                  max={48}
                  step={1}
                  value={layout.titleSizePx}
                  onChange={(event) => patchLayout({ titleSizePx: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Title size"
                />
              </Field>
              <Field label={`Subtitle size ${layout.subtitleSizePx}px`}>
                <input
                  type="range"
                  min={10}
                  max={28}
                  step={1}
                  value={layout.subtitleSizePx}
                  onChange={(event) => patchLayout({ subtitleSizePx: Number(event.target.value) })}
                  className="w-full accent-primary-600"
                  aria-label="Subtitle size"
                />
              </Field>
              <Field label="Text alignment">
                <Select value={layout.textAlign} onChange={(event) => patchLayout({ textAlign: event.target.value as BannerLayout['textAlign'] })}>
                  <option value="left">Left</option>
                  <option value="center">Centre</option>
                  <option value="right">Right</option>
                </Select>
              </Field>
              <Field label="Vertical position">
                <Select
                  value={layout.textVertical}
                  onChange={(event) => patchLayout({ textVertical: event.target.value as BannerLayout['textVertical'] })}
                >
                  <option value="top">Top</option>
                  <option value="center">Middle</option>
                  <option value="bottom">Bottom</option>
                </Select>
              </Field>
              <Field label="Button shape">
                <Select value={layout.ctaShape} onChange={(event) => patchLayout({ ctaShape: event.target.value as BannerLayout['ctaShape'] })}>
                  <option value="pill">Pill</option>
                  <option value="rounded">Rounded</option>
                  <option value="square">Square</option>
                </Select>
              </Field>
              <Field label="Button size">
                <Select value={layout.ctaSize} onChange={(event) => patchLayout({ ctaSize: event.target.value as BannerLayout['ctaSize'] })}>
                  <option value="sm">Small</option>
                  <option value="md">Medium</option>
                  <option value="lg">Large</option>
                </Select>
              </Field>
              <ColourField label="Button colour" value={layout.ctaBg ?? ''} onChange={(value) => patchLayout({ ctaBg: value || null })} fallback="#7c3aed" />
              <ColourField
                label="Button text colour"
                value={layout.ctaTextColor ?? ''}
                onChange={(value) => patchLayout({ ctaTextColor: value || null })}
                fallback="#ffffff"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <ColourField label="Background colour" name="bgColor" value={bgColor} onChange={setBgColor} fallback="#ffffff" />
              <ColourField label="Text colour" name="textColor" value={textColor} onChange={setTextColor} fallback="#ffffff" />
              <ColourField label="Gradient from" name="gradientFrom" value={gradientFrom} onChange={setGradientFrom} fallback="#7c3aed" />
              <ColourField label="Gradient to" name="gradientTo" value={gradientTo} onChange={setGradientTo} fallback="#4c1d95" />
            </div>
            <Field label={`Image overlay ${overlayOpacity}%`} hint="Darkens the artwork so the text stays readable.">
              <input
                type="range"
                name="overlayOpacity"
                min={0}
                max={100}
                step={5}
                value={overlayOpacity}
                onChange={(event) => setOverlayOpacity(event.target.value)}
                className="w-full accent-primary-600"
                aria-label="Image overlay opacity"
              />
            </Field>
          </Panel>

          {/* ------------------------------ SCHEDULE ----------------------------- */}
          <Panel icon={CalendarClock} title="Schedule" description="India time. Pause and resume any time.">
            <div className="flex flex-wrap gap-1.5">
              {CAMPAIGN_TEMPLATES.map((template) => (
                <button
                  key={template.key}
                  type="button"
                  onClick={() => applyTemplate(template.key)}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-ink-200 bg-white px-3 text-[11px] font-semibold text-ink-700 transition hover:border-primary-200 hover:text-primary-700"
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" /> {template.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-ink-400">A template only fills the dates. Nothing is published by choosing one.</p>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Starts at (IST)" htmlFor="startsAt" error={fieldError('startsAt')}>
                <Input
                  id="startsAt"
                  name="startsAt"
                  type="datetime-local"
                  step={60}
                  value={startsAt}
                  onChange={(event) => setStartsAt(event.target.value)}
                />
              </Field>
              <Field label="Ends at (IST)" htmlFor="endsAt" error={fieldError('endsAt')}>
                <Input
                  id="endsAt"
                  name="endsAt"
                  type="datetime-local"
                  step={60}
                  value={endsAt}
                  onChange={(event) => setEndsAt(event.target.value)}
                />
              </Field>
              <Field label="Timezone" htmlFor="timezone" hint="Defaults to Asia/Kolkata.">
                <Input id="timezone" name="timezone" value={timezone} onChange={(event) => setTimezone(event.target.value)} maxLength={64} />
              </Field>
              <Field label="Status" htmlFor="status" required>
                <Select id="status" name="status" value={statusValue} onChange={(event) => setStatusValue(event.target.value)}>
                  <option value="draft">Draft — hidden from shoppers</option>
                  <option value="scheduled">Scheduled — goes live at the start time</option>
                  <option value="published">Published — live within the window</option>
                  {mode === 'edit' ? <option value="archived">Archived — kept, not shown</option> : null}
                </Select>
              </Field>
            </div>

            {scheduleWarning ? (
              <p role="alert" className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                {scheduleWarning}
              </p>
            ) : null}

            <label className="inline-flex items-center gap-2 text-xs font-medium text-ink-700">
              <input
                type="checkbox"
                name="showCountdown"
                checked={showCountdown}
                onChange={(event) => setShowCountdown(event.target.checked)}
                className="h-4 w-4 rounded border-ink-300 text-primary-600"
              />
              Show a live countdown to the end time
            </label>
          </Panel>

          {/* -------------------------------- NOTES ------------------------------ */}
          <Panel icon={ShieldCheck} title="Internal admin note" description="Super Admins only — never shown to shoppers.">
            <textarea
              name="internalNote"
              value={internalNote}
              onChange={(event) => setInternalNote(event.target.value)}
              rows={3}
              maxLength={4000}
              placeholder="Why this banner exists, who approved the artwork, when to remove it…"
              className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm text-ink-900 outline-none focus:border-primary-300 focus:ring-2 focus:ring-primary-100"
            />
            <p className="text-[11px] text-ink-400">
              Stored in <code>banner_admin_notes</code>, which has no public read policy. It is not part of the banner
              payload the storefront or the app receives.
            </p>
            {values?.updatedLabel || values?.createdLabel ? (
              <dl className="grid grid-cols-1 gap-1 rounded-lg bg-ink-50 px-3 py-2 text-[11px] text-ink-600 sm:grid-cols-2">
                {values.createdLabel ? (
                  <div>
                    <dt className="inline font-semibold">Created </dt>
                    <dd className="inline">{values.createdLabel}</dd>
                  </div>
                ) : null}
                {values.updatedLabel ? (
                  <div>
                    <dt className="inline font-semibold">Last updated </dt>
                    <dd className="inline">{values.updatedLabel}</dd>
                  </div>
                ) : null}
                {values.updatedByLabel ? (
                  <div>
                    <dt className="inline font-semibold">By </dt>
                    <dd className="inline">{values.updatedByLabel}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </Panel>
        </div>

        {/* ------------------------------- PREVIEW ------------------------------ */}
        <div className="xl:sticky xl:top-4 xl:self-start">
          <div className="rounded-xl border border-ink-200 bg-white p-3">
            <div className="mb-2 flex items-center justify-between">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-800">
                <LayoutTemplate className="h-3.5 w-3.5" aria-hidden="true" /> Live preview
              </p>
              <button
                type="button"
                onClick={() => setAdvancedOpen((open) => !open)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-500 hover:text-ink-800"
                aria-expanded={advancedOpen}
              >
                Advanced JSON <ChevronDown className={cn('h-3 w-3 transition', advancedOpen && 'rotate-180')} aria-hidden="true" />
              </button>
            </div>
            <BannerCanvasPreview
              banner={{
                title,
                subtitle,
                description,
                badgeText,
                ctaLabel,
                linkUrl,
                imageUrl: desktopArtwork,
                imageUrlMobile: mobileArtwork,
                bgColor,
                textColor,
                gradientFrom,
                gradientTo,
                overlayOpacity: Number(overlayOpacity) || 0,
              }}
              layout={layout}
              device={previewDevice}
              onDeviceChange={setPreviewDevice}
            />
            {advancedOpen ? (
              <div className="mt-3 space-y-1.5">
                <Label htmlFor="layout-readonly">Saved layout JSON</Label>
                <textarea
                  id="layout-readonly"
                  readOnly
                  rows={8}
                  value={JSON.stringify(layout, null, 2)}
                  className="w-full rounded-lg border border-ink-200 bg-ink-50 px-2 py-1.5 font-mono text-[10px] leading-4 text-ink-600"
                />
                <p className="text-[10px] text-ink-400">
                  Read-only view of what the storefront receives. Change it with the controls, not by hand.
                </p>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-ink-100 bg-white/95 py-3 backdrop-blur">
        <p className="text-[11px] text-ink-500">
          {statusValue === 'published'
            ? 'Publishing runs the checklist: artwork, title, destination, schedule and placement.'
            : statusValue === 'scheduled'
              ? 'A scheduled banner needs a start time and passes the same checklist.'
              : 'Drafts are never served to shoppers, even if the row is active.'}
        </p>
        <SubmitButton pendingLabel={mode === 'edit' ? 'Saving…' : 'Creating…'}>
          {mode === 'edit' ? 'Save changes' : 'Create banner'}
        </SubmitButton>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

function Panel({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: typeof TypeIcon;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-ink-200 bg-white">
      <header className="flex items-start gap-2.5 border-b border-ink-100 px-4 py-3">
        <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg bg-ink-900 text-white">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-ink-950">{title}</h2>
          <p className="text-[11px] text-ink-500">{description}</p>
        </div>
      </header>
      <div className="space-y-4 p-4">{children}</div>
    </section>
  );
}

function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <Label htmlFor={htmlFor}>
        {label}
        {required ? <span className="ml-0.5 text-primary-600">*</span> : null}
      </Label>
      {children}
      {error ? (
        <p role="alert" className="mt-1 text-[11px] font-medium text-amber-800">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1 text-[11px] leading-4 text-ink-400">{hint}</p>
      ) : null}
    </div>
  );
}

function ColourField({
  label,
  name,
  value,
  onChange,
  fallback,
}: {
  label: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  fallback: string;
}) {
  return (
    <div>
      <Label htmlFor={name ?? label}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          id={name ?? label}
          type="color"
          value={value || fallback}
          onChange={(event) => onChange(event.target.value)}
          className="h-9 w-12 cursor-pointer rounded-md border border-ink-200 bg-white p-0.5"
          aria-label={`${label} picker`}
        />
        <input
          type="text"
          value={value}
          onChange={(event) => onChange(event.target.value.trim())}
          placeholder="Default"
          maxLength={7}
          className="h-9 flex-1 rounded-md border border-ink-200 bg-white px-2 font-mono text-xs text-ink-900 outline-none focus:border-primary-300"
          aria-label={`${label} hex value`}
        />
        {value ? (
          <button type="button" onClick={() => onChange('')} className="text-[11px] font-semibold text-ink-500 hover:text-ink-800">
            Reset
          </button>
        ) : null}
      </div>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {!value ? <p className="mt-1 text-[10px] text-ink-400">Using the default.</p> : null}
    </div>
  );
}

function TargetPicker({
  label,
  hint,
  options,
  selected,
  onToggle,
}: {
  label: string;
  hint: string;
  options: Option[];
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const visible = options.filter((option) => option.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <Label>
          <Target className="mr-1 inline h-3 w-3" aria-hidden="true" />
          {label} {selected.length > 0 ? <span className="text-ink-400">({selected.length})</span> : null}
        </Label>
        {options.length > 6 ? (
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter…"
            className="h-7 w-32 rounded-md border border-ink-200 px-2 text-[11px] outline-none focus:border-primary-300"
            aria-label={`Filter ${label}`}
          />
        ) : null}
      </div>
      <p className="mb-1.5 text-[11px] leading-4 text-ink-400">{hint}</p>
      {options.length === 0 ? (
        <p className="rounded-md bg-ink-50 px-2.5 py-2 text-[11px] text-ink-500">Nothing to target yet.</p>
      ) : (
        <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-ink-100 p-2">
          {visible.map((option) => {
            const active = selected.includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => onToggle(option.id)}
                className={cn(
                  'inline-flex h-7 items-center rounded-full border px-2.5 text-[11px] font-medium transition',
                  active ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300'
                )}
              >
                {option.name}
              </button>
            );
          })}
          {visible.length === 0 ? <p className="text-[11px] text-ink-500">No match for “{query}”.</p> : null}
        </div>
      )}
    </div>
  );
}
