#!/usr/bin/env bash
# =============================================================================
# PR #155 — D-08 RESTORE VERIFICATION (isolated PostgreSQL 17)
# =============================================================================
# Verifies a dump that the OWNER produced and restored per
# docs/PR155_D08_D09_BACKUP_RESTORE_AND_WINDOW.md §2.
#
# It refuses to print a reassuring result it did not earn:
#   * missing psql / no DATABASE_URL  -> exit 2, "cannot verify"
#   * a count that differs from the baseline -> exit 1, with the diff
#   * otherwise exit 0 with the observed counts
#
# USAGE
#   DATABASE_URL='postgres://postgres@localhost:5433/maha_bazar_restore' \
#   BASELINE_FILE=restore-baseline.env \
#   ./scripts/pr155-restore-rehearsal.sh
#
# BASELINE_FILE is a KEY=VALUE file the owner fills from the production readings
# taken at dump time (PROD_TABLES, POLICIES, CA_POLICIES, PROFILES, ORDERS,
# PRODUCTS, LEDGER_MAX). Any key left empty is reported as NOT CHECKED rather
# than assumed correct.
# =============================================================================
set -uo pipefail

fail=0
say() { printf '%s\n' "$*"; }
die() { printf 'FAIL: %s\n' "$*" >&2; exit 2; }

command -v psql >/dev/null 2>&1 || die "psql not found — install the PostgreSQL 17 client. No verification was performed."
[ -n "${DATABASE_URL:-}" ] || die "DATABASE_URL is not set. No verification was performed."
[ -f "${BASELINE_FILE:-}" ] || die "BASELINE_FILE is not set or missing. Refusing to verify against guessed numbers."

# shellcheck disable=SC1090
set -a; . "$BASELINE_FILE"; set +a

q() { psql "$DATABASE_URL" -tAq -c "$1" 2>/dev/null; }

say "== PR #155 restore verification =="
say "target: ${DATABASE_URL%%\?*}"

check() { # check <label> <sql> <baseline-key>
  local label="$1" sql="$2" key="$3" expected observed
  expected="${!key:-}"
  observed="$(q "$sql")"
  if [ -z "$observed" ]; then
    say "  $label: NOT CHECKED (query failed or returned nothing)"
    fail=1
    return
  fi
  if [ -z "$expected" ]; then
    say "  $label: observed=$observed (no baseline recorded — NOT VERIFIED)"
    return
  fi
  if [ "$observed" = "$expected" ]; then
    say "  $label: observed=$observed expected=$expected OK"
  else
    say "  $label: observed=$observed expected=$expected MISMATCH"
    fail=1
  fi
}

check "public tables (count)" "select count(*) from pg_tables where schemaname='public'" PROD_TABLES
check "public policies"      "select count(*) from pg_policies where schemaname='public'" POLICIES
check "CA read-only policies" "select count(*) from pg_policies where policyname like '%ca_readonly%'" CA_POLICIES
check "profiles"             "select count(*) from public.profiles" PROFILES
check "sellers"              "select count(*) from public.sellers" SELLERS
check "orders"               "select count(*) from public.orders" ORDERS
check "products"             "select count(*) from public.products" PRODUCTS
check "ledger max version"   "select max(version) from supabase_migrations.schema_migrations" LEDGER_MAX

say "-- objects the migration chain must have produced --"
for fn in "public.is_business_admin()" "public.is_super_admin()" \
          "public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)"; do
  if [ "$(q "select to_regprocedure('${fn}') is not null")" = "t" ]; then
    say "  ${fn}: present"
  else
    say "  ${fn}: MISSING"
    fail=1
  fi
done

if [ "$(q "select has_function_privilege('anon','public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)','execute')")" = "f" ]; then
  say "  anon cannot execute approve_product_draft: OK"
else
  say "  anon CAN execute approve_product_draft: FAIL"
  fail=1
fi

say ""
say "Storage object bytes and project secrets are NOT part of this database and are NOT covered by this check."
if [ "$fail" -ne 0 ]; then
  say "RESULT: NOT VERIFIED (see the lines above)"
  exit 1
fi
say "RESULT: all recorded baselines matched"
