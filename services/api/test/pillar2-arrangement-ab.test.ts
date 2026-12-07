import { execSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyMigrations } from "../scripts/migrate.js";
import { provisionRuntimeRoles } from "../scripts/provision-roles.js";
import {
  assertBootstrapRoleAndMembershipPrerequisites,
  bootstrapRolesAndMemberships,
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
} from "../scripts/reconcile-privileges.js";
import { parseMigrateServiceArgs, runMigrateService } from "../scripts/run-migrate-service.js";
import { assertDatabaseIdentity } from "../src/db/client.js";
import type { MigrationEnv } from "../src/env.js";

const CONTAINER_NAME = "ipa-pillar2-pg17";
const PG_PORT = 5439;
const SUPER_USER = "postgres";
const SUPER_PASS = "pillar2_super_pass_2026";
const API_PASS = "Pillar2ApiPass!2026";
const WORKER_PASS = "Pillar2WorkerPass!2026";
const OWNER_A_ROLE = "ipa_arr_a_owner";
const OWNER_A_PASS = "Pillar2ArrAOwner!2026";
const OWNER_B_ROLE = "ipa_arr_b_owner";
const OWNER_B_PASS = "Pillar2ArrBOwner!2026";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, "../../../database/migrations");

function dbUrl(user: string, pass: string, dbName: string): string {
  return `postgresql://${user}:${encodeURIComponent(pass)}@127.0.0.1:${PG_PORT}/${dbName}`;
}

function makeMigrationEnv(url: string): MigrationEnv {
  return {
    MIGRATION_DATABASE_URL: url,
    MIGRATION_TARGET_DB: undefined,
    POSTGRES_API_PASSWORD: API_PASS,
    POSTGRES_WORKER_PASSWORD: WORKER_PASS,
    SEED_FORMATEUR_NAME: "Formateur Pillar2",
    SEED_FORMATEUR_USERNAME: "formateur_p2",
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
    throw new Error("Isolated Pillar 2 PG17 container did not become ready within 30s");
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Applies migrations 0001..0012 into `dbName` and transfers all non-view/non-extension
 * objects in `public` (all 31 pre-0013 tables + non-extension functions) to `ownerRole`,
 * simulating an existing pre-0013 database owned by `ownerRole`.
 */
async function preparePre0013Database(
  maint: postgres.Sql,
  dbName: string,
  ownerRole: string,
): Promise<void> {
  await maint.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await maint.unsafe(`CREATE DATABASE "${dbName}" OWNER "${ownerRole}" TEMPLATE template0`);

  const dbSuper = postgres(dbUrl(SUPER_USER, SUPER_PASS, dbName), { max: 1 });
  try {
    await dbSuper`CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public`;
    await dbSuper`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;

    const files = (await readdir(migrationsDir))
      .filter((f) => f.endsWith(".sql") && f < "0013_")
      .sort();

    for (const file of files) {
      const content = await readFile(path.join(migrationsDir, file), "utf8");
      await dbSuper.begin(async (tx) => {
        await tx.unsafe(content);
        await tx`INSERT INTO schema_migrations (filename) VALUES (${file})`;
      });
    }

    // Transfer ownership of all pre-0013 tables and non-extension functions in public to ownerRole
    // (preserving learner_eligible_source_chunks owned by ipa_learner_view_owner)
    await dbSuper.unsafe(`
      DO $$
      DECLARE
        v_rec record;
      BEGIN
        FOR v_rec IN
          SELECT c.relname
          FROM pg_catalog.pg_class c
          INNER JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r'
        LOOP
          EXECUTE pg_catalog.format('ALTER TABLE public.%I OWNER TO %I', v_rec.relname, '${ownerRole}');
        END LOOP;

        FOR v_rec IN
          SELECT p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid) AS args
          FROM pg_catalog.pg_proc p
          INNER JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public'
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e'
            )
        LOOP
          EXECUTE pg_catalog.format('ALTER FUNCTION public.%I(%s) OWNER TO %I', v_rec.proname, v_rec.args, '${ownerRole}');
        END LOOP;
      END
      $$;
    `);

    // Revoke 0012:69 ipa_learner_reader membership from bootstrap superuser so cluster pg_auth_members stays clean
    await dbSuper.unsafe(`REVOKE ipa_learner_reader FROM "${SUPER_USER}"`);
  } finally {
    await dbSuper.end();
  }
}

async function snapshotClusterRolesAndMemberships(client: postgres.Sql): Promise<string> {
  const roles = await client<Array<Record<string, unknown>>>`
    SELECT
      rolname::text AS rolname,
      rolsuper,
      rolinherit,
      rolcreaterole,
      rolcreatedb,
      rolcanlogin,
      rolreplication,
      rolbypassrls
    FROM pg_catalog.pg_roles
    WHERE rolname NOT LIKE 'pg_%'
    ORDER BY rolname
  `;
  const memberships = await client<Array<Record<string, unknown>>>`
    SELECT
      r.rolname::text AS role_name,
      m.rolname::text AS member_name,
      am.inherit_option,
      am.set_option,
      am.admin_option
    FROM pg_catalog.pg_auth_members am
    INNER JOIN pg_catalog.pg_roles r ON r.oid = am.roleid
    INNER JOIN pg_catalog.pg_roles m ON m.oid = am.member
    WHERE r.rolname NOT LIKE 'pg_%' AND m.rolname NOT LIKE 'pg_%'
    ORDER BY r.rolname, m.rolname, am.inherit_option, am.set_option, am.admin_option
  `;
  return JSON.stringify({ roles, memberships });
}

describe("Pillar 2 Hardening — Option A: Arrangement B (Bootstrap Superuser) & Arrangement A (Non-Superuser) on Real PG17", () => {
  let maint: postgres.Sql;
  let migration0013Sql: string;

  beforeAll(async () => {
    migration0013Sql = await readFile(
      path.join(migrationsDir, "0013_pedagogical_plan_and_role_isolation.sql"),
      "utf8",
    );

    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // ignore if absent
    }

    execSync(
      `docker run --rm -d --name ${CONTAINER_NAME} -e POSTGRES_USER=${SUPER_USER} -e POSTGRES_PASSWORD=${SUPER_PASS} -e POSTGRES_DB=postgres -p 127.0.0.1:${PG_PORT}:5432 pgvector/pgvector:0.8.0-pg17`,
      { stdio: "pipe" },
    );

    const maintUrl = dbUrl(SUPER_USER, SUPER_PASS, "postgres");
    await waitForPostgres(maintUrl);
    maint = postgres(maintUrl, { max: 1 });

    // Create dedicated genuine NOSUPERUSER NOCREATEROLE migration owners for Arrangement A & Split-Owner B
    await maint.unsafe(`
      CREATE ROLE "${OWNER_A_ROLE}"
        LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
        PASSWORD '${OWNER_A_PASS}';
      CREATE ROLE "${OWNER_B_ROLE}"
        LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS
        PASSWORD '${OWNER_B_PASS}';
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

  it("validates explicit CLI flag parsing in run-migrate-service.ts (fail-closed on unknown flags)", () => {
    expect(parseMigrateServiceArgs([])).toEqual({
      skipRoleProvisioning: false,
      migrationOwner: undefined,
    });
    expect(parseMigrateServiceArgs(["--skip-role-provisioning"])).toEqual({
      skipRoleProvisioning: true,
      migrationOwner: undefined,
    });
    expect(
      parseMigrateServiceArgs(["--skip-role-provisioning", "--migration-owner=ipa_arr_a_owner"]),
    ).toEqual({
      skipRoleProvisioning: true,
      migrationOwner: "ipa_arr_a_owner",
    });
    expect(() => parseMigrateServiceArgs(["--unknown-flag"])).toThrow(/Unknown CLI option/i);
    expect(() => parseMigrateServiceArgs(["--migration-owner=bad-ident;DROP"])).toThrow(/Invalid --migration-owner/i);
  });

  it("Test C (missing role prerequisite): Arrangement A fails closed when a required C2 role does not exist (zero role/membership DDL executed)", async () => {
    const dbName = "arr_a_missing_role";
    await preparePre0013Database(maint, dbName, OWNER_A_ROLE);

    // Explicitly remove ipa_api / ipa_worker / ipa_lock_helper_owner if present; keep only 0012's 2 learner roles
    // and ensure ipa_lock_helper_owner is absent in this fresh cluster before Test A creates it
    const [existsLockOwner] = await maint<Array<{ exists: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_lock_helper_owner') AS exists
    `;
    expect(existsLockOwner?.exists).toBe(false);

    const beforeSnapshot = await snapshotClusterRolesAndMemberships(maint);
    const ownerClient = postgres(dbUrl(OWNER_A_ROLE, OWNER_A_PASS, dbName), { max: 1 });
    try {
      // Verify genuine non-superuser identity
      const [id] = await ownerClient<
        Array<{ cu: string; su: string; rolsuper: boolean; rolcreaterole: boolean }>
      >`
        SELECT current_user::text AS cu, session_user::text AS su, r.rolsuper, r.rolcreaterole
        FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
      `;
      expect(id).toEqual({
        cu: OWNER_A_ROLE,
        su: OWNER_A_ROLE,
        rolsuper: false,
        rolcreaterole: false,
      });

      // 1. Direct Migration 0013 fails closed with actionable Arrangement A diagnostic
      await expect(
        ownerClient.begin(async (tx) => {
          await tx.unsafe(migration0013Sql);
        }),
      ).rejects.toThrow(/MIGRATION_0013_ARRANGEMENT_A_PREREQUISITE_FAILED.*required role "ipa_api" is missing/i);

      // 2. Shared prerequisite verifier fails closed
      await expect(
        assertBootstrapRoleAndMembershipPrerequisites(ownerClient, OWNER_A_ROLE, {
          requireRuntimeLogin: true,
        }),
      ).rejects.toThrow(/required role "ipa_api" does not exist/i);

      // 3. runMigrateService with --skip-role-provisioning fails closed BEFORE any migration
      await expect(
        runMigrateService(makeMigrationEnv(dbUrl(OWNER_A_ROLE, OWNER_A_PASS, dbName)), {
          skipRoleProvisioning: true,
        }),
      ).rejects.toThrow(/required role "ipa_api" does not exist/i);

      // 4. Verify 0013 was NOT applied and cluster role/membership state is 100% unchanged
      const applied = await ownerClient<Array<{ filename: string }>>`
        SELECT filename FROM public.schema_migrations WHERE filename LIKE '0013_%'
      `;
      expect(applied).toHaveLength(0);
    } finally {
      await ownerClient.end();
    }

    const afterSnapshot = await snapshotClusterRolesAndMemberships(maint);
    expect(afterSnapshot).toBe(beforeSnapshot);
    await maint.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);
  });

  it("Test A — Arrangement B (Trusted Bootstrap / Superuser): single-owner & split-owner flows, full posture verification & idempotency", async () => {
    // --- A1: Standard single-owner superuser Arrangement B ---
    const singleDb = "arr_b_single";
    await maint.unsafe(`DROP DATABASE IF EXISTS "${singleDb}" WITH (FORCE)`);
    await maint.unsafe(`CREATE DATABASE "${singleDb}" OWNER "${SUPER_USER}" TEMPLATE template0`);

    const singleUrl = dbUrl(SUPER_USER, SUPER_PASS, singleDb);
    const firstRun = await runMigrateService(makeMigrationEnv(singleUrl), {
      skipRoleProvisioning: false,
    });

    expect(firstRun.arrangement).toBe("B");
    expect(firstRun.sessionUser).toBe(SUPER_USER);
    expect(firstRun.migrationOwner).toBe(SUPER_USER);
    expect(firstRun.roleProvisioningExecuted).toBe(true);
    expect(firstRun.appliedMigrations.length).toBeGreaterThanOrEqual(13);
    expect(firstRun.posture.auditedTableCount).toBe(33);
    expect(firstRun.posture.auditedPrincipalCount).toBe(6);
    expect(firstRun.posture.runtimePasswordCatalogChecked).toBe(true);
    expect(firstRun.posture.checks.tablePrivilegeMatrix).toBe("verified");
    expect(firstRun.posture.checks.columnPrivilegeMatrix).toBe("verified");
    expect(firstRun.posture.checks.runtimePasswordCatalog).toBe("verified");

    // Real TCP runtime connections authenticate as ipa_api and ipa_worker
    const apiClient = postgres(dbUrl("ipa_api", API_PASS, singleDb), { max: 1 });
    const workerClient = postgres(dbUrl("ipa_worker", WORKER_PASS, singleDb), { max: 1 });
    try {
      await assertDatabaseIdentity(apiClient, "ipa_api");
      await assertDatabaseIdentity(workerClient, "ipa_worker");
    } finally {
      await apiClient.end();
      await workerClient.end();
    }

    // Repeat full Arrangement B pipeline to verify idempotency
    const secondRun = await runMigrateService(makeMigrationEnv(singleUrl), {
      skipRoleProvisioning: false,
    });
    expect(secondRun.appliedMigrations).toHaveLength(0);
    expect(secondRun.roleProvisioningExecuted).toBe(true);
    expect(secondRun.seededCreated).toBe(false);
    expect(secondRun.posture.runtimePasswordCatalogChecked).toBe(true);

    // Clean up single-owner memberships before split-owner Arrangement B test
    await maint.unsafe(`DROP DATABASE "${singleDb}" WITH (FORCE)`);
    await maint.unsafe(`REVOKE ipa_lock_helper_owner, ipa_learner_view_owner FROM "${SUPER_USER}"`);

    // --- A2: Split-owner Arrangement B (bootstrap superuser + SET LOCAL ROLE ipa_arr_b_owner) ---
    const splitDb = "arr_b_split";
    await preparePre0013Database(maint, splitDb, OWNER_B_ROLE);

    const splitUrl = dbUrl(SUPER_USER, SUPER_PASS, splitDb);
    const splitRun = await runMigrateService(makeMigrationEnv(splitUrl), {
      skipRoleProvisioning: false,
      migrationOwner: OWNER_B_ROLE,
    });

    expect(splitRun.arrangement).toBe("B");
    expect(splitRun.sessionUser).toBe(SUPER_USER);
    expect(splitRun.migrationOwner).toBe(OWNER_B_ROLE);
    expect(splitRun.appliedMigrations).toEqual(["0013_pedagogical_plan_and_role_isolation.sql"]);
    expect(splitRun.posture.auditedTableCount).toBe(33);
    expect(splitRun.posture.runtimePasswordCatalogChecked).toBe(true);

    // Repeat split-owner reconcile + posture check for idempotency
    const splitRepeat = await runMigrateService(makeMigrationEnv(splitUrl), {
      skipRoleProvisioning: false,
      migrationOwner: OWNER_B_ROLE,
    });
    expect(splitRepeat.appliedMigrations).toHaveLength(0);
    expect(splitRepeat.migrationOwner).toBe(OWNER_B_ROLE);

    // Clean up split-owner DB & memberships before Arrangement A tests
    await maint.unsafe(`DROP DATABASE "${splitDb}" WITH (FORCE)`);
    await maint.unsafe(`REVOKE ipa_lock_helper_owner, ipa_learner_view_owner FROM "${OWNER_B_ROLE}"`);
  });

  it("Test B — Arrangement A Success: genuine NOSUPERUSER NOCREATEROLE owner runs Migration 0013, reconciliation & verification with zero role DDL", async () => {
    const dbName = "arr_a_success";
    await preparePre0013Database(maint, dbName, OWNER_A_ROLE);

    // Trusted bootstrap pre-provisions all 5 roles, exact 2 memberships, revokes stale ipa_learner_reader, and sets runtime LOGIN/passwords
    await bootstrapRolesAndMemberships(maint, OWNER_A_ROLE);
    await provisionRuntimeRoles(maint, {
      apiPassword: API_PASS,
      workerPassword: WORKER_PASS,
    });

    const beforeSnapshot = await snapshotClusterRolesAndMemberships(maint);
    const ownerUrl = dbUrl(OWNER_A_ROLE, OWNER_A_PASS, dbName);
    const ownerClient = postgres(ownerUrl, { max: 1 });

    try {
      // 1. Verify genuine NOSUPERUSER NOCREATEROLE identity on the live PG17 connection
      const [id] = await ownerClient<
        Array<{ cu: string; su: string; rolsuper: boolean; rolcreaterole: boolean }>
      >`
        SELECT current_user::text AS cu, session_user::text AS su, r.rolsuper, r.rolcreaterole
        FROM pg_catalog.pg_roles r WHERE r.rolname = current_user
      `;
      expect(id).toEqual({
        cu: OWNER_A_ROLE,
        su: OWNER_A_ROLE,
        rolsuper: false,
        rolcreaterole: false,
      });

      // 2. Without --skip-role-provisioning, runMigrateService MUST fail closed (never silently skip!)
      await expect(
        runMigrateService(makeMigrationEnv(ownerUrl), { skipRoleProvisioning: false }),
      ).rejects.toThrow(/Role provisioning requires trusted bootstrap \(superuser\) privileges.*--skip-role-provisioning/i);

      // Direct provisionRuntimeRoles call as non-superuser also fails closed
      await expect(
        provisionRuntimeRoles(ownerClient, { apiPassword: API_PASS, workerPassword: WORKER_PASS }),
      ).rejects.toThrow(/requires trusted bootstrap \(superuser\) privileges/i);

      // Confirm 0013 is still unapplied after default-mode rejection
      const preApplied = await ownerClient<Array<{ filename: string }>>`
        SELECT filename FROM public.schema_migrations WHERE filename LIKE '0013_%'
      `;
      expect(preApplied).toHaveLength(0);

      // 3. With explicit --skip-role-provisioning (Arrangement A), Migration 0013 + reconcile + seed + verify succeed!
      const cliOpts = parseMigrateServiceArgs(["--skip-role-provisioning"]);
      const runResult = await runMigrateService(makeMigrationEnv(ownerUrl), cliOpts);

      expect(runResult.arrangement).toBe("A");
      expect(runResult.sessionUser).toBe(OWNER_A_ROLE);
      expect(runResult.migrationOwner).toBe(OWNER_A_ROLE);
      expect(runResult.roleProvisioningExecuted).toBe(false);
      expect(runResult.appliedMigrations).toEqual(["0013_pedagogical_plan_and_role_isolation.sql"]);
      expect(runResult.posture.auditedTableCount).toBe(33);
      expect(runResult.posture.auditedPrincipalCount).toBe(6);
      expect(runResult.posture.migrationOwner).toBe(OWNER_A_ROLE);
      // PG17 restricts pg_catalog.pg_authid to superusers; rolcanlogin=true is still verified via pg_roles
      // while runtimePasswordCatalog is explicitly marked requires_trusted_bootstrap (never silently "verified")
      expect(runResult.posture.runtimePasswordCatalogChecked).toBe(false);
      expect(runResult.posture.checks).toEqual({
        tablePrivilegeMatrix: "verified",
        columnPrivilegeMatrix: "verified",
        roleAttributes: "verified",
        runtimePasswordCatalog: "requires_trusted_bootstrap",
        databaseAndSchemaBoundaries: "verified",
        securityDefinerRoutines: "verified",
        ownershipBoundaries: "verified",
        defaultPrivileges: "verified",
        sequenceInventoryAndAcls: "verified",
        learnerViewAndIsolation: "verified",
        securityTriggersAndConstraints: "verified",
        roleSettings: "verified",
      });

      // 4. Repeat reconcileDatabasePrivileges & verifyDatabaseSecurityPosture directly as non-superuser (idempotent)
      const recon = await reconcileDatabasePrivileges(ownerClient);
      expect(recon.migrationOwner).toBe(OWNER_A_ROLE);

      const posture = await verifyDatabaseSecurityPosture(ownerClient, {
        allowLearnerTestRole: false,
        expectedMigrationOwner: OWNER_A_ROLE,
        requireRuntimeLogin: true,
      });
      expect(posture.auditedTableCount).toBe(33);

      // 5. Verify helper function ownership, Phase 2A EXECUTE grants, and Phase 2B learner view ownership
      const [helperCheck] = await ownerClient<
        Array<{
          assert_owner: string;
          stage5_owner: string;
          api_exec_assert: boolean;
          worker_exec_assert: boolean;
          api_exec_stage5: boolean;
          worker_exec_stage5: boolean;
        }>
      >`
        SELECT
          (SELECT r.rolname::text FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
            WHERE p.oid = 'ipa_internal.assert_curriculum_version_approved_for_share(uuid)'::regprocedure) AS assert_owner,
          (SELECT r.rolname::text FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles r ON r.oid = p.proowner
            WHERE p.oid = 'ipa_internal.lock_and_verify_plan_stage5_context(uuid,uuid,integer,uuid,uuid[])'::regprocedure) AS stage5_owner,
          has_function_privilege('ipa_api', 'ipa_internal.assert_curriculum_version_approved_for_share(uuid)'::regprocedure, 'EXECUTE') AS api_exec_assert,
          has_function_privilege('ipa_worker', 'ipa_internal.assert_curriculum_version_approved_for_share(uuid)'::regprocedure, 'EXECUTE') AS worker_exec_assert,
          has_function_privilege('ipa_api', 'ipa_internal.lock_and_verify_plan_stage5_context(uuid,uuid,integer,uuid,uuid[])'::regprocedure, 'EXECUTE') AS api_exec_stage5,
          has_function_privilege('ipa_worker', 'ipa_internal.lock_and_verify_plan_stage5_context(uuid,uuid,integer,uuid,uuid[])'::regprocedure, 'EXECUTE') AS worker_exec_stage5
      `;
      expect(helperCheck).toEqual({
        assert_owner: "ipa_lock_helper_owner",
        stage5_owner: "ipa_lock_helper_owner",
        api_exec_assert: true,
        worker_exec_assert: true,
        api_exec_stage5: false,
        worker_exec_stage5: true,
      });

      // 6. Verify real runtime TCP login with provisioned passwords against the Arrangement A DB
      const apiClient = postgres(dbUrl("ipa_api", API_PASS, dbName), { max: 1 });
      const workerClient = postgres(dbUrl("ipa_worker", WORKER_PASS, dbName), { max: 1 });
      try {
        await assertDatabaseIdentity(apiClient, "ipa_api");
        await assertDatabaseIdentity(workerClient, "ipa_worker");
      } finally {
        await apiClient.end();
        await workerClient.end();
      }
    } finally {
      await ownerClient.end();
    }

    // 7. Cluster-level pg_roles & pg_auth_members remained 100% identical (zero role/membership DDL by Arrangement A!)
    const afterSnapshot = await snapshotClusterRolesAndMemberships(maint);
    expect(afterSnapshot).toBe(beforeSnapshot);

    // Superuser posture verification also passes on the Arrangement A DB (including pg_authid password check)
    const superDbCheck = postgres(dbUrl(SUPER_USER, SUPER_PASS, dbName), { max: 1 });
    try {
      const superPosture = await verifyDatabaseSecurityPosture(superDbCheck, {
        allowLearnerTestRole: false,
        expectedMigrationOwner: OWNER_A_ROLE,
        requireRuntimeLogin: true,
      });
      expect(superPosture.runtimePasswordCatalogChecked).toBe(true);
      expect(superPosture.checks.runtimePasswordCatalog).toBe("verified");
      expect(superPosture.checks.tablePrivilegeMatrix).toBe("verified");
      expect(superPosture.checks.columnPrivilegeMatrix).toBe("verified");
    } finally {
      await superDbCheck.end();
    }

    await maint.unsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);
  });

  it("Test C — Arrangement A Fail-Closed Matrix: every misconfigured attribute, NOLOGIN violation, stale membership, and wrong membership option fails closed with zero DDL", async () => {
    const preDb = "arr_a_fail_pre0013";
    const postDb = "arr_a_fail_post0013";

    // Prepare ONE pre-0013 DB (to test Migration 0013 failure) and ONE post-0013 DB (to test reconcileDatabasePrivileges failure)
    await preparePre0013Database(maint, preDb, OWNER_A_ROLE);
    await preparePre0013Database(maint, postDb, OWNER_A_ROLE);

    await bootstrapRolesAndMemberships(maint, OWNER_A_ROLE);
    await provisionRuntimeRoles(maint, { apiPassword: API_PASS, workerPassword: WORKER_PASS });

    // Apply 0013 cleanly onto postDb so we can test reconcileDatabasePrivileges fail-closed independently
    const postSetupClient = postgres(dbUrl(OWNER_A_ROLE, OWNER_A_PASS, postDb), { max: 1 });
    try {
      await applyMigrations(postSetupClient);
    } finally {
      await postSetupClient.end();
    }

    interface FailCase {
      name: string;
      corrupt: () => Promise<void>;
      expectedError: RegExp;
      checkMigration0013: boolean;
      checkReconcile: boolean;
      checkMigrateServiceArrA: boolean;
    }

    const cases: FailCase[] = [
      {
        name: "role has incorrect security attribute (ipa_api CREATEDB)",
        corrupt: async () => {
          await maint.unsafe(`ALTER ROLE ipa_api CREATEDB`);
        },
        expectedError: /ipa_api.*invalid security attributes/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "role has incorrect security attribute (ipa_worker BYPASSRLS)",
        corrupt: async () => {
          await maint.unsafe(`ALTER ROLE ipa_worker BYPASSRLS`);
        },
        expectedError: /ipa_worker.*invalid security attributes/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "internal role unexpectedly has LOGIN (ipa_lock_helper_owner LOGIN)",
        corrupt: async () => {
          await maint.unsafe(`ALTER ROLE ipa_lock_helper_owner LOGIN`);
        },
        expectedError: /ipa_lock_helper_owner.*must have NOLOGIN/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "v_owner is a member of ipa_learner_reader",
        corrupt: async () => {
          await maint.unsafe(`GRANT ipa_learner_reader TO "${OWNER_A_ROLE}"`);
        },
        expectedError: /must not be a member of "ipa_learner_reader"/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "helper-owner membership is missing (ipa_lock_helper_owner revoked)",
        corrupt: async () => {
          await maint.unsafe(`REVOKE ipa_lock_helper_owner FROM "${OWNER_A_ROLE}"`);
        },
        expectedError: /ipa_lock_helper_owner/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "helper-owner membership has inherit_option = true",
        corrupt: async () => {
          await maint.unsafe(`REVOKE ipa_lock_helper_owner FROM "${OWNER_A_ROLE}"`);
          await maint.unsafe(
            `GRANT ipa_lock_helper_owner TO "${OWNER_A_ROLE}" WITH INHERIT TRUE, SET TRUE, ADMIN FALSE`,
          );
        },
        expectedError: /ipa_lock_helper_owner.*(INHERIT FALSE|inherit=true)/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "helper-owner membership has set_option = false",
        corrupt: async () => {
          await maint.unsafe(`REVOKE ipa_learner_view_owner FROM "${OWNER_A_ROLE}"`);
          await maint.unsafe(
            `GRANT ipa_learner_view_owner TO "${OWNER_A_ROLE}" WITH INHERIT FALSE, SET FALSE, ADMIN FALSE`,
          );
        },
        expectedError: /ipa_learner_view_owner.*(SET TRUE|set=false)/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "helper-owner membership has admin_option = true",
        corrupt: async () => {
          await maint.unsafe(`REVOKE ipa_lock_helper_owner FROM "${OWNER_A_ROLE}"`);
          await maint.unsafe(
            `GRANT ipa_lock_helper_owner TO "${OWNER_A_ROLE}" WITH INHERIT FALSE, SET TRUE, ADMIN TRUE`,
          );
        },
        expectedError: /ipa_lock_helper_owner.*(ADMIN FALSE|admin=true)/i,
        checkMigration0013: true,
        checkReconcile: true,
        checkMigrateServiceArrA: true,
      },
      {
        name: "runtime role lacks LOGIN (ipa_worker NOLOGIN) during Arrangement A migrate service",
        corrupt: async () => {
          await maint.unsafe(`ALTER ROLE ipa_worker NOLOGIN`);
        },
        expectedError: /runtime role "ipa_worker" must have LOGIN enabled/i,
        checkMigration0013: false, // 0013 itself allows NOLOGIN before provision-roles
        checkReconcile: false,
        checkMigrateServiceArrA: true,
      },
    ];

    const preClient = postgres(dbUrl(OWNER_A_ROLE, OWNER_A_PASS, preDb), { max: 1 });
    const postClient = postgres(dbUrl(OWNER_A_ROLE, OWNER_A_PASS, postDb), { max: 1 });
    try {
      for (const tc of cases) {
        // Reset cluster back to valid trusted bootstrap baseline before each independent case
        await bootstrapRolesAndMemberships(maint, OWNER_A_ROLE);
        await provisionRuntimeRoles(maint, { apiPassword: API_PASS, workerPassword: WORKER_PASS });

        // Inject exact single defect
        await tc.corrupt();
        const snapshotBefore = await snapshotClusterRolesAndMemberships(maint);

        if (tc.checkMigration0013) {
          await expect(
            preClient.begin(async (tx) => {
              await tx.unsafe(migration0013Sql);
            }),
            `[${tc.name}] Migration 0013 should fail closed`,
          ).rejects.toThrow(tc.expectedError);
        }

        if (tc.checkReconcile) {
          await expect(
            reconcileDatabasePrivileges(postClient),
            `[${tc.name}] reconcileDatabasePrivileges should fail closed`,
          ).rejects.toThrow(tc.expectedError);
        }

        if (tc.checkMigrateServiceArrA) {
          await expect(
            runMigrateService(makeMigrationEnv(dbUrl(OWNER_A_ROLE, OWNER_A_PASS, preDb)), {
              skipRoleProvisioning: true,
            }),
            `[${tc.name}] runMigrateService(--skip-role-provisioning) should fail closed`,
          ).rejects.toThrow(tc.expectedError);
        }

        // Assert zero mutation to pg_roles / pg_auth_members and 0013 not recorded
        const snapshotAfter = await snapshotClusterRolesAndMemberships(maint);
        expect(snapshotAfter, `[${tc.name}] must not mutate roles or memberships`).toBe(
          snapshotBefore,
        );
        const applied = await preClient<Array<{ filename: string }>>`
          SELECT filename FROM public.schema_migrations WHERE filename LIKE '0013_%'
        `;
        expect(applied, `[${tc.name}] must not record 0013`).toHaveLength(0);
      }

      // Bonus check: superuser verifyDatabaseSecurityPosture fails closed if ipa_api has NULL password
      await bootstrapRolesAndMemberships(maint, OWNER_A_ROLE);
      await provisionRuntimeRoles(maint, { apiPassword: API_PASS, workerPassword: WORKER_PASS });
      await maint.unsafe(`ALTER ROLE ipa_api PASSWORD NULL`);
      const superPost = postgres(dbUrl(SUPER_USER, SUPER_PASS, postDb), { max: 1 });
      try {
        await expect(
          verifyDatabaseSecurityPosture(superPost, {
            allowLearnerTestRole: false,
            expectedMigrationOwner: OWNER_A_ROLE,
            requireRuntimeLogin: true,
          }),
        ).rejects.toThrow(/runtime role "ipa_api" has no password configured/i);
      } finally {
        await superPost.end();
      }
    } finally {
      await preClient.end();
      await postClient.end();
    }

    await maint.unsafe(`DROP DATABASE "${preDb}" WITH (FORCE)`);
    await maint.unsafe(`DROP DATABASE "${postDb}" WITH (FORCE)`);
  });
});
