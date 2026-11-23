import { eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { curriculumIssues, curriculumVersions, sourceDocuments, subjects } from "../db/schema.js";
import { forbiddenError } from "../http/errors.js";

export type DbExecutor = Pick<Db, "select">;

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
