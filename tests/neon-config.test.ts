/**
 * Environment configuration guard rails for the Neon connection.
 *
 * The failure modes these tests exist for are the ones that reach production:
 * a missing variable surfacing as an opaque driver error mid-checkout, a
 * `NEXT_PUBLIC_` database URL compiled into the browser bundle, an `sslmode=disable`
 * URL sending a password in clear text, or a migration utility pointed at
 * production without a human saying so.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  DatabaseConfigurationError,
  assertSafeDatabaseTarget,
  databaseHost,
  hasDatabaseEnv,
  looksLikeProductionHost,
  missingDatabaseEnv,
  readDatabaseConfig,
} from '@/lib/db/config';

const VALID = 'postgresql://app_user:s3cret@ep-dev-123.ap-southeast-1.aws.neon.tech/mahabazar?sslmode=require'; // secret-scan:allow fake fixture

function env(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return { ...values } as NodeJS.ProcessEnv;
}

describe('readDatabaseConfig', () => {
  it('accepts a valid server-side configuration', () => {
    const config = readDatabaseConfig(env({ DATABASE_URL: VALID, DATABASE_URL_UNPOOLED: VALID }));
    expect(config.url).toBe(VALID);
    expect(config.unpooledUrl).toBe(VALID);
    expect(config.queryTimeoutMs).toBe(8_000);
    expect(config.poolMax).toBe(5);
  });

  it('clamps timeouts and pool size to safe maxima', () => {
    const config = readDatabaseConfig(
      env({
        DATABASE_URL: VALID,
        NEON_QUERY_TIMEOUT_MS: '999999',
        NEON_TRANSACTION_TIMEOUT_MS: '999999',
        NEON_POOL_MAX: '500',
      })
    );
    expect(config.queryTimeoutMs).toBe(60_000);
    expect(config.transactionTimeoutMs).toBe(120_000);
    expect(config.poolMax).toBe(20);
  });

  it('names the missing variable and never a value', () => {
    let error: unknown;
    try {
      readDatabaseConfig(env({}));
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(DatabaseConfigurationError);
    const configError = error as DatabaseConfigurationError;
    expect(configError.missing).toEqual(['DATABASE_URL']);
    expect(configError.message).toContain('DATABASE_URL');
    expect(configError.message).not.toContain('postgres');
  });

  it('refuses a non-postgres URL', () => {
    expect(() => readDatabaseConfig(env({ DATABASE_URL: 'mysql://user:pass@host/db' }))).toThrow(
      /invalid DATABASE_URL/
    );
  });

  it('refuses TLS-disabled or plaintext-preferred URLs', () => {
    for (const sslmode of ['disable', 'prefer', 'allow']) {
      expect(() =>
        readDatabaseConfig(env({ DATABASE_URL: VALID.replace('sslmode=require', `sslmode=${sslmode}`) }))
      ).toThrow(/TLS/);
    }
  });

  it('treats a NEXT_PUBLIC_ database variable as a leaked credential', () => {
    let error: unknown;
    try {
      readDatabaseConfig(env({ DATABASE_URL: VALID, NEXT_PUBLIC_DATABASE_URL: VALID }));
    } catch (caught) {
      error = caught;
    }
    const configError = error as DatabaseConfigurationError;
    expect(configError).toBeInstanceOf(DatabaseConfigurationError);
    expect(configError.invalid.join(' ')).toContain('NEXT_PUBLIC_DATABASE_URL');
    // The message names the variable, never its value.
    expect(configError.message).not.toContain('s3cret'); // secret-scan:allow fixture value
  });

  it('allows the public Supabase variables (they are not database credentials)', () => {
    expect(() =>
      readDatabaseConfig(
        env({
          DATABASE_URL: VALID,
          NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
          NEXT_PUBLIC_SUPABASE_ANON_KEY: 'public-anon-key',
        })
      )
    ).not.toThrow();
  });

  it('reports missing/available state without throwing', () => {
    expect(missingDatabaseEnv(env({}))).toEqual(['DATABASE_URL']);
    expect(missingDatabaseEnv(env({ DATABASE_URL: VALID }))).toEqual([]);
    expect(hasDatabaseEnv(env({ DATABASE_URL: VALID }))).toBe(true);
    expect(hasDatabaseEnv(env({}))).toBe(false);
  });
});

describe('production targeting', () => {
  it('recognises a production-looking Neon host', () => {
    expect(looksLikeProductionHost('postgresql://u:p@ep-cool-name-123.ap-southeast-1.aws.neon.tech/db')).toBe(true);
    expect(looksLikeProductionHost('postgresql://u:p@ep-dev-123.ap-southeast-1.aws.neon.tech/db')).toBe(false);
    expect(looksLikeProductionHost('postgresql://u:p@ep-test-9.us-east-2.aws.neon.tech/db')).toBe(false);
    expect(looksLikeProductionHost('postgresql://u:p@localhost:5432/db')).toBe(false);
  });

  it('refuses tooling against production without an explicit flag', () => {
    const production = { url: 'postgresql://u:p@ep-live-1.aws.neon.tech/db', looksLikeProduction: true };
    expect(() => assertSafeDatabaseTarget(production)).toThrow(/production/);
    expect(() => assertSafeDatabaseTarget(production, { allowProduction: true })).not.toThrow();
    expect(() => assertSafeDatabaseTarget({ url: 'x', looksLikeProduction: false })).not.toThrow();
  });

  it('extracts a host for logging without exposing credentials', () => {
    expect(databaseHost(VALID)).toBe('ep-dev-123.ap-southeast-1.aws.neon.tech');
    expect(databaseHost('not a url')).toBeNull();
  });
});

describe('environment template', () => {
  const template = readFileSync(path.join(__dirname, '..', '.env.local.example'), 'utf8');

  it('documents the Neon variables as server-only values', () => {
    expect(template).toMatch(/^DATABASE_URL=/m);
    expect(template).toMatch(/^DATABASE_URL_UNPOOLED=/m);
    expect(template).toMatch(/server-only/i);
  });

  it('never offers a NEXT_PUBLIC_ database variable', () => {
    expect(template).not.toMatch(/^NEXT_PUBLIC_[A-Z_]*(DATABASE|NEON)/m);
  });

  it('keeps the Supabase auth variables', () => {
    expect(template).toMatch(/^NEXT_PUBLIC_SUPABASE_URL=/m);
    expect(template).toMatch(/^NEXT_PUBLIC_SUPABASE_ANON_KEY=/m);
    expect(template).toMatch(/^SUPABASE_SERVICE_ROLE_KEY=/m);
  });
});
