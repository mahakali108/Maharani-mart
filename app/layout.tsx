import type { Metadata, Viewport } from 'next';
import { Analytics } from '@vercel/analytics/next';
import './globals.css';
import ServiceWorkerRegister from '@/components/pwa/ServiceWorkerRegister';
import InstallPrompt from '@/components/pwa/InstallPrompt';
import { AppPreferencesProvider } from '@/components/preferences/app-preferences-provider';
import { BRAND } from '@/lib/brand';
import { getServerLocale, getServerThemeMode } from '@/lib/i18n/server';
import { THEME_INIT_SCRIPT } from '@/lib/preferences/theme';

export const metadata: Metadata = {
  title: `${BRAND.name} — ${BRAND.tagline}`,
  description:
    `${BRAND.name} (${BRAND.tagline}) is the official shopping and wholesale ordering app for cosmetics, personal care, home care, and everyday non-food essentials, trading as ${BRAND.tradingStyle}.`,
  applicationName: BRAND.name,
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: BRAND.name,
  },
  icons: {
    icon: '/favicon.ico',
    apple: '/apple-touch-icon.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Browser PWA: respect pinch zoom and text magnification for accessibility.
  // Keep safe-area padding for mobile browser chrome/notches.
  viewportFit: 'cover',
  themeColor: '#7900B8',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [initialLocale, initialThemeMode] = await Promise.all([
    getServerLocale(),
    getServerThemeMode(),
  ]);

  return (
    <html lang={initialLocale} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="font-sans">
        <AppPreferencesProvider
          initialLocale={initialLocale}
          initialThemeMode={initialThemeMode}
        >
          <ServiceWorkerRegister />
          {children}
          <Analytics />
          {/* PWA: browser-only service worker and optional install prompt. */}
          <InstallPrompt />
        </AppPreferencesProvider>
      </body>
    </html>
  );
}
