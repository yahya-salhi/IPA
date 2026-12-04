#!/usr/bin/env node
import { createDbFromUrl, resolveMigrationDatabaseUrl } from "../src/db/client.js";
import { loadMigrationEnv } from "../src/env.js";
import { applyMigrations } from "./migrate.js";
import { provisionRuntimeRoles } from "./provision-roles.js";
import {
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
} from "./reconcile-privileges.js";
import { seedFormateurAccount } from "./seed.js";

/**
 * Dedicated one-shot `migrate` service entrypoint (ADR-10 Decision 5, 7, 10).
 * Startup / post-restore pipeline:
 *   1. applyMigrations (Owner)
 *   2. reconcileDatabasePrivileges (Phase 1 -> 2A -> 2B)
 *   3. provisionRuntimeRoles (POSTGRES_API_PASSWORD / POSTGRES_WORKER_PASSWORD -> LOGIN)
 *   4. seedFormateurAccount (atomic, idempotent)
 *   5. verifyDatabaseSecurityPosture (fail-closed)
 */
const env = loadMigrationEnv();
const targetUrl = resolveMigrationDatabaseUrl(env.MIGRATION_DATABASE_URL, env.MIGRATION_TARGET_DB);
const { db, client } = createDbFromUrl(targetUrl, { max: 1 });

try {
  const applied = await applyMigrations(client);
  for (const file of applied) {
    console.log(`[migrate] applied ${file}`);
  }

  const { migrationOwner } = await reconcileDatabasePrivileges(client);
  console.log(`[migrate] reconciled 33-table deny-by-default privileges (owner=${migrationOwner})`);

  await provisionRuntimeRoles(client, {
    apiPassword: env.POSTGRES_API_PASSWORD,
    workerPassword: env.POSTGRES_WORKER_PASSWORD,
  });
  console.log("[migrate] provisioned ipa_api and ipa_worker runtime credentials");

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

  const posture = await verifyDatabaseSecurityPosture(client, { allowLearnerTestRole: false });
  console.log(
    `[migrate] verified security posture on "${posture.databaseName}" (tables=${posture.auditedTableCount}, routines=${posture.auditedRoutineCount})`,
  );
} finally {
  await client.end();
}
