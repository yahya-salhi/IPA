#Requires -Version 5.1
<#
.SYNOPSIS
    IPA restore — restores a backup created by backup-database.ps1.

.DESCRIPTION
    Run from anywhere; reads POSTGRES_USER / POSTGRES_DB from the root .env.
    Stops the api service (no open connections mid-restore), restores the dump
    with pg_restore --clean --if-exists, then restarts api.

    The dump is read through `cmd /c ... < file`: PowerShell redirection would
    re-encode the binary archive as text and corrupt it.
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

$dumpPath = (Resolve-Path $DumpFile).Path
if ((Get-Item $dumpPath).Length -eq 0) {
    throw "Le fichier de sauvegarde est vide : $dumpPath"
}

Push-Location $repoRoot
try {
    if ($vars["POSTGRES_PASSWORD"]) { $env:PGPASSWORD = $vars["POSTGRES_PASSWORD"] }

    Write-Host "Arret du service api pour la restauration..."
    docker compose stop api
    if ($LASTEXITCODE -ne 0) { throw "docker compose stop api a echoue." }

    cmd /c "docker compose exec -T postgres pg_restore --clean --if-exists --no-owner -U $pgUser -d $pgDb < `"$dumpPath`""
    if ($LASTEXITCODE -ne 0) {
        # Restart api even on failure: the service must not stay down silently.
        docker compose start api
        throw "pg_restore a echoue (code $LASTEXITCODE). Le service api a ete relance."
    }

    docker compose start api
    if ($LASTEXITCODE -ne 0) { throw "docker compose start api a echoue - relancez-le manuellement." }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}

Write-Host "Restauration terminee depuis : $dumpPath"
Write-Host "Le service api redemarre - patientez quelques secondes avant de recharger la page."
