#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { createDbFromUrl, resolveMigrationDatabaseUrl, type Db } from "../src/db/client.js";
import { auditEvents, roles, userRoles, users } from "../src/db/schema.js";
import { loadMigrationEnv } from "../src/env.js";

const SALT_ROUNDS = 10;

const ROLE_FORMATEUR = "formateur";
const ROLE_APPRENANT = "apprenant";

const seedInputSchema = z.object({
  name: z.string().trim().min(1),
  username: z.string().trim().min(3).max(64).toLowerCase(),
  password: z.string().min(12),
});

export interface SeedFormateurInput {
  name: string | undefined;
  username: string | undefined;
  password: string | undefined;
}

/**
 * Atomic, idempotent Formateur account seed (ADR-10 Decision 5 fix:
 * wraps user, user_roles, and audit_events creation inside one DB transaction
 * with ON CONFLICT DO NOTHING on users.username).
 */
export async function seedFormateurAccount(
  db: Db,
  rawInput: SeedFormateurInput,
): Promise<{ created: boolean; username: string }> {
  const parsed = seedInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Error(
      "Seed aborted: set SEED_FORMATEUR_NAME, SEED_FORMATEUR_USERNAME (3-64 chars) and SEED_FORMATEUR_PASSWORD (min 12 chars).",
    );
  }
  const { name, username, password } = parsed.data;
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  return db.transaction(async (tx) => {
    for (const [roleName, label] of [
      [ROLE_FORMATEUR, "Formateur"],
      [ROLE_APPRENANT, "Apprenant"],
    ] as const) {
      await tx
        .insert(roles)
        .values({ name: roleName, label })
        .onConflictDoNothing({ target: roles.name });
    }

    const formateurRole = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.name, ROLE_FORMATEUR));
    const roleId = formateurRole[0]?.id;
    if (!roleId) {
      throw new Error("Seed aborted: formateur role not found.");
    }

    const inserted = await tx
      .insert(users)
      .values({ name, username, passwordHash })
      .onConflictDoNothing({ target: users.username })
      .returning({ id: users.id });

    const user = inserted[0];
    if (!user) {
      return { created: false, username };
    }

    await tx
      .insert(userRoles)
      .values({ userId: user.id, roleId })
      .onConflictDoNothing();

    await tx.insert(auditEvents).values([
      {
        actorId: null,
        action: "account_created",
        targetType: "user",
        targetId: user.id,
        metadata: { username },
      },
      {
        actorId: null,
        action: "role_assigned",
        targetType: "user",
        targetId: user.id,
        metadata: { role: ROLE_FORMATEUR },
      },
    ]);

    return { created: true, username };
  });
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const env = loadMigrationEnv();
  const url = resolveMigrationDatabaseUrl(env.MIGRATION_DATABASE_URL, env.MIGRATION_TARGET_DB);
  const { db, client } = createDbFromUrl(url, { max: 1 });
  try {
    const result = await seedFormateurAccount(db, {
      name: env.SEED_FORMATEUR_NAME,
      username: env.SEED_FORMATEUR_USERNAME,
      password: env.SEED_FORMATEUR_PASSWORD,
    });
    if (result.created) {
      console.log(`Formateur account "${result.username}" created.`);
    } else {
      console.log(`User "${result.username}" already exists - nothing to do.`);
    }
  } finally {
    await client.end();
  }
}
