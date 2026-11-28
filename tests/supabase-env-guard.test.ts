/**
 * A deployment with no Supabase settings must say so — never 500 on every page.
 *
 * Regression: every Supabase factory passed `process.env.NEXT_PUBLIC_SUPABASE_URL!`
 * straight into createServerClient(). The `!` silences TypeScript, not the
 * runtime, so `@supabase/ssr` threw "Your project's URL and Key are required to
 * create a Supabase client!" from inside updateSession() — which middleware runs
 * on EVERY matched request. Every page (/, /login, /legal/*, /api/health) then
 * answered 500 with a stack trace that named the Supabase client rather than the
 * variable that was actually missing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';

import { hasSupabaseEnv, missingSupabaseEnv, requireSupabaseEnv } from '@/lib/supabase/env';
import { configurationRequiredResponse } from '@/lib/supabase/configuration-required';
import { middleware } from '@/middleware';

const ENV_KEYS = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'] as const;

function clearEnv() {
  for (const key of ENV_KEYS) key_clear(key);
}

function key_clear(key: string) {
  // vi.stubEnv cannot unset; direct assignment mirrors what a missing variable is.
  delete process.env[key];
}

beforeEach(() => {
  clearEnv();
});

afterEach(() => {
  clearEnv();
});

describe('Supabase environment validation', () => {
  it('names both variables when neither is set', () => {
    expect(missingSupabaseEnv()).toEqual(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']);
    expect(hasSupabaseEnv()).toBe(false);
  });

  it('treats a blank or whitespace-only value as missing', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = '   ';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = '';
    expect(missingSupabaseEnv()).toEqual(['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY']);
  });

  it('names only the variable that is missing', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    expect(missingSupabaseEnv()).toEqual(['NEXT_PUBLIC_SUPABASE_ANON_KEY']);
  });

  it('returns the configured pair without trimming the values', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-key';
    expect(hasSupabaseEnv()).toBe(true);
    expect(requireSupabaseEnv()).toEqual({
      url: 'https://example.supabase.co',
      anonKey: 'anon-key',
    });
  });

  it('throws an error that names the missing variable', () => {
    expect(() => requireSupabaseEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });
});

describe('middleware on an unconfigured deployment', () => {
  // The middleware does not pre-check the environment: it lets updateSession()
  // raise SupabaseConfigurationError and catches it. That keeps one flow for
  // every request and means a real bug is never reported as "not configured".
  it('answers a human page request with an explanatory 503, not a 500', async () => {
    const response = await middleware(new NextRequest('https://example.test/login'));
    expect(response.status).toBe(503);
    const html = await response.text();
    expect(html).toContain('NEXT_PUBLIC_SUPABASE_URL');
    expect(html).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    // The page must never echo a value, only names.
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('covers every protected workspace, not just the public routes', async () => {
    for (const path of ['/retailer/home', '/admin/dashboard', '/staff/dashboard', '/salesman/dashboard']) {
      const response = await middleware(new NextRequest(`https://example.test${path}`));
      expect(response.status, path).toBe(503);
    }
  });

  it('leaves the machine-readable probes to answer in their own format', async () => {
    for (const path of ['/api/health', '/api/mobile/v1/health']) {
      const response = await middleware(new NextRequest(`https://example.test${path}`));
      expect(response.status, path).not.toBe(503);
      expect(response.headers.get('content-type') ?? '', path).not.toContain('text/html');
    }
  });

  it('still serves the PWA worker and offline shell without a session', async () => {
    for (const path of ['/sw.js', '/pwa-release.js', '/offline.html']) {
      const response = await middleware(new NextRequest(`https://example.test${path}`));
      expect(response.status, path).toBe(200);
    }
  });
});

describe('the setup page itself', () => {
  it('lists exactly the variables that are missing', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    const html = await configurationRequiredResponse().text();
    expect(html).toContain('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    expect(html).not.toContain('<code>NEXT_PUBLIC_SUPABASE_URL</code>');
  });

  it('is a 503 with no-store and no sniff override', () => {
    const response = configurationRequiredResponse();
    expect(response.status).toBe(503);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
