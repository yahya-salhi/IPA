#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { resolveMigrationDatabaseUrl } from "../src/db/client.js";
import { loadMigrationEnv } from "../src/env.js";

export interface ProvisionRolesInput {
  apiPassword: string | undefined;
  workerPassword: string | undefined;
}

const MIN_RUNTIME_PASSWORD_LEN = 12;

/**
 * Validates BOTH runtime passwords BEFORE mutating either role (ADR-10 Decision 7).
 * Never includes password material in error messages or logs.
 */
function validateRuntimePasswords(input: ProvisionRolesInput): {
  apiPassword: string;
  workerPassword: string;
} {
  const apiPassword = input.apiPassword ?? "";
  const workerPassword = input.workerPassword ?? "";

  if (apiPassword.length < MIN_RUNTIME_PASSWORD_LEN || apiPassword.includes("\0")) {
    throw new Error(
      `POSTGRES_API_PASSWORD must be set (minimum ${MIN_RUNTIME_PASSWORD_LEN} characters, no NUL bytes).`,
    );
  }
  if (workerPassword.length < MIN_RUNTIME_PASSWORD_LEN || workerPassword.includes("\0")) {
    throw new Error(
      `POSTGRES_WORKER_PASSWORD must be set (minimum ${MIN_RUNTIME_PASSWORD_LEN} characters, no NUL bytes).`,
    );
  }
  if (apiPassword === workerPassword) {
    throw new Error(
      "POSTGRES_API_PASSWORD and POSTGRES_WORKER_PASSWORD must be distinct runtime credentials.",
    );
  }
  return { apiPassword, workerPassword };
}

/**
 * Synchronizes runtime role passwords and enables LOGIN strictly after Migration 0013
 * defines NOLOGIN ipa_api and ipa_worker (ADR-10 Decision 7).
 *
 * Uses PG's format(%L) via parameterized DO/EXECUTE or parameterized set_config so
 * secrets never appear in SQL string templates or error text.
 */
export async function provisionRuntimeRoles(
  client: postgres.Sql,
  input: ProvisionRolesInput,
): Promise<void> {
  const { apiPassword, workerPassword } = validateRuntimePasswords(input);

  await client.begin(async (tx) => {
    const [caller] = await tx<
      Array<{ current_user: string; rolsuper: boolean; rolcreaterole: boolean }>
    >`
      SELECT
        current_user::text AS current_user,
        r.rolsuper,
        r.rolcreaterole
      FROM pg_catalog.pg_roles r
      WHERE r.rolname = current_user
    `;
    if (!caller?.rolsuper) {
      throw new Error(
        `Role provisioning requires trusted bootstrap (superuser) privileges, but connected as "${caller?.current_user ?? "unknown"}" (rolsuper=${caller?.rolsuper ?? false}, rolcreaterole=${caller?.rolcreaterole ?? false}). Run trusted bootstrap provisioning separately before Arrangement A migrations.`,
      );
    }

    const roles = await tx<Array<{ rolname: string }>>`
      SELECT rolname::text AS rolname
      FROM pg_catalog.pg_roles
      WHERE rolname IN ('ipa_api', 'ipa_worker')
    `;
    const found = new Set(roles.map((r) => r.rolname));
    if (!found.has("ipa_api") || !found.has("ipa_worker")) {
      throw new Error(
        "Runtime roles ipa_api / ipa_worker do not exist yet — apply Migration 0013 before provision-roles.",
      );
    }

    // Pass secrets via transaction-local parameters, never interpolating into SQL text or logs.
    await tx`SELECT set_config('ipa.provision_api_pw', ${apiPassword}, true)`;
    await tx`SELECT set_config('ipa.provision_worker_pw', ${workerPassword}, true)`;

    await tx.unsafe(`
      DO $$
      DECLARE
        v_api_pw text := pg_catalog.current_setting('ipa.provision_api_pw', true);
        v_worker_pw text := pg_catalog.current_setting('ipa.provision_worker_pw', true);
      BEGIN
        EXECUTE pg_catalog.format(
          'ALTER ROLE ipa_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L',
          v_api_pw
        );
        EXECUTE pg_catalog.format(
          'ALTER ROLE ipa_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD %L',
          v_worker_pw
        );
      END
      $$;
    `);
  });
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const env = loadMigrationEnv();
  const url = resolveMigrationDatabaseUrl(env.MIGRATION_DATABASE_URL, env.MIGRATION_TARGET_DB);
  const client = postgres(url, { max: 1 });
  try {
    await provisionRuntimeRoles(client, {
      apiPassword: env.POSTGRES_API_PASSWORD,
      workerPassword: env.POSTGRES_WORKER_PASSWORD,
    });
    console.log("Runtime roles ipa_api and ipa_worker provisioned and enabled for LOGIN.");
  } finally {
    await client.end();
  }
}
