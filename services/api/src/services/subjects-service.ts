import { and, asc, eq } from "drizzle-orm";
import type { Subject, SubjectCreateInput, SubjectUpdateInput } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { subjects } from "../db/schema.js";
import { conflictError, forbiddenError, validationError } from "../http/errors.js";
import type { SessionClaims } from "../http/session.js";
import { logAuditEvent } from "./audit-service.js";
import { assertSubjectAccess } from "./subject-access.js";

type SubjectRow = typeof subjects.$inferSelect;

/** Maps a DB row to the wire contract; timestamps serialise as ISO strings. */
function toDto(row: SubjectRow): Subject {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    targetAudience: row.targetAudience,
    plannedHours: row.plannedHours,
    // the DB CHECK constraint restricts status to the contract vocabulary
    status: row.status as Subject["status"],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export interface SubjectPagination {
  limit: number;
  offset: number;
}

export async function listSubjects(
  db: Db,
  actorId: string,
  pagination: SubjectPagination,
): Promise<Subject[]> {
  const rows = await db
    .select()
    .from(subjects)
    .where(eq(subjects.createdBy, actorId))
    .orderBy(asc(subjects.name), asc(subjects.id))
    .limit(pagination.limit)
    .offset(pagination.offset);
  return rows.map(toDto);
}

export async function getSubject(db: Db, actorId: string, subjectId: string): Promise<Subject> {
  const rows = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.id, subjectId), eq(subjects.createdBy, actorId)));
  const row = rows[0];
  if (!row) {
    throw forbiddenError();
  }
  return toDto(row);
}

const CONFLICT_MESSAGE = "Ce code de matière existe déjà - choisissez un autre code.";

export async function createSubject(
  db: Db,
  actor: SessionClaims,
  input: SubjectCreateInput,
): Promise<Subject> {
  try {
    const rows = await db
      .insert(subjects)
      .values({
        code: input.code.toUpperCase(),
        name: input.name,
        description: input.description ?? null,
        targetAudience: input.targetAudience,
        plannedHours: input.plannedHours,
        createdBy: actor.sub,
      })
      .returning();
    const row = rows[0];
    if (!row) {
      throw new Error("subject insert returned no rows");
    }
    await logAuditEvent(db, {
      actorId: actor.sub,
      action: "subject_created",
      targetType: "subject",
      targetId: row.id,
      metadata: { code: row.code },
    });
    return toDto(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflictError(CONFLICT_MESSAGE);
    }
    throw error;
  }
}

export async function updateSubject(
  db: Db,
  actor: SessionClaims,
  subjectId: string,
  input: SubjectUpdateInput,
): Promise<Subject> {
  await assertSubjectAccess(db, actor.sub, subjectId);

  const patch: Partial<typeof subjects.$inferInsert> = {};
  if (input.code !== undefined) {
    patch.code = input.code.toUpperCase();
  }
  if (input.name !== undefined) {
    patch.name = input.name;
  }
  if (input.description !== undefined) {
    patch.description = input.description;
  }
  if (input.targetAudience !== undefined) {
    patch.targetAudience = input.targetAudience;
  }
  if (input.plannedHours !== undefined) {
    patch.plannedHours = input.plannedHours;
  }
  if (input.status !== undefined) {
    patch.status = input.status;
  }

  const changedFields = Object.keys(patch);
  if (changedFields.length === 0) {
    throw validationError([{ field: "body", message: "Aucune donnée à mettre à jour." }]);
  }

  try {
    const rows = await db
      .update(subjects)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(subjects.id, subjectId), eq(subjects.createdBy, actor.sub)))
      .returning();
    const row = rows[0];
    if (!row) {
      throw forbiddenError();
    }
    await logAuditEvent(db, {
      actorId: actor.sub,
      action: "subject_updated",
      targetType: "subject",
      targetId: row.id,
      metadata: { changed: changedFields },
    });
    return toDto(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflictError(CONFLICT_MESSAGE);
    }
    throw error;
  }
}

/** postgres unique-violation check (SQLSTATE 23505) through any driver wrapper. */
function isUniqueViolation(error: unknown): boolean {
  return hasPostgresCode(error, "23505");
}

function hasPostgresCode(error: unknown, code: string): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) {
      return false;
    }
    if ((current as { code?: unknown }).code === code) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
