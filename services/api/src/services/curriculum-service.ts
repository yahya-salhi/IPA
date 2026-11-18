import { eq, inArray, sql } from "drizzle-orm";
import {
  curriculumProposalSchema,
  type CurriculumIssue,
  type CurriculumProposal,
  type ExtractedConflictValue,
  type IssueResolution,
  type ProvenanceReference,
  type SourceCategory,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  auditEvents,
  competencies,
  curriculumCorrections,
  curriculumIssues,
  curriculumSourceLinks,
  curriculumVersions,
  evaluationCriteria,
  modules,
  seances,
  sequences,
  sourceDocumentVersions,
  sourceDocuments,
} from "../db/schema.js";
import {
  canApproveCurriculum,
  validateCurriculumProposal,
} from "../domain/curriculum-validation.js";

type SourceDocumentRow = typeof sourceDocuments.$inferSelect;
type SourceVersionRow = typeof sourceDocumentVersions.$inferSelect;

export interface CreateSourceDocumentInput {
  subjectId: string;
  category: SourceCategory;
  title: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  uploadedBy: string;
}

export interface SourceDocumentRecord {
  id: string;
  versionId: string;
  subjectId: string;
  category: SourceCategory;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  versionNumber: number;
  parserVersion: string | null;
  uploadedBy: string;
  uploadedAt: string;
}

export interface CurriculumVersionSummary {
  id: string;
  subjectId: string;
  versionNumber: number;
  status: string;
  sourceSetHash: string;
  approvedBy: string | null;
  approvedAt: string | null;
}

export type StoredCurriculumIssue = CurriculumIssue & { id: string };

function requireFirst<T>(rows: T[], label: string): T {
  const row = rows[0];
  if (!row) throw new Error(`${label} : aucune ligne retournée.`);
  return row;
}

function toDocumentRecord(
  document: SourceDocumentRow,
  version: SourceVersionRow,
): SourceDocumentRecord {
  return {
    id: document.id,
    versionId: version.id,
    subjectId: document.subjectId,
    category: document.category,
    originalFilename: document.originalFilename,
    mimeType: document.mimeType,
    sizeBytes: document.sizeBytes,
    sha256: document.sha256,
    storageKey: version.storageKey,
    versionNumber: version.versionNumber,
    parserVersion: version.parserVersion,
    uploadedBy: document.uploadedBy,
    uploadedAt: document.createdAt.toISOString(),
  };
}

/** Stores an immutable source document with its first storage version (spec4 §3.2). */
export async function createSourceDocument(
  db: Db,
  input: CreateSourceDocumentInput,
): Promise<SourceDocumentRecord> {
  return db.transaction(async (tx) => {
    const document = requireFirst(
      await tx
        .insert(sourceDocuments)
        .values({
          subjectId: input.subjectId,
          category: input.category,
          title: input.title,
          originalFilename: input.originalFilename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          sha256: input.sha256,
          uploadedBy: input.uploadedBy,
        })
        .returning(),
      "document source",
    );
    const version = requireFirst(
      await tx
        .insert(sourceDocumentVersions)
        .values({
          documentId: document.id,
          versionNumber: 1,
          storageKey: input.storageKey,
        })
        .returning(),
      "version du document source",
    );
    return toDocumentRecord(document, version);
  });
}

/** Lists the latest stored version of every source document of a subject. */
export async function listSourceDocuments(
  db: Db,
  subjectId: string,
): Promise<SourceDocumentRecord[]> {
  const documents = await db
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.subjectId, subjectId))
    .orderBy(sourceDocuments.createdAt);
  if (documents.length === 0) return [];

  const versions = await db
    .select()
    .from(sourceDocumentVersions)
    .where(
      inArray(
        sourceDocumentVersions.documentId,
        documents.map((document) => document.id),
      ),
    );
  return documents.map((document) => {
    const latest = versions
      .filter((version) => version.documentId === document.id)
      .reduce<SourceVersionRow | undefined>(
        (current, version) =>
          !current || version.versionNumber > current.versionNumber ? version : current,
        undefined,
      );
    if (!latest) throw new Error(`Version manquante pour le document ${document.id}.`);
    return toDocumentRecord(document, latest);
  });
}

function collectReferences(
  links: Array<{ fieldPath: string; reference: ProvenanceReference }>,
  fieldPath: string,
  references: ProvenanceReference[],
): void {
  for (const reference of references) {
    links.push({ fieldPath, reference });
  }
}

/** Persists an extracted proposal as a versioned draft with provenance and review issues. */
export async function createCurriculumDraft(
  db: Db,
  input: {
    proposal: CurriculumProposal;
    sourceSetHash?: string;
    extraIssues?: CurriculumIssue[];
  },
): Promise<{ id: string; versionNumber: number }> {
  const proposal = input.proposal;
  const report = validateCurriculumProposal(proposal);

  return db.transaction(async (tx) => {
    const current = await tx
      .select({
        value: sql<number>`coalesce(max(${curriculumVersions.versionNumber}), 0)`,
      })
      .from(curriculumVersions)
      .where(eq(curriculumVersions.subjectId, proposal.subjectId));
    const versionNumber = Number(requireFirst(current, "numéro de version").value) + 1;
    const version = requireFirst(
      await tx
        .insert(curriculumVersions)
        .values({
          subjectId: proposal.subjectId,
          versionNumber,
          status: "draft",
          sourceSetHash: input.sourceSetHash ?? "",
          proposalJson: proposal,
        })
        .returning({ id: curriculumVersions.id }),
      "version de curriculum",
    );

    const links: Array<{ fieldPath: string; reference: ProvenanceReference }> = [];
    const moduleIds = new Map<string, string>();
    for (const [index, module] of proposal.modules.entries()) {
      const row = requireFirst(
        await tx
          .insert(modules)
          .values({
            curriculumVersionId: version.id,
            code: module.code.value,
            title: module.title.value,
            plannedHours: module.plannedHours.value,
            sortOrder: index,
          })
          .returning({ id: modules.id }),
        "module",
      );
      moduleIds.set(module.code.value, row.id);
      collectReferences(links, `modules[${index}].code`, module.code.references);
      collectReferences(links, `modules[${index}].title`, module.title.references);
      collectReferences(links, `modules[${index}].plannedHours`, module.plannedHours.references);
    }

    for (const [index, sequence] of proposal.sequences.entries()) {
      const moduleId = moduleIds.get(sequence.moduleCode.value);
      // Sequences pointing at an unknown module stay unattached; the validation
      // issue records the block so the Formateur can correct it during review.
      if (!moduleId) continue;
      const row = requireFirst(
        await tx
          .insert(sequences)
          .values({
            moduleId,
            code: sequence.code.value,
            title: sequence.title.value,
            plannedHours: sequence.plannedHours.value,
            sortOrder: index,
          })
          .returning({ id: sequences.id }),
        "séquence",
      );
      collectReferences(links, `sequences[${index}].code`, sequence.code.references);
      collectReferences(links, `sequences[${index}].moduleCode`, sequence.moduleCode.references);
      collectReferences(links, `sequences[${index}].title`, sequence.title.references);
      collectReferences(
        links,
        `sequences[${index}].plannedHours`,
        sequence.plannedHours.references,
      );
      for (const [objectiveIndex, objective] of sequence.objectives.entries()) {
        collectReferences(
          links,
          `sequences[${index}].objectives[${objectiveIndex}]`,
          objective.references,
        );
      }
      for (const [codeIndex, code] of sequence.competencyCodes.entries()) {
        collectReferences(
          links,
          `sequences[${index}].competencyCodes[${codeIndex}]`,
          code.references,
        );
      }
      for (const [seanceIndex, seance] of sequence.seances.entries()) {
        await tx.insert(seances).values({
          sequenceId: row.id,
          title: seance.title.value,
          plannedMinutes: seance.plannedMinutes.value,
          sortOrder: seanceIndex,
        });
        collectReferences(
          links,
          `sequences[${index}].seances[${seanceIndex}].title`,
          seance.title.references,
        );
        collectReferences(
          links,
          `sequences[${index}].seances[${seanceIndex}].plannedMinutes`,
          seance.plannedMinutes.references,
        );
      }
    }

    for (const [index, competency] of proposal.competencies.entries()) {
      await tx.insert(competencies).values({
        curriculumVersionId: version.id,
        subjectId: proposal.subjectId,
        code: competency.code.value,
        description: competency.description.value,
        origin: competency.origin,
      });
      collectReferences(links, `competencies[${index}].code`, competency.code.references);
      collectReferences(
        links,
        `competencies[${index}].description`,
        competency.description.references,
      );
    }
    for (const [index, criterion] of proposal.evaluationCriteria.entries()) {
      await tx.insert(evaluationCriteria).values({
        curriculumVersionId: version.id,
        code: criterion.code.value,
        description: criterion.description.value,
      });
      collectReferences(links, `evaluationCriteria[${index}].code`, criterion.code.references);
      collectReferences(
        links,
        `evaluationCriteria[${index}].description`,
        criterion.description.references,
      );
    }
    if (links.length > 0) {
      await tx.insert(curriculumSourceLinks).values(
        links.map((link) => ({
          curriculumVersionId: version.id,
          fieldPath: link.fieldPath,
          documentVersionId: link.reference.documentVersionId,
          location: link.reference.location,
        })),
      );
    }

    const conflictValues = new Map<string, ExtractedConflictValue[]>(
      proposal.conflicts.map((conflict) => [conflict.fieldPath, conflict.values]),
    );
    const issues = [...report.issues, ...(input.extraIssues ?? [])];
    if (issues.length > 0) {
      await tx.insert(curriculumIssues).values(
        issues.map((issue) => ({
          curriculumVersionId: version.id,
          code: issue.code,
          severity: issue.severity,
          fieldPath: issue.fieldPath,
          message: issue.message,
          references: issue.references,
          competingReferences: issue.competingReferences,
          conflictValues: conflictValues.get(issue.fieldPath) ?? [],
        })),
      );
    }

    return { id: version.id, versionNumber };
  });
}

export async function getCurriculumVersion(
  db: Db,
  versionId: string,
): Promise<CurriculumVersionSummary | null> {
  const rows = await db
    .select({
      id: curriculumVersions.id,
      subjectId: curriculumVersions.subjectId,
      versionNumber: curriculumVersions.versionNumber,
      status: curriculumVersions.status,
      sourceSetHash: curriculumVersions.sourceSetHash,
      approvedBy: curriculumVersions.approvedBy,
      approvedAt: curriculumVersions.approvedAt,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.id, versionId));
  const version = rows[0];
  if (!version) return null;
  return {
    ...version,
    approvedAt: version.approvedAt?.toISOString() ?? null,
  };
}

export async function listCurriculumIssues(
  db: Db,
  versionId: string,
): Promise<StoredCurriculumIssue[]> {
  const rows = await db
    .select()
    .from(curriculumIssues)
    .where(eq(curriculumIssues.curriculumVersionId, versionId))
    .orderBy(curriculumIssues.fieldPath);
  return rows.map((row) => ({
    id: row.id,
    code: row.code,
    severity: row.severity,
    fieldPath: row.fieldPath,
    message: row.message,
    references: row.references,
    competingReferences: row.competingReferences,
    ...(row.resolution ? { resolution: row.resolution } : {}),
  }));
}

/** Records the Formateur's documented decision on an issue (spec4 §3.3). */
export async function resolveCurriculumIssue(
  db: Db,
  input: { issueId: string; decision: string; decidedBy: string },
): Promise<void> {
  // The decision timestamp belongs to the Formateur's act, not to an audit row.
  const resolution: IssueResolution = {
    decision: input.decision,
    decidedBy: input.decidedBy,
    decidedAt: new Date().toISOString(),
  };
  await db
    .update(curriculumIssues)
    .set({ resolution, updatedAt: new Date() })
    .where(eq(curriculumIssues.id, input.issueId));
}

export class CurriculumApprovalBlockedError extends Error {
  readonly issues: CurriculumIssue[];

  constructor(issues: CurriculumIssue[]) {
    super("Le curriculum contient des blocages non résolus.");
    this.name = "CurriculumApprovalBlockedError";
    this.issues = issues;
  }
}

/** Approves a version only when every blocking issue has a documented resolution. */
export async function approveCurriculumVersion(
  db: Db,
  input: { versionId: string; actorId: string; note?: string },
): Promise<CurriculumVersionSummary> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, input.versionId));
    const version = requireFirst(rows, "version de curriculum");
    if (version.status === "approved") {
      return {
        id: version.id,
        subjectId: version.subjectId,
        versionNumber: version.versionNumber,
        status: version.status,
        sourceSetHash: version.sourceSetHash,
        approvedBy: version.approvedBy,
        approvedAt: version.approvedAt?.toISOString() ?? null,
      };
    }

    const issueRows = await tx
      .select()
      .from(curriculumIssues)
      .where(eq(curriculumIssues.curriculumVersionId, version.id));
    const issues: CurriculumIssue[] = issueRows.map((row) => ({
      code: row.code,
      severity: row.severity,
      fieldPath: row.fieldPath,
      message: row.message,
      references: row.references,
      competingReferences: row.competingReferences,
      ...(row.resolution ? { resolution: row.resolution } : {}),
    }));
    if (!canApproveCurriculum({ issues })) {
      throw new CurriculumApprovalBlockedError(issues);
    }

    const updated = requireFirst(
      await tx
        .update(curriculumVersions)
        .set({
          status: "approved",
          approvedBy: input.actorId,
          approvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(curriculumVersions.id, version.id))
        .returning(),
      "approbation",
    );
    await tx.insert(auditEvents).values({
      actorId: input.actorId,
      action: "curriculum_approved",
      targetType: "curriculum_version",
      targetId: version.id,
      metadata: {
        versionNumber: version.versionNumber,
        ...(input.note ? { note: input.note } : {}),
      },
    });
    return {
      id: updated.id,
      subjectId: updated.subjectId,
      versionNumber: updated.versionNumber,
      status: updated.status,
      sourceSetHash: updated.sourceSetHash,
      approvedBy: updated.approvedBy,
      approvedAt: updated.approvedAt?.toISOString() ?? null,
    };
  });
}

function setFieldValue(target: object, fieldPath: string, value: string | number): void {
  const tokens = fieldPath.replace(/\[(\d+)\]/g, ".$1").split(".");
  let current: unknown = target;
  for (const token of tokens.slice(0, -1)) {
    if (typeof current !== "object" || current === null) return;
    current = (current as Record<string, unknown>)[token];
  }
  const last = tokens.at(-1);
  if (last === undefined || typeof current !== "object" || current === null) return;
  const parent = current as Record<string, unknown>;
  const field = parent[last];
  // Extracted fields are { value, references } objects: keep their provenance.
  if (typeof field === "object" && field !== null && "value" in field) {
    (field as { value: string | number }).value = value;
  } else {
    parent[last] = value;
  }
}

/** Returns the reviewed proposal: extracted snapshot with Formateur corrections applied. */
export async function getCurriculumProposal(
  db: Db,
  versionId: string,
): Promise<CurriculumProposal | null> {
  const rows = await db
    .select({
      proposalJson: curriculumVersions.proposalJson,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.id, versionId));
  const row = rows[0];
  if (!row) return null;
  const proposal = curriculumProposalSchema.parse(row.proposalJson);
  const corrections = await db
    .select({ fieldPath: curriculumCorrections.fieldPath, value: curriculumCorrections.value })
    .from(curriculumCorrections)
    .where(eq(curriculumCorrections.curriculumVersionId, versionId));
  for (const correction of corrections) {
    setFieldValue(proposal, correction.fieldPath, correction.value);
  }
  return proposal;
}

/** Corrections are stored separately — the extracted original stays untouched. */
export async function recordCurriculumCorrection(
  db: Db,
  input: { versionId: string; fieldPath: string; value: string | number; decidedBy: string },
): Promise<void> {
  await db.insert(curriculumCorrections).values({
    curriculumVersionId: input.versionId,
    fieldPath: input.fieldPath,
    value: input.value,
    decidedBy: input.decidedBy,
  });
}

export async function replaceSourceDocument(
  db: Db,
  input: {
    documentId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
  },
): Promise<SourceDocumentRecord> {
  return db.transaction(async (tx) => {
    const document = requireFirst(
      await tx.select().from(sourceDocuments).where(eq(sourceDocuments.id, input.documentId)),
      "document source",
    );
    const versions = await tx
      .select({ versionNumber: sourceDocumentVersions.versionNumber })
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, input.documentId));
    const versionNumber =
      versions.reduce((max, version) => Math.max(max, version.versionNumber), 0) + 1;
    const version = requireFirst(
      await tx
        .insert(sourceDocumentVersions)
        .values({
          documentId: document.id,
          versionNumber,
          storageKey: input.storageKey,
          extractionStatus: "pending",
        })
        .returning(),
      "nouvelle version du document",
    );
    return toDocumentRecord(document, version);
  });
}
