#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import postgres from "postgres";
import { loadEnv } from "../src/env.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(here, "../../../database/migrations");

const env = loadEnv();
const sql = postgres(env.DATABASE_URL, { max: 1 });

await sql`CREATE TABLE IF NOT EXISTS schema_migrations (
  filename text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
)`;

const applied = new Set(
  (await sql`SELECT filename FROM schema_migrations`).map((row) => row.filename),
);
const files = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort();

for (const file of files) {
  if (applied.has(file)) {
    continue;
  }
  const content = await readFile(path.join(migrationsDir, file), "utf8");
  await sql.begin(async (tx) => {
    await tx.unsafe(content);
    await tx`INSERT INTO schema_migrations (filename) VALUES (${file})`;
  });
  console.log(`applied ${file}`);
}

await sql.end();
