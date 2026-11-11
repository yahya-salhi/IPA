#!/usr/bin/env node
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { loadEnv } from "../src/env.js";
import { createDb } from "../src/db/client.js";
import { auditEvents, roles, userRoles, users } from "../src/db/schema.js";

const SALT_ROUNDS = 10;

const ROLE_FORMATEUR = "formateur";
const ROLE_APPRENANT = "apprenant";

const seedInputSchema = z.object({
  name: z.string().trim().min(1),
  username: z.string().trim().min(3).max(64).toLowerCase(),
  password: z.string().min(12),
});

const parsed = seedInputSchema.safeParse({
  name: process.env.SEED_FORMATEUR_NAME,
  username: process.env.SEED_FORMATEUR_USERNAME,
  password: process.env.SEED_FORMATEUR_PASSWORD,
});

if (!parsed.success) {
  console.error(
    "Seed aborted: set SEED_FORMATEUR_NAME, SEED_FORMATEUR_USERNAME (3-64 chars) and SEED_FORMATEUR_PASSWORD (min 12 chars).",
  );
  process.exit(1);
}

const { name, username, password } = parsed.data;
const env = loadEnv();
const { db, client } = createDb(env);

for (const [roleName, label] of [
  [ROLE_FORMATEUR, "Formateur"],
  [ROLE_APPRENANT, "Apprenant"],
] as const) {
  await db
    .insert(roles)
    .values({ name: roleName, label })
    .onConflictDoNothing({ target: roles.name });
}

const existing = await db.select({ id: users.id }).from(users).where(eq(users.username, username));

if (existing.length > 0) {
  console.log(`User "${username}" already exists - nothing to do.`);
  await client.end();
  process.exit(0);
}

const formateurRole = await db
  .select({ id: roles.id })
  .from(roles)
  .where(eq(roles.name, ROLE_FORMATEUR));
const roleId = formateurRole[0]?.id;
if (!roleId) {
  console.error("Seed aborted: formateur role not found.");
  await client.end();
  process.exit(1);
}

const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

const inserted = await db
  .insert(users)
  .values({ name, username, passwordHash })
  .returning({ id: users.id });
const user = inserted[0];
if (!user) {
  console.error("Seed aborted: user insert returned no rows.");
  await client.end();
  process.exit(1);
}

await db.insert(userRoles).values({ userId: user.id, roleId });

// Append-only audit trail: system provisioning events with a null actor.
await db.insert(auditEvents).values([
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

console.log(`Formateur account "${username}" created.`);
await client.end();
