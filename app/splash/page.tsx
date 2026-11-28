'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { MahaBazarLogo } from '@/components/brand/maha-bazar-logo';
import { useAppPreferences } from '@/components/preferences/app-preferences-provider';

export default function SplashPage() {
  const router = useRouter();
  const { t } = useAppPreferences();

  useEffect(() => {
    const timer = setTimeout(() => {
      router.replace('/welcome');
    }, 1600);
    return () => clearTimeout(timer);
  }, [router]);

  return (
    <main className="bg-brand-gradient safe-top safe-bottom flex min-h-dvh flex-col items-center justify-center px-6 text-center text-white">
      <div className="animate-fade-in flex max-w-sm flex-col items-center">
        <MahaBazarLogo size="xl" showWordmark={false} variant="inverse" className="mb-6" />
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t.brand.name}</h1>
        <p className="mt-2 text-sm font-medium text-amber-300 sm:text-base">
          {t.brand.tagline}
        </p>

        <div
          role="status"
          aria-live="polite"
          className="mt-8 inline-flex items-center gap-2.5 rounded-full bg-white/15 px-4 py-2 text-xs font-medium text-white backdrop-blur-sm"
        >
          <span
            className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/35 border-t-amber-300"
            aria-hidden="true"
          />
          <span>{t.common.loading}</span>
        </div>

        <Link
          href="/welcome"
          className="mt-6 inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-xs font-semibold text-white/85 underline-offset-4 hover:text-white hover:underline"
        >
          {t.common.continueLabel}
        </Link>
      </div>
    </main>
  );
}
