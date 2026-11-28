'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Palette,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { MahaBazarLogo } from '@/components/brand/maha-bazar-logo';
import {
  saveStorefrontAppearanceAction,
  saveStorefrontSectionAction,
  upsertStorefrontTranslationAction,
} from '@/lib/admin/storefront-experience-actions';
import type {
  StorefrontAppearanceConfig,
  StorefrontExperienceSnapshot,
  StorefrontHomeSectionConfig,
} from '@/lib/storefront/experience';
import { cn } from '@/lib/utils/cn';

export interface SuperAdminModuleCard {
  number: number;
  title: string;
  description: string;
  href: string;
  metricLabel?: string;
}

const THEME_8_SWATCHES = [
  { name: 'Primary Magenta / Pink', hex: 'var(--marketing-magenta)', code: 'berry.500' },
  { name: 'Royal Purple', hex: 'var(--palette-violet-600)', code: 'violet.600' },
  { name: 'Deep Purple', hex: 'var(--palette-violet-800)', code: 'violet.800' },
  { name: 'Soft Pink Surface', hex: 'var(--palette-violet-50)', code: 'violet.50' },
  { name: 'White Surface', hex: 'var(--palette-foundation-white)', code: 'white' },
  { name: 'Dark Background', hex: 'var(--palette-violet-950)', code: 'violet.950' },
  { name: 'Dark Surface', hex: 'var(--palette-violet-900)', code: 'violet.900' },
  { name: 'Accent Gold', hex: 'var(--palette-amber-300)', code: 'amber.300' },
] as const;

type ConsoleTab = 'directory' | 'sections' | 'appearance' | 'assets' | 'localization';

export function StorefrontExperienceConsole({
  initialTab = 'directory',
  experience,
  modules,
}: {
  initialTab?: ConsoleTab;
  experience: StorefrontExperienceSnapshot;
  modules: SuperAdminModuleCard[];
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<ConsoleTab>(initialTab);
  const [sections, setSections] = useState<StorefrontHomeSectionConfig[]>(experience.sections);
  const [appearance, setAppearance] = useState<StorefrontAppearanceConfig>(experience.appearance);
  const [translationKey, setTranslationKey] = useState('home.heroTitle');
  const [valueEn, setValueEn] = useState('Shop Smart. Live Better.');
  const [valueHi, setValueHi] = useState('स्मार्ट खरीदारी। बेहतर ज़िंदगी।');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  const tabs: Array<{ id: ConsoleTab; label: string; icon: typeof LayoutGrid }> = [
    { id: 'directory', label: 'All 24 Modules', icon: ShieldCheck },
    { id: 'sections', label: 'Homepage Sections', icon: LayoutGrid },
    { id: 'appearance', label: 'Theme & Appearance', icon: Palette },
    { id: 'assets', label: 'Logo & Splash', icon: ImageIcon },
    { id: 'localization', label: 'Language Content (EN/HI)', icon: Globe },
  ];

  const handleSaveSection = (sec: StorefrontHomeSectionConfig) => {
    setFeedback(null);
    startTransition(async () => {
      const res = await saveStorefrontSectionAction(sec);
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) router.refresh();
    });
  };

  const handleMoveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const copy = [...sections];
    const a = { ...copy[index]! };
    const b = { ...copy[target]! };
    const tmpOrder = a.displayOrder;
    a.displayOrder = b.displayOrder;
    b.displayOrder = tmpOrder;
    copy[index] = b;
    copy[target] = a;
    setSections(copy);
    startTransition(async () => {
      const r1 = await saveStorefrontSectionAction(a);
      const r2 = await saveStorefrontSectionAction(b);
      setFeedback({
        ok: r1.ok && r2.ok,
        text: r1.ok && r2.ok ? 'Homepage section order updated.' : r1.message || r2.message,
      });
      if (r1.ok && r2.ok) router.refresh();
    });
  };

  const handleSaveAppearance = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await saveStorefrontAppearanceAction(appearance);
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) router.refresh();
    });
  };

  const handleSaveTranslation = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    startTransition(async () => {
      const res = await upsertStorefrontTranslationAction({
        translationKey,
        valueEn,
        valueHi,
      });
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-brand-gradient rounded-3xl p-6 text-white shadow-premium sm:p-7">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Super Admin Governance
            </span>
            <h1 className="mt-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
              Maha Bazar Storefront &amp; 24-Module Hub
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/90 sm:text-sm">
              Server-enforced Super Admin controls for Homepage Sections, Theme 8 Appearance, Shopping Bag Logo &amp; Splash screens, Bilingual Hindi/English copy, and all 24 operational modules.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/admin/branding"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-white px-4 text-xs font-semibold text-primary-700 shadow-sm hover:bg-ivory-50"
            >
              <span>Branding Studio</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
            <Link
              href="/admin/audit-logs"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-4 text-xs font-semibold text-white hover:bg-white/20"
            >
              <span>Audit Logs</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Tab Strip */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm">
        {tabs.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                setActiveTab(id);
                setFeedback(null);
              }}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition',
                active
                  ? 'bg-primary-600 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-lavender-50 hover:text-primary-700',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          className={cn(
            'flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium',
            feedback.ok
              ? 'border-mint-200 bg-mint-50 text-mint-800'
              : 'border-lavender-300 bg-lavender-50 text-slate-900',
          )}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: All 24 Super Admin Modules */}
      {activeTab === 'directory' && (
        <section aria-label="24 Super Admin Modules" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((mod) => (
            <Link
              key={mod.number}
              href={mod.href}
              onClick={(e) => {
                if (mod.href.startsWith('/admin/storefront?tab=')) {
                  e.preventDefault();
                  const next = mod.href.split('tab=')[1] as ConsoleTab;
                  if (next) setActiveTab(next);
                }
              }}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-primary-600"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-lavender-100 text-[11px] font-bold text-primary-700">
                    {mod.number}
                  </span>
                  {mod.metricLabel ? (
                    <span className="rounded-full bg-ivory-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                      {mod.metricLabel}
                    </span>
                  ) : null}
                </div>
                <h2 className="mt-3 text-sm font-bold text-slate-900 group-hover:text-primary-600">
                  {mod.title}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">{mod.description}</p>
              </div>
              <span className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-primary-600">
                Open module <ArrowRight className="h-3 w-3" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </section>
      )}

      {/* TAB 2: Homepage Section Management */}
      {activeTab === 'sections' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <div>
            <h2 className="text-base font-bold text-slate-900">Homepage Section Management</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Reorder or enable/disable storefront sections. Empty database rails automatically hide on the customer app so shoppers never see blank placeholders.
            </p>
          </div>

          <div className="space-y-3 pt-2">
            {sections.map((sec, idx) => (
              <div
                key={sec.sectionKey}
                className="grid items-center gap-3 rounded-xl border border-slate-200 bg-ivory-50 p-3.5 lg:grid-cols-12"
              >
                <div className="flex items-center gap-2 lg:col-span-3">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white text-xs font-bold text-primary-700 ring-1 ring-slate-200">
                    {sec.displayOrder}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900">{sec.sectionKey}</p>
                    <label className="mt-0.5 inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                      <input
                        type="checkbox"
                        checked={sec.isEnabled}
                        onChange={(e) => {
                          const next = [...sections];
                          next[idx] = { ...sec, isEnabled: e.target.checked };
                          setSections(next);
                        }}
                        className="h-4 w-4 rounded border-slate-400 text-primary-600"
                      />
                      <span>{sec.isEnabled ? 'Enabled' : 'Hidden'}</span>
                    </label>
                  </div>
                </div>

                <div className="lg:col-span-3">
                  <label className="block text-[10px] font-semibold uppercase text-slate-600">
                    English Title
                  </label>
                  <input
                    type="text"
                    value={sec.titleEn}
                    onChange={(e) => {
                      const next = [...sections];
                      next[idx] = { ...sec, titleEn: e.target.value };
                      setSections(next);
                    }}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>

                <div className="lg:col-span-3">
                  <label className="block text-[10px] font-semibold uppercase text-slate-600">
                    Hindi Title (हिन्दी)
                  </label>
                  <input
                    type="text"
                    value={sec.titleHi}
                    onChange={(e) => {
                      const next = [...sections];
                      next[idx] = { ...sec, titleHi: e.target.value };
                      setSections(next);
                    }}
                    className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                  />
                </div>

                <div className="flex items-center justify-end gap-1.5 lg:col-span-3">
                  <button
                    type="button"
                    disabled={isPending || idx === 0}
                    onClick={() => handleMoveSection(idx, -1)}
                    aria-label={`Move ${sec.sectionKey} up`}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:border-primary-600 disabled:opacity-40"
                  >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={isPending || idx === sections.length - 1}
                    onClick={() => handleMoveSection(idx, 1)}
                    aria-label={`Move ${sec.sectionKey} down`}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:border-primary-600 disabled:opacity-40"
                  >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleSaveSection(sec)}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-primary-600 px-3.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
                  >
                    {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    <span>Save</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 3: Theme & Appearance Settings */}
      {activeTab === 'appearance' && (
        <form onSubmit={handleSaveAppearance} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <div>
            <h2 className="text-base font-bold text-slate-900">Theme 8 &amp; Appearance Settings</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Owner-locked Theme 8 (Pink + Purple Gradient). Configure the default storefront mode and Beauty Zone merchandising spotlight.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {THEME_8_SWATCHES.map((s) => (
              <div key={s.code} className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-ivory-50 p-2.5">
                <span
                  className="h-9 w-9 shrink-0 rounded-lg border border-slate-300 shadow-sm"
                  style={{ backgroundColor: s.hex }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-bold text-slate-900">{s.name}</p>
                  <p className="text-[10px] text-slate-500">{s.code}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Default Customer Theme Mode
              </label>
              <select
                value={appearance.defaultThemeMode}
                onChange={(e) =>
                  setAppearance({
                    ...appearance,
                    defaultThemeMode: e.target.value as StorefrontAppearanceConfig['defaultThemeMode'],
                  })
                }
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900"
              >
                <option value="system">System Default</option>
                <option value="light">Light Mode</option>
                <option value="dark">Dark Mode</option>
              </select>
            </div>

            <div className="flex items-end">
              <label className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-ivory-50 px-3.5 text-xs font-semibold text-slate-800">
                <input
                  type="checkbox"
                  checked={appearance.beautyZoneEnabled}
                  onChange={(e) =>
                    setAppearance({ ...appearance, beautyZoneEnabled: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-slate-400 text-primary-600"
                />
                <span>Enable Beauty Zone collection spotlight on Home</span>
              </label>
            </div>
          </div>

          <button
            type="submit"
            disabled={isPending}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>Save Appearance Settings</span>
          </button>
        </form>
      )}

      {/* TAB 4: Logo & Splash Image Management */}
      {activeTab === 'assets' && (
        <form onSubmit={handleSaveAppearance} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">Logo &amp; Splash Image Management</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Shopping Bag Option 2 (with Maharani Gold Crown) is active across Web, PWA, and Android. Optional storage paths override runtime artwork.
              </p>
            </div>
            <MahaBazarLogo
              size="lg"
              showWordmark
              showTagline
              tagline={appearance.splashTaglineEn}
              customLogoUrl={appearance.logoAssetPath}
              nameOverride={appearance.splashHeadlineEn}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Splash Headline (English)
              </label>
              <input
                type="text"
                value={appearance.splashHeadlineEn}
                onChange={(e) => setAppearance({ ...appearance, splashHeadlineEn: e.target.value })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Splash Headline (हिन्दी)
              </label>
              <input
                type="text"
                value={appearance.splashHeadlineHi}
                onChange={(e) => setAppearance({ ...appearance, splashHeadlineHi: e.target.value })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Splash Tagline (English)
              </label>
              <input
                type="text"
                value={appearance.splashTaglineEn}
                onChange={(e) => setAppearance({ ...appearance, splashTaglineEn: e.target.value })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Splash Tagline (हिन्दी)
              </label>
              <input
                type="text"
                value={appearance.splashTaglineHi}
                onChange={(e) => setAppearance({ ...appearance, splashTaglineHi: e.target.value })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Custom Logo Asset Path (optional, defaults to Shopping Bag + Crown SVG)
              </label>
              <input
                type="text"
                placeholder="/logos/maha-bazar-logo.svg"
                value={appearance.logoAssetPath ?? ''}
                onChange={(e) => setAppearance({ ...appearance, logoAssetPath: e.target.value || null })}
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Light Splash Artwork Path (optional)
              </label>
              <input
                type="text"
                placeholder="/icons/icon-512.png"
                value={appearance.splashLightAssetPath ?? ''}
                onChange={(e) =>
                  setAppearance({ ...appearance, splashLightAssetPath: e.target.value || null })
                }
                className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isPending}
            className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            <span>Save Logo &amp; Splash Configuration</span>
          </button>
        </form>
      )}

      {/* TAB 5: Language Content Management */}
      {activeTab === 'localization' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveAppearance} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <h2 className="text-base font-bold text-slate-900">Bilingual Defaults (English &amp; हिन्दी)</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-800">Default App Language</label>
                <select
                  value={appearance.defaultLocale}
                  onChange={(e) =>
                    setAppearance({
                      ...appearance,
                      defaultLocale: e.target.value === 'hi' ? 'hi' : 'en',
                    })
                  }
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                >
                  <option value="en">English (en)</option>
                  <option value="hi">हिन्दी (hi)</option>
                </select>
              </div>
              <div className="flex items-end">
                <label className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-ivory-50 px-3.5 text-xs font-semibold text-slate-800">
                  <input
                    type="checkbox"
                    checked={appearance.bilingualEnabled}
                    onChange={(e) =>
                      setAppearance({ ...appearance, bilingualEnabled: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-slate-400 text-primary-600"
                  />
                  <span>Show English / हिन्दी switcher in Onboarding &amp; Header</span>
                </label>
              </div>
            </div>
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Save Language Defaults</span>
            </button>
          </form>

          <form onSubmit={handleSaveTranslation} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            <div>
              <h2 className="text-base font-bold text-slate-900">Publish Bilingual Copy Override</h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Customize English and Hindi UI copy keys with full audit trail.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-semibold text-slate-800">Translation Key</label>
                <input
                  type="text"
                  value={translationKey}
                  onChange={(e) => setTranslationKey(e.target.value)}
                  placeholder="home.heroTitle"
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-800">English Copy</label>
                <input
                  type="text"
                  value={valueEn}
                  onChange={(e) => setValueEn(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-800">Hindi Copy (हिन्दी)</label>
                <input
                  type="text"
                  value={valueHi}
                  onChange={(e) => setValueHi(e.target.value)}
                  className="mt-1.5 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={isPending}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary-600 px-5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              <span>Publish Translation</span>
            </button>

            {experience.translations.length > 0 && (
              <div className="table-scroll pt-3">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                      <th className="py-2 pr-3">Key</th>
                      <th className="py-2 pr-3">English</th>
                      <th className="py-2">हिन्दी</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {experience.translations.map((row) => (
                      <tr key={row.translationKey}>
                        <td className="py-2 pr-3 font-mono font-semibold text-primary-700">
                          {row.translationKey}
                        </td>
                        <td className="py-2 pr-3 text-slate-800">{row.valueEn}</td>
                        <td className="py-2 text-slate-800">{row.valueHi}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
