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

/** Applies every not-yet-applied migration in order; returns the applied filenames. */
export async function applyMigrations(client: postgres.Sql): Promise<string[]> {
  const migrationsDir = resolveMigrationsDir();
  await client`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`;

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
