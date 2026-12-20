#!/usr/bin/env node
/**
 * Secret scan for the files this change set adds or modifies.
 *
 *   node scripts/neon/secret-scan.mjs            # scan changed + untracked files
 *   node scripts/neon/secret-scan.mjs --all      # scan every tracked text file
 *
 * WHY A DEDICATED SCRIPT
 * ----------------------
 * The migration adds a database connection path, a data-copy utility and an
 * environment template. Those are exactly the files where a real credential is
 * most likely to be pasted "just to test". This gate fails the operator instead
 * of trusting them to notice.
 *
 * It looks for:
 *   * a PostgreSQL URL that embeds a real password, in a file that is not
 *     `.env.local.example` (where the placeholder is `USER:PASSWORD`);
 *   * Supabase service-role JWTs (`eyJ…` with `service_role` in the payload);
 *   * Stripe-style live keys and generic `sk_live_…` values;
 *   * a `NEXT_PUBLIC_` variable holding a database/secret value.
 *
 * Exit code 1 on any hit. No network access, no dependency on git being present
 * (it shells out to git and degrades to a full scan if git is unavailable).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SCAN_ALL = process.argv.includes('--all');

const PATTERNS = [
  {
    name: 'postgres-url-with-password',
    // Example shape documented above; placeholder templates are accepted.
    // secret-scan:allow the pattern's own documentation
    pattern: /postgres(?:ql)?:\/\/[^\s:'"@]+:(?!PASSWORD\b|PASS\b|\*{3}|<)[^\s'"@]{6,}@/i,
    allowFiles: ['.env.local.example'],
  },
  {
    name: 'supabase-service-role-jwt',
    pattern: /eyJhbGciOi[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  },
  {
    name: 'live-payment-key',
    pattern: /\bsk_live_[A-Za-z0-9]{10,}/,
  },
  {
    name: 'public-database-variable',
    pattern: /NEXT_PUBLIC_[A-Z0-9_]*(DATABASE|NEON|SECRET|SERVICE_ROLE)[A-Z0-9_]*\s*=\s*\S+/,
  },
];

const TEXT_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|json|sql|md|example|yml|yaml|toml|txt|env|local)$/i;
const IGNORED_DIRS = /(^|\/)(node_modules|\.git|\.next|dist|build|coverage)\//;

function filesToScan() {
  if (SCAN_ALL) return walk(ROOT);
  try {
    const output = execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    return output
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(3).trim())
      .filter((file) => file && !file.includes(' -> '))
      .map((file) => path.join(ROOT, file))
      .filter((file) => {
        try {
          return statSync(file).isFile();
        } catch {
          return false;
        }
      });
  } catch {
    return walk(ROOT);
  }
}

function walk(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (IGNORED_DIRS.test(full + '/')) continue;
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}

const findings = [];
for (const file of filesToScan()) {
  if (!TEXT_EXTENSIONS.test(file)) continue;
  let source;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const relative = path.relative(ROOT, file);
  const lines = source.split('\n');
  for (const rule of PATTERNS) {
    if (rule.allowFiles?.includes(relative)) continue;
    // A finding is reported per LINE so an intentional fixture can carry an
    // explicit `secret-scan:allow <reason>` marker next to it. Unexplained hits
    // still fail the gate.
    for (const [index, line] of lines.entries()) {
      if (line.includes('secret-scan:allow')) continue;
      if (rule.pattern.test(line)) {
        findings.push({ file: relative, rule: rule.name, line: index + 1 });
        break;
      }
    }
  }
}

if (findings.length === 0) {
  console.log('secret scan: clean (no credential-shaped value in the scanned files)');
  process.exit(0);
}

console.error('secret scan: FAILED');
for (const finding of findings) console.error(`  ✖ ${finding.rule} in ${finding.file}:${finding.line}`);
console.error('\nRemove the value, rotate it if it was ever real, and use an environment variable.');
process.exit(1);
