#!/usr/bin/env bash
# =============================================================================
# PR #155 — D-08 RESTORE VERIFICATION (isolated PostgreSQL 17), fail-closed
# =============================================================================
# Verifies an owner-made backup restored into an ISOLATED PostgreSQL 17 database
# — never production. Companion to scripts/pr155-backup.sh, which produces the
# archive, its sha256 and the source-side baseline counts.
#
# Exit codes
#   0  every recorded baseline matched and every required object is present
#   1  a mismatch, a missing baseline, or a missing object  -> NOT VERIFIED
#   2  could not run (no psql, no DATABASE_URL, no baseline) -> verify nothing
#
# USAGE
#   DATABASE_URL='postgresql://postgres@localhost:5433/maha_bazar_restore' \
#   BASELINE_FILE=~/maha-bazar-backups/20261211T021500Z/restore-baseline.env \
#   ARCHIVE=~/maha-bazar-backups/20261211T021500Z/maha-bazar-17.x-*.dump \
#   REPORT=~/maha-bazar-backups/20261211T021500Z/restore-report.json \
#   ./scripts/pr155-restore-rehearsal.sh
#
# BASELINE_FILE is written by scripts/pr155-backup.sh. Every key is required: a
# missing key is a FAILURE, not "assumed fine" — that is the whole point.
# =============================================================================
set -uo pipefail

fail=0
checked=0
say()  { printf '%s\n' "$*"; }
die()  { printf 'CANNOT RUN: %s\n' "$*" >&2; exit 2; }

command -v psql >/dev/null 2>&1 || die "psql not found — install the PostgreSQL 17 client. No verification was performed."
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is not set. No verification was performed."
[ -f "${BASELINE_FILE:-}" ] || die "BASELINE_FILE is not set or missing. Refusing to verify against guessed numbers."

# shellcheck disable=SC1090
set -a; . "$BASELINE_FILE"; set +a

q() { psql "$DATABASE_URL" -tAq --no-password -c "$1" 2>/dev/null; }

say "== PR #155 restore verification =="
say "target: ${DATABASE_URL%%\?*}"
say "baseline: $BASELINE_FILE"

# Refuse to verify production: a restore rehearsal must never point at the live
# project. This is a substring check on the pooler/db host, not a guarantee.
case "$DATABASE_URL" in
  *fhrmsrumsraprvutrpeo*|*supabase.co*|*supabase.com*)
    die "DATABASE_URL looks like the hosted project. The rehearsal must target an isolated local PostgreSQL 17." ;;
esac

# ------------------------------------------------------- isolated instance ----
observed_version="$(q 'show server_version')"
[ -n "$observed_version" ] || die "cannot query the target database — is it running and reachable?"
case "$observed_version" in
  17.*) say "server: PostgreSQL $observed_version (isolated)" ;;
  *) say "server: PostgreSQL $observed_version — NOT 17.x, a restore here proves nothing"; fail=1 ;;
esac

# ------------------------------------------------------------ archive hash ----
if [ -n "${ARCHIVE:-}" ]; then
  if [ ! -f "$ARCHIVE" ]; then
    say "archive: MISSING ($ARCHIVE)"; fail=1
  else
    if command -v sha256sum >/dev/null 2>&1; then got="$(sha256sum "$ARCHIVE" | awk '{print $1}')"
    elif command -v shasum >/dev/null 2>&1; then got="$(shasum -a 256 "$ARCHIVE" | awk '{print $1}')"
    else got=""; fi
    if [ -z "$got" ]; then
      say "archive: cannot hash (no sha256sum/shasum) — NOT VERIFIED"; fail=1
    elif [ -f "$ARCHIVE.sha256" ]; then
      want="$(awk '{print $1}' "$ARCHIVE.sha256")"
      [ "$got" = "$want" ] && say "archive sha256: OK ($got)" || { say "archive sha256: MISMATCH expected=$want observed=$got"; fail=1; }
      checked=$((checked + 1))
    else
      say "archive sha256: $got (no .sha256 sidecar to compare)"
    fi
  fi
fi

# ------------------------------------------------------------------ counts ----
check() { # check <label> <sql> <baseline-key>
  local label="$1" sql="$2" key="$3" expected observed
  expected="${!key:-}"
  observed="$(q "$sql")"
  if [ -z "$observed" ]; then
    say "  $label: QUERY FAILED"; fail=1; return
  fi
  if [ -z "$expected" ] || [ "$expected" = "MISSING" ]; then
    say "  $label: observed=$observed — no baseline recorded, NOT VERIFIED"; fail=1; return
  fi
  checked=$((checked + 1))
  if [ "$observed" = "$expected" ]; then
    say "  $label: observed=$observed expected=$expected OK"
  else
    say "  $label: observed=$observed expected=$expected MISMATCH"; fail=1
  fi
}

say ""
say "-- schema and data counts --"
check "public tables"          "select count(*) from pg_tables where schemaname='public'" PROD_TABLES
check "public policies"        "select count(*) from pg_policies where schemaname='public'" POLICIES
check "CA read-only policies"  "select count(*) from pg_policies where policyname like '%ca_readonly%'" CA_POLICIES
check "tables with RLS"        "select count(*) from pg_tables where schemaname='public' and rowsecurity" RLS_TABLES
check "public FK constraints"  "select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype='f'" FK_CONSTRAINTS
check "auth.users"             "select count(*) from auth.users" AUTH_USERS
check "profiles"               "select count(*) from public.profiles" PROFILES
check "sellers"                "select count(*) from public.sellers" SELLERS
check "orders"                 "select count(*) from public.orders" ORDERS
check "products"               "select count(*) from public.products" PRODUCTS
check "migration ledger max"   "select max(version) from supabase_migrations.schema_migrations" LEDGER_MAX

say ""
say "-- objects the migration chain must have produced --"
for fn in "public.is_business_admin()" "public.is_super_admin()" \
          "public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)"; do
  checked=$((checked + 1))
  if [ "$(q "select to_regprocedure('${fn}') is not null")" = "t" ]; then
    say "  ${fn}: present"
  else
    say "  ${fn}: MISSING"; fail=1
  fi
done

for tbl in public.account_invites public.product_drafts; do
  checked=$((checked + 1))
  if [ "$(q "select to_regclass('${tbl}') is not null")" = "t" ]; then
    say "  ${tbl}: present"
  else
    say "  ${tbl}: MISSING"; fail=1
  fi
done

checked=$((checked + 1))
if [ "$(q "select has_function_privilege('anon','public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)','execute')")" = "f" ]; then
  say "  anon cannot execute approve_product_draft: OK"
else
  say "  anon CAN execute approve_product_draft: FAIL"; fail=1
fi

# ---------------------------------------------------------------- integrity ---
say ""
say "-- integrity --"
checked=$((checked + 1))
orphans="$(q "select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype='f' and not c.convalidated")"
if [ "${orphans:-x}" = "0" ]; then say "  every public FK is validated: OK"; else say "  ${orphans:-?} unvalidated FK(s) after restore: FAIL"; fail=1; fi

checked=$((checked + 1))
seqs="$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='S'")"
if [ -n "$seqs" ]; then say "  sequences restored: $seqs"; else say "  sequence query failed"; fail=1; fi

result="PASS"; [ "$fail" -ne 0 ] && result="FAIL"
say ""
say "Storage object bytes and project secrets are NOT part of a database dump and are NOT covered by this check."

# ------------------------------------------------------------------- report ---
if [ -n "${REPORT:-}" ]; then
  python3 - "$REPORT" "$result" "$checked" "$observed_version" <<'PY' 2>/dev/null \
    || { say "REPORT could not be written to $REPORT"; fail=1; }
import json, subprocess, sys
path, result, checked, version = sys.argv[1:5]
json.dump({
    "pr": 155,
    "decision": "D-08",
    "result": result,
    "checks_performed": int(checked),
    "restored_server_version": version,
    "generated_at_utc": subprocess.run(['date','-u','+%Y-%m-%dT%H:%M:%SZ'], capture_output=True, text=True).stdout.strip(),
    "scope": "isolated rehearsal only — not production, not a project clone",
    "caveats": ["storage object bytes not included", "project secrets/env not included", "supabase platform schemas come from the platform, not the dump"],
}, open(path, 'w'), indent=2)
open(path, 'a').write('\n')
print(f'  report: {path}')
PY
fi

if [ "$fail" -ne 0 ]; then
  say ""
  say "RESULT: NOT VERIFIED — do not record this as a passing restore."
  exit 1
fi
say ""
say "RESULT: PASS — $checked checks matched the baseline captured at dump time."
say "Record the archive sha256, the restored PostgreSQL version and this result in PR #155."
exit 0
