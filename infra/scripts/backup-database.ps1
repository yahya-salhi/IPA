#Requires -Version 5.1
<#
.SYNOPSIS
    IPA backup — creates a pg_dump custom-format archive of the compose database.

.DESCRIPTION
    Run from anywhere; resolves the repository root from the script location and
    reads POSTGRES_USER / POSTGRES_DB / POSTGRES_PASSWORD from the root .env.
    Output: storage/backups/ipa_YYYYMMDD_HHMMSS.dump (binary, -Fc).

    The dump is produced through `cmd /c ... > file`: PowerShell pipelines
    re-encode streams as text, which corrupts the binary archive — cmd
    redirection copies raw bytes.
#>
[CmdletBinding()]
param(
    # Optional explicit output path; defaults to storage/backups/ipa_<timestamp>.dump
    [string]$OutFile
)

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot "..") "..")).Path
$envFile = Join-Path $repoRoot ".env"
if (-not (Test-Path $envFile)) {
    throw ".env introuvable a la racine du depot ($envFile). Copiez .env.example puis remplissez-le."
}

# Minimal .env reader: KEY=VALUE lines, '#' comments, optional double quotes.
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

if (-not $OutFile) {
    $stamp = Get-Date -Format "yyyyMMdd_HHmmss"
    $OutFile = Join-Path $repoRoot "storage\backups\ipa_$stamp.dump"
}
$backupDir = Split-Path -Parent $OutFile
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

Push-Location $repoRoot
try {
    # Local socket auth inside the postgres image is trust, so PGPASSWORD is
    # belt-and-braces; kept in case the deployment tightens pg_hba.conf.
    if ($vars["POSTGRES_PASSWORD"]) { $env:PGPASSWORD = $vars["POSTGRES_PASSWORD"] }
    cmd /c "docker compose exec -T postgres pg_dump -U $pgUser -Fc $pgDb > `"$OutFile`""
    if ($LASTEXITCODE -ne 0) {
        throw "pg_dump a echoue (code $LASTEXITCODE). La sauvegarde est incomplete - ne l'utilisez pas."
    }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}

$size = (Get-Item $OutFile).Length
if ($size -eq 0) {
    throw "Le fichier de sauvegarde est vide - verifiez que le service postgres tourne."
}
Write-Host "Sauvegarde creee : $OutFile ($([math]::Round($size / 1MB, 2)) Mo)"
