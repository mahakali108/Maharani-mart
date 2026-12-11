#!/usr/bin/env bash
# =============================================================================
# PR #155 — D-08 BACKUP (Linux / macOS), owner-operated, fail-closed
# =============================================================================
# Produces the ONLY recovery artefact this project can have on the Supabase Free
# plan: a timestamped, checksummed dump taken by the owner and stored off-platform.
#
# WHAT IT DOES
#   1. refuses to run unless PostgreSQL 17 client tools are present and the
#      server really is PostgreSQL 17 (major-version check, not a guess);
#   2. reads the connection string from PROD_DB_URL — never from an argument,
#      never echoed, never written to disk;
#   3. writes a timestamped archive OUTSIDE the repository (default
#      ~/maha-bazar-backups/<UTC timestamp>/), refusing any path inside it;
#   4. records SHA-256, byte size, server version, tool versions and timestamp
#      in manifest.json, and re-verifies the hash before reporting success;
#   5. captures the row/policy/ledger baseline at dump time into
#      restore-baseline.env so the restore check compares against real numbers
#      instead of numbers someone typed from memory;
#   6. exits 0 only if every step passed. 1 = verification failed.
#      2 = could not run. It never prints a reassuring result it did not earn.
#
# USAGE
#   export PROD_DB_URL='postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres'
#   ./scripts/pr155-backup.sh                 # take a backup
#   ./scripts/pr155-backup.sh --verify-only ~/maha-bazar-backups/20261211T021500Z
#
# SECURITY
#   * the URL is only ever used inside command substitutions; it is never echoed.
#     Shell xtrace is never enabled, and progress lines print a redacted target;
#   * the archive holds personal data and, in roles.sql, SCRAM verifiers —
#     encrypt it (age/gpg) before it leaves the machine; the scripts never do
#     that silently for you;
#   * nothing from this script is sent anywhere. It writes to local disk only.
# =============================================================================
set -uo pipefail

REQUIRED_MAJOR=17
SELF_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SELF_DIR/.." && pwd)"
DEFAULT_OUT="$HOME/maha-bazar-backups"

fail=0
say()  { printf '%s\n' "$*"; }
warn() { printf 'WARN: %s\n' "$*" >&2; }
die()  { printf 'CANNOT RUN: %s\n' "$*" >&2; exit 2; }

# ---------------------------------------------------------------- redaction ---
# Prints scheme-less host + database only. No user, no password, no query string.
redact_url() {
  local url="$1" rest hostdb
  rest="${url#*://}"; rest="${rest%%\?*}"
  hostdb="${rest#*@}"
  printf '%s' "$hostdb"
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  else return 1; fi
}

# ------------------------------------------------------------ verify-only -----
# Needs no database and no server: pure integrity check of an existing backup.
verify_only() {
  local dir="${1:-}"
  [ -n "$dir" ] || die "--verify-only needs a backup directory"
  [ -d "$dir" ] || die "no such directory: $dir"
  local manifest="$dir/manifest.json"
  [ -f "$manifest" ] || die "manifest.json missing in $dir — this is not a backup directory this script produced"

  say "== PR #155 backup integrity check (offline) =="
  say "directory: $dir"
  local name expected observed size actual_size
  name="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["archive"])' "$manifest" 2>/dev/null)" \
    || die "manifest.json is not valid JSON"
  [ -f "$dir/$name" ] || die "archive named in the manifest is missing: $name"

  expected="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["sha256"])' "$manifest")"
  observed="$(sha256_of "$dir/$name")" || die "no sha256 tool available (sha256sum or shasum)"
  size="$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["bytes"])' "$manifest")"
  actual_size="$(wc -c < "$dir/$name" | tr -d ' ')"

  [ "$observed" = "$expected" ] && say "  sha256: OK ($observed)" || { say "  sha256: MISMATCH expected=$expected observed=$observed"; fail=1; }
  [ "$actual_size" = "$size" ]  && say "  size:   OK ($size bytes)"       || { say "  size:   MISMATCH expected=$size observed=$actual_size"; fail=1; }
  [ -f "$dir/restore-baseline.env" ] && say "  baseline: present" || { say "  baseline: MISSING (restore cannot be compared)"; fail=1; }

  if [ "$fail" -ne 0 ]; then say "RESULT: FAIL — this archive is damaged or incomplete"; exit 1; fi
  say "RESULT: PASS — archive matches its manifest"
  exit 0
}

[ "${1:-}" = "--verify-only" ] && verify_only "${2:-}"

# ------------------------------------------------------------------- tools ----
command -v pg_dump  >/dev/null 2>&1 || die "pg_dump not found. Install the PostgreSQL 17 client (postgresql-client-17 / brew install postgresql@17 / EDB installer). No backup was taken."
command -v pg_restore >/dev/null 2>&1 || die "pg_restore not found. Install the PostgreSQL 17 client. No backup was taken."
command -v psql     >/dev/null 2>&1 || die "psql not found. Install the PostgreSQL 17 client. No backup was taken."
command -v python3  >/dev/null 2>&1 || die "python3 not found (used to write manifest.json). No backup was taken."

dump_major="$(pg_dump --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')"
[ "$dump_major" = "$REQUIRED_MAJOR" ] || die "pg_dump major version is $dump_major, expected $REQUIRED_MAJOR. A 16 dump restored into 17 is not a rehearsal of this platform. No backup was taken."

[ -n "${PROD_DB_URL:-}" ] || die "PROD_DB_URL is not set. Export it in the current shell (it is never echoed). No backup was taken."

case "$PROD_DB_URL" in
  postgres://*|postgresql://*) : ;;
  *) die "PROD_DB_URL does not look like a PostgreSQL URL. No backup was taken." ;;
esac

OUT_DIR="${MAHA_BACKUP_DIR:-$DEFAULT_OUT}/$(date -u +%Y%m%dT%H%M%SZ)"
# Refuse to write inside the repository: a dump in git is a data leak waiting to
# happen, and PR #155 must never carry production data.
case "$(cd -- "$(dirname -- "$OUT_DIR")" 2>/dev/null && pwd || printf '%s' "$OUT_DIR")" in
  "$REPO_ROOT"|"$REPO_ROOT"/*) die "refusing to write the backup inside the repository ($REPO_ROOT). Set MAHA_BACKUP_DIR to a path outside it. No backup was taken." ;;
esac

mkdir -p "$OUT_DIR" || die "cannot create $OUT_DIR"
chmod 700 "$OUT_DIR" 2>/dev/null || warn "could not chmod 700 $OUT_DIR"

say "== PR #155 D-08 backup =="
say "target : $(redact_url "$PROD_DB_URL")"
say "output : $OUT_DIR"
say "started: $(date -u +%Y-%m-%dT%H:%M:%SZ)"

# --------------------------------------------------------------- version ------
server_version="$(psql "$PROD_DB_URL" -tAq -c 'show server_version' 2>/dev/null)" || server_version=""
if [ -z "$server_version" ]; then
  die "could not connect to the database (credentials, network or IP allow-list). No backup was taken."
fi
case "$server_version" in
  17.*) say "server : PostgreSQL $server_version" ;;
  *) die "server reports PostgreSQL $server_version, expected 17.x. Refusing to certify a mismatched rehearsal." ;;
esac

# ------------------------------------------------------------------ dumps -----
ARCHIVE="maha-bazar-$server_version-$(date -u +%Y%m%dT%H%M%SZ).dump"
say ""
say "-- dumping schema + data (custom format, compressed) --"
if ! pg_dump --dbname="$PROD_DB_URL" --format=custom --compress=9 --no-password \
     --file="$OUT_DIR/$ARCHIVE" 2>"$OUT_DIR/pg_dump.log"; then
  say "pg_dump FAILED — see $OUT_DIR/pg_dump.log (the log contains no password)"
  exit 1
fi

say "-- dumping roles (role-only; contains SCRAM verifiers — treat as secret) --"
# pg_dumpall writes to stdout, so a failure is visible as a non-zero exit code.
if ! pg_dumpall --roles-only --dbname="$PROD_DB_URL" --no-password >"$OUT_DIR/roles.sql" 2>"$OUT_DIR/pg_dumpall.log"; then
  say "pg_dumpall --roles-only FAILED — see $OUT_DIR/pg_dumpall.log"
  exit 1
fi

# ------------------------------------------------------------- verification ---
say ""
say "-- verifying the archive --"
[ -s "$OUT_DIR/$ARCHIVE" ] || { say "archive is empty or missing"; fail=1; }

toc_entries="$(pg_restore --list "$OUT_DIR/$ARCHIVE" 2>/dev/null | grep -c '^[0-9]' || true)"
if [ "${toc_entries:-0}" -gt 100 ]; then
  say "  pg_restore --list: $toc_entries entries (readable)"
else
  say "  pg_restore --list: only ${toc_entries:-0} entries — the archive is not a usable dump"
  fail=1
fi

sha="$(sha256_of "$OUT_DIR/$ARCHIVE")" || { say "no sha256 tool available"; fail=1; }
if [ -n "${sha:-}" ]; then
  again="$(sha256_of "$OUT_DIR/$ARCHIVE")"
  [ "$sha" = "$again" ] && say "  sha256: stable ($sha)" || { say "  sha256 changed between reads — storage fault"; fail=1; }
fi
bytes="$(wc -c < "$OUT_DIR/$ARCHIVE" | tr -d ' ')"
say "  bytes : $bytes"
[ "${bytes:-0}" -gt 1048576 ] || { say "  archive under 1 MiB — implausible for this schema; treat as failed"; fail=1; }

# ------------------------------------------------------------- baseline -------
# Captured from the SOURCE database at dump time, so the restore check compares
# the restored copy against the real production reading rather than a transcript.
say ""
say "-- capturing baseline counts (used by the restore verification) --"
q() { psql "$PROD_DB_URL" -tAq --no-password -c "$1" 2>/dev/null; }

baseline_get() { # get <sql> <fallback>
  local v; v="$(q "$1")"
  if [ -z "$v" ]; then printf 'MISSING\n'; else printf '%s\n' "$v"; fi
}

BASELINE="$OUT_DIR/restore-baseline.env"
{
  printf '# PR #155 D-08 restore baseline — captured from the SOURCE database at dump time.\n'
  printf '# Written %s by scripts/pr155-backup.sh. No personal data, only counts.\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf 'SERVER_VERSION=%s\n' "$server_version"
  printf 'PROD_TABLES=%s\n'   "$(baseline_get "select count(*) from pg_tables where schemaname='public'")"
  printf 'POLICIES=%s\n'      "$(baseline_get "select count(*) from pg_policies where schemaname='public'")"
  printf 'CA_POLICIES=%s\n'   "$(baseline_get "select count(*) from pg_policies where policyname like '%ca_readonly%'")"
  printf 'RLS_TABLES=%s\n'    "$(baseline_get "select count(*) from pg_tables where schemaname='public' and rowsecurity")"
  printf 'FK_CONSTRAINTS=%s\n' "$(baseline_get "select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype='f'")"
  printf 'AUTH_USERS=%s\n'    "$(baseline_get "select count(*) from auth.users")"
  printf 'PROFILES=%s\n'      "$(baseline_get "select count(*) from public.profiles")"
  printf 'SELLERS=%s\n'       "$(baseline_get "select count(*) from public.sellers")"
  printf 'ORDERS=%s\n'        "$(baseline_get "select count(*) from public.orders")"
  printf 'PRODUCTS=%s\n'      "$(baseline_get "select count(*) from public.products")"
  printf 'LEDGER_MAX=%s\n'    "$(baseline_get "select max(version) from supabase_migrations.schema_migrations")"
} >"$BASELINE"

# A baseline with MISSING values cannot verify anything: fail closed here rather
# than six weeks later during an incident.
if grep -q '=MISSING' "$BASELINE"; then
  say "  baseline: INCOMPLETE — a source query failed:"
  grep '=MISSING' "$BASELINE" | sed 's/^/    /'
  fail=1
else
  say "  baseline: captured (tables=$(awk -F= '/^PROD_TABLES=/{print $2}' "$BASELINE"), policies=$(awk -F= '/^POLICIES=/{print $2}' "$BASELINE"), ledger=$(awk -F= '/^LEDGER_MAX=/{print $2}' "$BASELINE"))"
fi

# --------------------------------------------------------------- manifest -----
manifest_write() {
  python3 - "$OUT_DIR" "$ARCHIVE" "$sha" "$bytes" "$server_version" "$toc_entries" <<'PY'
import json, os, subprocess, sys
out, archive, sha, size, server_version, toc = sys.argv[1:7]
def ver(cmd):
    try: return subprocess.run([cmd, '--version'], capture_output=True, text=True).stdout.strip()
    except Exception: return 'unavailable'
manifest = {
    "project": "Maharani-mart",
    "project_ref": "fhrmsrumsraprvutrpeo",
    "created_at_utc": subprocess.run(['date','-u','+%Y-%m-%dT%H:%M:%SZ'], capture_output=True, text=True).stdout.strip(),
    "server_version": server_version,
    "archive": archive,
    "sha256": sha,
    "bytes": int(size),
    "toc_entries": int(toc or 0),
    "roles_file": "roles.sql",
    "roles_file_contains_secrets": True,
    "tools": {"pg_dump": ver('pg_dump'), "pg_restore": ver('pg_restore'), "psql": ver('psql')},
    "produced_by": "scripts/pr155-backup.sh",
    "verified": False,
    "notes": "Archive holds production personal data and SCRAM verifiers. Encrypt before moving it off this machine."
}
with open(os.path.join(out, 'manifest.json'), 'w') as fh:
    json.dump(manifest, fh, indent=2, sort_keys=True)
    fh.write('\n')
print('  manifest: written')
PY
}
manifest_write || { say "  manifest: could not be written"; fail=1; }

if [ "$fail" -ne 0 ]; then
  say ""
  say "RESULT: FAIL — the backup did not pass its own checks. Do not treat it as a recovery point."
  exit 1
fi

# ------------------------------------------------------------------ summary ---
cat >"$OUT_DIR/README.txt" <<EOF
PR #155 — D-08 backup, taken $(date -u +%Y-%m-%dT%H:%M:%SZ)

  $ARCHIVE          schema + data, pg_dump custom format (restore with pg_restore)
  roles.sql         roles/grants only (CONTAINS SCRAM VERIFIERS — secret)
  manifest.json     sha256, size, versions, timestamp
  restore-baseline.env  source-side counts for the restore verification

NEXT STEPS (owner, in order)
  1. encrypt, e.g.:  age -p -o $ARCHIVE.age $ARCHIVE && gpg -c roles.sql
  2. copy BOTH files to an encrypted drive and one offline medium
  3. verify with:    ./scripts/pr155-backup.sh --verify-only "$OUT_DIR"
  4. rehearse the restore on a machine with PostgreSQL 17:
       DATABASE_URL=postgresql://postgres@localhost:5433/maha_bazar_restore \\
       BASELINE_FILE="$OUT_DIR/restore-baseline.env" \\
       ./scripts/pr155-restore-rehearsal.sh
  5. record date, size, sha256 and the restore result in the PR — never the data.
EOF

say ""
say "  archive : $OUT_DIR/$ARCHIVE"
say "  sha256  : $sha"
say "  bytes   : $bytes"
say "  server  : PostgreSQL $server_version"
say "  manifest: $OUT_DIR/manifest.json"
say ""
say "RESULT: PASS — backup created and self-verified."
say "This is NOT recovery readiness yet: a backup counts only after a separate"
say "isolated PostgreSQL 17 restore passes scripts/pr155-restore-rehearsal.sh."
exit 0
