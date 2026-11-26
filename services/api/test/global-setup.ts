import { execSync } from "node:child_process";
import postgres from "postgres";
import { applyMigrations } from "../scripts/migrate.js";
import { TEST_DATABASE_URL, TEST_PG_PORT } from "./test-env.js";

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
  await applyMigrations(client);
  await client.end();

  return async () => {
    try {
      execSync(`docker rm -f ${CONTAINER_NAME}`, { stdio: "ignore" });
    } catch {
      // already gone
    }
  };
}
