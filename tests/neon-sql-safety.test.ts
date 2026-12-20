/**
 * Static safety rails for the Neon data layer.
 *
 * These assert properties that are easy to break in a later refactor and
 * impossible to notice in a green test run otherwise:
 *   * SQL text is built from literals — the only `${}` allowed inside a SQL
 *     template is a named, reviewed column-list constant;
 *   * the database module is server-only and never reads a NEXT_PUBLIC_ variable;
 *   * no repository imports a Supabase client (business data must not drift back
 *     to Supabase, which is the entire point of this migration);
 *   * the plan does not copy identity tables wholesale.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.join(__dirname, '..');

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, files);
    else if (full.endsWith('.ts')) files.push(full);
  }
  return files;
}

const DB_FILES = walk(path.join(ROOT, 'lib', 'db'));

/**
 * The ONLY interpolations allowed inside a SQL template. Each is a constant or a
 * pre-validated fragment built from literals, never a value.
 */
const ALLOWED_INTERPOLATIONS = new Set([
  'SUMMARY_COLUMNS',
  'ACCOUNT_COLUMNS',
  'stamp.sql',
]);

const SQL_KEYWORD = /\b(select\s|select$|insert into|update\s|delete from)\b/i;

/**
 * Removes block and line comments before a static scan.
 *
 * WHY: the data layer DOCUMENTS the rules it follows, and the documentation
 * necessarily names `process.env.NEXT_PUBLIC_SUPABASE_URL` and `password`. A scan
 * that could not tell a comment from code would either fail on honest comments or
 * be weakened until it missed real code — both are worse than stripping.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/--.*$/, '').replace(/\/\/.*$/, ''))
    .join('\n');
}

describe('SQL construction', () => {
  it('never interpolates a runtime value into SQL text', () => {
    const offenders: string[] = [];
    for (const file of DB_FILES) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/`[^`]*`/g)) {
        const literal = match[0];
        if (!SQL_KEYWORD.test(literal)) continue;
        for (const interpolation of literal.matchAll(/\$\{([^}]*)\}/g)) {
          const expression = interpolation[1]!.trim();
          if (!ALLOWED_INTERPOLATIONS.has(expression)) {
            offenders.push(`${path.relative(ROOT, file)}: \${${expression}}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('always binds values with $n placeholders', () => {
    for (const file of DB_FILES) {
      const source = readFileSync(file, 'utf8');
      // A query string concatenated with a variable is the classic injection shape.
      expect(source, `${path.relative(ROOT, file)} concatenates a variable into SQL`).not.toMatch(
        /query\(\s*['"][^'"]*(select|insert|update|delete)[^'"]*['"]\s*\+/i
      );
    }
  });
});

describe('server-only isolation', () => {
  it('marks the database client server-only', () => {
    const client = readFileSync(path.join(ROOT, 'lib', 'db', 'client.ts'), 'utf8');
    expect(client).toMatch(/^import 'server-only';$/m);
    expect(client).toMatch(/@neondatabase\/serverless/);
  });

  it('never reads a NEXT_PUBLIC_ variable in the data layer', () => {
    for (const file of DB_FILES) {
      const source = stripComments(readFileSync(file, 'utf8'));
      expect(source, `${path.relative(ROOT, file)} reads a public env var`).not.toMatch(
        /process\.env\.NEXT_PUBLIC_/
      );
    }
  });

  it('keeps the Supabase service-role key out of the data layer', () => {
    for (const file of DB_FILES) {
      expect(readFileSync(file, 'utf8')).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    }
  });

  it('does not import a Supabase client into a Neon repository', () => {
    const repositories = walk(path.join(ROOT, 'lib', 'db', 'repositories'));
    for (const file of repositories) {
      const source = readFileSync(file, 'utf8');
      expect(source, `${path.relative(ROOT, file)} imports Supabase`).not.toMatch(/@supabase\//);
    }
  });
});

describe('identity boundary', () => {
  it('keeps authentication in Supabase and business data in Neon', () => {
    const plan = JSON.parse(
      readFileSync(path.join(ROOT, 'neon', 'data-migration', 'plan.json'), 'utf8')
    ) as { tables: { name: string; classification: string; copyEnabled: boolean; target: string | null }[] };

    const authTables = ['profiles', 'account_invites', 'staff_account_invites', 'user_access_periods'];
    for (const name of authTables) {
      const table = plan.tables.find((entry) => entry.name === name)!;
      expect(table.classification).toBe('A');
    }
    // The only identity table copied is the minimal projection.
    const copiedIdentity = plan.tables.filter((entry) => entry.classification === 'A' && entry.copyEnabled);
    expect(copiedIdentity.map((entry) => entry.name)).toEqual(['profiles']);
    expect(copiedIdentity[0]!.target).toBe('identity.accounts');
  });

  it('never stores a Supabase token, password or session in the Neon schema', () => {
    const sql = ['0001_foundation.sql', '0002_identity_accounts.sql', '0003_catalog.sql', '0004_inventory_supply.sql', '0005_commerce.sql', '0006_invoice_register.sql', '0007_settings_audit.sql', '0008_migration_support.sql']
      .map((file) => readFileSync(path.join(ROOT, 'neon', 'migrations', file), 'utf8'))
      .join('\n');
    const ddl = stripComments(sql).toLowerCase();
    for (const forbidden of ['password', 'password_hash', 'encrypted_password', 'refresh_token', 'access_token', 'api_key', 'session']) {
      expect(ddl, `neon/migrations must not define ${forbidden}`).not.toMatch(new RegExp(`\\b${forbidden}\\b`));
    }
  });
});
