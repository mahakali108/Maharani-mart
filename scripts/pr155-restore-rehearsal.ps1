<#
.SYNOPSIS
    PR #155 — D-08 restore verification on Windows (isolated PostgreSQL 17), fail-closed.

.DESCRIPTION
    Windows twin of scripts/pr155-restore-rehearsal.sh. Compares a restored
    ISOLATED database against the baseline that scripts/pr155-backup.ps1 captured
    from the source at dump time. Never point it at the hosted project.

    Exit codes: 0 = PASS, 1 = mismatch/missing object (NOT VERIFIED), 2 = could not run.

.EXAMPLE
    $env:DATABASE_URL = 'postgresql://postgres@localhost:5433/maha_bazar_restore'
    $env:BASELINE_FILE = 'C:\Backups\maha-bazar\20261211T021500Z\restore-baseline.env'
    .\scripts\pr155-restore-rehearsal.ps1
#>
[CmdletBinding()]
param(
    [string]$DatabaseUrl = $env:DATABASE_URL,
    [string]$BaselineFile = $env:BASELINE_FILE,
    [string]$Archive = $env:ARCHIVE,
    [string]$Report = $env:REPORT
)

$ErrorActionPreference = 'Stop'
$fail = 0
$checked = 0

function Say([string]$m) { Write-Host $m }
function Die([string]$m) { Write-Error "CANNOT RUN: $m"; exit 2 }

if (-not (Get-Command psql -ErrorAction SilentlyContinue)) { Die 'psql not found — install the PostgreSQL 17 client. No verification was performed.' }
if (-not $DatabaseUrl) { Die 'DATABASE_URL is not set. No verification was performed.' }
if (-not $BaselineFile -or -not (Test-Path -LiteralPath $BaselineFile)) { Die 'BASELINE_FILE is not set or missing. Refusing to verify against guessed numbers.' }
if ($DatabaseUrl -match 'fhrmsrumsraprvutrpeo|supabase\.(co|com)') { Die 'DATABASE_URL looks like the hosted project; the rehearsal must target an isolated local PostgreSQL 17.' }

$baseline = @{}
Get-Content -LiteralPath $BaselineFile | Where-Object { $_ -match '^[A-Z_]+=' } | ForEach-Object {
    $k, $v = $_.Split('=', 2); $baseline[$k] = $v
}

function Q([string]$sql) {
    $out = & psql $DatabaseUrl -tAq --no-password -c $sql 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    return ($out | Out-String).Trim()
}

Say '== PR #155 restore verification (Windows) =='
Say "target  : $DatabaseUrl"
Say "baseline: $BaselineFile"

$version = Q 'show server_version'
if (-not $version) { Die 'cannot query the target database — is it running and reachable?' }
if ($version -like '17.*') { Say "server: PostgreSQL $version (isolated)" } else { Say "server: PostgreSQL $version — NOT 17.x, a restore here proves nothing"; $fail = 1 }

if ($Archive) {
    if (-not (Test-Path -LiteralPath $Archive)) { Say "archive: MISSING ($Archive)"; $fail = 1 }
    else {
        $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $Archive).Hash.ToLower()
        $sidecar = "$Archive.sha256"
        if (Test-Path -LiteralPath $sidecar) {
            $want = ((Get-Content -LiteralPath $sidecar -Raw).Trim() -split '\s+')[0].ToLower()
            if ($got -eq $want) { Say "archive sha256: OK ($got)" } else { Say "archive sha256: MISMATCH expected=$want observed=$got"; $fail = 1 }
            $checked++
        } else { Say "archive sha256: $got (no .sha256 sidecar to compare)" }
    }
}

function Check([string]$label, [string]$sql, [string]$key) {
    $expected = $baseline[$key]
    $observed = Q $sql
    if (-not $observed) { Say "  $label`: QUERY FAILED"; $script:fail = 1; return }
    if (-not $expected -or $expected -eq 'MISSING') { Say "  $label`: observed=$observed — no baseline recorded, NOT VERIFIED"; $script:fail = 1; return }
    $script:checked++
    if ($observed -eq $expected) { Say "  $label`: observed=$observed expected=$expected OK" }
    else { Say "  $label`: observed=$observed expected=$expected MISMATCH"; $script:fail = 1 }
}

Say ''
Say '-- schema and data counts --'
Check 'public tables'         "select count(*) from pg_tables where schemaname='public'" 'PROD_TABLES'
Check 'public policies'       "select count(*) from pg_policies where schemaname='public'" 'POLICIES'
Check 'CA read-only policies' "select count(*) from pg_policies where policyname like '%ca_readonly%'" 'CA_POLICIES'
Check 'tables with RLS'       "select count(*) from pg_tables where schemaname='public' and rowsecurity" 'RLS_TABLES'
Check 'public FK constraints' "select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype='f'" 'FK_CONSTRAINTS'
Check 'auth.users'            'select count(*) from auth.users' 'AUTH_USERS'
Check 'profiles'              'select count(*) from public.profiles' 'PROFILES'
Check 'sellers'               'select count(*) from public.sellers' 'SELLERS'
Check 'orders'                'select count(*) from public.orders' 'ORDERS'
Check 'products'              'select count(*) from public.products' 'PRODUCTS'
Check 'migration ledger max'  'select max(version) from supabase_migrations.schema_migrations' 'LEDGER_MAX'

Say ''
Say '-- objects the migration chain must have produced --'
foreach ($fn in 'public.is_business_admin()', 'public.is_super_admin()', 'public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)') {
    $checked++
    if ((Q "select to_regprocedure('$fn') is not null") -eq 't') { Say "  $($fn): present" } else { Say "  $($fn): MISSING"; $fail = 1 }
}
foreach ($tbl in 'public.account_invites', 'public.product_drafts') {
    $checked++
    if ((Q "select to_regclass('$tbl') is not null") -eq 't') { Say "  $($tbl): present" } else { Say "  $($tbl): MISSING"; $fail = 1 }
}
$checked++
if ((Q "select has_function_privilege('anon','public.approve_product_draft(uuid,text,numeric,numeric,text,numeric,jsonb)','execute')") -eq 'f') { Say '  anon cannot execute approve_product_draft: OK' } else { Say '  anon CAN execute approve_product_draft: FAIL'; $fail = 1 }

Say ''
Say '-- integrity --'
$checked++
$unvalidated = Q "select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype='f' and not c.convalidated"
if ($unvalidated -eq '0') { Say '  every public FK is validated: OK' } else { Say "  $unvalidated unvalidated FK(s) after restore: FAIL"; $fail = 1 }

$result = if ($fail -eq 0) { 'PASS' } else { 'FAIL' }
Say ''
Say 'Storage object bytes and project secrets are NOT covered by this check.'

if ($Report) {
    [ordered]@{
        pr                     = 155
        decision               = 'D-08'
        result                 = $result
        checks_performed       = $checked
        restored_server_version = $version
        generated_at_utc       = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
        scope                  = 'isolated rehearsal only — not production, not a project clone'
        caveats                = @('storage object bytes not included', 'project secrets/env not included', 'supabase platform schemas come from the platform, not the dump')
    } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $Report -Encoding UTF8
    Say "  report: $Report"
}

if ($fail -ne 0) { Say ''; Say 'RESULT: NOT VERIFIED — do not record this as a passing restore.'; exit 1 }
Say ''
Say "RESULT: PASS — $checked checks matched the baseline captured at dump time."
exit 0
