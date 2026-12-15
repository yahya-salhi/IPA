#!/usr/bin/env node
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import postgres from "postgres";
import { resolveMigrationDatabaseUrl } from "../src/db/client.js";
import { loadMigrationEnv } from "../src/env.js";

const here = path.dirname(fileURLToPath(import.meta.url));

// This file runs from src/scripts (tsx dev and tests) or dist/scripts
// (compiled, in the Docker image) — the repo root sits a different number of
// levels up in each layout, so probe both anchors and keep the one that exists.
function resolveMigrationsDir(): string {
  for (const levels of [3, 4]) {
    const dir = path.resolve(here, ...Array<string>(levels).fill(".."), "database/migrations");
    if (existsSync(dir)) {
      return dir;
    }
  }
  throw new Error(
    `Migrations directory not found from ${here} — expected database/migrations at the repository root.`,
  );
}

const SAFE_PG_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function quoteIdent(ident: string): string {
  if (!SAFE_PG_IDENT.test(ident)) {
    throw new Error(`Unsafe PostgreSQL identifier rejected: "${ident}"`);
  }
  return `"${ident}"`;
}

export interface ApplyMigrationsOptions {
  /**
   * Optional target migration owner for Arrangement B (bootstrap superuser running
   * SET LOCAL ROLE <migrationOwner> inside each migration transaction).
   */
  migrationOwner?: string;
}

async function applyRoleScopeIfRequested(
  tx: postgres.TransactionSql,
  migrationOwner?: string,
): Promise<void> {
  if (!migrationOwner) {
    return;
  }
  const [identity] = await tx<Array<{ current_user: string; is_super: boolean }>>`
    SELECT current_user::text AS current_user, r.rolsuper AS is_super
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = current_user
  `;
  if (!identity) {
    throw new Error("Unable to resolve current_user inside migration transaction.");
  }
  if (identity.current_user === migrationOwner) {
    return;
  }
  if (!identity.is_super) {
    throw new Error(
      `Non-superuser "${identity.current_user}" cannot switch to distinct migration owner "${migrationOwner}".`,
    );
  }
  await tx.unsafe(`SET LOCAL ROLE ${quoteIdent(migrationOwner)}`);
  const [switched] = await tx<Array<{ current_user: string }>>`
    SELECT current_user::text AS current_user
  `;
  if (switched?.current_user !== migrationOwner) {
    throw new Error(
      `Migration role switch failed: expected current_user="${migrationOwner}", got "${switched?.current_user ?? "unknown"}".`,
    );
  }
}

/** Applies every not-yet-applied migration in order; returns the applied filenames. */
export async function applyMigrations(
  client: postgres.Sql,
  options: ApplyMigrationsOptions = {},
): Promise<string[]> {
  const migrationsDir = resolveMigrationsDir();
  const migrationOwner = options.migrationOwner;

  await client.begin(async (tx) => {
    await applyRoleScopeIfRequested(tx, migrationOwner);
    await tx`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`;
  });

  const applied = new Set(
    (await client`SELECT filename FROM schema_migrations`).map((row) => row.filename),
  );
  const files = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort();

  const appliedNow: string[] = [];
  for (const file of files) {
    if (applied.has(file)) {
      continue;
    }
    const content = await readFile(path.join(migrationsDir, file), "utf8");
    await client.begin(async (tx) => {
      await applyRoleScopeIfRequested(tx, migrationOwner);
      await tx.unsafe(content);
      await tx`INSERT INTO schema_migrations (filename) VALUES (${file})`;
    });
    appliedNow.push(file);
  }
  return appliedNow;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const env = loadMigrationEnv();
  const url = resolveMigrationDatabaseUrl(env.MIGRATION_DATABASE_URL, env.MIGRATION_TARGET_DB);
  const client = postgres(url, { max: 1 });
  try {
    const applied = await applyMigrations(client);
    for (const file of applied) {
      console.log(`applied ${file}`);
    }
  } finally {
    await client.end();
  }
}
