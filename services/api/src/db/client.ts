import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";
import type { ApiEnv } from "../env.js";

export type Db = ReturnType<typeof createDb>["db"];

/**
 * Single connection factory (context/04 §2) — created once at startup and
 * injected everywhere; never re-instantiated per request.
 */
export function createDb(env: ApiEnv) {
  const client = postgres(env.DATABASE_URL, {
    max: 10, // local deployment; keep modest
    idle_timeout: 30,
  });
  return { client, db: drizzle(client, { schema }) };
}
