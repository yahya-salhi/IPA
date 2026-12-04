import { execSync } from "node:child_process";
import postgres from "postgres";
import { applyMigrations } from "../scripts/migrate.js";
import { provisionRuntimeRoles } from "../scripts/provision-roles.js";
import {
  reconcileDatabasePrivileges,
  verifyDatabaseSecurityPosture,
} from "../scripts/reconcile-privileges.js";
import {
  TEST_API_PASSWORD,
  TEST_DATABASE_URL,
  TEST_LEARNER_PASSWORD,
  TEST_PG_PORT,
  TEST_WORKER_PASSWORD,
} from "./test-env.js";

const CONTAINER_NAME = "ipa-test-pg";

export default async function setup(): Promise<() => Promise<void>> {
  try {
    execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
  } catch {
    // container not present - fine
  }
  execSync(
    `docker run --rm -d --name ${CONTAINER_NAME} -e POSTGRES_USER=ipa -e POSTGRES_PASSWORD=ipa -e POSTGRES_DB=ipa_test -p 127.0.0.1:${TEST_PG_PORT}:5432 pgvector/pgvector:0.8.0-pg17`,
  );

  const client = postgres(TEST_DATABASE_URL, { max: 1 });
  let ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt += 1) {
    try {
      await client`SELECT 1`;
      ready = true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  if (!ready) {
    throw new Error("test postgres did not become ready within 30s");
  }

  // Real migration + Phase 1/2A/2B reconciliation + real runtime role provisioning (ADR-10 D9)
  await applyMigrations(client);
  await reconcileDatabasePrivileges(client);
  await provisionRuntimeRoles(client, {
    apiPassword: TEST_API_PASSWORD,
    workerPassword: TEST_WORKER_PASSWORD,
  });

  // Provision isolated test-DB-only non-superuser learner test role (ADR-10 D8 Part 2 & D9)
  await client.begin(async (tx) => {
    await tx`SELECT set_config('ipa.test_learner_pw', ${TEST_LEARNER_PASSWORD}, true)`;
    await tx.unsafe(`
      DO $$
      DECLARE
        v_pw text := pg_catalog.current_setting('ipa.test_learner_pw', true);
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'ipa_t8_learner_test') THEN
          EXECUTE pg_catalog.format(
            'CREATE ROLE ipa_t8_learner_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L',
            v_pw
          );
        ELSE
          EXECUTE pg_catalog.format(
            'ALTER ROLE ipa_t8_learner_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L',
            v_pw
          );
        END IF;
        REVOKE ALL ON DATABASE ipa_test FROM ipa_t8_learner_test;
        GRANT CONNECT ON DATABASE ipa_test TO ipa_t8_learner_test;
        GRANT ipa_learner_reader TO ipa_t8_learner_test WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
      END
      $$;
    `);
  });

  await verifyDatabaseSecurityPosture(client, { allowLearnerTestRole: true });
  await client.end();

  return async () => {
    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // already gone
    }
  };
}
