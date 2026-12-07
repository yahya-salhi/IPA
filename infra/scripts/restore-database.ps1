#Requires -Version 5.1
<#
.SYNOPSIS
    IPA restore — Restore Option A controlled non-atomic cutover with explicit recovery
    (ADR-10 Decision 10 Part 1 + C2 Conflict 3).

.DESCRIPTION
    Run from anywhere; reads POSTGRES_USER / POSTGRES_DB / POSTGRES_PASSWORD from root .env.
    1. Stops api and worker services.
    2. Inspects `<live_db>` catalog (OID, encoding, locale provider, collate, ctype, datlocale,
       daticurules) and creates a clean empty replacement DB `<live_db>_restore_<ts>_<hex8>`
       matching `<live_db>` encoding/locale using TEMPLATE template0, installs `vector` in
       `public`, and reasserts trusted-bootstrap role memberships for the migration owner.
    3. Runs `pg_restore --no-owner --no-privileges --no-comments --exit-on-error` into the
       replacement DB as the migration owner (never trusting backup ownership or ACLs).
    4. Runs the dedicated one-shot `migrate` service targeting the replacement DB via
       `-e MIGRATION_TARGET_DB=<restore_db>` (supporting both Arrangement B default and
       Arrangement A `--skip-role-provisioning`), performing migrations, Phase 1/2A/2B
       reconciliation, optional role provisioning, and full 33x6 security-posture verification.
    5. Executes the `ALLOW_CONNECTIONS` state machine & two-step rename cutover on maintenance
       DB `postgres` with explicit OID identity verification (`v_live_oid`, `v_restore_oid`)
       before and after every rename, explicit Rename #2 compensating rollback, and explicit
       post-cutover reverse rollback if runtime restart fails. Never auto-drops pre-restore DB.
    6. Restarts api and worker ONLY after cutover & post-cutover OID/`datallowconn` checks pass.

    May also be dot-sourced (`. ./infra/scripts/restore-database.ps1`) to load and test the
    Restore Option A state-machine functions directly against isolated PostgreSQL 17 instances.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$DumpFile,

    [Parameter(Mandatory = $false)]
    [string]$MigrationOwner,

    [Parameter(Mandatory = $false)]
    [switch]$SkipRoleProvisioning
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Test-SafePgIdentifier {
    param(
        [Parameter(Mandatory = $true)][string]$Value,
        [Parameter(Mandatory = $true)][string]$Label,
        [int]$MaxLength = 63
    )
    if ([string]::IsNullOrWhiteSpace($Value)) {
        throw "PostgreSQL identifier '$Label' cannot be empty."
    }
    if ($Value.Length -gt $MaxLength) {
        throw "PostgreSQL identifier '$Label' exceeds maximum length $MaxLength characters (got $($Value.Length))."
    }
    if ($Value -notmatch '^[a-zA-Z_][a-zA-Z0-9_]*$') {
        throw "PostgreSQL identifier '$Label' contains disallowed characters."
    }
}

function ConvertTo-PgSqlLiteral {
    param([AllowNull()][string]$Value)
    if ($null -eq $Value) {
        return "NULL"
    }
    return "'" + $Value.Replace("'", "''") + "'"
}

function Read-DotEnvFile {
    param([Parameter(Mandatory = $true)][string]$EnvPath)
    if (-not (Test-Path -LiteralPath $EnvPath)) {
        throw ".env introuvable a la racine du depot ($EnvPath). Copiez .env.example puis remplissez-le."
    }
    $vars = @{}
    foreach ($line in (Get-Content -LiteralPath $EnvPath)) {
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
    return $vars
}

function Get-DatabaseCatalogSpec {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlQuery,
        [Parameter(Mandatory = $true)][string]$DbName
    )
    Test-SafePgIdentifier -Value $DbName -Label "DbName"
    $litDb = ConvertTo-PgSqlLiteral $DbName
    $sql = @"
SELECT
  d.oid::text,
  d.datname::text,
  pg_catalog.pg_encoding_to_char(d.encoding)::text,
  d.datlocprovider::text,
  COALESCE(d.datcollate, ''),
  COALESCE(d.datctype, ''),
  COALESCE(d.datlocale, ''),
  COALESCE(d.daticurules, ''),
  CASE WHEN d.datallowconn THEN 'true' ELSE 'false' END,
  r.rolname::text,
  (
    SELECT count(*)::text
    FROM pg_catalog.pg_stat_activity sa
    WHERE sa.datname = d.datname
      AND sa.pid <> pg_catalog.pg_backend_pid()
  )
FROM pg_catalog.pg_database d
INNER JOIN pg_catalog.pg_roles r ON r.oid = d.datdba
WHERE d.datname = $litDb;
"@
    $raw = (& $PsqlQuery "postgres" $sql)
    $lines = @($raw | ForEach-Object { "$_".Trim() } | Where-Object { $_.Length -gt 0 })
    if ($lines.Count -eq 0) {
        return $null
    }
    $parts = $lines[0].Split("|")
    if ($parts.Count -lt 11) {
        throw "Unexpected pg_database catalog output while inspecting '$DbName' (columns=$($parts.Count))."
    }
    return [pscustomobject]@{
        Oid           = $parts[0]
        Name          = $parts[1]
        Encoding      = $parts[2]
        LocProvider   = $parts[3]
        Collate       = $parts[4]
        Ctype         = $parts[5]
        Locale        = $parts[6]
        IcuRules      = $parts[7]
        AllowConn     = ($parts[8] -eq "true")
        Owner         = $parts[9]
        ActiveSession = [int]$parts[10]
    }
}

function New-ReplacementDatabaseSql {
    param(
        [Parameter(Mandatory = $true)][string]$RestoreDb,
        [Parameter(Mandatory = $true)][string]$Owner,
        [Parameter(Mandatory = $true)][pscustomobject]$LiveSpec
    )
    Test-SafePgIdentifier -Value $RestoreDb -Label "RestoreDb"
    Test-SafePgIdentifier -Value $Owner -Label "Owner"

    if ([string]::IsNullOrWhiteSpace($LiveSpec.Encoding)) {
        throw "Incompatible source database metadata: empty encoding for '$($LiveSpec.Name)'."
    }

    $clauses = New-Object System.Collections.Generic.List[string]
    $clauses.Add("OWNER `"$Owner`"")
    $clauses.Add("TEMPLATE template0")
    $clauses.Add("ENCODING $(ConvertTo-PgSqlLiteral $LiveSpec.Encoding)")

    switch ($LiveSpec.LocProvider) {
        "c" {
            $clauses.Add("LOCALE_PROVIDER libc")
            if (-not [string]::IsNullOrEmpty($LiveSpec.Collate)) {
                $clauses.Add("LC_COLLATE $(ConvertTo-PgSqlLiteral $LiveSpec.Collate)")
            }
            if (-not [string]::IsNullOrEmpty($LiveSpec.Ctype)) {
                $clauses.Add("LC_CTYPE $(ConvertTo-PgSqlLiteral $LiveSpec.Ctype)")
            }
        }
        "i" {
            $clauses.Add("LOCALE_PROVIDER icu")
            if ([string]::IsNullOrWhiteSpace($LiveSpec.Locale)) {
                throw "Incompatible ICU locale metadata on '$($LiveSpec.Name)': datlocale is empty for datlocprovider='i'."
            }
            $clauses.Add("ICU_LOCALE $(ConvertTo-PgSqlLiteral $LiveSpec.Locale)")
            if (-not [string]::IsNullOrEmpty($LiveSpec.IcuRules)) {
                $clauses.Add("ICU_RULES $(ConvertTo-PgSqlLiteral $LiveSpec.IcuRules)")
            }
            if (-not [string]::IsNullOrEmpty($LiveSpec.Collate)) {
                $clauses.Add("LC_COLLATE $(ConvertTo-PgSqlLiteral $LiveSpec.Collate)")
            }
            if (-not [string]::IsNullOrEmpty($LiveSpec.Ctype)) {
                $clauses.Add("LC_CTYPE $(ConvertTo-PgSqlLiteral $LiveSpec.Ctype)")
            }
        }
        "b" {
            $clauses.Add("LOCALE_PROVIDER builtin")
            if ([string]::IsNullOrWhiteSpace($LiveSpec.Locale)) {
                throw "Incompatible builtin locale metadata on '$($LiveSpec.Name)': datlocale is empty for datlocprovider='b'."
            }
            $clauses.Add("BUILTIN_LOCALE $(ConvertTo-PgSqlLiteral $LiveSpec.Locale)")
            if (-not [string]::IsNullOrEmpty($LiveSpec.Collate)) {
                $clauses.Add("LC_COLLATE $(ConvertTo-PgSqlLiteral $LiveSpec.Collate)")
            }
            if (-not [string]::IsNullOrEmpty($LiveSpec.Ctype)) {
                $clauses.Add("LC_CTYPE $(ConvertTo-PgSqlLiteral $LiveSpec.Ctype)")
            }
        }
        default {
            throw "Unsupported PostgreSQL datlocprovider '$($LiveSpec.LocProvider)' on '$($LiveSpec.Name)' — aborting before cutover."
        }
    }

    return "CREATE DATABASE `"$RestoreDb`" " + ($clauses -join " ") + ";"
}

function Assert-ReplacementCatalogParity {
    param(
        [Parameter(Mandatory = $true)][pscustomobject]$LiveSpec,
        [Parameter(Mandatory = $true)][pscustomobject]$RestoreSpec,
        [Parameter(Mandatory = $true)][string]$ExpectedOwner
    )
    if ($null -eq $RestoreSpec) {
        throw "Replacement database catalog verification failed: database not found after CREATE DATABASE."
    }
    if ($RestoreSpec.Owner -ne $ExpectedOwner) {
        throw "Replacement database owner mismatch on '$($RestoreSpec.Name)': got '$($RestoreSpec.Owner)', expected '$ExpectedOwner'."
    }
    if ($RestoreSpec.Encoding -ne $LiveSpec.Encoding) {
        throw "Replacement database encoding mismatch on '$($RestoreSpec.Name)': got '$($RestoreSpec.Encoding)', expected '$($LiveSpec.Encoding)'."
    }
    if ($RestoreSpec.LocProvider -ne $LiveSpec.LocProvider) {
        throw "Replacement database locale provider mismatch on '$($RestoreSpec.Name)': got '$($RestoreSpec.LocProvider)', expected '$($LiveSpec.LocProvider)'."
    }
    if ($RestoreSpec.Collate -ne $LiveSpec.Collate -or $RestoreSpec.Ctype -ne $LiveSpec.Ctype) {
        throw "Replacement database LC_COLLATE/LC_CTYPE mismatch on '$($RestoreSpec.Name)': got ('$($RestoreSpec.Collate)', '$($RestoreSpec.Ctype)'), expected ('$($LiveSpec.Collate)', '$($LiveSpec.Ctype)')."
    }
    if ($RestoreSpec.Locale -ne $LiveSpec.Locale -or $RestoreSpec.IcuRules -ne $LiveSpec.IcuRules) {
        throw "Replacement database locale/ICU rules mismatch on '$($RestoreSpec.Name)': got ('$($RestoreSpec.Locale)', '$($RestoreSpec.IcuRules)'), expected ('$($LiveSpec.Locale)', '$($LiveSpec.IcuRules)')."
    }
}

function Invoke-BootstrapMembershipReassertion {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlExec,
        [Parameter(Mandatory = $true)][string]$MigrationOwner
    )
    Test-SafePgIdentifier -Value $MigrationOwner -Label "MigrationOwner"
    $litOwner = ConvertTo-PgSqlLiteral $MigrationOwner
    $sql = @"
DO `$`$
DECLARE
  v_owner text := $litOwner;
  v_req_helper text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_api') THEN
    CREATE ROLE ipa_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE ipa_api NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_worker') THEN
    CREATE ROLE ipa_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE ipa_worker NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_lock_helper_owner') THEN
    CREATE ROLE ipa_lock_helper_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE ipa_lock_helper_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_view_owner') THEN
    CREATE ROLE ipa_learner_view_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE ipa_learner_view_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_learner_reader') THEN
    CREATE ROLE ipa_learner_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  ELSE
    ALTER ROLE ipa_learner_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;

  IF v_owner <> 'ipa_learner_reader' AND EXISTS (
    SELECT 1
    FROM pg_catalog.pg_auth_members am
    INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
    INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
    WHERE r.rolname = 'ipa_learner_reader' AND m.rolname = v_owner
  ) THEN
    EXECUTE pg_catalog.format('REVOKE ipa_learner_reader FROM %I', v_owner);
  END IF;

  FOREACH v_req_helper IN ARRAY ARRAY['ipa_lock_helper_owner', 'ipa_learner_view_owner'] LOOP
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members am
      INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
      INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
      WHERE r.rolname = v_req_helper AND m.rolname = v_owner
    ) THEN
      EXECUTE pg_catalog.format('REVOKE %I FROM %I', v_req_helper, v_owner);
    END IF;
    EXECUTE pg_catalog.format(
      'GRANT %I TO %I WITH INHERIT FALSE, SET TRUE, ADMIN FALSE',
      v_req_helper, v_owner
    );
  END LOOP;
END
`$`$;
"@
    & $PsqlExec "postgres" $sql | Out-Null
}

function Get-DiagnosticDatabaseSnapshot {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlQuery,
        [Parameter(Mandatory = $true)][string[]]$DbNames
    )
    $entries = New-Object System.Collections.Generic.List[string]
    foreach ($name in $DbNames) {
        try {
            $spec = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $name
            if ($null -eq $spec) {
                $entries.Add("${name}=ABSENT")
            } else {
                $entries.Add("${name}(oid=$($spec.Oid),allowconn=$($spec.AllowConn),sessions=$($spec.ActiveSession))")
            }
        } catch {
            $entries.Add("${name}=UNQUERYABLE($($_.Exception.Message))")
        }
    }
    return ($entries -join "; ")
}

function Invoke-CutoverFreezeAndVerify {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlExec,
        [Parameter(Mandatory = $true)][scriptblock]$PsqlQuery,
        [Parameter(Mandatory = $true)][string]$LiveDb,
        [Parameter(Mandatory = $true)][string]$RestoreDb,
        [Parameter(Mandatory = $true)][string]$ExpectedLiveOid,
        [Parameter(Mandatory = $true)][string]$ExpectedRestoreOid
    )
    Test-SafePgIdentifier -Value $LiveDb -Label "LiveDb"
    Test-SafePgIdentifier -Value $RestoreDb -Label "RestoreDb"

    $litLive = ConvertTo-PgSqlLiteral $LiveDb
    $litRestore = ConvertTo-PgSqlLiteral $RestoreDb

    & $PsqlExec "postgres" "ALTER DATABASE `"$LiveDb`" ALLOW_CONNECTIONS false;" | Out-Null
    & $PsqlExec "postgres" "ALTER DATABASE `"$RestoreDb`" ALLOW_CONNECTIONS false;" | Out-Null
    & $PsqlExec "postgres" "SELECT pg_catalog.pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity WHERE datname IN ($litLive, $litRestore) AND pid <> pg_catalog.pg_backend_pid();" | Out-Null

    # Poll briefly (up to 3s) for terminated backends to exit pg_stat_activity cleanly
    $liveSpec = $null
    $restoreSpec = $null
    for ($attempt = 0; $attempt -lt 15; $attempt++) {
        $liveSpec = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $LiveDb
        $restoreSpec = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $RestoreDb
        if ($null -ne $liveSpec -and $null -ne $restoreSpec -and $liveSpec.ActiveSession -eq 0 -and $restoreSpec.ActiveSession -eq 0) {
            break
        }
        Start-Sleep -Milliseconds 200
    }

    if ($null -eq $liveSpec -or $liveSpec.Oid -ne $ExpectedLiveOid -or $liveSpec.AllowConn -ne $false -or $liveSpec.ActiveSession -ne 0) {
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $RestoreDb)
        throw "PRE_CUTOVER_CHECK_FAILED on '$LiveDb': expected oid=$ExpectedLiveOid, allowconn=false, sessions=0. Snapshot=[$snap]. Manual recovery required to re-enable ALLOW_CONNECTIONS."
    }
    if ($null -eq $restoreSpec -or $restoreSpec.Oid -ne $ExpectedRestoreOid -or $restoreSpec.AllowConn -ne $false -or $restoreSpec.ActiveSession -ne 0) {
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $RestoreDb)
        throw "PRE_CUTOVER_CHECK_FAILED on '$RestoreDb': expected oid=$ExpectedRestoreOid, allowconn=false, sessions=0. Snapshot=[$snap]. Manual recovery required."
    }
}

function Invoke-Rename2CompensatingRollback {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlExec,
        [Parameter(Mandatory = $true)][scriptblock]$PsqlQuery,
        [Parameter(Mandatory = $true)][string]$LiveDb,
        [Parameter(Mandatory = $true)][string]$PreRestoreDb,
        [Parameter(Mandatory = $true)][string]$RestoreDb,
        [Parameter(Mandatory = $true)][string]$ExpectedLiveOid,
        [Parameter(Mandatory = $true)][string]$ExpectedRestoreOid,
        [Parameter(Mandatory = $true)][string]$OriginalError,
        [Parameter(Mandatory = $false)][scriptblock]$BeforeCompensateHook
    )
    Write-Warning "Rename #2 failed ($OriginalError) - executing compensating rollback of '$PreRestoreDb' (oid=$ExpectedLiveOid) -> '$LiveDb'..."
    try {
        if ($null -ne $BeforeCompensateHook) {
            & $BeforeCompensateHook
        }
        # ADR-10 §10.1 exact compensating rollback order: ALLOW_CONNECTIONS true then rename back
        & $PsqlExec "postgres" "ALTER DATABASE `"$PreRestoreDb`" ALLOW_CONNECTIONS true;" | Out-Null
        & $PsqlExec "postgres" "ALTER DATABASE `"$PreRestoreDb`" RENAME TO `"$LiveDb`";" | Out-Null

        $recoveredLive = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $LiveDb
        $isolatedRestore = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $RestoreDb
        $preStillPresent = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $PreRestoreDb

        if ($null -eq $recoveredLive -or $recoveredLive.Oid -ne $ExpectedLiveOid -or $recoveredLive.AllowConn -ne $true) {
            throw "Compensating rollback post-verification failed: '$LiveDb' did not match expected oid=$ExpectedLiveOid, allowconn=true."
        }
        if ($null -ne $preStillPresent) {
            throw "Compensating rollback post-verification failed: '$PreRestoreDb' still exists after compensating rename."
        }
        if ($null -ne $isolatedRestore -and ($isolatedRestore.Oid -ne $ExpectedRestoreOid -or $isolatedRestore.AllowConn -ne $false)) {
            throw "Compensating rollback post-verification failed: replacement DB '$RestoreDb' is not isolated offline (oid=$($isolatedRestore.Oid), allowconn=$($isolatedRestore.AllowConn))."
        }
    }
    catch {
        $recoveryError = $_.Exception.Message
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $RestoreDb)
        throw "CUTOVER_AND_COMPENSATION_FAILED: Rename #2 failed [$OriginalError]; compensating rollback ALSO failed [$recoveryError]. compensation_succeeded=false; manual_recovery_required=true; expected_live_oid=$ExpectedLiveOid; expected_restore_oid=$ExpectedRestoreOid; snapshot=[$snap]. Services remain stopped."
    }

    $okSnap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $RestoreDb)
    throw "CUTOVER_ABORTED_COMPENSATED: Rename #2 failed [$OriginalError]; compensating rollback succeeded (compensation_succeeded=true; original_db_recoverable=true; manual_recovery_required=false; snapshot=[$okSnap]). Services remain stopped for inspection."
}

function Invoke-CutoverStateMachine {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlExec,
        [Parameter(Mandatory = $true)][scriptblock]$PsqlQuery,
        [Parameter(Mandatory = $true)][string]$LiveDb,
        [Parameter(Mandatory = $true)][string]$RestoreDb,
        [Parameter(Mandatory = $true)][string]$PreRestoreDb,
        [Parameter(Mandatory = $true)][string]$ExpectedLiveOid,
        [Parameter(Mandatory = $true)][string]$ExpectedRestoreOid,
        [Parameter(Mandatory = $false)][scriptblock]$BeforeRename2Hook,
        [Parameter(Mandatory = $false)][scriptblock]$BeforeCompensateHook
    )
    Test-SafePgIdentifier -Value $LiveDb -Label "LiveDb"
    Test-SafePgIdentifier -Value $RestoreDb -Label "RestoreDb"
    Test-SafePgIdentifier -Value $PreRestoreDb -Label "PreRestoreDb"

    # Step A: Freeze both DBs, terminate residual sessions, assert OIDs & datallowconn=false & 0 sessions
    Invoke-CutoverFreezeAndVerify `
        -PsqlExec $PsqlExec `
        -PsqlQuery $PsqlQuery `
        -LiveDb $LiveDb `
        -RestoreDb $RestoreDb `
        -ExpectedLiveOid $ExpectedLiveOid `
        -ExpectedRestoreOid $ExpectedRestoreOid

    # Step B: Rename #1 (live -> pre_restore)
    try {
        & $PsqlExec "postgres" "ALTER DATABASE `"$LiveDb`" RENAME TO `"$PreRestoreDb`";" | Out-Null
        $preSpec = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $PreRestoreDb
        if ($null -eq $preSpec -or $preSpec.Oid -ne $ExpectedLiveOid -or $preSpec.AllowConn -ne $false) {
            throw "Rename #1 post-verification failed: '$PreRestoreDb' did not match expected oid=$ExpectedLiveOid, allowconn=false."
        }
    }
    catch {
        $r1Err = $_.Exception.Message
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $RestoreDb)
        throw "RENAME_1_FAILED: [$r1Err]. manual_recovery_required=true; expected_live_oid=$ExpectedLiveOid; expected_restore_oid=$ExpectedRestoreOid; snapshot=[$snap]. Both databases remain offline (ALLOW_CONNECTIONS=false) and services remain stopped."
    }

    # Step C: Rename #2 (restore -> live) with explicit compensating rollback on any failure
    try {
        if ($null -ne $BeforeRename2Hook) {
            & $BeforeRename2Hook | Out-Null
        }
        & $PsqlExec "postgres" "ALTER DATABASE `"$RestoreDb`" RENAME TO `"$LiveDb`";" | Out-Null
    }
    catch {
        Invoke-Rename2CompensatingRollback `
            -PsqlExec $PsqlExec `
            -PsqlQuery $PsqlQuery `
            -LiveDb $LiveDb `
            -PreRestoreDb $PreRestoreDb `
            -RestoreDb $RestoreDb `
            -ExpectedLiveOid $ExpectedLiveOid `
            -ExpectedRestoreOid $ExpectedRestoreOid `
            -OriginalError $_.Exception.Message `
            -BeforeCompensateHook $BeforeCompensateHook
    }

    # Step D: Verify post-Rename #2 OIDs (both MUST still have datallowconn=false because RENAME preserves datallowconn)
    $newLivePreOpen = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $LiveDb
    $backupPostRename = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $PreRestoreDb
    if ($null -eq $newLivePreOpen -or $newLivePreOpen.Oid -ne $ExpectedRestoreOid -or $newLivePreOpen.AllowConn -ne $false) {
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $RestoreDb)
        throw "POST_RENAME_2_OID_CHECK_FAILED: '$LiveDb' expected oid=$ExpectedRestoreOid, allowconn=false; snapshot=[$snap]. manual_recovery_required=true."
    }
    if ($null -eq $backupPostRename -or $backupPostRename.Oid -ne $ExpectedLiveOid -or $backupPostRename.AllowConn -ne $false) {
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $RestoreDb)
        throw "POST_RENAME_2_BACKUP_OID_CHECK_FAILED: '$PreRestoreDb' expected oid=$ExpectedLiveOid, allowconn=false; snapshot=[$snap]. manual_recovery_required=true."
    }

    # Step E: Re-enable connections on the new live database ONLY; keep preRestoreDb offline (datallowconn=false)
    & $PsqlExec "postgres" "ALTER DATABASE `"$LiveDb`" ALLOW_CONNECTIONS true;" | Out-Null

    $finalLive = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $LiveDb
    $finalBackup = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $PreRestoreDb
    if ($null -eq $finalLive -or $finalLive.Oid -ne $ExpectedRestoreOid -or $finalLive.AllowConn -ne $true) {
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb)
        throw "POST_CUTOVER_OPEN_CHECK_FAILED: '$LiveDb' expected oid=$ExpectedRestoreOid, allowconn=true; snapshot=[$snap]. manual_recovery_required=true."
    }
    if ($null -eq $finalBackup -or $finalBackup.Oid -ne $ExpectedLiveOid -or $finalBackup.AllowConn -ne $false) {
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb)
        throw "POST_CUTOVER_BACKUP_ISOLATION_FAILED: '$PreRestoreDb' expected oid=$ExpectedLiveOid, allowconn=false; snapshot=[$snap]. manual_recovery_required=true."
    }

    return [pscustomobject]@{
        LiveOid       = $finalLive.Oid
        LiveAllowConn = $finalLive.AllowConn
        BackupOid     = $finalBackup.Oid
        BackupName    = $finalBackup.Name
        BackupConn    = $finalBackup.AllowConn
    }
}

function Invoke-PostCutoverReverseRollback {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$PsqlExec,
        [Parameter(Mandatory = $true)][scriptblock]$PsqlQuery,
        [Parameter(Mandatory = $true)][string]$LiveDb,
        [Parameter(Mandatory = $true)][string]$PreRestoreDb,
        [Parameter(Mandatory = $true)][string]$FailedCutoverDb,
        [Parameter(Mandatory = $true)][string]$ExpectedLiveOid,
        [Parameter(Mandatory = $true)][string]$ExpectedRestoreOid,
        [Parameter(Mandatory = $true)][string]$TriggerError,
        [Parameter(Mandatory = $false)][scriptblock]$BeforeReverseRename2Hook
    )
    Test-SafePgIdentifier -Value $LiveDb -Label "LiveDb"
    Test-SafePgIdentifier -Value $PreRestoreDb -Label "PreRestoreDb"
    Test-SafePgIdentifier -Value $FailedCutoverDb -Label "FailedCutoverDb"

    Write-Warning "Post-cutover failure ($TriggerError) - executing reverse two-step rollback to '$LiveDb' (oid=$ExpectedLiveOid)..."
    try {
        $litLive = ConvertTo-PgSqlLiteral $LiveDb
        $litPre = ConvertTo-PgSqlLiteral $PreRestoreDb

        # 1. Disable connections on replacement live DB and terminate active sessions
        & $PsqlExec "postgres" "ALTER DATABASE `"$LiveDb`" ALLOW_CONNECTIONS false;" | Out-Null
        & $PsqlExec "postgres" "SELECT pg_catalog.pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity WHERE datname IN ($litLive, $litPre) AND pid <> pg_catalog.pg_backend_pid();" | Out-Null

        $replSpec = $null
        for ($attempt = 0; $attempt -lt 15; $attempt++) {
            $replSpec = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $LiveDb
            if ($null -ne $replSpec -and $replSpec.ActiveSession -eq 0) {
                break
            }
            Start-Sleep -Milliseconds 200
        }
        if ($null -eq $replSpec -or $replSpec.Oid -ne $ExpectedRestoreOid -or $replSpec.AllowConn -ne $false -or $replSpec.ActiveSession -ne 0) {
            throw "Reverse rollback precondition failed on replacement '$LiveDb': expected oid=$ExpectedRestoreOid, allowconn=false, sessions=0."
        }

        # 2. Re-enable ALLOW_CONNECTIONS on backup before renaming back (ADR-10 §10.1)
        & $PsqlExec "postgres" "ALTER DATABASE `"$PreRestoreDb`" ALLOW_CONNECTIONS true;" | Out-Null

        # 3. Rename replacement -> failed_cutover (kept offline for forensic inspection; never auto-dropped)
        & $PsqlExec "postgres" "ALTER DATABASE `"$LiveDb`" RENAME TO `"$FailedCutoverDb`";" | Out-Null

        # 4. Optional hook for real PG17 reverse-rollback failure tests, then rename backup -> live
        if ($null -ne $BeforeReverseRename2Hook) {
            & $BeforeReverseRename2Hook | Out-Null
        }
        & $PsqlExec "postgres" "ALTER DATABASE `"$PreRestoreDb`" RENAME TO `"$LiveDb`";" | Out-Null

        # 5. Independently verify final PostgreSQL catalog state (OIDs + datallowconn)
        $restoredOrig = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $LiveDb
        $quarantinedRepl = Get-DatabaseCatalogSpec -PsqlQuery $PsqlQuery -DbName $FailedCutoverDb
        if ($null -eq $restoredOrig -or $restoredOrig.Oid -ne $ExpectedLiveOid -or $restoredOrig.AllowConn -ne $true) {
            throw "Reverse rollback post-verification failed: '$LiveDb' did not match expected oid=$ExpectedLiveOid, allowconn=true."
        }
        if ($null -eq $quarantinedRepl -or $quarantinedRepl.Oid -ne $ExpectedRestoreOid -or $quarantinedRepl.AllowConn -ne $false) {
            throw "Reverse rollback post-verification failed: '$FailedCutoverDb' did not match expected oid=$ExpectedRestoreOid, allowconn=false."
        }
    }
    catch {
        $revErr = $_.Exception.Message
        $snap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $FailedCutoverDb)
        throw "POST_CUTOVER_AND_REVERSE_ROLLBACK_FAILED: Trigger error [$TriggerError]; reverse rollback ALSO failed [$revErr]. reverse_rollback_succeeded=false; manual_recovery_required=true; expected_live_oid=$ExpectedLiveOid; expected_restore_oid=$ExpectedRestoreOid; snapshot=[$snap]. Services remain stopped."
    }

    $okSnap = Get-DiagnosticDatabaseSnapshot -PsqlQuery $PsqlQuery -DbNames @($LiveDb, $PreRestoreDb, $FailedCutoverDb)
    throw "POST_CUTOVER_REVERSED: Trigger error [$TriggerError]; reverse rollback succeeded (reverse_rollback_succeeded=true; original_db_recoverable=true; manual_recovery_required=false; snapshot=[$okSnap]). Failed replacement quarantined offline as '$FailedCutoverDb'. Services remain stopped for inspection."
}

# Only execute the top-level Docker Compose restore workflow when invoked directly (not dot-sourced).
if ($MyInvocation.InvocationName -ne ".") {
    if ([string]::IsNullOrWhiteSpace($DumpFile)) {
        throw "Le parametre -DumpFile est obligatoire pour executer restore-database.ps1."
    }

    $repoRoot = (Resolve-Path (Join-Path (Join-Path $PSScriptRoot "..") "..")).Path
    $envFile = Join-Path $repoRoot ".env"
    $vars = Read-DotEnvFile -EnvPath $envFile

    $pgUser = $vars["POSTGRES_USER"]
    $pgDb = $vars["POSTGRES_DB"]
    if (-not $pgUser -or -not $pgDb) {
        throw "POSTGRES_USER et POSTGRES_DB doivent etre definis dans .env."
    }
    # Max 30 chars for pgDb so `<pgDb>_failed_cutover_<14ts>_<8hex>` stays <= 63 bytes
    Test-SafePgIdentifier -Value $pgDb -Label "POSTGRES_DB" -MaxLength 25
    Test-SafePgIdentifier -Value $pgUser -Label "POSTGRES_USER" -MaxLength 63

    $effectiveMigrationOwner = if ([string]::IsNullOrWhiteSpace($MigrationOwner)) { $pgUser } else { $MigrationOwner }
    Test-SafePgIdentifier -Value $effectiveMigrationOwner -Label "MigrationOwner" -MaxLength 63

    $dumpPath = (Resolve-Path -LiteralPath $DumpFile).Path
    if ((Get-Item -LiteralPath $dumpPath).Length -eq 0) {
        throw "Le fichier de sauvegarde est vide : $dumpPath"
    }

    $ts = (Get-Date).ToUniversalTime().ToString("yyyyMMddHHmmss")
    $hex8 = ([guid]::NewGuid().ToString("N")).Substring(0, 8)
    $restoreDb = "${pgDb}_restore_${ts}_${hex8}"
    $preRestoreDb = "${pgDb}_pre_restore_${ts}_${hex8}"
    $failedCutoverDb = "${pgDb}_failed_cutover_${ts}_${hex8}"

    Test-SafePgIdentifier -Value $restoreDb -Label "restoreDb"
    Test-SafePgIdentifier -Value $preRestoreDb -Label "preRestoreDb"
    Test-SafePgIdentifier -Value $failedCutoverDb -Label "failedCutoverDb"

    $psqlExec = {
        param([string]$Database, [string]$SqlText)
        $SqlText | docker compose exec -T -e PGPASSWORD postgres psql -v ON_ERROR_STOP=1 -U $pgUser -d $Database | Out-Null
        if ($LASTEXITCODE -ne 0) {
            throw "psql exec failed on database '$Database' (exit code $LASTEXITCODE)."
        }
    }

    $psqlQuery = {
        param([string]$Database, [string]$SqlText)
        $output = $SqlText | docker compose exec -T -e PGPASSWORD postgres psql -v ON_ERROR_STOP=1 -t -A -F "|" -U $pgUser -d $Database
        if ($LASTEXITCODE -ne 0) {
            throw "psql query failed on database '$Database' (exit code $LASTEXITCODE)."
        }
        return $output
    }

    Push-Location $repoRoot
    try {
        if ($vars.ContainsKey("POSTGRES_PASSWORD") -and $vars["POSTGRES_PASSWORD"]) {
            $env:PGPASSWORD = $vars["POSTGRES_PASSWORD"]
        }

        Write-Host "1/6 Arret des services api et worker..."
        docker compose stop api worker
        if ($LASTEXITCODE -ne 0) {
            throw "docker compose stop api worker a echoue (code $LASTEXITCODE)."
        }

        Write-Host "2/6 Inspection du catalogue de '$pgDb' et creation de '$restoreDb' (encoding/locale identiques)..."
        $liveSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName $pgDb
        if ($null -eq $liveSpec) {
            throw "Base de donnees live '$pgDb' introuvable dans pg_database — restauration annulee."
        }
        $liveOid = $liveSpec.Oid

        $createDbSql = New-ReplacementDatabaseSql -RestoreDb $restoreDb -Owner $effectiveMigrationOwner -LiveSpec $liveSpec
        & $psqlExec "postgres" $createDbSql

        $restoreSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName $restoreDb
        Assert-ReplacementCatalogParity -LiveSpec $liveSpec -RestoreSpec $restoreSpec -ExpectedOwner $effectiveMigrationOwner
        $restoreOid = $restoreSpec.Oid

        & $psqlExec $restoreDb "CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;"
        Invoke-BootstrapMembershipReassertion -PsqlExec $psqlExec -MigrationOwner $effectiveMigrationOwner

        Write-Host "3/6 Restauration de l'archive dans '$restoreDb' (oid=$restoreOid) (--no-owner --no-privileges --no-comments --exit-on-error)..."
        cmd /c "docker compose exec -T -e PGPASSWORD postgres pg_restore --no-owner --no-privileges --no-comments --exit-on-error -U $effectiveMigrationOwner -d $restoreDb < `"$dumpPath`""
        if ($LASTEXITCODE -ne 0) {
            throw "pg_restore dans '$restoreDb' a echoue (code $LASTEXITCODE). La base '$pgDb' (oid=$liveOid) est intacte; api et worker restent arretes."
        }

        Write-Host "4/6 Execution du service migrate (MIGRATION_TARGET_DB=$restoreDb)..."
        $migrateArgs = @("compose", "run", "--rm", "-e", "MIGRATION_TARGET_DB=$restoreDb", "migrate")
        if ($SkipRoleProvisioning -or (-not [string]::IsNullOrWhiteSpace($MigrationOwner))) {
            $migrateArgs += @("node", "services/api/dist/scripts/run-migrate-service.js")
            if ($SkipRoleProvisioning) {
                $migrateArgs += "--skip-role-provisioning"
            }
            if (-not [string]::IsNullOrWhiteSpace($MigrationOwner)) {
                $migrateArgs += "--migration-owner=$effectiveMigrationOwner"
            }
        }
        & docker @migrateArgs
        if ($LASTEXITCODE -ne 0) {
            throw "La reconciliation migrate sur '$restoreDb' (oid=$restoreOid) a echoue (code $LASTEXITCODE). La base '$pgDb' (oid=$liveOid) est intacte; api et worker restent arretes."
        }

        Write-Host "5/6 Bascule controlee ALLOW_CONNECTIONS + verification OID (live=$liveOid, restore=$restoreOid) + renommage en deux etapes..."
        $cutoverResult = Invoke-CutoverStateMachine `
            -PsqlExec $psqlExec `
            -PsqlQuery $psqlQuery `
            -LiveDb $pgDb `
            -RestoreDb $restoreDb `
            -PreRestoreDb $preRestoreDb `
            -ExpectedLiveOid $liveOid `
            -ExpectedRestoreOid $restoreOid

        Write-Host "6/6 Redemarrage des services api et worker..."
        docker compose start api worker
        if ($LASTEXITCODE -ne 0) {
            $startErr = "docker compose start api worker a echoue apres bascule (code $LASTEXITCODE)."
            try {
                docker compose stop api worker | Out-Null
            } catch {
                Write-Warning "Arret preventif api/worker avant reverse rollback a signale: $($_.Exception.Message)"
            }
            Invoke-PostCutoverReverseRollback `
                -PsqlExec $psqlExec `
                -PsqlQuery $psqlQuery `
                -LiveDb $pgDb `
                -PreRestoreDb $preRestoreDb `
                -FailedCutoverDb $failedCutoverDb `
                -ExpectedLiveOid $liveOid `
                -ExpectedRestoreOid $restoreOid `
                -TriggerError $startErr
        }

        Write-Host "Restauration Option A terminee depuis : $dumpPath"
        Write-Host "Nouvelle base live '$pgDb' active (oid=$($cutoverResult.LiveOid), ALLOW_CONNECTIONS=$($cutoverResult.LiveAllowConn))."
        Write-Host "Base precedente conservee hors-ligne (oid=$($cutoverResult.BackupOid), ALLOW_CONNECTIONS=$($cutoverResult.BackupConn)) : $preRestoreDb"
    }
    finally {
        try {
            Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
        } catch {
            # Never mask primary exception during cleanup
        }
        try {
            Pop-Location -ErrorAction SilentlyContinue
        } catch {
            # Never mask primary exception during cleanup
        }
    }
}
