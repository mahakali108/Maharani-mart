'use client';

import Link from 'next/link';
import { ArrowRight, ShieldCheck, Sparkles, Tag } from 'lucide-react';
import { MahaBazarLogo } from '@/components/brand/maha-bazar-logo';
import {
  LanguageSelector,
  ThemeModeSelector,
  useAppPreferences,
} from '@/components/preferences/app-preferences-provider';
import type { FooterLink } from '@/lib/site-content/types';

export function WelcomeExperience({
  continueHref,
  footerLinks,
}: {
  continueHref?: string | null;
  footerLinks: FooterLink[];
}) {
  const { t } = useAppPreferences();

  const highlights = [
    {
      icon: Sparkles,
      title: t.onboarding.highlightBeautyTitle,
      desc: t.onboarding.highlightBeautyDesc,
    },
    {
      icon: Tag,
      title: t.onboarding.highlightWholesaleTitle,
      desc: t.onboarding.highlightWholesaleDesc,
    },
    {
      icon: ShieldCheck,
      title: t.onboarding.highlightTrustedTitle,
      desc: t.onboarding.highlightTrustedDesc,
    },
  ];

  return (
    <div className="auth-surface safe-top safe-bottom flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <MahaBazarLogo size="md" showWordmark showTagline tagline={t.brand.tagline} />
        <Link
          href={continueHref || '/login'}
          className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 transition hover:border-primary-600 hover:text-primary-600"
        >
          {continueHref ? t.common.continueLabel : t.onboarding.signInCta}
        </Link>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-6 sm:px-6 sm:py-10">
        <div className="grid items-center gap-6 lg:grid-cols-12 lg:gap-10">
          {/* Brand hero banner in Theme 8 Pink + Purple Gradient */}
          <section className="bg-brand-gradient relative overflow-hidden rounded-3xl p-6 text-white shadow-premium sm:p-9 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.onboarding.eyebrow}</span>
            </div>

            <h1 className="mt-4 text-3xl font-bold leading-tight tracking-tight sm:text-4xl">
              {t.onboarding.headline}
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-white/90 sm:text-base">
              {t.onboarding.subheadline}
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              {highlights.map(({ icon: Icon, title, desc }) => (
                <div
                  key={title}
                  className="rounded-2xl border border-white/15 bg-white/10 p-3.5 backdrop-blur-sm"
                >
                  <Icon className="h-5 w-5 text-amber-300" aria-hidden="true" />
                  <h2 className="mt-2 text-xs font-semibold text-white sm:text-sm">{title}</h2>
                  <p className="mt-1 text-[11px] leading-relaxed text-white/85">{desc}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Preferences + Get Started Card on clean neutral white/dark card surface */}
          <section className="shop-panel p-6 sm:p-7 lg:col-span-5">
            <div className="space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-primary-600">
                  {t.preferences.appearanceTitle}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {t.preferences.appearanceSubtitle}
                </p>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-slate-800">
                  {t.onboarding.chooseLanguage}
                </p>
                <LanguageSelector className="w-full justify-stretch" />
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold text-slate-800">
                  {t.onboarding.chooseTheme}
                </p>
                <ThemeModeSelector className="w-full" />
              </div>

              <div className="space-y-2.5 pt-2">
                <Link
                  href={continueHref || '/login'}
                  className="bg-brand-gradient inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95"
                >
                  <span>{continueHref ? t.common.continueLabel : t.common.getStarted}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>

                {!continueHref && (
                  <Link
                    href="/register-retailer"
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 transition hover:border-primary-600 hover:text-primary-600"
                  >
                    {t.onboarding.registerCta}
                  </Link>
                )}
              </div>

              <p className="border-t border-slate-200 pt-3 text-[11px] leading-relaxed text-slate-600">
                {t.onboarding.legalNote}
              </p>
            </div>
          </section>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs text-slate-600 sm:px-6">
        <span>{t.brand.name}</span>
        <nav aria-label="Information and policies" className="flex flex-wrap gap-4">
          {footerLinks.map((link) => (
            <Link key={link.href} href={link.href} className="hover:text-primary-600">
              {link.label}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
}
