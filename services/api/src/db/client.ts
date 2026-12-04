import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";
import type { ApiEnv } from "../env.js";

export type Db = ReturnType<typeof createDb>["db"];

export type RuntimeDbRole = "ipa_api" | "ipa_worker";

/**
 * Creates a Drizzle + postgres.js connection pool for an explicit role-specific connection URL.
 */
export function createDbFromUrl(connectionUrl: string, options?: { max?: number }) {
  const client = postgres(connectionUrl, {
    max: options?.max ?? 10, // local deployment; keep modest
    idle_timeout: 30,
  });
  return { client, db: drizzle(client, { schema }) };
}

/**
 * Legacy connection factory kept strictly for untouched Ticket 03–07 test helpers.
 */
export function createDb(env: ApiEnv) {
  return createDbFromUrl(env.DATABASE_URL);
}

/**
 * Fail-fast PostgreSQL identity check (ADR-10 Decision 10 Condition 7).
 * Verifies effective current_user AND non-superuser attribute on the live connection
 * so API or Worker never silently starts under Owner or the peer runtime role.
 */
export async function assertDatabaseIdentity(
  client: postgres.Sql,
  expectedRole: RuntimeDbRole,
): Promise<void> {
  const rows = await client<
    Array<{ current_user: string; session_user: string; rolsuper: boolean }>
  >`
    SELECT
      current_user::text AS current_user,
      session_user::text AS session_user,
      r.rolsuper
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = current_user
  `;
  const row = rows[0];
  if (!row) {
    throw new Error("Database identity verification failed: unable to resolve current_user.");
  }
  if (row.rolsuper) {
    throw new Error(
      `Database identity verification failed: expected non-superuser role "${expectedRole}", connected as superuser "${row.current_user}".`,
    );
  }
  if (row.current_user !== expectedRole || row.session_user !== expectedRole) {
    throw new Error(
      `Database identity verification failed: expected "${expectedRole}", got current_user="${row.current_user}" session_user="${row.session_user}".`,
    );
  }
}

/**
 * Resolves the effective migration connection URL when optional non-secret
 * MIGRATION_TARGET_DB overrides the database name during Restore Option A.
 */
export function resolveMigrationDatabaseUrl(baseUrl: string, targetDb?: string): string {
  if (!targetDb) {
    return baseUrl;
  }
  const parsed = new URL(baseUrl);
  parsed.pathname = `/${targetDb}`;
  return parsed.toString();
}
