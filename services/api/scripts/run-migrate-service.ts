#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { createDbFromUrl, resolveMigrationDatabaseUrl } from "../src/db/client.js";
import { loadMigrationEnv, type MigrationEnv } from "../src/env.js";
import { applyMigrations } from "./migrate.js";
import { provisionRuntimeRoles } from "./provision-roles.js";
import {
  assertBootstrapRoleAndMembershipPrerequisites,
  bootstrapRolesAndMemberships,
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
  type SecurityPostureSummary,
} from "./reconcile-privileges.js";
import { seedFormateurAccount } from "./seed.js";

export interface MigrateServiceCliOptions {
  /**
   * Explicit Arrangement A boundary flag (--skip-role-provisioning).
   * Selects the non-superuser operational responsibility boundary: skips cluster-level
   * role/password provisioning while strictly verifying trusted-bootstrap prerequisites
   * before running migrations, reconciliation, seeding, and posture verification.
   */
  skipRoleProvisioning: boolean;
  /**
   * Optional explicit migration owner (--migration-owner=<role>) for Arrangement B
   * split-owner execution (bootstrap superuser using SET LOCAL ROLE <role>).
   */
  migrationOwner?: string;
}

export interface MigrateServiceRunResult {
  arrangement: "A" | "B";
  sessionUser: string;
  migrationOwner: string;
  appliedMigrations: string[];
  roleProvisioningExecuted: boolean;
  seededCreated: boolean;
  posture: SecurityPostureSummary;
}

export function parseMigrateServiceArgs(argv: string[]): MigrateServiceCliOptions {
  let skipRoleProvisioning = false;
  let migrationOwner: string | undefined;

  for (const arg of argv) {
    if (arg === "--skip-role-provisioning") {
      skipRoleProvisioning = true;
    } else if (arg.startsWith("--migration-owner=")) {
      const value = arg.slice("--migration-owner=".length).trim();
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value)) {
        throw new Error(`Invalid --migration-owner value: "${value}"`);
      }
      migrationOwner = value;
    } else {
      throw new Error(
        `Unknown CLI option for run-migrate-service: "${arg}". Supported options: --skip-role-provisioning, --migration-owner=<role>.`,
      );
    }
  }

  return { skipRoleProvisioning, migrationOwner };
}

/**
 * Dedicated one-shot `migrate` service workflow (ADR-10 Decision 5, 7, 10 + Pillar 2 Option A).
 *
 * - Arrangement B (default, trusted bootstrap / superuser):
 *   1. Verify live superuser identity (fail closed if non-superuser without --skip-role-provisioning)
 *   2. Optional split-owner role/membership bootstrap when --migration-owner differs from session_user
 *   3. applyMigrations
 *   4. reconcileDatabasePrivileges (Phase 1 -> 2A -> 2B)
 *   5. provisionRuntimeRoles (POSTGRES_API_PASSWORD / POSTGRES_WORKER_PASSWORD -> LOGIN)
 *   6. seedFormateurAccount (atomic, idempotent)
 *   7. verifyDatabaseSecurityPosture (fail-closed, requireRuntimeLogin=true)
 *
 * - Arrangement A (explicit --skip-role-provisioning):
 *   1. Verify live session identity and strict bootstrap prerequisites BEFORE any DDL
 *      (all 5 roles, attributes, NOLOGIN internal roles, runtime LOGIN, exact memberships)
 *   2. Execute zero role/membership provisioning DDL
 *   3. applyMigrations
 *   4. reconcileDatabasePrivileges (non-superuser Phase 1 -> 2A -> 2B)
 *   5. seedFormateurAccount (atomic, idempotent)
 *   6. verifyDatabaseSecurityPosture (fail-closed, requireRuntimeLogin=true)
 */
export async function runMigrateService(
  env: MigrationEnv,
  cliOptions: MigrateServiceCliOptions = { skipRoleProvisioning: false },
): Promise<MigrateServiceRunResult> {
  const targetUrl = resolveMigrationDatabaseUrl(env.MIGRATION_DATABASE_URL, env.MIGRATION_TARGET_DB);
  const { db, client } = createDbFromUrl(targetUrl, { max: 1 });

  try {
    const [identity] = await client<
      Array<{
        current_user: string;
        session_user: string;
        rolsuper: boolean;
        rolcreaterole: boolean;
      }>
    >`
      SELECT
        current_user::text AS current_user,
        session_user::text AS session_user,
        r.rolsuper,
        r.rolcreaterole
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = current_user
    `;
    if (!identity) {
      throw new Error("Unable to resolve live PostgreSQL identity for migrate service.");
    }

    const effectiveOwner = cliOptions.migrationOwner ?? identity.current_user;
    let roleProvisioningExecuted = false;

    if (cliOptions.skipRoleProvisioning) {
      if (!identity.rolsuper && cliOptions.migrationOwner && cliOptions.migrationOwner !== identity.current_user) {
        throw new Error(
          `Arrangement A identity mismatch: non-superuser "${identity.current_user}" cannot target distinct migration owner "${cliOptions.migrationOwner}".`,
        );
      }

      // Fail closed BEFORE any migration or reconciliation if trusted bootstrap is incomplete
      await assertBootstrapRoleAndMembershipPrerequisites(client, effectiveOwner, {
        requireRuntimeLogin: true,
      });
    } else {
      // Default Arrangement B requires trusted bootstrap (superuser) — never silently skip provisioning
      if (!identity.rolsuper) {
        throw new Error(
          `Role provisioning requires trusted bootstrap (superuser) privileges, but MIGRATION_DATABASE_URL connected as non-superuser "${identity.current_user}" (rolsuper=false, rolcreaterole=${identity.rolcreaterole}). Connect via trusted bootstrap (Arrangement B) or complete trusted bootstrap first and run with --skip-role-provisioning (Arrangement A).`,
        );
      }

      // Split-owner Arrangement B: ensure roles & memberships exist before SET LOCAL ROLE runs 0013
      if (effectiveOwner !== identity.current_user) {
        await bootstrapRolesAndMemberships(client, effectiveOwner);
      }
    }

    const applied = await applyMigrations(client, {
      migrationOwner: cliOptions.migrationOwner,
    });
    for (const file of applied) {
      console.log(`[migrate] applied ${file}`);
    }

    const { migrationOwner } = await reconcileDatabasePrivileges(client, {
      migrationOwner: cliOptions.migrationOwner,
    });
    console.log(`[migrate] reconciled 33-table deny-by-default privileges (owner=${migrationOwner})`);

    if (!cliOptions.skipRoleProvisioning) {
      await provisionRuntimeRoles(client, {
        apiPassword: env.POSTGRES_API_PASSWORD,
        workerPassword: env.POSTGRES_WORKER_PASSWORD,
      });
      roleProvisioningExecuted = true;
      console.log("[migrate] provisioned ipa_api and ipa_worker runtime credentials");
    } else {
      console.log(
        "[migrate] Arrangement A (--skip-role-provisioning): skipped cluster-level role provisioning; verified trusted bootstrap prerequisites",
      );
    }

    const seedResult = await seedFormateurAccount(db, {
      name: env.SEED_FORMATEUR_NAME,
      username: env.SEED_FORMATEUR_USERNAME,
      password: env.SEED_FORMATEUR_PASSWORD,
    });
    console.log(
      seedResult.created
        ? `[migrate] seeded Formateur account "${seedResult.username}"`
        : `[migrate] Formateur account "${seedResult.username}" already exists`,
    );

    const posture = await verifyDatabaseSecurityPosture(client, {
      allowLearnerTestRole: false,
      expectedMigrationOwner: migrationOwner,
      requireRuntimeLogin: true,
    });
    console.log(
      `[migrate] verified security posture on "${posture.databaseName}" (owner=${posture.migrationOwner}, tables=${posture.auditedTableCount}, routines=${posture.auditedRoutineCount}, passwordCatalogChecked=${posture.runtimePasswordCatalogChecked})`,
    );

    return {
      arrangement: cliOptions.skipRoleProvisioning ? "A" : "B",
      sessionUser: identity.session_user,
      migrationOwner: posture.migrationOwner,
      appliedMigrations: applied,
      roleProvisioningExecuted,
      seededCreated: seedResult.created,
      posture,
    };
  } finally {
    await client.end();
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const cliOptions = parseMigrateServiceArgs(process.argv.slice(2));
  const env = loadMigrationEnv();
  await runMigrateService(env, cliOptions);
}
