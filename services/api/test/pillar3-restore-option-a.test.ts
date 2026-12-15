import { execFileSync, execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { provisionRuntimeRoles } from "../scripts/provision-roles.js";
import {
  bootstrapRolesAndMemberships,
  verifyDatabaseSecurityPosture,
} from "../scripts/reconcile-privileges.js";
import { runMigrateService } from "../scripts/run-migrate-service.js";
import { assertDatabaseIdentity } from "../src/db/client.js";
import type { MigrationEnv } from "../src/env.js";

const CONTAINER_NAME = "ipa-pillar3-pg17";
const PG_PORT = 5440;
const SUPER_USER = "postgres";
const SUPER_PASS = "pillar3_super_pass_2026";
const API_PASS = "Pillar3ApiPass!2026";
const WORKER_PASS = "Pillar3WorkerPass!2026";
const ARR_A_OWNER = "ipa_p3_arr_a_owner";
const ARR_A_PASS = "Pillar3ArrAOwner!2026";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const migrationsDir = path.join(repoRoot, "database", "migrations");
const restoreScriptPath = path.join(repoRoot, "infra", "scripts", "restore-database.ps1");

function dbUrl(user: string, pass: string, dbName: string): string {
  return `postgresql://${user}:${encodeURIComponent(pass)}@127.0.0.1:${PG_PORT}/${dbName}`;
}

function makeMigrationEnv(baseUrl: string, targetDb?: string): MigrationEnv {
  return {
    MIGRATION_DATABASE_URL: baseUrl,
    MIGRATION_TARGET_DB: targetDb,
    POSTGRES_API_PASSWORD: API_PASS,
    POSTGRES_WORKER_PASSWORD: WORKER_PASS,
    SEED_FORMATEUR_NAME: "Formateur Pillar3",
    SEED_FORMATEUR_USERNAME: "formateur_p3",
    SEED_FORMATEUR_PASSWORD: "SeedFormateurPass!2026",
  };
}

async function waitForPostgres(url: string): Promise<void> {
  const client = postgres(url, { max: 1 });
  try {
    for (let i = 0; i < 60; i += 1) {
      try {
        await client`SELECT 1`;
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    throw new Error("Isolated Pillar 3 PG17 container did not become ready within 30s");
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Executes a PowerShell 5.1 snippet that dot-sources the real `infra/scripts/restore-database.ps1`
 * under `Set-StrictMode -Version Latest` with real `docker exec` psql runners targeting
 * `ipa-pillar3-pg17`. Returns `{ ok, stdout, stderr }`.
 */
function runRestorePs(body: string): { ok: boolean; stdout: string; stderr: string } {
  const preamble = `
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
. '${restoreScriptPath.replace(/'/g, "''")}'
$psqlExec = {
  param([string]$Database, [string]$SqlText)
  $SqlText | docker exec -i ${CONTAINER_NAME} psql -v ON_ERROR_STOP=1 -U ${SUPER_USER} -d $Database | Out-Null
  if ($LASTEXITCODE -ne 0) {
    throw "psql exec failed on '$Database' (exit code $LASTEXITCODE)"
  }
}
$psqlQuery = {
  param([string]$Database, [string]$SqlText)
  $out = $SqlText | docker exec -i ${CONTAINER_NAME} psql -v ON_ERROR_STOP=1 -t -A -F "|" -U ${SUPER_USER} -d $Database
  if ($LASTEXITCODE -ne 0) {
    throw "psql query failed on '$Database' (exit code $LASTEXITCODE)"
  }
  return $out
}
`;
  try {
    const psBinary = process.platform === "win32" ? "powershell.exe" : "pwsh";
    const stdout = execFileSync(
      psBinary,
      ["-NoProfile", "-NonInteractive", "-Command", `${preamble}\n${body}`],
      {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, NO_COLOR: "1" },
      },
    );
    return { ok: true, stdout, stderr: "" };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: e.stdout ?? "",
      stderr: `${e.stderr ?? ""}\n${e.message ?? ""}`,
    };
  }
}

async function queryDbState(
  maint: postgres.Sql,
  dbName: string,
): Promise<{
  oid: string;
  datname: string;
  encoding: string;
  datlocprovider: string;
  datcollate: string;
  datctype: string;
  datlocale: string | null;
  datallowconn: boolean;
  owner: string;
} | null> {
  const rows = await maint<
    Array<{
      oid: string;
      datname: string;
      encoding: string;
      datlocprovider: string;
      datcollate: string;
      datctype: string;
      datlocale: string | null;
      datallowconn: boolean;
      owner: string;
    }>
  >`
    SELECT
      d.oid::text AS oid,
      d.datname::text AS datname,
      pg_catalog.pg_encoding_to_char(d.encoding)::text AS encoding,
      d.datlocprovider::text AS datlocprovider,
      d.datcollate::text AS datcollate,
      d.datctype::text AS datctype,
      d.datlocale::text AS datlocale,
      d.datallowconn,
      r.rolname::text AS owner
    FROM pg_catalog.pg_database d
    INNER JOIN pg_catalog.pg_roles r ON r.oid = d.datdba
    WHERE d.datname = ${dbName}
  `;
  return rows[0] ?? null;
}

describe("Pillar 3 — Restore Option A Parity (Real PG17 + Real restore-database.ps1 PowerShell Functions)", () => {
  let maint: postgres.Sql;

  beforeAll(async () => {
    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // ignore
    }

    execSync(
      `docker run --rm -d --name ${CONTAINER_NAME} -e POSTGRES_USER=${SUPER_USER} -e POSTGRES_PASSWORD=${SUPER_PASS} -e POSTGRES_DB=postgres -p 127.0.0.1:${PG_PORT}:5432 pgvector/pgvector:0.8.0-pg17`,
      { stdio: "pipe" },
    );

    const maintUrl = dbUrl(SUPER_USER, SUPER_PASS, "postgres");
    await waitForPostgres(maintUrl);
    maint = postgres(maintUrl, { max: 1 });

    await maint.unsafe(`
      CREATE ROLE "${ARR_A_OWNER}"
        LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
        PASSWORD '${ARR_A_PASS}';
    `);
  }, 60_000);

  afterAll(async () => {
    await maint?.end().catch(() => {});
    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // ignore
    }
  });

  it("Validates PowerShell AST syntax, StrictMode guards, identifier safety, and native exit-code propagation", () => {
    const res = runRestorePs(`
      $tokens = $null
      $errors = $null
      [void][System.Management.Automation.Language.Parser]::ParseFile('${restoreScriptPath.replace(/'/g, "''")}', [ref]$tokens, [ref]$errors)
      if ($errors.Count -ne 0) { throw "Parse errors: $($errors.Count)" }

      # Unsafe SQL identifiers rejected
      $rejected = $false
      try { Test-SafePgIdentifier -Value 'bad;DROP DATABASE ipa' -Label 'test' } catch { $rejected = $true }
      if (-not $rejected) { throw "Expected unsafe identifier to fail" }

      # Native psql failure propagates cleanly
      $psqlFailed = $false
      try { & $psqlExec 'postgres' 'SELECT 1 / 0;' } catch { $psqlFailed = $true }
      if (-not $psqlFailed) { throw "Expected native psql error to propagate" }

      Write-Output "PS_VALIDATION_OK"
    `);
    expect(res.ok, res.stderr).toBe(true);
    expect(res.stdout).toContain("PS_VALIDATION_OK");
  });

  it("Scenarios 1, 2, 7, 8, 9, 10, 13, 15, 16, 17: Arrangement B Restore Option A full cutover, active-session termination, OID parity, MIGRATION_TARGET_DB isolation, posture & TCP auth", async () => {
    const liveDb = "p3_live_b";
    const restoreDb = "p3_live_b_restore_01";
    const preRestoreDb = "p3_live_b_pre_restore_01";
    const sentinelCode = `P3B_${randomUUID().slice(0, 6).toUpperCase()}`;

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restoreDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${preRestoreDb}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${liveDb}" OWNER "${SUPER_USER}" TEMPLATE template0`);

    // 1. Initialize liveDb via Arrangement B migrate service & seed a sentinel subject
    await runMigrateService(makeMigrationEnv(dbUrl(SUPER_USER, SUPER_PASS, liveDb)), {
      skipRoleProvisioning: false,
    });
    const liveConn = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    let userId: string;
    try {
      const [u] = await liveConn<Array<{ id: string }>>`SELECT id::text AS id FROM public.users LIMIT 1`;
      userId = u!.id;
      await liveConn`
        INSERT INTO public.subjects (code, name, target_audience, planned_hours, created_by)
        VALUES (${sentinelCode}, 'Backup Sentinel B', 'Techniciens', 60, ${userId}::uuid)
      `;
    } finally {
      await liveConn.end();
    }

    const liveBefore = await queryDbState(maint, liveDb);
    expect(liveBefore).not.toBeNull();
    const expectedLiveOid = liveBefore!.oid;

    // 2. Take custom-format dump of liveDb, then mutate liveDb AFTER backup to prove cutover replaces it
    execSync(
      `docker exec ${CONTAINER_NAME} pg_dump -Fc -U ${SUPER_USER} -d ${liveDb} -f /tmp/p3_b.dump`,
      { stdio: "pipe" },
    );
    const liveMutate = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    try {
      await liveMutate`UPDATE public.subjects SET name = 'MUTATED_AFTER_BACKUP' WHERE code = ${sentinelCode}`;
    } finally {
      await liveMutate.end();
    }

    // 3. Use real restore-database.ps1 functions to inspect catalog, create replacement DB with identical encoding/locale, install vector, reassert memberships
    const prepRes = runRestorePs(`
      $liveSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName '${liveDb}'
      $createSql = New-ReplacementDatabaseSql -RestoreDb '${restoreDb}' -Owner '${SUPER_USER}' -LiveSpec $liveSpec
      & $psqlExec 'postgres' $createSql
      $restoreSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName '${restoreDb}'
      Assert-ReplacementCatalogParity -LiveSpec $liveSpec -RestoreSpec $restoreSpec -ExpectedOwner '${SUPER_USER}'
      & $psqlExec '${restoreDb}' 'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;'
      Invoke-BootstrapMembershipReassertion -PsqlExec $psqlExec -MigrationOwner '${SUPER_USER}'
      Write-Output "RESTORE_OID=$($restoreSpec.Oid)"
    `);
    expect(prepRes.ok, prepRes.stderr).toBe(true);

    const restoreBefore = await queryDbState(maint, restoreDb);
    expect(restoreBefore).not.toBeNull();
    const expectedRestoreOid = restoreBefore!.oid;
    expect(prepRes.stdout).toContain(`RESTORE_OID=${expectedRestoreOid}`);

    // 4. Restore with accepted --no-owner --no-privileges --no-comments --exit-on-error
    execSync(
      `docker exec ${CONTAINER_NAME} pg_restore --no-owner --no-privileges --no-comments --exit-on-error -U ${SUPER_USER} -d ${restoreDb} /tmp/p3_b.dump`,
      { stdio: "pipe" },
    );

    // 5. Run real migrate service targeting restoreDb via MIGRATION_TARGET_DB (base URL points at liveDb!)
    const migRes = await runMigrateService(
      makeMigrationEnv(dbUrl(SUPER_USER, SUPER_PASS, liveDb), restoreDb),
      { skipRoleProvisioning: false },
    );
    expect(migRes.posture.databaseName).toBe(restoreDb);
    expect(migRes.posture.auditedTableCount).toBe(33);
    expect(migRes.posture.checks.tablePrivilegeMatrix).toBe("verified");
    expect(migRes.posture.checks.runtimePasswordCatalog).toBe("verified");

    // Verify liveDb was untouched before cutover (still holds MUTATED_AFTER_BACKUP)
    const activeClient = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    const [preCutoverRow] = await activeClient<Array<{ name: string }>>`
      SELECT name FROM public.subjects WHERE code = ${sentinelCode}
    `;
    expect(preCutoverRow?.name).toBe("MUTATED_AFTER_BACKUP");

    // Keep `activeClient` connected to liveDb to prove Scenario 8 (active session termination during freeze!)
    const cutoverRes = runRestorePs(`
      $res = Invoke-CutoverStateMachine \`
        -PsqlExec $psqlExec \`
        -PsqlQuery $psqlQuery \`
        -LiveDb '${liveDb}' \`
        -RestoreDb '${restoreDb}' \`
        -PreRestoreDb '${preRestoreDb}' \`
        -ExpectedLiveOid '${expectedLiveOid}' \`
        -ExpectedRestoreOid '${expectedRestoreOid}'
      Write-Output "LIVE_OID=$($res.LiveOid)|LIVE_CONN=$($res.LiveAllowConn)|BACKUP_OID=$($res.BackupOid)|BACKUP_CONN=$($res.BackupConn)"
    `);
    expect(cutoverRes.ok, cutoverRes.stderr).toBe(true);
    expect(cutoverRes.stdout).toContain(
      `LIVE_OID=${expectedRestoreOid}|LIVE_CONN=True|BACKUP_OID=${expectedLiveOid}|BACKUP_CONN=False`,
    );
    await activeClient.end().catch(() => {});

    // 6. Independently verify final PG17 catalog OIDs, datallowconn, restored data, pgvector, posture & real TCP auth
    const liveAfter = await queryDbState(maint, liveDb);
    const backupAfter = await queryDbState(maint, preRestoreDb);
    const restoreAfter = await queryDbState(maint, restoreDb);
    expect(liveAfter?.oid).toBe(expectedRestoreOid);
    expect(liveAfter?.datallowconn).toBe(true);
    expect(backupAfter?.oid).toBe(expectedLiveOid);
    expect(backupAfter?.datallowconn).toBe(false);
    expect(restoreAfter).toBeNull();

    const postSuper = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    try {
      const [restoredRow] = await postSuper<Array<{ name: string }>>`
        SELECT name FROM public.subjects WHERE code = ${sentinelCode}
      `;
      expect(restoredRow?.name).toBe("Backup Sentinel B");

      const [vec] = await postSuper<Array<{ d: number }>>`
        SELECT ('[1,0,0]'::vector <=> '[1,0,0]'::vector) AS d
      `;
      expect(vec?.d).toBe(0);

      // Production posture check: allowLearnerTestRole=false proves zero ipa_t8_learner_test
      const posture = await verifyDatabaseSecurityPosture(postSuper, {
        allowLearnerTestRole: false,
        requireRuntimeLogin: true,
      });
      expect(posture.databaseName).toBe(liveDb);
      expect(posture.checks.tablePrivilegeMatrix).toBe("verified");
      expect(posture.checks.runtimePasswordCatalog).toBe("verified");
    } finally {
      await postSuper.end();
    }

    // Real TCP authentication as ipa_api and ipa_worker
    const apiClient = postgres(dbUrl("ipa_api", API_PASS, liveDb), { max: 1 });
    const workerClient = postgres(dbUrl("ipa_worker", WORKER_PASS, liveDb), { max: 1 });
    try {
      await assertDatabaseIdentity(apiClient, "ipa_api");
      await assertDatabaseIdentity(workerClient, "ipa_worker");
    } finally {
      await apiClient.end();
      await workerClient.end();
    }

    // Cleanup isolated DBs & superuser memberships for subsequent Arrangement A test
    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${preRestoreDb}" WITH (FORCE)`);
    await maint.unsafe(`REVOKE ipa_lock_helper_owner, ipa_learner_view_owner FROM "${SUPER_USER}"`);
  });

  it("Scenarios 3, 4 & 18: Real PG17 Rename #2 failure with successful compensating rollback AND double-failure preservation", async () => {
    // --- Scenario 3: Rename #2 fails on real PG17 (55006 active backend on restoreDb) -> compensating rollback succeeds ---
    const liveDb = "p3_r2_ok";
    const restoreDb = "p3_r2_ok_restore";
    const preDb = "p3_r2_ok_pre";

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restoreDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${preDb}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${liveDb}" OWNER "${SUPER_USER}" TEMPLATE template0`);
    await maint.unsafe(`CREATE DATABASE "${restoreDb}" OWNER "${SUPER_USER}" TEMPLATE template0`);

    const liveOid = (await queryDbState(maint, liveDb))!.oid;
    const restoreOid = (await queryDbState(maint, restoreDb))!.oid;

    // Real PG17 failure injection: right after Rename #1 moves liveDb -> preDb, move restoreDb
    // aside so PG17 rejects Rename #2 with real SQLSTATE 3D000 ("database ... does not exist")
    // while keeping restoreOid offline and preDb cleanly recoverable!
    const movedRestoreDb = "p3_r2_ok_restore_moved";
    await maint.unsafe(`DROP DATABASE IF EXISTS "${movedRestoreDb}" WITH (FORCE)`);
    const compOkRes = runRestorePs(`
      $hook = {
        & $psqlExec 'postgres' 'ALTER DATABASE "${restoreDb}" RENAME TO "${movedRestoreDb}";'
      }
      Invoke-CutoverStateMachine \`
        -PsqlExec $psqlExec \`
        -PsqlQuery $psqlQuery \`
        -LiveDb '${liveDb}' \`
        -RestoreDb '${restoreDb}' \`
        -PreRestoreDb '${preDb}' \`
        -ExpectedLiveOid '${liveOid}' \`
        -ExpectedRestoreOid '${restoreOid}' \`
        -BeforeRename2Hook $hook
    `);

    expect(compOkRes.ok).toBe(false);
    expect(compOkRes.stderr).toMatch(/CUTOVER_ABORTED_COMPENSATED/);
    expect(compOkRes.stderr).toMatch(/compensation_succeeded=true/);
    expect(compOkRes.stderr).toMatch(/original_db_recoverable=true/);

    // Independently verify PostgreSQL 17 state after compensating rollback
    const liveAfterComp = await queryDbState(maint, liveDb);
    const movedAfterComp = await queryDbState(maint, movedRestoreDb);
    const preAfterComp = await queryDbState(maint, preDb);
    expect(liveAfterComp?.oid).toBe(liveOid);
    expect(liveAfterComp?.datallowconn).toBe(true);
    expect(movedAfterComp?.oid).toBe(restoreOid);
    expect(movedAfterComp?.datallowconn).toBe(false);
    expect(preAfterComp).toBeNull();

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${movedRestoreDb}" WITH (FORCE)`);

    // --- Scenario 4: Rename #2 fails (42P04 colliding liveDb) AND compensating rollback ALSO fails (42P04) ---
    const live2 = "p3_r2_dbl";
    const restore2 = "p3_r2_dbl_restore";
    const pre2 = "p3_r2_dbl_pre";

    await maint.unsafe(`DROP DATABASE IF EXISTS "${live2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restore2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${pre2}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${live2}" OWNER "${SUPER_USER}" TEMPLATE template0`);
    await maint.unsafe(`CREATE DATABASE "${restore2}" OWNER "${SUPER_USER}" TEMPLATE template0`);

    const live2Oid = (await queryDbState(maint, live2))!.oid;
    const restore2Oid = (await queryDbState(maint, restore2))!.oid;

    const doubleFailRes = runRestorePs(`
      $collideHook = {
        & $psqlExec 'postgres' 'CREATE DATABASE "${live2}" OWNER "${SUPER_USER}" TEMPLATE template0;'
      }
      Invoke-CutoverStateMachine \`
        -PsqlExec $psqlExec \`
        -PsqlQuery $psqlQuery \`
        -LiveDb '${live2}' \`
        -RestoreDb '${restore2}' \`
        -PreRestoreDb '${pre2}' \`
        -ExpectedLiveOid '${live2Oid}' \`
        -ExpectedRestoreOid '${restore2Oid}' \`
        -BeforeRename2Hook $collideHook
    `);

    expect(doubleFailRes.ok).toBe(false);
    expect(doubleFailRes.stderr).toMatch(/CUTOVER_AND_COMPENSATION_FAILED/);
    expect(doubleFailRes.stderr).toMatch(/compensation_succeeded=false/);
    expect(doubleFailRes.stderr).toMatch(/manual_recovery_required=true/);
    expect(doubleFailRes.stderr).toContain(`expected_live_oid=${live2Oid}`);
    expect(doubleFailRes.stderr).toContain(`expected_restore_oid=${restore2Oid}`);
    expect(doubleFailRes.stderr).toContain(pre2);

    // Original database is STILL intact under pre2 with its original OID!
    const pre2After = await queryDbState(maint, pre2);
    expect(pre2After?.oid).toBe(live2Oid);

    await maint.unsafe(`DROP DATABASE IF EXISTS "${live2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restore2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${pre2}" WITH (FORCE)`);
  });

  it("Scenarios 5, 6 & 18: Real PG17 post-cutover reverse rollback (with active session) AND reverse-rollback double-failure preservation", async () => {
    // --- Scenario 5: Successful post-cutover reverse rollback ---
    const liveDb = "p3_rev_ok";
    const restoreDb = "p3_rev_ok_restore";
    const preDb = "p3_rev_ok_pre";
    const failedDb = "p3_rev_ok_failed";

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restoreDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${preDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${failedDb}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${liveDb}" OWNER "${SUPER_USER}" TEMPLATE template0`);
    await maint.unsafe(`CREATE DATABASE "${restoreDb}" OWNER "${SUPER_USER}" TEMPLATE template0`);

    const origOid = (await queryDbState(maint, liveDb))!.oid;
    const replOid = (await queryDbState(maint, restoreDb))!.oid;

    // First perform successful cutover
    const cutRes = runRestorePs(`
      Invoke-CutoverStateMachine -PsqlExec $psqlExec -PsqlQuery $psqlQuery \`
        -LiveDb '${liveDb}' -RestoreDb '${restoreDb}' -PreRestoreDb '${preDb}' \`
        -ExpectedLiveOid '${origOid}' -ExpectedRestoreOid '${replOid}' | Out-Null
    `);
    expect(cutRes.ok, cutRes.stderr).toBe(true);

    // Open an active session against the newly cut-over liveDb to verify reverse rollback terminates it cleanly
    const activeReplacementConn = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    await activeReplacementConn`SELECT 1`;

    const revRes = runRestorePs(`
      Invoke-PostCutoverReverseRollback -PsqlExec $psqlExec -PsqlQuery $psqlQuery \`
        -LiveDb '${liveDb}' -PreRestoreDb '${preDb}' -FailedCutoverDb '${failedDb}' \`
        -ExpectedLiveOid '${origOid}' -ExpectedRestoreOid '${replOid}' \`
        -TriggerError 'SIMULATED_POST_CUTOVER_HEALTHCHECK_FAILED'
    `);
    await activeReplacementConn.end().catch(() => {});

    expect(revRes.ok).toBe(false);
    expect(revRes.stderr).toMatch(/POST_CUTOVER_REVERSED/);
    expect(revRes.stderr).toMatch(/SIMULATED_POST_CUTOVER_HEALTHCHECK_FAILED/);
    expect(revRes.stderr).toMatch(/reverse_rollback_succeeded=true/);

    // Verify final PG17 catalog state: liveDb back to origOid (online), failedDb holds replOid (offline)
    const liveAfterRev = await queryDbState(maint, liveDb);
    const failedAfterRev = await queryDbState(maint, failedDb);
    const preAfterRev = await queryDbState(maint, preDb);
    expect(liveAfterRev?.oid).toBe(origOid);
    expect(liveAfterRev?.datallowconn).toBe(true);
    expect(failedAfterRev?.oid).toBe(replOid);
    expect(failedAfterRev?.datallowconn).toBe(false);
    expect(preAfterRev).toBeNull();

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${failedDb}" WITH (FORCE)`);

    // --- Scenario 6: Reverse rollback failure preserves BOTH trigger error and reverse rollback error ---
    const live2 = "p3_rev_fail";
    const restore2 = "p3_rev_fail_restore";
    const pre2 = "p3_rev_fail_pre";
    const failed2 = "p3_rev_fail_failed";

    await maint.unsafe(`DROP DATABASE IF EXISTS "${live2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restore2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${pre2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${failed2}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${live2}" OWNER "${SUPER_USER}" TEMPLATE template0`);
    await maint.unsafe(`CREATE DATABASE "${restore2}" OWNER "${SUPER_USER}" TEMPLATE template0`);

    const orig2Oid = (await queryDbState(maint, live2))!.oid;
    const repl2Oid = (await queryDbState(maint, restore2))!.oid;

    const cut2 = runRestorePs(`
      Invoke-CutoverStateMachine -PsqlExec $psqlExec -PsqlQuery $psqlQuery \`
        -LiveDb '${live2}' -RestoreDb '${restore2}' -PreRestoreDb '${pre2}' \`
        -ExpectedLiveOid '${orig2Oid}' -ExpectedRestoreOid '${repl2Oid}' | Out-Null
    `);
    expect(cut2.ok, cut2.stderr).toBe(true);

    const revFail = runRestorePs(`
      $collideReverseHook = {
        & $psqlExec 'postgres' 'CREATE DATABASE "${live2}" OWNER "${SUPER_USER}" TEMPLATE template0;'
      }
      Invoke-PostCutoverReverseRollback -PsqlExec $psqlExec -PsqlQuery $psqlQuery \`
        -LiveDb '${live2}' -PreRestoreDb '${pre2}' -FailedCutoverDb '${failed2}' \`
        -ExpectedLiveOid '${orig2Oid}' -ExpectedRestoreOid '${repl2Oid}' \`
        -TriggerError 'SERVICE_RESTART_EXITED_1' \`
        -BeforeReverseRename2Hook $collideReverseHook
    `);

    expect(revFail.ok).toBe(false);
    expect(revFail.stderr).toMatch(/POST_CUTOVER_AND_REVERSE_ROLLBACK_FAILED/);
    expect(revFail.stderr).toMatch(/SERVICE_RESTART_EXITED_1/);
    expect(revFail.stderr).toMatch(/reverse_rollback_succeeded=false/);
    expect(revFail.stderr).toMatch(/manual_recovery_required=true/);
    expect(revFail.stderr).toContain(`expected_live_oid=${orig2Oid}`);
    expect(revFail.stderr).toContain(`expected_restore_oid=${repl2Oid}`);

    // Both original (under pre2) and failed replacement (under failed2) remain intact with exact OIDs
    expect((await queryDbState(maint, pre2))?.oid).toBe(orig2Oid);
    expect((await queryDbState(maint, failed2))?.oid).toBe(repl2Oid);

    await maint.unsafe(`DROP DATABASE IF EXISTS "${live2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${pre2}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${failed2}" WITH (FORCE)`);
  });

  it("Scenarios 11 & 12: Preserves ICU & libc locale/encoding on replacement DB and fails before cutover on incompatible locale/provider", async () => {
    // 1. ICU locale provider preservation (fr-FR, UTF8)
    const icuLive = "p3_icu_live";
    const icuRestore = "p3_icu_restore";
    await maint.unsafe(`DROP DATABASE IF EXISTS "${icuLive}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${icuRestore}" WITH (FORCE)`);
    await maint.unsafe(
      `CREATE DATABASE "${icuLive}" OWNER "${SUPER_USER}" TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER icu ICU_LOCALE 'fr-FR'`,
    );

    const icuRes = runRestorePs(`
      $liveSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName '${icuLive}'
      $sql = New-ReplacementDatabaseSql -RestoreDb '${icuRestore}' -Owner '${SUPER_USER}' -LiveSpec $liveSpec
      & $psqlExec 'postgres' $sql
      $restoreSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName '${icuRestore}'
      Assert-ReplacementCatalogParity -LiveSpec $liveSpec -RestoreSpec $restoreSpec -ExpectedOwner '${SUPER_USER}'
      Write-Output "ICU_PARITY_OK:$($restoreSpec.LocProvider):$($restoreSpec.Locale):$($restoreSpec.Encoding)"
    `);
    expect(icuRes.ok, icuRes.stderr).toBe(true);
    expect(icuRes.stdout).toContain("ICU_PARITY_OK:i:fr-FR:UTF8");

    const icuRestoreState = await queryDbState(maint, icuRestore);
    expect(icuRestoreState?.datlocprovider).toBe("i");
    expect(icuRestoreState?.datlocale).toBe("fr-FR");
    expect(icuRestoreState?.encoding).toBe("UTF8");

    // 2. Incompatible locale provider rejected BEFORE cutover
    const badProviderRes = runRestorePs(`
      $fakeSpec = [pscustomobject]@{
        Name = 'bad_src'; Encoding = 'UTF8'; LocProvider = 'z';
        Collate = 'C'; Ctype = 'C'; Locale = ''; IcuRules = ''
      }
      New-ReplacementDatabaseSql -RestoreDb 'p3_never_created' -Owner '${SUPER_USER}' -LiveSpec $fakeSpec
    `);
    expect(badProviderRes.ok).toBe(false);
    expect(badProviderRes.stderr).toMatch(/Unsupported PostgreSQL datlocprovider 'z'/i);

    // 3. Incompatible OS locale rejected by real PG17 BEFORE cutover (live DB untouched)
    const badLocaleRes = runRestorePs(`
      $badSpec = [pscustomobject]@{
        Name = 'bad_locale_src'; Encoding = 'UTF8'; LocProvider = 'c';
        Collate = 'xx_NO_SUCH_LOCALE_999.utf8'; Ctype = 'xx_NO_SUCH_LOCALE_999.utf8'; Locale = ''; IcuRules = ''
      }
      $sql = New-ReplacementDatabaseSql -RestoreDb 'p3_bad_locale_db' -Owner '${SUPER_USER}' -LiveSpec $badSpec
      & $psqlExec 'postgres' $sql
    `);
    expect(badLocaleRes.ok).toBe(false);
    expect(await queryDbState(maint, "p3_bad_locale_db")).toBeNull();
    expect((await queryDbState(maint, icuLive))?.datallowconn).toBe(true);

    await maint.unsafe(`DROP DATABASE IF EXISTS "${icuLive}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${icuRestore}" WITH (FORCE)`);
  });

  it("Scenarios 13, 14, 16, 17: Arrangement A non-superuser restore, MIGRATION_TARGET_DB with --skip-role-provisioning, cutover, OID & TCP auth", async () => {
    const liveDb = "p3_live_a";
    const restoreDb = "p3_live_a_restore_01";
    const preRestoreDb = "p3_live_a_pre_restore_01";

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${restoreDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${preRestoreDb}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${liveDb}" OWNER "${ARR_A_OWNER}" TEMPLATE template0`);

    // 1. Bootstrap roles & memberships for ARR_A_OWNER, prepare pre-0013 schema owned by ARR_A_OWNER, then apply 0013 as ARR_A_OWNER
    await bootstrapRolesAndMemberships(maint, ARR_A_OWNER);
    await provisionRuntimeRoles(maint, { apiPassword: API_PASS, workerPassword: WORKER_PASS });
    const liveInitSuper = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    try {
      await liveInitSuper`CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`;
      await liveInitSuper`CREATE TABLE IF NOT EXISTS schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`;
      const preFiles = (await readdir(migrationsDir))
        .filter((f) => f.endsWith(".sql") && f < "0013_")
        .sort();
      for (const file of preFiles) {
        const sqlText = await readFile(path.join(migrationsDir, file), "utf8");
        await liveInitSuper.begin(async (tx) => {
          await tx.unsafe(sqlText);
          await tx`INSERT INTO schema_migrations (filename) VALUES (${file})`;
        });
      }
      await liveInitSuper.unsafe(`
        DO $$
        DECLARE v_rec record;
        BEGIN
          FOR v_rec IN
            SELECT c.relname FROM pg_catalog.pg_class c
            INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind = 'r'
          LOOP
            EXECUTE pg_catalog.format('ALTER TABLE public.%I OWNER TO %I', v_rec.relname, '${ARR_A_OWNER}');
          END LOOP;
          FOR v_rec IN
            SELECT p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
            FROM pg_catalog.pg_proc p
            INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public'
              AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
          LOOP
            EXECUTE pg_catalog.format('ALTER FUNCTION public.%I(%s) OWNER TO %I', v_rec.proname, v_rec.args, '${ARR_A_OWNER}');
          END LOOP;
        END
        $$;
      `);
      await liveInitSuper.unsafe(`REVOKE ipa_learner_reader FROM "${SUPER_USER}"`);
    } finally {
      await liveInitSuper.end();
    }
    const initRun = await runMigrateService(makeMigrationEnv(dbUrl(ARR_A_OWNER, ARR_A_PASS, liveDb)), {
      skipRoleProvisioning: true,
    });
    expect(initRun.migrationOwner).toBe(ARR_A_OWNER);

    const liveOid = (await queryDbState(maint, liveDb))!.oid;
    execSync(
      `docker exec ${CONTAINER_NAME} pg_dump -Fc -U ${ARR_A_OWNER} -d ${liveDb} -f /tmp/p3_a.dump`,
      { stdio: "pipe" },
    );

    // 2. Trusted bootstrap creates replacement DB owned by ARR_A_OWNER, installs vector, reasserts memberships
    const prepA = runRestorePs(`
      $liveSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName '${liveDb}'
      $createSql = New-ReplacementDatabaseSql -RestoreDb '${restoreDb}' -Owner '${ARR_A_OWNER}' -LiveSpec $liveSpec
      & $psqlExec 'postgres' $createSql
      $restoreSpec = Get-DatabaseCatalogSpec -PsqlQuery $psqlQuery -DbName '${restoreDb}'
      Assert-ReplacementCatalogParity -LiveSpec $liveSpec -RestoreSpec $restoreSpec -ExpectedOwner '${ARR_A_OWNER}'
      & $psqlExec '${restoreDb}' 'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;'
      Invoke-BootstrapMembershipReassertion -PsqlExec $psqlExec -MigrationOwner '${ARR_A_OWNER}'
    `);
    expect(prepA.ok, prepA.stderr).toBe(true);
    const restoreOid = (await queryDbState(maint, restoreDb))!.oid;

    // 3. Non-superuser ARR_A_OWNER executes pg_restore --no-owner --no-privileges --no-comments --exit-on-error
    execSync(
      `docker exec ${CONTAINER_NAME} pg_restore --no-owner --no-privileges --no-comments --exit-on-error -U ${ARR_A_OWNER} -d ${restoreDb} /tmp/p3_a.dump`,
      { stdio: "pipe" },
    );

    // 4. Genuine NOSUPERUSER NOCREATEROLE ARR_A_OWNER executes runMigrateService targeting restoreDb via MIGRATION_TARGET_DB with --skip-role-provisioning!
    const arrAMig = await runMigrateService(
      makeMigrationEnv(dbUrl(ARR_A_OWNER, ARR_A_PASS, liveDb), restoreDb),
      { skipRoleProvisioning: true },
    );
    expect(arrAMig.arrangement).toBe("A");
    expect(arrAMig.sessionUser).toBe(ARR_A_OWNER);
    expect(arrAMig.migrationOwner).toBe(ARR_A_OWNER);
    expect(arrAMig.roleProvisioningExecuted).toBe(false);
    expect(arrAMig.posture.databaseName).toBe(restoreDb);
    expect(arrAMig.posture.checks.tablePrivilegeMatrix).toBe("verified");
    expect(arrAMig.posture.checks.columnPrivilegeMatrix).toBe("verified");
    expect(arrAMig.posture.checks.runtimePasswordCatalog).toBe("requires_trusted_bootstrap");

    // 5. Trusted bootstrap executes cutover state machine
    const cutA = runRestorePs(`
      Invoke-CutoverStateMachine -PsqlExec $psqlExec -PsqlQuery $psqlQuery \`
        -LiveDb '${liveDb}' -RestoreDb '${restoreDb}' -PreRestoreDb '${preRestoreDb}' \`
        -ExpectedLiveOid '${liveOid}' -ExpectedRestoreOid '${restoreOid}' | Out-Null
    `);
    expect(cutA.ok, cutA.stderr).toBe(true);

    // 6. Verify OIDs, datallowconn, superuser posture verification, and real TCP login as ipa_api & ipa_worker
    expect((await queryDbState(maint, liveDb))?.oid).toBe(restoreOid);
    expect((await queryDbState(maint, liveDb))?.datallowconn).toBe(true);
    expect((await queryDbState(maint, preRestoreDb))?.oid).toBe(liveOid);
    expect((await queryDbState(maint, preRestoreDb))?.datallowconn).toBe(false);

    const postSuperA = postgres(dbUrl(SUPER_USER, SUPER_PASS, liveDb), { max: 1 });
    try {
      const posture = await verifyDatabaseSecurityPosture(postSuperA, {
        allowLearnerTestRole: false,
        expectedMigrationOwner: ARR_A_OWNER,
        requireRuntimeLogin: true,
      });
      expect(posture.checks.runtimePasswordCatalog).toBe("verified");
      expect(posture.checks.tablePrivilegeMatrix).toBe("verified");
    } finally {
      await postSuperA.end();
    }

    const apiA = postgres(dbUrl("ipa_api", API_PASS, liveDb), { max: 1 });
    const workerA = postgres(dbUrl("ipa_worker", WORKER_PASS, liveDb), { max: 1 });
    try {
      await assertDatabaseIdentity(apiA, "ipa_api");
      await assertDatabaseIdentity(workerA, "ipa_worker");
    } finally {
      await apiA.end();
      await workerA.end();
    }

    await maint.unsafe(`DROP DATABASE IF EXISTS "${liveDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE IF EXISTS "${preRestoreDb}" WITH (FORCE)`);
  });
});
