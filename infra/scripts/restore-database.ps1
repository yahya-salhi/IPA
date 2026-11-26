#Requires -Version 5.1
<#
.SYNOPSIS
    IPA restore — restores a backup created by backup-database.ps1.

.DESCRIPTION
    Run from anywhere; reads POSTGRES_USER / POSTGRES_DB from the root .env.
    Stops both api and worker services (no open connections mid-restore),
    restores the dump with pg_restore --clean --if-exists --no-owner,
    re-asserts least-privilege learner view ownership when present (Ticket 07),
    then restarts api and worker.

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

    Write-Host "Arret des services api et worker pour la restauration..."
    docker compose stop api worker
    if ($LASTEXITCODE -ne 0) { throw "docker compose stop api worker a echoue." }

    cmd /c "docker compose exec -T postgres pg_restore --clean --if-exists --no-owner -U $pgUser -d $pgDb < `"$dumpPath`""
    if ($LASTEXITCODE -ne 0) {
        # Restart api and worker even on failure: services must not stay down silently.
        docker compose start api worker
        throw "pg_restore a echoue (code $LASTEXITCODE). Les services api et worker ont ete relances."
    }

    # Re-assert dedicated learner view ownership & least-privilege grants after --no-owner restore.
    $reassertSql = @'
DO $$
DECLARE
  v_login_role record;
BEGIN
  IF to_regclass('public.learner_eligible_source_chunks') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ipa_learner_view_owner') THEN
      CREATE ROLE ipa_learner_view_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ipa_learner_reader') THEN
      CREATE ROLE ipa_learner_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
    END IF;
    FOR v_login_role IN SELECT rolname FROM pg_roles WHERE rolcanlogin = true AND rolname NOT LIKE 'pg_%' LOOP
      EXECUTE format('GRANT CONNECT, TEMP ON DATABASE %I TO %I', current_database(), v_login_role.rolname);
    END LOOP;
    EXECUTE format('REVOKE TEMP, CREATE ON DATABASE %I FROM PUBLIC, ipa_learner_view_owner, ipa_learner_reader', current_database());
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO ipa_learner_reader', current_database());
    REVOKE CREATE ON SCHEMA public FROM PUBLIC, ipa_learner_view_owner, ipa_learner_reader;
    GRANT USAGE ON SCHEMA public TO ipa_learner_view_owner, ipa_learner_reader;
    IF current_user <> 'ipa_learner_reader' THEN
      EXECUTE format('GRANT ipa_learner_reader TO %I', current_user);
    END IF;
    REVOKE ALL ON source_chunks, instructor_amendments, curriculum_versions, amendment_version_compatibilities FROM ipa_learner_view_owner, ipa_learner_reader;
    GRANT SELECT ON source_chunks, instructor_amendments, curriculum_versions, amendment_version_compatibilities TO ipa_learner_view_owner;
    GRANT CREATE ON SCHEMA public TO ipa_learner_view_owner;
    ALTER VIEW learner_eligible_source_chunks OWNER TO ipa_learner_view_owner;
    REVOKE CREATE ON SCHEMA public FROM ipa_learner_view_owner;
    REVOKE ALL ON learner_eligible_source_chunks FROM PUBLIC;
    GRANT SELECT ON learner_eligible_source_chunks TO ipa_learner_reader;
  END IF;
END
$$;
'@
    $reassertSql | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U $pgUser -d $pgDb
    if ($LASTEXITCODE -ne 0) {
        docker compose start api worker
        throw "La reassertion des privileges de learner_eligible_source_chunks a echoue."
    }

    docker compose start api worker
    if ($LASTEXITCODE -ne 0) { throw "docker compose start api worker a echoue - relancez-les manuellement." }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    Pop-Location
}

Write-Host "Restauration terminee depuis : $dumpPath"
Write-Host "Le service api redemarre - patientez quelques secondes avant de recharger la page."
