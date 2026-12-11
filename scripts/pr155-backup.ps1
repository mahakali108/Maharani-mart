<#
.SYNOPSIS
    PR #155 — D-08 backup for Windows (PowerShell 5.1 / 7+), fail-closed.

.DESCRIPTION
    Windows twin of scripts/pr155-backup.sh. Produces the only recovery artefact
    a Supabase Free project can have: a timestamped, checksummed dump written
    OUTSIDE the repository, with a manifest the owner can quote in the PR.

    Exit codes:  0 = backup created and self-verified
                 1 = verification failed
                 2 = could not run (tools, credentials, unsafe path)

.EXAMPLE
    $env:PROD_DB_URL = 'postgresql://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres'
    .\scripts\pr155-backup.ps1

.EXAMPLE
    .\scripts\pr155-backup.ps1 -VerifyOnly 'C:\Backups\maha-bazar\20261211T021500Z'

.NOTES
    The connection string is read from the environment only, never echoed and
    never written to disk. The archive contains personal data and SCRAM
    verifiers: encrypt it before moving it off the machine.
#>
[CmdletBinding()]
param(
    [string]$VerifyOnly,
    [string]$OutDir
)

$ErrorActionPreference = 'Stop'
$requiredMajor = 17
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$fail = 0

function Say([string]$m) { Write-Host $m }
function Die([string]$m) { Write-Error "CANNOT RUN: $m"; exit 2 }
function Redact([string]$url) {
    $rest = $url -replace '^[a-z]+://', ''
    $rest = ($rest -split '\?')[0]
    if ($rest -match '@(.+)$') { return $Matches[1] }
    return $rest
}

function Get-Sha256([string]$path) {
    return (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLower()
}

# ---------------------------------------------------------------- verify-only
if ($VerifyOnly) {
    if (-not (Test-Path -LiteralPath $VerifyOnly)) { Die "no such directory: $VerifyOnly" }
    $manifestPath = Join-Path $VerifyOnly 'manifest.json'
    if (-not (Test-Path -LiteralPath $manifestPath)) { Die "manifest.json missing — not a backup this script produced" }

    Say '== PR #155 backup integrity check (offline) =='
    $manifest = Get-Content -Raw -LiteralPath $manifestPath | ConvertFrom-Json
    $archive = Join-Path $VerifyOnly $manifest.archive
    if (-not (Test-Path -LiteralPath $archive)) { Die "archive named in the manifest is missing: $($manifest.archive)" }

    $observed = Get-Sha256 $archive
    if ($observed -eq $manifest.sha256) { Say "  sha256: OK ($observed)" } else { Say "  sha256: MISMATCH expected=$($manifest.sha256) observed=$observed"; $fail = 1 }
    $size = (Get-Item -LiteralPath $archive).Length
    if ($size -eq [int64]$manifest.bytes) { Say "  size:   OK ($size bytes)" } else { Say "  size:   MISMATCH expected=$($manifest.bytes) observed=$size"; $fail = 1 }
    if (Test-Path -LiteralPath (Join-Path $VerifyOnly 'restore-baseline.env')) { Say '  baseline: present' } else { Say '  baseline: MISSING'; $fail = 1 }

    if ($fail -ne 0) { Say 'RESULT: FAIL — archive damaged or incomplete'; exit 1 }
    Say 'RESULT: PASS — archive matches its manifest'
    exit 0
}

# ----------------------------------------------------------------------- tools
foreach ($tool in 'pg_dump', 'pg_restore', 'psql') {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        Die "$tool not found on PATH. Install the PostgreSQL 17 client (EDB installer, or 'winget install PostgreSQL.PostgreSQL.17'). No backup was taken."
    }
}
$dumpMajor = (& pg_dump --version) -replace '[^0-9]*([0-9]+).*', '$1'
if ([int]$dumpMajor -ne $requiredMajor) {
    Die "pg_dump major version is $dumpMajor, expected $requiredMajor. Refusing to certify a mismatched rehearsal."
}

if (-not $env:PROD_DB_URL) { Die 'PROD_DB_URL is not set. $env:PROD_DB_URL = ''postgresql://...'' in this shell. No backup was taken.' }
if ($env:PROD_DB_URL -notmatch '^postgres(ql)?://') { Die 'PROD_DB_URL does not look like a PostgreSQL URL.' }

$base = if ($OutDir) { $OutDir } else { Join-Path $env:USERPROFILE 'maha-bazar-backups' }
$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$target = Join-Path $base $stamp
$fullTarget = [System.IO.Path]::GetFullPath($target)
if ($fullTarget.StartsWith($repoRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
    Die "refusing to write the backup inside the repository ($repoRoot). Pass -OutDir with a path outside it."
}

New-Item -ItemType Directory -Force -Path $fullTarget | Out-Null

Say '== PR #155 D-08 backup (Windows) =='
Say "target : $(Redact $env:PROD_DB_URL)"
Say "output : $fullTarget"
Say "started: $((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))"

# --------------------------------------------------------------------- server
$serverVersion = $null
try { $serverVersion = (& psql $env:PROD_DB_URL -tAq -c 'show server_version' 2>$null) } catch { $serverVersion = $null }
if (-not $serverVersion) { Die 'could not connect (credentials, network or IP allow-list). No backup was taken.' }
$serverVersion = $serverVersion.Trim()
if ($serverVersion -notlike '17.*') { Die "server reports PostgreSQL $serverVersion, expected 17.x." }
Say "server : PostgreSQL $serverVersion"

# ---------------------------------------------------------------------- dumps
$archiveName = "maha-bazar-$serverVersion-$((Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')).dump"
$archivePath = Join-Path $fullTarget $archiveName
Say ''
Say '-- dumping schema + data (custom format, compressed) --'
& pg_dump --dbname=$env:PROD_DB_URL --format=custom --compress=9 --no-password --file=$archivePath 2> (Join-Path $fullTarget 'pg_dump.log')
if ($LASTEXITCODE -ne 0) { Say "pg_dump FAILED — see pg_dump.log"; exit 1 }

Say '-- dumping roles (role-only; contains SCRAM verifiers — secret) --'
& pg_dumpall --roles-only --dbname=$env:PROD_DB_URL --no-password 1> (Join-Path $fullTarget 'roles.sql') 2> (Join-Path $fullTarget 'pg_dumpall.log')
if ($LASTEXITCODE -ne 0) { Say 'pg_dumpall --roles-only FAILED — see pg_dumpall.log'; exit 1 }

# ---------------------------------------------------------------- verification
Say ''
Say '-- verifying the archive --'
$toc = (& pg_restore --list $archivePath 2>$null | Select-String -Pattern '^\d').Count
if ($toc -gt 100) { Say "  pg_restore --list: $toc entries (readable)" } else { Say "  pg_restore --list: only $toc entries — not a usable dump"; $fail = 1 }

$sha = Get-Sha256 $archivePath
if ((Get-Sha256 $archivePath) -ne $sha) { Say '  sha256 changed between reads — storage fault'; $fail = 1 } else { Say "  sha256: stable ($sha)" }
$bytes = (Get-Item -LiteralPath $archivePath).Length
Say "  bytes : $bytes"
if ($bytes -lt 1048576) { Say '  archive under 1 MiB — implausible; treat as failed'; $fail = 1 }

# -------------------------------------------------------------------- baseline
Say ''
Say '-- capturing baseline counts --'
function Get-Count([string]$sql) {
    $v = & psql $env:PROD_DB_URL -tAq --no-password -c $sql 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $v) { return 'MISSING' }
    return $v.Trim()
}
$baseline = @(
    '# PR #155 D-08 restore baseline — captured from the SOURCE database at dump time.'
    "# Written $((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')) by scripts/pr155-backup.ps1. Counts only, no personal data."
    "SERVER_VERSION=$serverVersion"
    "PROD_TABLES=$(Get-Count "select count(*) from pg_tables where schemaname='public'")"
    "POLICIES=$(Get-Count "select count(*) from pg_policies where schemaname='public'")"
    "CA_POLICIES=$(Get-Count "select count(*) from pg_policies where policyname like '%ca_readonly%'")"
    "RLS_TABLES=$(Get-Count "select count(*) from pg_tables where schemaname='public' and rowsecurity")"
    "FK_CONSTRAINTS=$(Get-Count "select count(*) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' and c.contype='f'")"
    "AUTH_USERS=$(Get-Count 'select count(*) from auth.users')"
    "PROFILES=$(Get-Count 'select count(*) from public.profiles')"
    "SELLERS=$(Get-Count 'select count(*) from public.sellers')"
    "ORDERS=$(Get-Count 'select count(*) from public.orders')"
    "PRODUCTS=$(Get-Count 'select count(*) from public.products')"
    "LEDGER_MAX=$(Get-Count 'select max(version) from supabase_migrations.schema_migrations')"
)
$baselinePath = Join-Path $fullTarget 'restore-baseline.env'
$baseline | Set-Content -LiteralPath $baselinePath -Encoding ASCII
if (Select-String -LiteralPath $baselinePath -Pattern '=MISSING' -Quiet) { Say '  baseline: INCOMPLETE — a source query failed'; $fail = 1 } else { Say '  baseline: captured' }

# -------------------------------------------------------------------- manifest
$manifest = [ordered]@{
    project                    = 'Maharani-mart'
    project_ref                = 'fhrmsrumsraprvutrpeo'
    created_at_utc             = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    server_version             = $serverVersion
    archive                    = $archiveName
    sha256                     = $sha
    bytes                      = [int64]$bytes
    toc_entries                = [int]$toc
    roles_file                 = 'roles.sql'
    roles_file_contains_secrets = $true
    tools                      = @{ pg_dump = (& pg_dump --version); pg_restore = (& pg_restore --version); psql = (& psql --version) }
    produced_by                = 'scripts/pr155-backup.ps1'
    verified                   = $false
    notes                      = 'Archive holds production personal data and SCRAM verifiers. Encrypt before moving it off this machine.'
}
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $fullTarget 'manifest.json') -Encoding UTF8

if ($fail -ne 0) { Say ''; Say 'RESULT: FAIL — the backup did not pass its own checks.'; exit 1 }

Say ''
Say "  archive : $archivePath"
Say "  sha256  : $sha"
Say "  bytes   : $bytes"
Say "  manifest: $(Join-Path $fullTarget 'manifest.json')"
Say ''
Say 'RESULT: PASS — backup created and self-verified.'
Say 'Not recovery readiness yet: a backup counts only after an isolated PostgreSQL 17'
Say 'restore passes scripts/pr155-restore-rehearsal.ps1.'
exit 0
