import Link from 'next/link';
import { Boxes, PackageCheck, RotateCcw, Sparkles, Store } from 'lucide-react';
import { MahaBazarLogo } from '@/components/brand/maha-bazar-logo';
import { CompactHeaderPreferences } from '@/components/preferences/app-preferences-provider';
import { SERVICE_AREA_LABEL } from '@/lib/config/service-area';
import { getServerDictionary } from '@/lib/i18n/server';
import { loadFooterLinks } from '@/lib/site-content/nav';

export async function AuthFrame({ children, wide = false }: { children: React.ReactNode; wide?: boolean }) {
  const [footerLinks, { locale, t }] = await Promise.all([
    loadFooterLinks(),
    getServerDictionary(),
  ]);

  return (
    <main className="auth-surface min-h-screen px-4 py-6 sm:px-8 lg:px-12 lg:py-10">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <Link
          href="/login"
          className="inline-flex min-h-11 items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
        >
          <MahaBazarLogo size="md" showWordmark showTagline tagline={t.brand.tagline} />
        </Link>

        <div className="flex items-center gap-2">
          <Link
            href="/welcome"
            className="hidden min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:border-primary-600 hover:text-primary-600 sm:inline-flex"
          >
            <Sparkles className="h-3.5 w-3.5 text-primary-600" aria-hidden="true" />
            <span>{t.auth.welcomeTourLink}</span>
          </Link>
          <CompactHeaderPreferences />
        </div>
      </div>

      <div className="mx-auto mt-8 grid max-w-6xl items-center gap-8 lg:mt-14 lg:grid-cols-2 lg:gap-16">
        <aside className="hidden min-w-0 lg:block">
          <p className="shop-eyebrow flex items-center gap-2">
            <Store className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>{locale === 'hi' ? 'भारतीय दुकानदारों के लिए निर्मित' : 'Made for Indian retailers'}</span>
          </p>
          <h2 className="mt-5 text-5xl font-semibold leading-[1.15] tracking-tight text-slate-950">
            {t.onboarding.headline}
          </h2>
          <p className="mt-5 max-w-md text-sm leading-7 text-slate-600">
            {t.onboarding.subheadline}
          </p>
          <div className="mt-8 grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-lavender-200 bg-lavender-50 p-5">
              <Sparkles className="h-6 w-6 text-primary-600" aria-hidden="true" />
              <h3 className="mt-4 text-sm font-semibold text-slate-950">{t.onboarding.highlightBeautyTitle}</h3>
              <p className="mt-2 text-xs leading-5 text-slate-600">{t.onboarding.highlightBeautyDesc}</p>
            </div>
            <div className="rounded-2xl border border-mint-200 bg-mint-50 p-5">
              <Boxes className="h-6 w-6 text-mint-700" aria-hidden="true" />
              <h3 className="mt-4 text-sm font-semibold text-slate-950">{t.onboarding.highlightWholesaleTitle}</h3>
              <p className="mt-2 text-xs leading-5 text-slate-600">{t.onboarding.highlightWholesaleDesc}</p>
            </div>
          </div>
          <p className="mt-6 flex items-center gap-2 text-xs text-slate-600">
            <PackageCheck className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>
              {locale === 'hi'
                ? `डिफ़ॉल्ट क्षेत्र: ${SERVICE_AREA_LABEL} · चेकआउट पर PIN सेवा जाँच`
                : `Initial district default: ${SERVICE_AREA_LABEL} · PIN coverage verified at checkout`}
            </span>
          </p>
          <p className="mt-2 flex items-center gap-2 text-xs text-slate-600">
            <RotateCcw className="h-4 w-4 text-primary-600" aria-hidden="true" />
            <span>{t.onboarding.legalNote}</span>
          </p>
        </aside>

        <section
          className={`mx-auto w-full rounded-[1.75rem] border border-slate-200 bg-white p-5 shadow-premium sm:p-8 ${
            wide ? 'max-w-2xl' : 'max-w-md'
          }`}
        >
          {children}
          <nav
            aria-label="Public information"
            className="mt-8 flex flex-wrap justify-center gap-x-4 gap-y-1 border-t border-slate-100 pt-5 text-[11px] text-slate-600"
          >
            {footerLinks.map((link) => (
              <Link key={link.href} href={link.href} className="inline-flex min-h-11 items-center hover:text-primary-600">
                {link.label}
              </Link>
            ))}
          </nav>
        </section>
      </div>
    </main>
  );
}
