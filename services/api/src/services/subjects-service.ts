import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Subject, SubjectCreateInput, SubjectUpdateInput } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  curriculumIssues,
  curriculumVersions,
  instructorAmendments,
  sourceDocuments,
  subjects,
} from "../db/schema.js";
import { cleanRawModuleNumber } from "../domain/module-identity.js";
import { conflictError, forbiddenError, validationError } from "../http/errors.js";
import type { SessionClaims } from "../http/session.js";
import { logAuditEvent } from "./audit-service.js";
import { assertSubjectAccess, type DbExecutor } from "./subject-access.js";

type SubjectRow = typeof subjects.$inferSelect;

function normalizeSubjectModuleNumber(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return cleanRawModuleNumber(trimmed) ?? trimmed;
}

/**
 * Returns the set of subject IDs that have at least one linked official source,
 * curriculum version, or Formateur amendment. Only completely empty subjects
 * are eligible for safe hard deletion before Ticket 18's governed deletion policy.
 */
async function findNonEmptySubjectIds(
  dbOrTx: DbExecutor,
  subjectIds: readonly string[],
): Promise<Set<string>> {
  if (subjectIds.length === 0) return new Set();
  const [sourceRows, versionRows, amendmentRows] = await Promise.all([
    dbOrTx
      .selectDistinct({ subjectId: sourceDocuments.subjectId })
      .from(sourceDocuments)
      .where(inArray(sourceDocuments.subjectId, [...subjectIds])),
    dbOrTx
      .selectDistinct({ subjectId: curriculumVersions.subjectId })
      .from(curriculumVersions)
      .where(inArray(curriculumVersions.subjectId, [...subjectIds])),
    dbOrTx
      .selectDistinct({ subjectId: instructorAmendments.subjectId })
      .from(instructorAmendments)
      .where(inArray(instructorAmendments.subjectId, [...subjectIds])),
  ]);
  const nonEmpty = new Set<string>();
  for (const row of sourceRows) nonEmpty.add(row.subjectId);
  for (const row of versionRows) nonEmpty.add(row.subjectId);
  for (const row of amendmentRows) nonEmpty.add(row.subjectId);
  return nonEmpty;
}

/** Maps a DB row to the wire contract; timestamps serialise as ISO strings. */
function toDto(row: SubjectRow, canDelete: boolean): Subject {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    moduleNumber: row.moduleNumber,
    description: row.description,
    targetAudience: row.targetAudience,
    plannedHours: row.plannedHours,
    // the DB CHECK constraint restricts status to the contract vocabulary
    status: row.status as Subject["status"],
    canDelete,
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
  const nonEmptyIds = await findNonEmptySubjectIds(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => toDto(row, !nonEmptyIds.has(row.id)));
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
  const nonEmptyIds = await findNonEmptySubjectIds(db, [row.id]);
  return toDto(row, !nonEmptyIds.has(row.id));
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
        moduleNumber: normalizeSubjectModuleNumber(input.moduleNumber),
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
    return toDto(row, true);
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
  if (input.moduleNumber !== undefined) {
    patch.moduleNumber = normalizeSubjectModuleNumber(input.moduleNumber);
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
    const row = await db.transaction(async (tx) => {
      const existingRows = await tx
        .select({ moduleNumber: subjects.moduleNumber })
        .from(subjects)
        .where(and(eq(subjects.id, subjectId), eq(subjects.createdBy, actor.sub)))
        .for("update");
      const existing = existingRows[0];
      if (!existing) {
        throw forbiddenError();
      }

      const rows = await tx
        .update(subjects)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(subjects.id, subjectId), eq(subjects.createdBy, actor.sub)))
        .returning();
      const updated = rows[0];
      if (!updated) {
        throw forbiddenError();
      }

      // Changing the target module scope invalidates existing draft extractions.
      if (input.moduleNumber !== undefined && existing.moduleNumber !== updated.moduleNumber) {
        const drafts = await tx
          .select({ id: curriculumVersions.id })
          .from(curriculumVersions)
          .where(
            and(
              eq(curriculumVersions.subjectId, subjectId),
              eq(curriculumVersions.status, "draft"),
            ),
          )
          .for("update");
        if (drafts.length > 0) {
          const draftIds = drafts.map((d) => d.id);
          await tx
            .update(curriculumVersions)
            .set({
              staleRevision: true,
              revisionId: sql`gen_random_uuid()`,
              validatedRevisionId: null,
              updatedAt: sql`now()`,
            })
            .where(
              and(inArray(curriculumVersions.id, draftIds), eq(curriculumVersions.status, "draft")),
            );
          await tx
            .update(curriculumIssues)
            .set({ supersededAt: sql`now()`, updatedAt: sql`now()` })
            .where(
              and(
                inArray(curriculumIssues.curriculumVersionId, draftIds),
                isNull(curriculumIssues.supersededAt),
              ),
            );
        }
      }
      return updated;
    });
    await logAuditEvent(db, {
      actorId: actor.sub,
      action: "subject_updated",
      targetType: "subject",
      targetId: row.id,
      metadata: { changed: changedFields },
    });
    const nonEmptyIds = await findNonEmptySubjectIds(db, [row.id]);
    return toDto(row, !nonEmptyIds.has(row.id));
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflictError(CONFLICT_MESSAGE);
    }
    throw error;
  }
}

const DELETE_NON_EMPTY_MESSAGE =
  "Impossible de supprimer une matière contenant des documents sources, des versions de curriculum ou des amendements. Utilisez « Archiver » pour préserver l'historique officiel.";

/**
 * Safe hard-delete restricted strictly to empty subjects (0 sources, 0 curriculum
 * versions, 0 amendments). Subjects with official history remain archive-only
 * until Ticket 18 implements governed retention/deletion.
 */
export async function deleteEmptySubject(
  db: Db,
  actor: SessionClaims,
  subjectId: string,
): Promise<{ deletedId: string }> {
  return db.transaction(async (tx) => {
    const existingRows = await tx
      .select({ id: subjects.id, code: subjects.code, name: subjects.name })
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), eq(subjects.createdBy, actor.sub)))
      .for("update");
    const existing = existingRows[0];
    if (!existing) {
      throw forbiddenError();
    }

    const nonEmptyIds = await findNonEmptySubjectIds(tx, [existing.id]);
    if (nonEmptyIds.has(existing.id)) {
      throw conflictError(DELETE_NON_EMPTY_MESSAGE);
    }

    await tx
      .delete(subjects)
      .where(and(eq(subjects.id, existing.id), eq(subjects.createdBy, actor.sub)));

    await logAuditEvent(tx, {
      actorId: actor.sub,
      action: "subject_deleted",
      targetType: "subject",
      targetId: existing.id,
      metadata: { code: existing.code },
    });

    return { deletedId: existing.id };
  });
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
