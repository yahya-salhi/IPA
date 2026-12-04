#Requires -Version 5.1
<#
.SYNOPSIS
    IPA restore — Restore Option A controlled non-atomic cutover with explicit recovery
    (ADR-10 Decision 10 Part 1 + C2 Conflict 3).

.DESCRIPTION
    Run from anywhere; reads POSTGRES_USER / POSTGRES_DB / POSTGRES_PASSWORD from root .env.
    1. Stops api and worker services.
    2. Creates a clean empty replacement database `<live_db>_restore_<ts>_<hex8>` owned by
       POSTGRES_USER, ensures `vector` extension in `public`, and runs
       `pg_restore --no-owner --no-privileges --no-comments --exit-on-error`.
    3. Runs the dedicated one-shot `migrate` service targeting the replacement DB via
       `-e MIGRATION_TARGET_DB=<restore_db>` (migrations + Phase 1/2A/2B reconciliation +
       role provisioning + full security-posture verification). Zero duplicated grant SQL here.
    4. Executes the `ALLOW_CONNECTIONS` state machine & two-step rename cutover on maintenance
       DB `postgres` with explicit compensating rollback if Rename #2 fails, keeping the
       pre-restore DB (`<live_db>_pre_restore_<id>`) offline (`datallowconn = false`) for manual
       recovery.
    5. Restarts api and worker ONLY after cutover succeeds — never silently restarts on failure.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string]$DumpFile
)

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot "..") "..")).Path
$envFile = Join-Path $repoRoot ".env"
if (-not (Test-Path $envFile)) {
    throw ".env introuvable a la racine du depot ($envFile). Copiez .env.example puis remplissez-le."
}

$vars = @{}
foreach ($line in (Get-Content $envFile)) {
    $trimmed = $line.Trim()
    if ($trimmed.Length -eq 0 -or $trimmed.StartsWith("#")) { continue }
    $separator = $trimmed.IndexOf("=")
    if ($separator -lt 1) { continue }
    $key = $trimmed.Substring(0, $separator).Trim()
    $value = $trimmed.Substring($separator + 1).Trim()
    if ($value.Length -ge 2 -and $value.StartsWith('"') -and $value.EndsWith('"')) {
        $value = $value.Substring(1, $value.Length - 2)
    }
    $vars[$key] = $value
}

$pgUser = $vars["POSTGRES_USER"]
$pgDb = $vars["POSTGRES_DB"]
if (-not $pgUser -or -not $pgDb) {
    throw "POSTGRES_USER et POSTGRES_DB doivent etre definis dans .env."
}
if ($pgDb -notmatch '^[a-zA-Z_][a-zA-Z0-9_]{0,30}$' -or $pgUser -notmatch '^[a-zA-Z_][a-zA-Z0-9_]{0,62}$') {
    throw "POSTGRES_USER ou POSTGRES_DB contient des caracteres non autorises."
}

$dumpPath = (Resolve-Path $DumpFile).Path
if ((Get-Item $dumpPath).Length -eq 0) {
    throw "Le fichier de sauvegarde est vide : $dumpPath"
}

$ts = (Get-Date).ToUniversalTime().ToString("yyyyMMddHHmmss")
$hex8 = ([guid]::NewGuid().ToString("N")).Substring(0, 8)
$restoreDb = "${pgDb}_restore_${ts}_${hex8}"
$preRestoreDb = "${pgDb}_pre_restore_${ts}_${hex8}"

function Invoke-Psql([string]$Database, [string]$SqlText) {
    $SqlText | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U $pgUser -d $Database
    if ($LASTEXITCODE -ne 0) {
        throw "psql a echoue sur la base '$Database' (code $LASTEXITCODE)."
    }
}

Push-Location $repoRoot
try {
    if ($vars["POSTGRES_PASSWORD"]) { $env:PGPASSWORD = $vars["POSTGRES_PASSWORD"] }

    Write-Host "1/6 Arret des services api et worker..."
    docker compose stop api worker
    if ($LASTEXITCODE -ne 0) { throw "docker compose stop api worker a echoue." }

    Write-Host "2/6 Creation de la base de remplacement vide '$restoreDb'..."
    $createDbSql = @"
CREATE DATABASE "$restoreDb" OWNER "$pgUser" TEMPLATE template0;
"@
    Invoke-Psql -Database "postgres" -SqlText $createDbSql
    Invoke-Psql -Database $restoreDb -SqlText "CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;"

    Write-Host "3/6 Restauration de l'archive dans '$restoreDb' (--no-owner --no-privileges --no-comments --exit-on-error)..."
    cmd /c "docker compose exec -T postgres pg_restore --no-owner --no-privileges --no-comments --exit-on-error -U $pgUser -d $restoreDb < `"$dumpPath`""
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore dans '$restoreDb' a echoue (code $LASTEXITCODE). La base '$pgDb' est intacte; api et worker restent arretes."
    }

    Write-Host "4/6 Execution du service migrate (migrations + reconciliation Phase 1/2A/2B + verification) sur '$restoreDb'..."
    docker compose run --rm -e "MIGRATION_TARGET_DB=$restoreDb" migrate
    if ($LASTEXITCODE -ne 0) {
        throw "La reconciliation migrate sur '$restoreDb' a echoue (code $LASTEXITCODE). La base '$pgDb' est intacte; api et worker restent arretes."
    }

    Write-Host "5/6 Bascule controlee ALLOW_CONNECTIONS + renommage en deux etapes..."
    $freezeSql = @"
ALTER DATABASE "$pgDb" ALLOW_CONNECTIONS false;
ALTER DATABASE "$restoreDb" ALLOW_CONNECTIONS false;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('$pgDb', '$restoreDb') AND pid <> pg_backend_pid();
DO `$`$
DECLARE
  v_live_conn boolean;
  v_restore_conn boolean;
  v_sessions integer;
BEGIN
  SELECT datallowconn INTO v_live_conn FROM pg_database WHERE datname = '$pgDb';
  SELECT datallowconn INTO v_restore_conn FROM pg_database WHERE datname = '$restoreDb';
  SELECT count(*) INTO v_sessions FROM pg_stat_activity WHERE datname IN ('$pgDb', '$restoreDb') AND pid <> pg_backend_pid();
  IF v_live_conn IS DISTINCT FROM false OR v_restore_conn IS DISTINCT FROM false OR v_sessions <> 0 THEN
    RAISE EXCEPTION 'PRE_CUTOVER_CHECK_FAILED: live_conn=%, restore_conn=%, sessions=%', v_live_conn, v_restore_conn, v_sessions;
  END IF;
END
`$`$;
"@
    Invoke-Psql -Database "postgres" -SqlText $freezeSql

    # Rename #1: live -> pre_restore
    Invoke-Psql -Database "postgres" -SqlText "ALTER DATABASE `"$pgDb`" RENAME TO `"$preRestoreDb`";"

    # Rename #2: restore -> live (with explicit compensating rollback if Rename #2 fails)
    try {
        Invoke-Psql -Database "postgres" -SqlText "ALTER DATABASE `"$restoreDb`" RENAME TO `"$pgDb`";"
    }
    catch {
        Write-Warning "Rename #2 a echoue - execution du rollback compensatoire vers '$pgDb'..."
        Invoke-Psql -Database "postgres" -SqlText "ALTER DATABASE `"$preRestoreDb`" RENAME TO `"$pgDb`";"
        Invoke-Psql -Database "postgres" -SqlText "ALTER DATABASE `"$pgDb`" ALLOW_CONNECTIONS true;"
        throw "Bascule annulee apres echec de Rename #2; '$pgDb' a ete retablie. api et worker restent arretes pour inspection."
    }

    # Re-enable connections on the new live database ONLY; keep preRestoreDb offline for recovery
    Invoke-Psql -Database "postgres" -SqlText "ALTER DATABASE `"$pgDb`" ALLOW_CONNECTIONS true;"

    Write-Host "6/6 Redemarrage des services api et worker..."
    docker compose start api worker
    if ($LASTEXITCODE -ne 0) {
        throw "docker compose start api worker a echoue apres bascule. Base precedente conservee hors-ligne sous '$preRestoreDb'."
    }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}

Write-Host "Restauration Option A terminee depuis : $dumpPath"
Write-Host "Base precedente conservee hors-ligne (ALLOW_CONNECTIONS=false) : $preRestoreDb"
