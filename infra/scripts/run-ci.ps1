#Requires -Version 5.1
<#
.SYNOPSIS
    IPA local offline four-layer deterministic CI runner (ADR-10 Decisions 11 & 12).

.DESCRIPTION
    Verifies all local offline prerequisites upfront BEFORE starting any test layer,
    performs zero package installations (`npm ci` / `uv sync` / `pip install`) and zero
    `docker pull` calls, and runs the exact four authoritative CI targets sequentially
    and fail-fast:
      1. npm run ci:layer1
      2. npm run ci:layer2
      3. npm run ci:layer3
      4. npm run ci:layer4

    Exit codes:
      0 — All 4 mandatory CI layers passed (or -CheckOnly prerequisites satisfied).
      2 — One or more local offline prerequisites are missing (zero tests started).
      1 (or failing command exit code) — A mandatory CI layer failed (later layers skipped).

.PARAMETER CheckOnly
    Run upfront local offline prerequisite checks only and exit without running test layers.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [switch]$CheckOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$PinnedPgImage = "pgvector/pgvector:0.8.0-pg17"
$PinnedRedisImage = "redis:7-alpine"
$RequiredNodeMajor = 22

function Test-LocalOfflinePrerequisites {
    param(
        [Parameter(Mandatory = $true)][string]$RepoRoot
    )

    $missing = New-Object System.Collections.Generic.List[string]

    # 1. Node >= 22 and npm available on PATH
    $nodeCmd = Get-Command "node" -ErrorAction SilentlyContinue
    if ($null -eq $nodeCmd) {
        $missing.Add("Node.js (>= $RequiredNodeMajor) is not on PATH. Install Node.js $RequiredNodeMajor+.")
    } else {
        $rawNodeVersion = (& node -v 2>$null)
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($rawNodeVersion)) {
            $missing.Add("Unable to determine local Node.js version via 'node -v'.")
        } elseif ($rawNodeVersion.Trim() -match '^v([0-9]+)\.') {
            $nodeMajor = [int]$Matches[1]
            if ($nodeMajor -lt $RequiredNodeMajor) {
                $missing.Add("Node.js version $($rawNodeVersion.Trim()) is below required >= v$RequiredNodeMajor.")
            }
        } else {
            $missing.Add("Unrecognized Node.js version string: '$($rawNodeVersion.Trim())'.")
        }
    }

    $npmCmd = Get-Command "npm" -ErrorAction SilentlyContinue
    if ($null -eq $npmCmd) {
        $missing.Add("npm is not on PATH. Install Node.js $RequiredNodeMajor+ with npm >= 10.")
    }

    # 2. Local Node dependencies (node_modules + key workspace binaries)
    $nodeModulesDir = Join-Path $RepoRoot "node_modules"
    $binDir = Join-Path $nodeModulesDir ".bin"
    if (-not (Test-Path -LiteralPath $nodeModulesDir -PathType Container)) {
        $missing.Add("Local node_modules is missing ($nodeModulesDir). One-time online prep: npm ci")
    } else {
        foreach ($binName in @("vitest.cmd", "eslint.cmd", "tsc.cmd")) {
            $binPath = Join-Path $binDir $binName
            if (-not (Test-Path -LiteralPath $binPath -PathType Leaf)) {
                $missing.Add("Missing local Node tool '$binName' at $binPath. One-time online prep: npm ci")
            }
        }
    }

    # 3. Local Python virtual environment (services/ai-engine/.venv)
    $aiEngineDir = Join-Path (Join-Path $RepoRoot "services") "ai-engine"
    $venvDir = Join-Path $aiEngineDir ".venv"
    $venvScriptsDir = Join-Path $venvDir "Scripts"
    if (-not (Test-Path -LiteralPath $venvDir -PathType Container)) {
        $missing.Add("Local Python venv is missing ($venvDir). One-time online prep: cd services/ai-engine; uv sync --frozen")
    } else {
        foreach ($pyTool in @("pytest.exe", "ruff.exe", "mypy.exe")) {
            $toolPath = Join-Path $venvScriptsDir $pyTool
            if (-not (Test-Path -LiteralPath $toolPath -PathType Leaf)) {
                $missing.Add("Missing Python tool '$pyTool' at $toolPath. One-time online prep: cd services/ai-engine; uv sync --frozen")
            }
        }
    }

    # 4. Local Docker runtime availability
    $dockerCmd = Get-Command "docker" -ErrorAction SilentlyContinue
    $dockerReady = $false
    if ($null -eq $dockerCmd) {
        $missing.Add("Docker CLI is not on PATH. Install and start Docker Desktop / Docker Engine.")
    } else {
        $null = (& docker info --format "{{.ServerVersion}}" 2>$null)
        if ($LASTEXITCODE -ne 0) {
            $missing.Add("Local Docker daemon is not reachable ('docker info' failed). Start Docker before running offline CI.")
        } else {
            $dockerReady = $true
        }
    }

    # 5. Required pinned Docker images cached locally (zero silent docker pull)
    if ($dockerReady) {
        foreach ($img in @($PinnedPgImage, $PinnedRedisImage)) {
            $null = (& docker image inspect $img --format "{{.Id}}" 2>$null)
            if ($LASTEXITCODE -ne 0) {
                $missing.Add("Required Docker image '$img' is not cached locally. One-time online prep: docker pull $img")
            }
        }
    }

    return ,$missing
}

$repoRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot "..") "..")).Path

Write-Host "============================================================"
Write-Host "IPA Local Offline CI Runner (4 Mandatory Layers, Fail-Fast)"
Write-Host "============================================================"
Write-Host "Verifying local offline prerequisites (zero downloads, zero image pulls)..."

$missingPrereqs = Test-LocalOfflinePrerequisites -RepoRoot $repoRoot
if ($missingPrereqs.Count -gt 0) {
    Write-Host ""
    Write-Host "[MISSING LOCAL PREREQUISITES] Offline CI aborted before starting Layer 1:" -ForegroundColor Red
    foreach ($item in $missingPrereqs) {
        Write-Host "  - $item" -ForegroundColor Red
    }
    Write-Host ""
    Write-Host "One-time online preparation (run separately when online, never during offline CI):"
    Write-Host "  1. npm ci"
    Write-Host "  2. cd services/ai-engine; uv sync --frozen"
    Write-Host "  3. docker pull $PinnedPgImage"
    Write-Host "  4. docker pull $PinnedRedisImage"
    exit 2
}

Write-Host "[OK] All local offline prerequisites verified:"
Write-Host "  - Node.js >= $RequiredNodeMajor & npm available"
Write-Host "  - Local node_modules & workspace tools present"
Write-Host "  - Local services/ai-engine/.venv (pytest, ruff, mypy) present"
Write-Host "  - Docker daemon reachable & pinned images cached ($PinnedPgImage, $PinnedRedisImage)"

if ($CheckOnly) {
    Write-Host ""
    Write-Host "[CHECK ONLY PASS] Local offline prerequisites are ready."
    exit 0
}

$layers = @(
    @{ Target = "ci:layer1"; Label = "Layer 1 - Pure Unit & Static Checks" },
    @{ Target = "ci:layer2"; Label = "Layer 2 - PostgreSQL 17 Integration, Triggers, Privileges & Pillars" },
    @{ Target = "ci:layer3"; Label = "Layer 3 - API/Worker E2E, Real Redis/BullMQ & Security/Redaction" },
    @{ Target = "ci:layer4"; Label = "Layer 4 - React UI Tests & TypeScript/Vite Builds" }
)

$completed = New-Object System.Collections.Generic.List[string]

Push-Location $repoRoot
try {
    foreach ($layer in $layers) {
        Write-Host ""
        Write-Host ">>> Starting $($layer.Label) (npm run $($layer.Target))"
        & npm run $layer.Target
        $exitCode = $LASTEXITCODE
        if ($exitCode -ne 0) {
            Write-Host ""
            Write-Host "============================================================" -ForegroundColor Red
            Write-Host "[CI FAILED] $($layer.Label) failed with exit code $exitCode." -ForegroundColor Red
            Write-Host "Fail-fast enforced: remaining downstream layers were NOT executed." -ForegroundColor Red
            if ($completed.Count -gt 0) {
                Write-Host "Layers passed before failure: $($completed -join ', ')"
            }
            Write-Host "============================================================" -ForegroundColor Red
            exit $exitCode
        }
        $completed.Add($layer.Target)
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Green
    Write-Host "[FULL CI PASS] All 4 mandatory offline CI layers succeeded:" -ForegroundColor Green
    foreach ($done in $completed) {
        Write-Host "  - $done : PASS" -ForegroundColor Green
    }
    Write-Host "============================================================" -ForegroundColor Green
    exit 0
}
finally {
    Pop-Location
}
