'use client';

import {
  LanguageSelector,
  ThemeModeSelector,
  useAppPreferences,
} from '@/components/preferences/app-preferences-provider';

export function AccountPreferencesPanel() {
  const { t } = useAppPreferences();

  return (
    <section
      aria-labelledby="account-appearance-heading"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary-600">
            {t.account.settingsHeading}
          </p>
          <h2 id="account-appearance-heading" className="mt-1 text-base font-bold text-slate-900">
            {t.preferences.appearanceTitle}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {t.preferences.appearanceSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <LanguageSelector />
          <ThemeModeSelector />
        </div>
      </div>
    </section>
  );
}
