import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import request from "supertest";
import type { Express } from "express";
import { createDb, type Db } from "../src/db/client.js";
import { roles, userRoles, users } from "../src/db/schema.js";
import { loadEnv } from "../src/env.js";
import type { SessionClaims } from "../src/http/session.js";
import "./test-env.js";

export const apiEnv = loadEnv();

export function createTestDb(): { db: Db; close: () => Promise<void> } {
  const { db, client } = createDb(apiEnv);
  return { db, close: () => client.end() };
}

const SALT_ROUNDS = 10;

export async function createTestUser(
  db: Db,
  options: { name: string; username: string; password: string; role: string },
): Promise<SessionClaims> {
  await db
    .insert(roles)
    .values({ name: options.role, label: options.role })
    .onConflictDoNothing({ target: roles.name });
  const roleRow = (
    await db.select({ id: roles.id }).from(roles).where(eq(roles.name, options.role))
  )[0];
  if (!roleRow) {
    throw new Error(`role "${options.role}" missing`);
  }
  const inserted = await db
    .insert(users)
    .values({
      name: options.name,
      username: options.username,
      passwordHash: await bcrypt.hash(options.password, SALT_ROUNDS),
    })
    .returning({ id: users.id, username: users.username, name: users.name });
  const user = inserted[0];
  if (!user) {
    throw new Error("user insert returned no rows");
  }
  await db.insert(userRoles).values({ userId: user.id, roleId: roleRow.id });
  return { sub: user.id, username: user.username, displayName: user.name, roles: [options.role] };
}

/** Logs in through the real endpoint and returns the bare cookie pair. */
export async function login(app: Express, username: string, password: string): Promise<string> {
  const response = await request(app).post("/api/auth/login").send({ username, password });
  if (response.status !== 200) {
    throw new Error(`login failed for "${username}": ${response.status}`);
  }
  const setCookie = response.headers["set-cookie"];
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (typeof raw !== "string") {
    throw new Error(`no session cookie returned for "${username}"`);
  }
  return raw.split(";")[0] ?? raw;
}
