import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client.js";
import {
  amendmentVersionCompatibilities,
  curriculumIssues,
  curriculumReReviewFlags,
  curriculumVersions,
  instructorAmendments,
  modules,
  sequences,
  sessionTemplateVersions,
  sessionTemplates,
  sourceDocuments,
  subjects,
} from "../db/schema.js";
import { forbiddenError } from "../http/errors.js";

export type DbExecutor = Pick<Db, "select" | "selectDistinct">;

/**
 * Minimal explicit pilot policy (approved 2026-11-18): a Formateur may access
 * only subjects they created. Future instructor assignments will extend this.
 * Denial is uniform (403 RESOURCE_NOT_ACCESSIBLE) for missing and unowned IDs
 * so callers cannot probe resource existence across Formateurs.
 */
export async function assertSubjectAccess(
  db: DbExecutor,
  actorId: string,
  subjectId: string,
): Promise<void> {
  const rows = await db
    .select({ createdBy: subjects.createdBy })
    .from(subjects)
    .where(eq(subjects.id, subjectId));
  const subject = rows[0];
  if (!subject || subject.createdBy !== actorId) throw forbiddenError();
}

export async function resolveVersionSubject(db: DbExecutor, versionId: string): Promise<string> {
  const rows = await db
    .select({ subjectId: curriculumVersions.subjectId })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.id, versionId));
  const version = rows[0];
  if (!version) throw forbiddenError();
  return version.subjectId;
}

export async function resolveIssueSubject(db: DbExecutor, issueId: string): Promise<string> {
  const rows = await db
    .select({ subjectId: curriculumVersions.subjectId })
    .from(curriculumIssues)
    .innerJoin(curriculumVersions, eq(curriculumIssues.curriculumVersionId, curriculumVersions.id))
    .where(eq(curriculumIssues.id, issueId));
  const issue = rows[0];
  if (!issue) throw forbiddenError();
  return issue.subjectId;
}

export async function resolveSourceSubject(db: DbExecutor, sourceId: string): Promise<string> {
  const rows = await db
    .select({ subjectId: sourceDocuments.subjectId })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, sourceId));
  const source = rows[0];
  if (!source) throw forbiddenError();
  return source.subjectId;
}

export async function assertVersionAccess(
  db: DbExecutor,
  actorId: string,
  versionId: string,
): Promise<string> {
  const rows = await db
    .select({ subjectId: curriculumVersions.subjectId, createdBy: subjects.createdBy })
    .from(curriculumVersions)
    .innerJoin(subjects, eq(curriculumVersions.subjectId, subjects.id))
    .where(eq(curriculumVersions.id, versionId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return row.subjectId;
}

export async function assertIssueAccess(
  db: DbExecutor,
  actorId: string,
  issueId: string,
): Promise<{ subjectId: string; versionId: string }> {
  const rows = await db
    .select({
      subjectId: curriculumVersions.subjectId,
      versionId: curriculumVersions.id,
      createdBy: subjects.createdBy,
    })
    .from(curriculumIssues)
    .innerJoin(curriculumVersions, eq(curriculumIssues.curriculumVersionId, curriculumVersions.id))
    .innerJoin(subjects, eq(curriculumVersions.subjectId, subjects.id))
    .where(eq(curriculumIssues.id, issueId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return { subjectId: row.subjectId, versionId: row.versionId };
}

export async function assertSourceAccess(
  db: DbExecutor,
  actorId: string,
  sourceId: string,
): Promise<string> {
  const rows = await db
    .select({ subjectId: sourceDocuments.subjectId, createdBy: subjects.createdBy })
    .from(sourceDocuments)
    .innerJoin(subjects, eq(sourceDocuments.subjectId, subjects.id))
    .where(eq(sourceDocuments.id, sourceId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return row.subjectId;
}

export async function assertVersionsInSubject(
  db: DbExecutor,
  actorId: string,
  subjectId: string,
  versionIds: readonly string[],
): Promise<void> {
  await assertSubjectAccess(db, actorId, subjectId);
  const uniqueIds = Array.from(new Set(versionIds));
  if (uniqueIds.length === 0) return;

  const rows = await db
    .select({ id: curriculumVersions.id })
    .from(curriculumVersions)
    .where(
      and(eq(curriculumVersions.subjectId, subjectId), inArray(curriculumVersions.id, uniqueIds)),
    );
  if (rows.length !== uniqueIds.length) {
    throw forbiddenError();
  }
}

export async function assertAmendmentAccess(
  db: DbExecutor,
  actorId: string,
  amendmentId: string,
): Promise<{ subjectId: string; amendmentGroupId: string }> {
  const rows = await db
    .select({
      subjectId: instructorAmendments.subjectId,
      amendmentGroupId: instructorAmendments.amendmentGroupId,
      createdBy: subjects.createdBy,
    })
    .from(instructorAmendments)
    .innerJoin(subjects, eq(instructorAmendments.subjectId, subjects.id))
    .where(eq(instructorAmendments.id, amendmentId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return { subjectId: row.subjectId, amendmentGroupId: row.amendmentGroupId };
}

export async function assertCompatibilityAccess(
  db: DbExecutor,
  actorId: string,
  compatibilityId: string,
): Promise<{ subjectId: string; amendmentId: string }> {
  const rows = await db
    .select({
      subjectId: amendmentVersionCompatibilities.subjectId,
      amendmentId: amendmentVersionCompatibilities.amendmentId,
      createdBy: subjects.createdBy,
    })
    .from(amendmentVersionCompatibilities)
    .innerJoin(subjects, eq(amendmentVersionCompatibilities.subjectId, subjects.id))
    .where(eq(amendmentVersionCompatibilities.id, compatibilityId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return { subjectId: row.subjectId, amendmentId: row.amendmentId };
}

export async function assertReReviewFlagAccess(
  db: DbExecutor,
  actorId: string,
  flagId: string,
): Promise<{ subjectId: string }> {
  const rows = await db
    .select({
      subjectId: curriculumReReviewFlags.subjectId,
      createdBy: subjects.createdBy,
    })
    .from(curriculumReReviewFlags)
    .innerJoin(subjects, eq(curriculumReReviewFlags.subjectId, subjects.id))
    .where(eq(curriculumReReviewFlags.id, flagId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return { subjectId: row.subjectId };
}

export async function assertSequenceAccess(
  db: DbExecutor,
  actorId: string,
  sequenceId: string,
): Promise<{
  subjectId: string;
  curriculumVersionId: string;
  curriculumVersionStatus: string;
  moduleId: string;
  sequenceId: string;
}> {
  const rows = await db
    .select({
      subjectId: curriculumVersions.subjectId,
      curriculumVersionId: curriculumVersions.id,
      curriculumVersionStatus: curriculumVersions.status,
      moduleId: modules.id,
      sequenceId: sequences.id,
      createdBy: subjects.createdBy,
    })
    .from(sequences)
    .innerJoin(modules, eq(sequences.moduleId, modules.id))
    .innerJoin(curriculumVersions, eq(modules.curriculumVersionId, curriculumVersions.id))
    .innerJoin(subjects, eq(curriculumVersions.subjectId, subjects.id))
    .where(eq(sequences.id, sequenceId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return {
    subjectId: row.subjectId,
    curriculumVersionId: row.curriculumVersionId,
    curriculumVersionStatus: row.curriculumVersionStatus,
    moduleId: row.moduleId,
    sequenceId: row.sequenceId,
  };
}

export async function assertSessionTemplateAccess(
  db: DbExecutor,
  actorId: string,
  sessionTemplateId: string,
): Promise<{
  subjectId: string;
  curriculumVersionId: string;
  sequenceId: string;
  sourceSeanceId: string | null;
  sessionTemplateId: string;
}> {
  const rows = await db
    .select({
      subjectId: sessionTemplates.subjectId,
      curriculumVersionId: sessionTemplates.curriculumVersionId,
      sequenceId: sessionTemplates.sequenceId,
      sourceSeanceId: sessionTemplates.sourceSeanceId,
      sessionTemplateId: sessionTemplates.id,
      createdBy: subjects.createdBy,
    })
    .from(sessionTemplates)
    .innerJoin(subjects, eq(sessionTemplates.subjectId, subjects.id))
    .where(eq(sessionTemplates.id, sessionTemplateId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId) throw forbiddenError();
  return {
    subjectId: row.subjectId,
    curriculumVersionId: row.curriculumVersionId,
    sequenceId: row.sequenceId,
    sourceSeanceId: row.sourceSeanceId,
    sessionTemplateId: row.sessionTemplateId,
  };
}

export async function assertSessionTemplateVersionAccess(
  db: DbExecutor,
  actorId: string,
  sessionTemplateId: string,
  versionId: string,
): Promise<{
  subjectId: string;
  curriculumVersionId: string;
  sessionTemplateId: string;
  versionId: string;
}> {
  const rows = await db
    .select({
      subjectId: sessionTemplates.subjectId,
      curriculumVersionId: sessionTemplates.curriculumVersionId,
      sessionTemplateId: sessionTemplateVersions.sessionTemplateId,
      versionId: sessionTemplateVersions.id,
      createdBy: subjects.createdBy,
    })
    .from(sessionTemplateVersions)
    .innerJoin(
      sessionTemplates,
      eq(sessionTemplateVersions.sessionTemplateId, sessionTemplates.id),
    )
    .innerJoin(subjects, eq(sessionTemplates.subjectId, subjects.id))
    .where(eq(sessionTemplateVersions.id, versionId));
  const row = rows[0];
  if (!row || row.createdBy !== actorId || row.sessionTemplateId !== sessionTemplateId) {
    throw forbiddenError();
  }
  return {
    subjectId: row.subjectId,
    curriculumVersionId: row.curriculumVersionId,
    sessionTemplateId: row.sessionTemplateId,
    versionId: row.versionId,
  };
}
