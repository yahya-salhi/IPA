import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { roles, userRoles, users } from "../db/schema.js";
import type { SessionClaims } from "../http/session.js";

/**
 * Decoy bcrypt hash so a missing username costs the same compare as a wrong
 * password — both login failures are indistinguishable (no user enumeration).
 * Hash of a throwaway string; not a credential.
 */
const DUMMY_HASH = "$2b$10$7Hs287TYHQCeUkZdVftZ2.vfeenACjlzLqew1QpTzzqH6ilJfGjSq";

/** Verifies credentials; returns session claims or null. Usernames are lowercase. */
export async function authenticate(
  db: Db,
  usernameRaw: string,
  password: string,
): Promise<SessionClaims | null> {
  const username = usernameRaw.trim().toLowerCase();
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.username, username));
  const user = rows[0];
  const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !passwordOk) {
    return null;
  }
  const roleRows = await db
    .select({ role: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, user.id));
  return {
    sub: user.id,
    username: user.username,
    displayName: user.name,
    roles: roleRows.map((row) => row.role),
  };
}
