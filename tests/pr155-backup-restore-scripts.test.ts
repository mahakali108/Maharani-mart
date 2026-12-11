import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const BACKUP = 'scripts/pr155-backup.sh';
const RESTORE = 'scripts/pr155-restore-rehearsal.sh';
const BACKUP_PS = 'scripts/pr155-backup.ps1';
const RESTORE_PS = 'scripts/pr155-restore-rehearsal.ps1';

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pr155-backup-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function run(script: string, args: string[] = [], env: Record<string, string> = {}) {
  const cleanEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  // The scripts must never rely on a credential leaking in from the harness.
  if (!('PROD_DB_URL' in env)) delete cleanEnv.PROD_DB_URL;
  if (!('DATABASE_URL' in env)) delete cleanEnv.DATABASE_URL;
  if (!('BASELINE_FILE' in env)) delete cleanEnv.BASELINE_FILE;
  const result = spawnSync('bash', [script, ...args], { encoding: 'utf8', env: cleanEnv, timeout: 30_000 });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

/** A backup directory the way scripts/pr155-backup.sh leaves one. */
function fakeBackup(dir: string, bytes = 200_000) {
  const archive = 'maha-bazar-17.11-20261211T021500Z.dump';
  const payload = Buffer.alloc(bytes, 7);
  writeFileSync(join(dir, archive), payload);
  writeFileSync(join(dir, 'restore-baseline.env'), 'PROD_TABLES=138\nPOLICIES=520\n');
  const manifest = {
    archive,
    sha256: createHash('sha256').update(payload).digest('hex'),
    bytes: payload.length,
    server_version: '17.11',
    created_at_utc: '2026-12-11T02:15:00Z',
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { archive, manifest };
}

describe('PR #155 D-08 backup and restore scripts', () => {
  it('ships bash and PowerShell twins, executable and syntactically valid', () => {
    for (const script of [BACKUP, RESTORE, BACKUP_PS, RESTORE_PS]) {
      expect(existsSync(script), `${script} must exist`).toBe(true);
      expect(statSync(script).size).toBeGreaterThan(1_000);
    }
    for (const script of [BACKUP, RESTORE]) {
      expect(statSync(script).mode & 0o111, `${script} must be executable`).toBeTruthy();
      expect(readFileSync(script, 'utf8').startsWith('#!/usr/bin/env bash')).toBe(true);
    }
    // Windows twin of the backup keeps the same fail-closed contract.
    const ps = readFileSync(BACKUP_PS, 'utf8');
    expect(ps).toContain('Get-FileHash -Algorithm SHA256');
    expect(ps).toContain("exit 2");
    expect(ps).toContain('refusing to write the backup inside the repository');
  });

  it('refuses to take a backup when the PostgreSQL 17 tools are absent, and never claims one', () => {
    const result = run(BACKUP);
    // This sandbox has no pg_dump: the honest outcome is exit 2 and an explicit
    // "no backup was taken" — never a fabricated success line.
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/CANNOT RUN/);
    expect(result.stderr).toMatch(/No backup was taken/);
    expect(result.stdout).not.toMatch(/RESULT: PASS/);
  });

  it('refuses to verify a restore when psql, DATABASE_URL or the baseline is missing', () => {
    const noTools = run(RESTORE);
    expect(noTools.status).toBe(2);
    expect(noTools.stderr).toMatch(/No verification was performed/);

    // Guard order is deliberate: the tool check fires first here, but the source
    // must still carry the hosted-project refusal and the baseline requirement.
    const source = readFileSync(RESTORE, 'utf8');
    expect(source).toMatch(/fhrmsrumsraprvutrpeo/);
    expect(source).toMatch(/the rehearsal must target an isolated local PostgreSQL 17/i);
    expect(source).toMatch(/BASELINE_FILE is not set or missing/);
    expect(source).toMatch(/no baseline recorded, NOT VERIFIED/);
  });

  it('verifies an intact archive offline and fails a tampered one', () => {
    const dir = tempDir();
    fakeBackup(dir);

    const pass = run(BACKUP, ['--verify-only', dir]);
    expect(pass.status).toBe(0);
    expect(pass.stdout).toContain('RESULT: PASS');
    expect(pass.stdout).toContain('sha256: OK');

    appendFileSync(join(dir, 'maha-bazar-17.11-20261211T021500Z.dump'), 'x');
    const tampered = run(BACKUP, ['--verify-only', dir]);
    expect(tampered.status).toBe(1);
    expect(tampered.stdout).toContain('MISMATCH');
    expect(tampered.stdout).toContain('RESULT: FAIL');
  });

  it('treats a directory without a manifest, or a missing baseline, as unusable', () => {
    const empty = tempDir();
    const noManifest = run(BACKUP, ['--verify-only', empty]);
    expect(noManifest.status).toBe(2);
    expect(noManifest.stderr).toMatch(/manifest\.json missing/);

    const dir = tempDir();
    fakeBackup(dir);
    rmSync(join(dir, 'restore-baseline.env'));
    const noBaseline = run(BACKUP, ['--verify-only', dir]);
    expect(noBaseline.status).toBe(1);
    expect(noBaseline.stdout).toContain('baseline: MISSING');
  });

  it('keeps the connection string out of every output path', () => {
    const source = readFileSync(BACKUP, 'utf8');
    // The URL is only ever used inside command substitutions, and progress
    // lines go through the redaction helper.
    expect(source).toMatch(/redact_url/);
    expect(source).not.toMatch(/say "\$PROD_DB_URL"/);
    expect(source).not.toMatch(/echo "\$PROD_DB_URL"/);
    for (const line of source.split('\n')) {
      // xtrace would print every command, including the connection string.
      expect(line.trim().startsWith('set -x'), line).toBe(false);
    }
    expect(source).toMatch(/--no-password/);
    // A password must never be accepted on the command line or written down.
    expect(source).not.toMatch(/PGPASSWORD=/);
    expect(readFileSync(RESTORE, 'utf8')).not.toMatch(/PGPASSWORD=/);
    expect(readFileSync(BACKUP_PS, 'utf8')).not.toMatch(/Write-Host \$env:PROD_DB_URL/);
  });

  it('records the manifest fields the owner has to quote in the PR', () => {
    const source = readFileSync(BACKUP, 'utf8');
    for (const key of ['sha256', 'bytes', 'server_version', 'created_at_utc', 'toc_entries']) {
      expect(source).toContain(key);
    }
    // The baseline is generated from the source database, not typed by hand.
    for (const key of ['PROD_TABLES', 'POLICIES', 'RLS_TABLES', 'FK_CONSTRAINTS', 'AUTH_USERS', 'LEDGER_MAX']) {
      expect(source).toContain(key);
    }
  });
});

describe('PR #155 D-10 addresses stay consistent across every document', () => {
  const superseded = ['maharicab2b@gmail.com']; // owner-corrected on a9a1217
  const current = ['Maharaniownerb2b@gmail.com', 'maharanicab2b@gmail.com'];

  function docs(): string[] {
    return readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => join('docs', f));
  }

  it('never reintroduces the superseded CA spelling', () => {
    const offenders = docs().filter((file) => {
      const text = readFileSync(file, 'utf8');
      return superseded.some((bad) => text.includes(bad) && !text.includes('maharanicab2b@gmail.com'));
    });
    expect(offenders).toEqual([]);
  });

  it('states both owner-supplied addresses in the decision register and the runbook', () => {
    for (const file of ['docs/PR155_OWNER_DECISIONS_D07_D11.md', 'docs/PR155_D10_ACCOUNT_VERIFICATION.md']) {
      const text = readFileSync(file, 'utf8');
      for (const address of current) expect(text, `${file} must name ${address}`).toContain(address);
    }
  });

  it('keeps D-10 explicitly unverified and D-11 explicitly closed', () => {
    const text = readFileSync('docs/PR155_D10_ACCOUNT_VERIFICATION.md', 'utf8');
    expect(text).toMatch(/ownership is NOT verified|NOT verified/i);
    expect(text).toMatch(/no invitation/i);
    expect(text).toMatch(/no second super\s+admin|sole owner\s*\/\s*super\s+admin/i);
  });
});
