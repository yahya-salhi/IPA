import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  curriculumProposalSchema,
  resolveReReviewFlagRequestSchema,
  type AppliedCorrection,
  type CurriculumCompareResponse,
  type CurriculumIssue,
  type CurriculumProposal,
  type CurriculumReReviewFlagDto,
  type CurriculumVersionStatus,
  type ExtractedConflictValue,
  type ProvenanceReference,
  type ReReviewFlagStatus,
  type ReReviewTargetType,
  type SourceCategory,
  type SourceDocumentVersionHistoryResponse,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  auditEvents,
  competencies,
  curriculumCorrections,
  curriculumIssues,
  curriculumReReviewFlags,
  curriculumSourceLinks,
  curriculumVersionSources,
  curriculumVersions,
  evaluationCriteria,
  modules,
  seances,
  sequences,
  sourceDocumentVersions,
  sourceDocuments,
  subjects,
} from "../db/schema.js";
import {
  diffCurriculumProposals,
  type SourceVersionRecordForDiff,
} from "../domain/curriculum-diff.js";
import {
  ALWAYS_BLOCKING_EXTRACTION_CODES,
  EXTRACTION_ISSUE_CODES,
  RESOLVABLE_ISSUE_CODES,
  validateCurriculumProposal,
} from "../domain/curriculum-validation.js";
import { cleanRawModuleNumber, normalizeModuleNumber } from "../domain/module-identity.js";
import { AppError, conflictError, forbiddenError, validationError } from "../http/errors.js";
import {
  createDefaultReReviewMarkers,
  type DownstreamReReviewMarker,
} from "../ports/downstream-rereview-marker.js";
import {
  assertIssueAccess,
  assertReReviewFlagAccess,
  assertSourceAccess,
  assertSubjectAccess,
  assertVersionAccess,
  assertVersionsInSubject,
  type DbExecutor,
} from "./subject-access.js";

type SourceDocumentRow = typeof sourceDocuments.$inferSelect;
type SourceVersionRow = typeof sourceDocumentVersions.$inferSelect;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface ConcurrencyHooks {
  afterLock?: () => Promise<void>;
  afterValidation?: () => Promise<void>;
}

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
  status: CurriculumVersionStatus;
  sourceSetHash: string;
  revisionId: string;
  validatedRevisionId: string | null;
  staleRevision: boolean;
  supersedesVersionId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
}

export interface SourceSetHashEntry {
  id: string;
  category: SourceCategory;
  versionId: string;
  versionNumber: number;
  sha256: string | null;
}

export interface ExtractedDocumentVersionUpdate {
  versionId: string;
  parserVersion: string;
  hasBlockingWarnings: boolean;
  pageCount?: number | null;
}

export type StoredCurriculumIssue = CurriculumIssue & { id: string };

const ALLOWED_CORRECTION_PATTERNS: readonly RegExp[] = [
  /^modules\[\d+\]\.(moduleNumber|code|title|plannedHours)$/,
  /^unassignedOccurrences\[\d+\]\.assignedModuleNumber$/,
  /^sequences\[\d+\]\.(code|moduleCode|title|plannedHours)$/,
  /^sequences\[\d+\]\.objectives\[\d+\]$/,
  /^sequences\[\d+\]\.competencyCodes\[\d+\]$/,
  /^sequences\[\d+\]\.seances\[\d+\]\.(title|plannedMinutes)$/,
  /^competencies\[\d+\]\.(code|description)$/,
  /^evaluationCriteria\[\d+\]\.(code|description)$/,
  /^approvedTotalsHours$/,
];

const BANNED_PATH_TOKENS = new Set(["__proto__", "constructor", "prototype"]);

function requireFirst<T>(rows: T[], label: string): T {
  const row = rows[0];
  if (!row) throw new Error(`${label} : aucune ligne retournée.`);
  return row;
}

function invalidCorrectionPathError(fieldPath: string): AppError {
  const message = `Chemin de correction invalide : ${fieldPath}`;
  return new AppError(400, "VALIDATION_FAILED", message, [{ field: "fieldPath", message }]);
}

/** Canonical deterministic source-set identity ordered by source document ID. */
export function computeSourceSetHashFromRecords(entries: readonly SourceSetHashEntry[]): string {
  if (entries.length === 0) return "";
  const sorted = [...entries].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const payload = sorted
    .map(
      (entry) =>
        `${entry.id}:${entry.category}:${entry.versionId}:${entry.versionNumber}:${entry.sha256 ?? ""}`,
    )
    .join("\n");
  return createHash("sha256").update(payload).digest("hex");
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
    originalFilename: version.originalFilename ?? document.originalFilename,
    mimeType: version.mimeType ?? document.mimeType,
    sizeBytes: version.sizeBytes ?? document.sizeBytes,
    sha256: version.sha256 ?? document.sha256,
    storageKey: version.storageKey,
    versionNumber: version.versionNumber,
    parserVersion: version.parserVersion,
    uploadedBy: version.uploadedBy ?? document.uploadedBy,
    uploadedAt: version.createdAt.toISOString(),
  };
}

/** Acquires the top-level subject lock (lock order: subjects -> source_documents -> curriculum_versions). */
async function lockSubjectForUpdate(
  tx: Transaction,
  subjectId: string,
  actorId: string,
): Promise<{ plannedHours: number; moduleNumber: string | null }> {
  const rows = await tx
    .select({
      id: subjects.id,
      createdBy: subjects.createdBy,
      plannedHours: subjects.plannedHours,
      moduleNumber: subjects.moduleNumber,
    })
    .from(subjects)
    .where(eq(subjects.id, subjectId))
    .for("update");
  const subject = rows[0];
  if (!subject || subject.createdBy !== actorId) {
    throw forbiddenError();
  }
  return { plannedHours: subject.plannedHours, moduleNumber: subject.moduleNumber };
}

function canonicalTargetScope(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  return normalizeModuleNumber(raw) ?? raw.trim().toUpperCase();
}

async function loadLatestSourceRecords(
  dbOrTx: DbExecutor,
  subjectId: string,
): Promise<SourceDocumentRecord[]> {
  const documents = await dbOrTx
    .select()
    .from(sourceDocuments)
    .where(eq(sourceDocuments.subjectId, subjectId))
    .orderBy(asc(sourceDocuments.createdAt), asc(sourceDocuments.id));
  if (documents.length === 0) return [];

  const versions = await dbOrTx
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

export async function computeCurrentSourceSetHash(
  dbOrTx: DbExecutor,
  subjectId: string,
): Promise<string> {
  const records = await loadLatestSourceRecords(dbOrTx, subjectId);
  return computeSourceSetHashFromRecords(records);
}

/** Marks every draft curriculum version for a subject stale while keeping its original sourceSetHash. */
async function invalidateSubjectDrafts(tx: Transaction, subjectId: string): Promise<void> {
  const drafts = await tx
    .select({ id: curriculumVersions.id })
    .from(curriculumVersions)
    .where(and(eq(curriculumVersions.subjectId, subjectId), eq(curriculumVersions.status, "draft")))
    .orderBy(asc(curriculumVersions.id))
    .for("update");
  if (drafts.length === 0) return;

  const draftIds = drafts.map((draft) => draft.id);
  const updated = await tx
    .update(curriculumVersions)
    .set({
      staleRevision: true,
      revisionId: sql`gen_random_uuid()`,
      validatedRevisionId: null,
      updatedAt: sql`now()`,
    })
    .where(and(inArray(curriculumVersions.id, draftIds), eq(curriculumVersions.status, "draft")))
    .returning({ id: curriculumVersions.id });
  if (updated.length !== draftIds.length) {
    throw conflictError("Conflit d'état lors de l'invalidation des brouillons de curriculum.");
  }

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

/** Stores an immutable source document with its first storage version (spec4 §3.2). */
export async function createSourceDocument(
  db: Db,
  input: CreateSourceDocumentInput,
): Promise<SourceDocumentRecord> {
  return db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, input.subjectId, input.uploadedBy);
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
          originalFilename: input.originalFilename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          sha256: input.sha256,
          uploadedBy: input.uploadedBy,
        })
        .returning(),
      "version du document source",
    );

    await tx
      .update(sourceDocuments)
      .set({ currentVersionId: version.id })
      .where(eq(sourceDocuments.id, document.id));

    await invalidateSubjectDrafts(tx, input.subjectId);

    await tx.insert(auditEvents).values({
      actorId: input.uploadedBy,
      action: "source_document_uploaded",
      targetType: "source_document",
      targetId: document.id,
      metadata: {
        subjectId: input.subjectId,
        sha256: input.sha256,
        category: input.category,
        originalFilename: input.originalFilename,
        versionNumber: version.versionNumber,
        versionId: version.id,
      },
    });
    return toDocumentRecord(document, version);
  });
}

/** Lists the latest stored version of every source document of a subject. */
export async function listSourceDocuments(
  db: Db,
  subjectId: string,
): Promise<SourceDocumentRecord[]> {
  return loadLatestSourceRecords(db, subjectId);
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

/** Rebuilds the normalized rows from the authoritative proposal snapshot. */
async function persistNormalizedProposal(
  tx: Transaction,
  versionId: string,
  proposal: CurriculumProposal,
): Promise<void> {
  await tx
    .delete(curriculumSourceLinks)
    .where(eq(curriculumSourceLinks.curriculumVersionId, versionId));
  await tx.delete(modules).where(eq(modules.curriculumVersionId, versionId));
  await tx.delete(competencies).where(eq(competencies.curriculumVersionId, versionId));
  await tx.delete(evaluationCriteria).where(eq(evaluationCriteria.curriculumVersionId, versionId));

  const links: Array<{ fieldPath: string; reference: ProvenanceReference }> = [];
  const moduleIds = new Map<string, string>();
  const moduleIdsByNormalized = new Map<string, string>();
  for (const [index, module] of proposal.modules.entries()) {
    const rawNumber = module.moduleNumber?.value ?? module.code.value;
    const normalizedNumber =
      module.normalizedModuleNumber ?? normalizeModuleNumber(rawNumber) ?? null;
    const row = requireFirst(
      await tx
        .insert(modules)
        .values({
          curriculumVersionId: versionId,
          moduleNumber: rawNumber,
          normalizedModuleNumber: normalizedNumber,
          code: module.code.value,
          title: module.title.value,
          plannedHours: module.plannedHours?.value ?? null,
          sortOrder: index,
        })
        .returning({ id: modules.id }),
      "module",
    );
    moduleIds.set(module.code.value, row.id);
    if (module.moduleNumber) {
      moduleIds.set(module.moduleNumber.value, row.id);
      collectReferences(links, `modules[${index}].moduleNumber`, module.moduleNumber.references);
    }
    if (normalizedNumber) {
      moduleIdsByNormalized.set(normalizedNumber, row.id);
    }
    collectReferences(links, `modules[${index}].code`, module.code.references);
    collectReferences(links, `modules[${index}].title`, module.title.references);
    if (module.competencyStatement) {
      collectReferences(
        links,
        `modules[${index}].competencyStatement`,
        module.competencyStatement.references,
      );
    }
    if (module.plannedHours) {
      collectReferences(links, `modules[${index}].plannedHours`, module.plannedHours.references);
    }
    if (module.evaluationDurationHours) {
      collectReferences(
        links,
        `modules[${index}].evaluationDurationHours`,
        module.evaluationDurationHours.references,
      );
    }
    for (const [objIndex, obj] of (module.objectives ?? []).entries()) {
      collectReferences(links, `modules[${index}].objectives[${objIndex}]`, obj.references);
    }
    for (const [codeIndex, code] of (module.competencyCodes ?? []).entries()) {
      collectReferences(links, `modules[${index}].competencyCodes[${codeIndex}]`, code.references);
    }
    for (const [critIndex, crit] of (module.evaluationCriteriaCodes ?? []).entries()) {
      collectReferences(
        links,
        `modules[${index}].evaluationCriteriaCodes[${critIndex}]`,
        crit.references,
      );
    }
  }

  for (const [index, sequence] of proposal.sequences.entries()) {
    const seqNorm = normalizeModuleNumber(sequence.moduleCode.value);
    const moduleId =
      moduleIds.get(sequence.moduleCode.value) ??
      (seqNorm ? moduleIdsByNormalized.get(seqNorm) : undefined);
    if (!moduleId) continue;
    const row = requireFirst(
      await tx
        .insert(sequences)
        .values({
          moduleId,
          code: sequence.code.value,
          title: sequence.title.value,
          plannedHours: sequence.plannedHours?.value ?? null,
          sortOrder: index,
        })
        .returning({ id: sequences.id }),
      "séquence",
    );
    collectReferences(links, `sequences[${index}].code`, sequence.code.references);
    collectReferences(links, `sequences[${index}].moduleCode`, sequence.moduleCode.references);
    collectReferences(links, `sequences[${index}].title`, sequence.title.references);
    if (sequence.plannedHours) {
      collectReferences(
        links,
        `sequences[${index}].plannedHours`,
        sequence.plannedHours.references,
      );
    }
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
      curriculumVersionId: versionId,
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
      curriculumVersionId: versionId,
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
  if (proposal.approvedTotalsHours) {
    collectReferences(links, "approvedTotalsHours", proposal.approvedTotalsHours.references);
  }
  if (links.length > 0) {
    await tx.insert(curriculumSourceLinks).values(
      links.map((link) => ({
        curriculumVersionId: versionId,
        fieldPath: link.fieldPath,
        documentVersionId: link.reference.documentVersionId,
        location: link.reference.location,
      })),
    );
  }
}

/** Persists an extracted proposal as a versioned draft with provenance and review issues. */
export async function createCurriculumDraft(
  db: Db,
  input: {
    proposal: CurriculumProposal;
    sourceSetHash?: string;
    extraIssues?: CurriculumIssue[];
    actorId: string;
    extractedDocumentVersions?: readonly ExtractedDocumentVersionUpdate[];
    sourceDocumentVersionIds?: readonly string[];
  },
): Promise<{ id: string; versionNumber: number }> {
  const proposal = curriculumProposalSchema.parse(input.proposal);
  const revisionId = randomUUID();

  return db.transaction(async (tx) => {
    const subject = await lockSubjectForUpdate(tx, proposal.subjectId, input.actorId);
    const report = validateCurriculumProposal(proposal, {
      subjectPlannedHours: subject.plannedHours,
    });
    const latestSourceRecords = await loadLatestSourceRecords(tx, proposal.subjectId);
    const currentSourceSetHash = computeSourceSetHashFromRecords(latestSourceRecords);
    const sourceSetHash = input.sourceSetHash ?? currentSourceSetHash;
    const sourceMismatch =
      input.sourceSetHash !== undefined &&
      currentSourceSetHash !== "" &&
      input.sourceSetHash !== currentSourceSetHash;
    const targetModuleMismatch =
      canonicalTargetScope(proposal.targetModuleNumber) !==
      canonicalTargetScope(subject.moduleNumber);
    const isStaleOnInsert = sourceMismatch || targetModuleMismatch;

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
          sourceSetHash,
          revisionId,
          validatedRevisionId: isStaleOnInsert ? null : revisionId,
          staleRevision: isStaleOnInsert,
          proposalJson: proposal,
        })
        .returning({ id: curriculumVersions.id, revisionId: curriculumVersions.revisionId }),
      "version de curriculum",
    );

    await persistNormalizedProposal(tx, version.id, proposal);

    const manifestVersionIds = Array.from(
      new Set(
        input.sourceDocumentVersionIds ??
          input.extractedDocumentVersions?.map((item) => item.versionId) ??
          latestSourceRecords.map((record) => record.versionId),
      ),
    );
    if (manifestVersionIds.length > 0) {
      await tx
        .insert(curriculumVersionSources)
        .values(
          manifestVersionIds.map((sourceDocumentVersionId) => ({
            curriculumVersionId: version.id,
            sourceDocumentVersionId,
          })),
        )
        .onConflictDoNothing();
    }

    if (input.extractedDocumentVersions) {
      for (const item of input.extractedDocumentVersions) {
        await tx
          .update(sourceDocumentVersions)
          .set({
            parserVersion: item.parserVersion,
            ...(item.pageCount !== undefined ? { pageCount: item.pageCount } : {}),
            extractionStatus: item.hasBlockingWarnings ? "flagged" : "extracted",
            extractedAt: sql`now()`,
            updatedAt: sql`now()`,
          })
          .where(eq(sourceDocumentVersions.id, item.versionId));
      }
    }

    const conflictValues = new Map<string, ExtractedConflictValue[]>(
      proposal.conflicts.map((conflict) => [conflict.fieldPath, conflict.values]),
    );
    const issues = [...report.issues, ...(input.extraIssues ?? [])];
    if (issues.length > 0) {
      await tx.insert(curriculumIssues).values(
        issues.map((issue) => ({
          curriculumVersionId: version.id,
          revisionId: version.revisionId,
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

    await tx.insert(auditEvents).values({
      actorId: input.actorId,
      action: "curriculum_draft_created",
      targetType: "curriculum_version",
      targetId: version.id,
      metadata: {
        subjectId: proposal.subjectId,
        versionNumber,
        revisionId: version.revisionId,
        sourceSetHash,
      },
    });
    return { id: version.id, versionNumber };
  });
}

function toVersionStatus(status: string): CurriculumVersionStatus {
  if (status === "draft" || status === "approved" || status === "superseded") {
    return status;
  }
  throw new Error(`Statut de version de curriculum inattendu : ${status}`);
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
      revisionId: curriculumVersions.revisionId,
      validatedRevisionId: curriculumVersions.validatedRevisionId,
      staleRevision: curriculumVersions.staleRevision,
      supersedesVersionId: curriculumVersions.supersedesVersionId,
      approvedBy: curriculumVersions.approvedBy,
      approvedAt: curriculumVersions.approvedAt,
      createdAt: curriculumVersions.createdAt,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.id, versionId));
  const version = rows[0];
  if (!version) return null;
  return {
    ...version,
    status: toVersionStatus(version.status),
    approvedAt: version.approvedAt?.toISOString() ?? null,
    createdAt: version.createdAt.toISOString(),
  };
}

/** Lists persisted curriculum versions for a subject, newest first. */
export async function listCurriculumVersions(
  db: Db,
  subjectId: string,
): Promise<CurriculumVersionSummary[]> {
  const rows = await db
    .select({
      id: curriculumVersions.id,
      subjectId: curriculumVersions.subjectId,
      versionNumber: curriculumVersions.versionNumber,
      status: curriculumVersions.status,
      sourceSetHash: curriculumVersions.sourceSetHash,
      revisionId: curriculumVersions.revisionId,
      validatedRevisionId: curriculumVersions.validatedRevisionId,
      staleRevision: curriculumVersions.staleRevision,
      supersedesVersionId: curriculumVersions.supersedesVersionId,
      approvedBy: curriculumVersions.approvedBy,
      approvedAt: curriculumVersions.approvedAt,
      createdAt: curriculumVersions.createdAt,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.subjectId, subjectId))
    .orderBy(
      desc(curriculumVersions.versionNumber),
      desc(curriculumVersions.createdAt),
      desc(curriculumVersions.id),
    );
  return rows.map((version) => ({
    ...version,
    status: toVersionStatus(version.status),
    approvedAt: version.approvedAt?.toISOString() ?? null,
    createdAt: version.createdAt.toISOString(),
  }));
}

function issueFromRow(row: typeof curriculumIssues.$inferSelect): CurriculumIssue {
  return {
    code: row.code,
    severity: row.severity,
    fieldPath: row.fieldPath,
    message: row.message,
    references: row.references,
    competingReferences: row.competingReferences,
    ...(row.resolution ? { resolution: row.resolution } : {}),
  };
}

export async function listCurriculumIssues(
  db: Db,
  versionId: string,
): Promise<StoredCurriculumIssue[]> {
  const rows = await db
    .select()
    .from(curriculumIssues)
    .where(
      and(
        eq(curriculumIssues.curriculumVersionId, versionId),
        isNull(curriculumIssues.supersededAt),
      ),
    )
    .orderBy(curriculumIssues.fieldPath);
  return rows.map((row) => ({ id: row.id, ...issueFromRow(row) }));
}

/** Lists documented Formateur corrections recorded on a curriculum version (oldest first). */
export async function listCurriculumCorrections(
  db: Db,
  versionId: string,
): Promise<AppliedCorrection[]> {
  const rows = await db
    .select({
      fieldPath: curriculumCorrections.fieldPath,
      value: curriculumCorrections.value,
      decidedBy: curriculumCorrections.decidedBy,
      decidedAt: curriculumCorrections.decidedAt,
    })
    .from(curriculumCorrections)
    .where(eq(curriculumCorrections.curriculumVersionId, versionId))
    .orderBy(asc(curriculumCorrections.decidedAt), asc(curriculumCorrections.id));
  return rows.map((row) => ({
    fieldPath: row.fieldPath,
    value: row.value,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt.toISOString(),
  }));
}

/** Records a documented decision on a current draft revision issue (spec4 §3.3). */
export async function resolveCurriculumIssue(
  db: Db,
  input: { issueId: string; decision: string; decidedBy: string },
): Promise<void> {
  const { subjectId, versionId } = await assertIssueAccess(db, input.decidedBy, input.issueId);
  await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, input.decidedBy);
    const versionRows = await tx
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, versionId))
      .for("update");
    const version = versionRows[0];
    if (!version) throw forbiddenError();
    if (version.status !== "draft") {
      throw conflictError("Seul un brouillon de curriculum peut être modifié.");
    }
    if (version.staleRevision || version.validatedRevisionId !== version.revisionId) {
      throw conflictError("Ce brouillon est obsolète : réextraire les sources avant de résoudre.");
    }

    const issueRows = await tx
      .select()
      .from(curriculumIssues)
      .where(eq(curriculumIssues.id, input.issueId))
      .for("update");
    const issue = issueRows[0];
    if (!issue) throw forbiddenError();
    if (issue.supersededAt !== null || issue.revisionId !== version.revisionId) {
      throw conflictError("Ce signalement n'appartient plus à la révision courante.");
    }

    const updated = await tx
      .update(curriculumIssues)
      .set({
        resolution: sql`jsonb_build_object('decision', ${input.decision}::text, 'decidedBy', ${input.decidedBy}::text, 'decidedAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(curriculumIssues.id, issue.id),
          isNull(curriculumIssues.supersededAt),
          eq(curriculumIssues.revisionId, version.revisionId),
        ),
      )
      .returning({ id: curriculumIssues.id });
    if (updated.length !== 1) {
      throw conflictError("Ce signalement a été modifié simultanément.");
    }

    await tx.insert(auditEvents).values({
      actorId: input.decidedBy,
      action: "curriculum_issue_resolved",
      targetType: "curriculum_issue",
      targetId: issue.id,
      metadata: {
        subjectId,
        curriculumVersionId: issue.curriculumVersionId,
        revisionId: version.revisionId,
        decision: input.decision,
      },
    });
  });
}

export class CurriculumApprovalBlockedError extends Error {
  readonly issues: CurriculumIssue[];

  constructor(issues: CurriculumIssue[]) {
    super("Le curriculum contient des blocages non résolus.");
    this.name = "CurriculumApprovalBlockedError";
    this.issues = issues;
  }
}

export class CurriculumApprovalStaleError extends Error {
  constructor(message = "La validation n'est plus à jour pour cette révision du curriculum.") {
    super(message);
    this.name = "CurriculumApprovalStaleError";
  }
}

function versionSummary(row: typeof curriculumVersions.$inferSelect): CurriculumVersionSummary {
  return {
    id: row.id,
    subjectId: row.subjectId,
    versionNumber: row.versionNumber,
    status: toVersionStatus(row.status),
    sourceSetHash: row.sourceSetHash,
    revisionId: row.revisionId,
    validatedRevisionId: row.validatedRevisionId,
    staleRevision: row.staleRevision,
    supersedesVersionId: row.supersedesVersionId,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function loadVersionSourceSnapshots(
  dbOrTx: DbExecutor,
  versionId: string,
): Promise<SourceVersionRecordForDiff[]> {
  const manifestRows = await dbOrTx
    .select({
      documentId: sourceDocumentVersions.documentId,
      category: sourceDocuments.category,
      versionId: sourceDocumentVersions.id,
      versionNumber: sourceDocumentVersions.versionNumber,
      originalFilename: sourceDocumentVersions.originalFilename,
      sha256: sourceDocumentVersions.sha256,
    })
    .from(curriculumVersionSources)
    .innerJoin(
      sourceDocumentVersions,
      eq(curriculumVersionSources.sourceDocumentVersionId, sourceDocumentVersions.id),
    )
    .innerJoin(sourceDocuments, eq(sourceDocumentVersions.documentId, sourceDocuments.id))
    .where(eq(curriculumVersionSources.curriculumVersionId, versionId));

  if (manifestRows.length > 0) {
    return manifestRows;
  }

  // Fallback for legacy versions extracted before curriculum_version_sources existed.
  const linkRows = await dbOrTx
    .selectDistinct({
      documentId: sourceDocumentVersions.documentId,
      category: sourceDocuments.category,
      versionId: sourceDocumentVersions.id,
      versionNumber: sourceDocumentVersions.versionNumber,
      originalFilename: sourceDocumentVersions.originalFilename,
      sha256: sourceDocumentVersions.sha256,
    })
    .from(curriculumSourceLinks)
    .innerJoin(
      sourceDocumentVersions,
      eq(curriculumSourceLinks.documentVersionId, sourceDocumentVersions.id),
    )
    .innerJoin(sourceDocuments, eq(sourceDocumentVersions.documentId, sourceDocuments.id))
    .where(eq(curriculumSourceLinks.curriculumVersionId, versionId));

  return linkRows;
}

type RejectionCategory =
  | "version_superseded"
  | "stale_revision"
  | "source_set_mismatch"
  | "invalid_snapshot"
  | "blocking_issues"
  | "concurrent_modification";

type ApprovalResult =
  | { ok: true; summary: CurriculumVersionSummary }
  | { ok: false; error: CurriculumApprovalBlockedError | CurriculumApprovalStaleError };

function collectApprovalBlockers(
  recomputedIssues: readonly CurriculumIssue[],
  currentIssues: readonly (typeof curriculumIssues.$inferSelect)[],
): CurriculumIssue[] {
  const resolutions = new Map(
    currentIssues
      .filter((row) => RESOLVABLE_ISSUE_CODES.has(row.code) && row.resolution !== null)
      .map((row) => [`${row.code}:${row.fieldPath}`, row.resolution]),
  );

  const blockers = new Map<string, CurriculumIssue>();
  for (const issue of recomputedIssues) {
    if (issue.severity !== "blocking") continue;
    if (
      RESOLVABLE_ISSUE_CODES.has(issue.code) &&
      resolutions.has(`${issue.code}:${issue.fieldPath}`)
    ) {
      continue;
    }
    blockers.set(`${issue.code}:${issue.fieldPath}`, issue);
  }
  for (const row of currentIssues) {
    const isBlocking =
      row.severity === "blocking" || ALWAYS_BLOCKING_EXTRACTION_CODES.has(row.code);
    if (!isBlocking) continue;
    if (RESOLVABLE_ISSUE_CODES.has(row.code) && row.resolution !== null) continue;
    blockers.set(`${row.code}:${row.fieldPath}`, issueFromRow(row));
  }
  return Array.from(blockers.values());
}

/**
 * Approves only the current, non-stale canonical draft revision after locking the
 * subject and version rows, verifying source-set identity, and recomputing validation.
 * Rejection audit events commit inside the same transaction without mutating curriculum rows.
 */
export async function approveCurriculumVersion(
  db: Db,
  input: {
    versionId: string;
    actorId: string;
    note?: string;
    reReviewMarkers?: readonly DownstreamReReviewMarker[];
  },
  hooks?: ConcurrencyHooks,
): Promise<CurriculumVersionSummary> {
  const subjectId = await assertVersionAccess(db, input.actorId, input.versionId);

  const result = await db.transaction(async (tx): Promise<ApprovalResult> => {
    const subject = await lockSubjectForUpdate(tx, subjectId, input.actorId);
    const versionRows = await tx
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, input.versionId))
      .for("update");
    const version = versionRows[0];
    if (!version) throw forbiddenError();
    if (hooks?.afterLock) await hooks.afterLock();
    if (version.status === "approved") {
      return { ok: true, summary: versionSummary(version) };
    }

    const currentSourceSetHash = await computeCurrentSourceSetHash(tx, version.subjectId);
    const reject = async (
      rejectionCategory: RejectionCategory,
      error: CurriculumApprovalBlockedError | CurriculumApprovalStaleError,
      blockingIssues: readonly CurriculumIssue[] = [],
    ): Promise<ApprovalResult> => {
      await tx.insert(auditEvents).values({
        actorId: input.actorId,
        action: "curriculum_approval_rejected",
        targetType: "curriculum_version",
        targetId: version.id,
        metadata: {
          subjectId: version.subjectId,
          versionNumber: version.versionNumber,
          revisionId: version.revisionId,
          validatedRevisionId: version.validatedRevisionId,
          staleRevision: version.staleRevision,
          sourceSetHash: version.sourceSetHash,
          currentSourceSetHash,
          rejectionCategory,
          reason: error.message,
          ...(blockingIssues.length > 0
            ? {
                issues: blockingIssues.map((issue) => issue.code),
                issueDetails: blockingIssues.map((issue) => ({
                  code: issue.code,
                  fieldPath: issue.fieldPath,
                })),
              }
            : {}),
        },
      });
      return { ok: false, error };
    };

    if (version.status === "superseded") {
      return reject(
        "version_superseded",
        new CurriculumApprovalStaleError("Une version remplacée ne peut pas être approuvée."),
      );
    }
    if (version.staleRevision || version.validatedRevisionId !== version.revisionId) {
      return reject("stale_revision", new CurriculumApprovalStaleError());
    }
    if (
      !version.sourceSetHash ||
      !currentSourceSetHash ||
      version.sourceSetHash !== currentSourceSetHash
    ) {
      return reject(
        "source_set_mismatch",
        new CurriculumApprovalStaleError(
          "Les documents sources ont changé depuis l'extraction : une réextraction est requise.",
        ),
      );
    }

    const currentIssues = await tx
      .select()
      .from(curriculumIssues)
      .where(
        and(
          eq(curriculumIssues.curriculumVersionId, version.id),
          isNull(curriculumIssues.supersededAt),
        ),
      );
    if (currentIssues.some((row) => row.revisionId !== version.revisionId)) {
      return reject("stale_revision", new CurriculumApprovalStaleError());
    }

    const parsedSnapshot = curriculumProposalSchema.safeParse(version.proposalJson);
    if (!parsedSnapshot.success) {
      return reject(
        "invalid_snapshot",
        new CurriculumApprovalStaleError(
          "La proposition de curriculum est incomplète ou obsolète et doit être réextraite.",
        ),
      );
    }

    if (
      canonicalTargetScope(parsedSnapshot.data.targetModuleNumber) !==
      canonicalTargetScope(subject.moduleNumber)
    ) {
      return reject(
        "stale_revision",
        new CurriculumApprovalStaleError(
          "Le numéro de module configuré sur la matière a changé depuis l'extraction : une réextraction est requise.",
        ),
      );
    }

    const recomputed = validateCurriculumProposal(parsedSnapshot.data, {
      subjectPlannedHours: subject.plannedHours,
    });
    const blockingIssues = collectApprovalBlockers(recomputed.issues, currentIssues);
    if (blockingIssues.length > 0) {
      return reject(
        "blocking_issues",
        new CurriculumApprovalBlockedError(blockingIssues),
        blockingIssues,
      );
    }

    if (hooks?.afterValidation) await hooks.afterValidation();

    // Supersede any currently approved version for this subject BEFORE approving the new version
    // so the DB single-approved-per-subject partial unique index is preserved atomically.
    const previousApprovedRows = await tx
      .select({
        id: curriculumVersions.id,
        versionNumber: curriculumVersions.versionNumber,
        proposalJson: curriculumVersions.proposalJson,
      })
      .from(curriculumVersions)
      .where(
        and(
          eq(curriculumVersions.subjectId, version.subjectId),
          eq(curriculumVersions.status, "approved"),
        ),
      )
      .for("update");
    const previousApproved = previousApprovedRows[0] ?? null;
    const previousApprovedId = previousApproved?.id ?? null;
    if (previousApprovedId) {
      await tx
        .update(curriculumVersions)
        .set({
          status: "superseded",
          updatedAt: sql`now()`,
        })
        .where(eq(curriculumVersions.id, previousApprovedId));
    }

    const updatedRows = await tx
      .update(curriculumVersions)
      .set({
        status: "approved",
        supersedesVersionId: previousApprovedId,
        approvedBy: input.actorId,
        approvedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(curriculumVersions.id, version.id),
          eq(curriculumVersions.status, "draft"),
          eq(curriculumVersions.staleRevision, false),
          eq(curriculumVersions.revisionId, version.revisionId),
          eq(curriculumVersions.validatedRevisionId, version.revisionId),
          eq(curriculumVersions.sourceSetHash, currentSourceSetHash),
        ),
      )
      .returning();
    const updated = updatedRows[0];
    if (!updated) {
      return reject("concurrent_modification", new CurriculumApprovalStaleError());
    }

    // Atomic structural diff & downstream re-review flag persistence inside the SAME transaction.
    // Any marker failure rolls back the entire approval + superseding transition.
    let reReviewFlagsCreated = 0;
    if (previousApproved) {
      const parsedPrev = curriculumProposalSchema.safeParse(previousApproved.proposalJson);
      const fromSources = await loadVersionSourceSnapshots(tx, previousApproved.id);
      const toSources = await loadVersionSourceSnapshots(tx, updated.id);
      const prevProposal: CurriculumProposal = parsedPrev.success
        ? parsedPrev.data
        : {
            subjectId: version.subjectId,
            modules: [],
            sequences: [],
            competencies: [],
            evaluationCriteria: [],
            conflicts: [],
            unmappedLocations: [],
            moduleOccurrences: [],
            unassignedOccurrences: [],
          };

      const diff = diffCurriculumProposals(prevProposal, parsedSnapshot.data, {
        fromSources,
        toSources,
      });

      const markers = input.reReviewMarkers ?? createDefaultReReviewMarkers();
      const transitionCtx = {
        subjectId: version.subjectId,
        fromVersionId: previousApproved.id,
        fromVersionNumber: previousApproved.versionNumber,
        toVersionId: updated.id,
        toVersionNumber: updated.versionNumber,
        actorId: input.actorId,
        scopePolicy: "future_sessions_only" as const,
        diff,
      };

      const collectedFlags = [];
      for (const marker of markers) {
        const markerFlags = await marker.collectFlags(tx, transitionCtx);
        collectedFlags.push(...markerFlags);
      }

      if (collectedFlags.length > 0) {
        const deduped = new Map(
          collectedFlags.map((flag) => [`${flag.targetType}:${flag.targetKey}`, flag] as const),
        );
        const toInsert = Array.from(deduped.values()).map((flag) => ({
          subjectId: version.subjectId,
          fromVersionId: previousApproved.id,
          toVersionId: updated.id,
          scopePolicy: "future_sessions_only" as const,
          targetType: flag.targetType,
          targetId: flag.targetId,
          sessionTemplateId: flag.sessionTemplateId ?? null,
          targetKey: flag.targetKey,
          changeSummary: flag.changeSummary,
          diffDetails: flag.diffDetails,
          status: "pending_re_review" as const,
        }));
        await tx.insert(curriculumReReviewFlags).values(toInsert);
        reReviewFlagsCreated = toInsert.length;
      }
    }

    await tx.insert(auditEvents).values({
      actorId: input.actorId,
      action: "curriculum_approved",
      targetType: "curriculum_version",
      targetId: version.id,
      metadata: {
        subjectId: version.subjectId,
        versionNumber: version.versionNumber,
        revisionId: version.revisionId,
        sourceSetHash: version.sourceSetHash,
        scopePolicy: "future_sessions_only",
        ...(previousApprovedId
          ? { supersedesVersionId: previousApprovedId, reReviewFlagsCreated }
          : {}),
        ...(input.note ? { note: input.note } : {}),
      },
    });
    return { ok: true, summary: versionSummary(updated) };
  });

  if (!result.ok) throw result.error;
  return result.summary;
}

function assertAllowedCorrectionPath(fieldPath: string): void {
  if (!ALLOWED_CORRECTION_PATTERNS.some((pattern) => pattern.test(fieldPath))) {
    throw invalidCorrectionPathError(fieldPath);
  }
}

function setFieldValue(
  target: CurriculumProposal,
  fieldPath: string,
  value: string | number,
): void {
  assertAllowedCorrectionPath(fieldPath);
  const tokens = fieldPath.replace(/\[(\d+)\]/g, ".$1").split(".");
  if (tokens.some((token) => BANNED_PATH_TOKENS.has(token))) {
    throw invalidCorrectionPathError(fieldPath);
  }

  let current: unknown = target;
  for (const token of tokens.slice(0, -1)) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(token)) throw invalidCorrectionPathError(fieldPath);
      const index = Number(token);
      if (index < 0 || index >= current.length) throw invalidCorrectionPathError(fieldPath);
      current = current[index];
      continue;
    }
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, token)) {
      throw invalidCorrectionPathError(fieldPath);
    }
    current = (current as Record<string, unknown>)[token];
  }

  const last = tokens.at(-1);
  if (last === undefined || typeof current !== "object" || current === null) {
    throw invalidCorrectionPathError(fieldPath);
  }

  if (Array.isArray(current)) {
    if (!/^\d+$/.test(last)) throw invalidCorrectionPathError(fieldPath);
    const index = Number(last);
    if (index < 0 || index >= current.length) throw invalidCorrectionPathError(fieldPath);
    const item = current[index] as unknown;
    if (typeof item === "object" && item !== null && "value" in item) {
      (item as { value: string | number }).value = value;
      return;
    }
    current[index] = value;
    return;
  }

  const parent = current as Record<string, unknown>;
  const isRootApprovedTotals = current === target && last === "approvedTotalsHours";
  if (isRootApprovedTotals && parent[last] === undefined) {
    const conflict = target.conflicts.find((item) => item.fieldPath === "approvedTotalsHours");
    const numericValue = typeof value === "number" ? value : Number.NaN;
    const matching =
      conflict?.values.filter((candidate) => Number(candidate.value) === numericValue) ?? [];
    if (matching.length === 0) {
      throw invalidCorrectionPathError(fieldPath);
    }
    target.approvedTotalsHours = {
      value: numericValue,
      references: matching.map((candidate) => candidate.reference),
    };
    return;
  }

  // Case E: Assign a documented module number to an unassigned occurrence without altering raw source evidence.
  if (
    /^unassignedOccurrences\[\d+\]\.assignedModuleNumber$/.test(fieldPath) &&
    last === "assignedModuleNumber"
  ) {
    if (typeof value !== "string") {
      throw validationError([
        { field: "value", message: "Le numéro de module attribué doit être une chaîne non vide." },
      ]);
    }
    const cleaned = cleanRawModuleNumber(value);
    const normalized = cleaned ? normalizeModuleNumber(cleaned) : null;
    if (!cleaned || !normalized) {
      throw validationError([
        {
          field: "value",
          message: "Le numéro de module attribué est invalide (ex. 01, 15, M01).",
        },
      ]);
    }
    parent[last] = cleaned;
    return;
  }

  // Adopting a conflicting official module plannedHours candidate preserves its official provenance
  // while blocking invention of official hours without source evidence.
  if (/^modules\[\d+\]\.plannedHours$/.test(fieldPath) && parent[last] === undefined) {
    const conflict = target.conflicts.find((item) => item.fieldPath === fieldPath);
    const numericValue = typeof value === "number" ? value : Number.NaN;
    const matching =
      conflict?.values.filter((candidate) => Number(candidate.value) === numericValue) ?? [];
    if (matching.length === 0) {
      throw invalidCorrectionPathError(fieldPath);
    }
    parent[last] = {
      value: numericValue,
      references: matching.map((candidate) => candidate.reference),
    };
    return;
  }

  if (!Object.hasOwn(parent, last) || parent[last] === undefined) {
    throw invalidCorrectionPathError(fieldPath);
  }
  const field = parent[last];
  // Extracted fields are { value, references } objects: keep their provenance.
  if (typeof field === "object" && field !== null && "value" in field) {
    const previousValue = (field as { value: string | number }).value;
    (field as { value: string | number }).value = value;
    if (/^modules\[\d+\]\.moduleNumber$/.test(fieldPath) && typeof value === "string") {
      const normalized = normalizeModuleNumber(value);
      if (normalized) {
        parent.normalizedModuleNumber = normalized;
      }
      const codeField = parent.code as { value: string } | undefined;
      if (codeField && codeField.value === previousValue) {
        codeField.value = value;
      }
    }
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
  const parsed = curriculumProposalSchema.safeParse(row.proposalJson);
  if (!parsed.success) {
    throw conflictError(
      "La proposition de curriculum est incomplète ou obsolète et doit être réextraite.",
    );
  }
  return parsed.data;
}

/**
 * Applies an allowlisted correction to the canonical draft snapshot, validates the
 * resulting proposal, rebuilds normalized rows and revalidates in one transaction.
 */
export async function recordCurriculumCorrection(
  db: Db,
  input: { versionId: string; fieldPath: string; value: string | number; decidedBy: string },
  hooks?: ConcurrencyHooks,
): Promise<void> {
  assertAllowedCorrectionPath(input.fieldPath);
  const subjectId = await assertVersionAccess(db, input.decidedBy, input.versionId);

  await db.transaction(async (tx) => {
    const subject = await lockSubjectForUpdate(tx, subjectId, input.decidedBy);
    const versionRows = await tx
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, input.versionId))
      .for("update");
    const version = versionRows[0];
    if (!version) throw forbiddenError();
    if (hooks?.afterLock) await hooks.afterLock();

    if (version.status !== "draft") {
      throw conflictError("Seul un brouillon de curriculum peut être corrigé.");
    }
    if (version.staleRevision || version.validatedRevisionId !== version.revisionId) {
      throw conflictError(
        "Ce brouillon est obsolète : réextraire les sources avant de le corriger.",
      );
    }

    const parsedSnapshot = curriculumProposalSchema.safeParse(version.proposalJson);
    if (!parsedSnapshot.success) {
      throw conflictError(
        "La proposition de curriculum est incomplète ou obsolète et doit être réextraite.",
      );
    }

    const mutated = structuredClone(parsedSnapshot.data);
    setFieldValue(mutated, input.fieldPath, input.value);
    const validatedProposal = curriculumProposalSchema.safeParse(mutated);
    if (!validatedProposal.success) {
      throw validationError(
        validatedProposal.error.issues.map((issue) => ({
          field: issue.path.map(String).join(".") || "value",
          message: issue.message,
        })),
      );
    }
    const corrected = validatedProposal.data;

    const currentIssues = await tx
      .select()
      .from(curriculumIssues)
      .where(
        and(
          eq(curriculumIssues.curriculumVersionId, version.id),
          isNull(curriculumIssues.supersededAt),
        ),
      );
    const report = validateCurriculumProposal(corrected, {
      subjectPlannedHours: subject.plannedHours,
    });
    const previousResolutions = new Map(
      currentIssues
        .filter((row) => RESOLVABLE_ISSUE_CODES.has(row.code) && row.resolution !== null)
        .map((row) => [`${row.code}:${row.fieldPath}`, row.resolution] as const),
    );
    const carried = currentIssues
      .filter((row) => EXTRACTION_ISSUE_CODES.has(row.code))
      .map((row) => ({
        code: row.code,
        severity: row.severity,
        fieldPath: row.fieldPath,
        message: row.message,
        references: row.references,
        competingReferences: row.competingReferences,
        conflictValues: row.conflictValues,
        resolution: row.resolution,
      }));

    await tx.insert(curriculumCorrections).values({
      curriculumVersionId: version.id,
      fieldPath: input.fieldPath,
      value: input.value,
      decidedBy: input.decidedBy,
    });
    const newRevisionId = randomUUID();
    const rotatedRows = await tx
      .update(curriculumVersions)
      .set({
        proposalJson: corrected,
        revisionId: newRevisionId,
        validatedRevisionId: newRevisionId,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(curriculumVersions.id, version.id),
          eq(curriculumVersions.status, "draft"),
          eq(curriculumVersions.staleRevision, false),
          eq(curriculumVersions.revisionId, version.revisionId),
        ),
      )
      .returning({ revisionId: curriculumVersions.revisionId });
    const rotated = rotatedRows[0];
    if (!rotated) {
      throw conflictError("La version du curriculum a été modifiée simultanément.");
    }

    await persistNormalizedProposal(tx, version.id, corrected);

    if (currentIssues.length > 0) {
      await tx
        .update(curriculumIssues)
        .set({ supersededAt: sql`now()`, updatedAt: sql`now()` })
        .where(
          and(
            eq(curriculumIssues.curriculumVersionId, version.id),
            isNull(curriculumIssues.supersededAt),
          ),
        );
    }

    const conflictValues = new Map<string, ExtractedConflictValue[]>(
      corrected.conflicts.map((conflict) => [conflict.fieldPath, conflict.values]),
    );
    const newIssues = [...report.issues, ...carried];
    if (newIssues.length > 0) {
      await tx.insert(curriculumIssues).values(
        newIssues.map((issue) => {
          const resolution =
            "resolution" in issue
              ? issue.resolution
              : previousResolutions.get(`${issue.code}:${issue.fieldPath}`);
          return {
            curriculumVersionId: version.id,
            revisionId: rotated.revisionId,
            code: issue.code,
            severity: issue.severity,
            fieldPath: issue.fieldPath,
            message: issue.message,
            references: issue.references,
            competingReferences: issue.competingReferences,
            conflictValues: conflictValues.get(issue.fieldPath) ?? [],
            ...(resolution ? { resolution } : {}),
          };
        }),
      );
    }
    await tx.insert(auditEvents).values({
      actorId: input.decidedBy,
      action: "curriculum_correction_recorded",
      targetType: "curriculum_version",
      targetId: version.id,
      metadata: {
        subjectId: version.subjectId,
        fieldPath: input.fieldPath,
        value: input.value,
        revisionId: rotated.revisionId,
      },
    });
  });
}

/** Replaces a source document with a new version, keeping history and invalidating drafts. */
export async function replaceSourceDocument(
  db: Db,
  input: {
    documentId: string;
    category: SourceCategory;
    originalFilename: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    requestedBy: string;
  },
  hooks?: ConcurrencyHooks,
): Promise<SourceDocumentRecord> {
  const subjectId = await assertSourceAccess(db, input.requestedBy, input.documentId);
  return db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, input.requestedBy);
    const docRows = await tx
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, input.documentId))
      .for("update");
    const document = docRows[0];
    if (!document) throw forbiddenError();
    if (document.category !== input.category) {
      throw validationError([
        {
          field: "category",
          message:
            "La catégorie du document de remplacement doit correspondre au document d'origine.",
        },
      ]);
    }
    if (hooks?.afterLock) await hooks.afterLock();

    const updatedDocRows = await tx
      .update(sourceDocuments)
      .set({
        title: input.originalFilename,
        originalFilename: input.originalFilename,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        sha256: input.sha256,
        updatedAt: sql`now()`,
      })
      .where(eq(sourceDocuments.id, document.id))
      .returning();
    const updatedDocument = requireFirst(updatedDocRows, "mise à jour du document source");

    const versions = await tx
      .select({ versionNumber: sourceDocumentVersions.versionNumber })
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, document.id));
    const versionNumber =
      versions.reduce((max, version) => Math.max(max, version.versionNumber), 0) + 1;
    const version = requireFirst(
      await tx
        .insert(sourceDocumentVersions)
        .values({
          documentId: document.id,
          versionNumber,
          storageKey: input.storageKey,
          originalFilename: input.originalFilename,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          sha256: input.sha256,
          uploadedBy: input.requestedBy,
          extractionStatus: "pending",
        })
        .returning(),
      "nouvelle version du document",
    );

    await tx
      .update(sourceDocuments)
      .set({ currentVersionId: version.id, updatedAt: sql`now()` })
      .where(eq(sourceDocuments.id, document.id));

    await invalidateSubjectDrafts(tx, document.subjectId);

    await tx.insert(auditEvents).values({
      actorId: input.requestedBy,
      action: "source_document_replaced",
      targetType: "source_document",
      targetId: document.id,
      metadata: {
        subjectId: document.subjectId,
        sha256: input.sha256,
        category: document.category,
        originalFilename: input.originalFilename,
        versionNumber: version.versionNumber,
        versionId: version.id,
        replacesDocumentId: input.documentId,
      },
    });
    return toDocumentRecord(updatedDocument, version);
  });
}

/**
 * Returns the complete immutable version history of an official source document (newest first),
 * reading authoritative per-version metadata directly from source_document_versions.
 */
export async function listSourceDocumentVersions(
  db: Db,
  actorId: string,
  sourceId: string,
): Promise<SourceDocumentVersionHistoryResponse> {
  await assertSourceAccess(db, actorId, sourceId);

  const docRows = await db
    .select({
      id: sourceDocuments.id,
      subjectId: sourceDocuments.subjectId,
      category: sourceDocuments.category,
      currentVersionId: sourceDocuments.currentVersionId,
    })
    .from(sourceDocuments)
    .where(eq(sourceDocuments.id, sourceId));
  const document = docRows[0];
  if (!document) throw forbiddenError();

  const versions = await db
    .select()
    .from(sourceDocumentVersions)
    .where(eq(sourceDocumentVersions.documentId, sourceId))
    .orderBy(desc(sourceDocumentVersions.versionNumber), desc(sourceDocumentVersions.createdAt));

  const currentVersionId = document.currentVersionId ?? versions[0]?.id ?? null;

  return {
    documentId: document.id,
    subjectId: document.subjectId,
    category: document.category,
    currentVersionId,
    versions: versions.map((version) => ({
      id: version.id,
      documentId: version.documentId,
      subjectId: document.subjectId,
      category: document.category,
      versionNumber: version.versionNumber,
      originalFilename: version.originalFilename,
      mimeType: version.mimeType,
      sizeBytes: version.sizeBytes,
      sha256: version.sha256,
      parserVersion: version.parserVersion,
      extractionStatus: version.extractionStatus,
      extractedAt: version.extractedAt ? version.extractedAt.toISOString() : null,
      uploadedBy: version.uploadedBy,
      uploadedAt: version.createdAt.toISOString(),
      isCurrent: version.id === currentVersionId,
    })),
  };
}

/**
 * Read-only deterministic side-by-side comparison of two official curriculum versions
 * belonging to the same subject. Never mutates historical records.
 */
export async function compareCurriculumVersions(
  db: Db,
  actorId: string,
  input: { subjectId: string; fromVersionId: string; toVersionId: string },
): Promise<CurriculumCompareResponse> {
  if (input.fromVersionId === input.toVersionId) {
    throw validationError([
      {
        field: "toVersionId",
        message: "Sélectionnez deux versions de curriculum distinctes pour la comparaison.",
      },
    ]);
  }
  await assertVersionsInSubject(db, actorId, input.subjectId, [
    input.fromVersionId,
    input.toVersionId,
  ]);

  const rows = await db
    .select()
    .from(curriculumVersions)
    .where(
      and(
        eq(curriculumVersions.subjectId, input.subjectId),
        inArray(curriculumVersions.id, [input.fromVersionId, input.toVersionId]),
      ),
    );
  const fromRow = rows.find((row) => row.id === input.fromVersionId);
  const toRow = rows.find((row) => row.id === input.toVersionId);
  if (!fromRow || !toRow) throw forbiddenError();

  const parsedFrom = curriculumProposalSchema.safeParse(fromRow.proposalJson);
  const parsedTo = curriculumProposalSchema.safeParse(toRow.proposalJson);
  if (!parsedFrom.success || !parsedTo.success) {
    throw conflictError(
      "L'une des versions sélectionnées ne contient pas un instantané de curriculum exploitable.",
    );
  }

  const [fromSources, toSources] = await Promise.all([
    loadVersionSourceSnapshots(db, fromRow.id),
    loadVersionSourceSnapshots(db, toRow.id),
  ]);

  const diff = diffCurriculumProposals(parsedFrom.data, parsedTo.data, {
    fromSources,
    toSources,
  });

  const toSummaryDto = (row: typeof curriculumVersions.$inferSelect) => ({
    id: row.id,
    subjectId: row.subjectId,
    versionNumber: row.versionNumber,
    status: toVersionStatus(row.status),
    staleRevision: row.staleRevision,
    supersedesVersionId: row.supersedesVersionId,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  });

  return {
    subjectId: input.subjectId,
    fromVersion: toSummaryDto(fromRow),
    toVersion: toSummaryDto(toRow),
    diff,
  };
}

type ReReviewFlagRow = typeof curriculumReReviewFlags.$inferSelect;

function toReReviewFlagDto(
  flag: ReReviewFlagRow,
  versionNumberById: ReadonlyMap<string, number>,
): CurriculumReReviewFlagDto {
  return {
    id: flag.id,
    subjectId: flag.subjectId,
    fromVersionId: flag.fromVersionId,
    fromVersionNumber: versionNumberById.get(flag.fromVersionId) ?? 1,
    toVersionId: flag.toVersionId,
    toVersionNumber: versionNumberById.get(flag.toVersionId) ?? 1,
    scopePolicy: flag.scopePolicy,
    targetType: flag.targetType,
    targetId: flag.targetId,
    sessionTemplateId: flag.sessionTemplateId,
    targetKey: flag.targetKey,
    changeSummary: flag.changeSummary,
    diffDetails: flag.diffDetails,
    status: flag.status,
    resolutionTrigger: flag.resolutionTrigger,
    resolutionRefId: flag.resolutionRefId,
    resolvedBy: flag.resolvedBy,
    resolvedAt: flag.resolvedAt ? flag.resolvedAt.toISOString() : null,
    resolutionNote: flag.resolutionNote,
    createdAt: flag.createdAt.toISOString(),
  };
}

/** Lists persisted re-review flags for a subject with version numbers resolved. */
export async function listReReviewFlags(
  db: Db,
  actorId: string,
  input: { subjectId: string; toVersionId?: string; status?: ReReviewFlagStatus },
): Promise<CurriculumReReviewFlagDto[]> {
  if (input.toVersionId) {
    await assertVersionsInSubject(db, actorId, input.subjectId, [input.toVersionId]);
  } else {
    await assertSubjectAccess(db, actorId, input.subjectId);
  }

  const conditions = [eq(curriculumReReviewFlags.subjectId, input.subjectId)];
  if (input.toVersionId) {
    conditions.push(eq(curriculumReReviewFlags.toVersionId, input.toVersionId));
  }
  if (input.status) {
    conditions.push(eq(curriculumReReviewFlags.status, input.status));
  }

  const [flags, versions] = await Promise.all([
    db
      .select()
      .from(curriculumReReviewFlags)
      .where(and(...conditions))
      .orderBy(desc(curriculumReReviewFlags.createdAt), asc(curriculumReReviewFlags.targetKey)),
    db
      .select({ id: curriculumVersions.id, versionNumber: curriculumVersions.versionNumber })
      .from(curriculumVersions)
      .where(eq(curriculumVersions.subjectId, input.subjectId)),
  ]);

  const versionNumberById = new Map(versions.map((v) => [v.id, v.versionNumber] as const));

  return flags.map((flag) => toReReviewFlagDto(flag, versionNumberById));
}

function resolveManualFlagTrigger(
  targetType: ReReviewTargetType,
): "structural_acknowledged" | "template_re_review_acknowledged" {
  switch (targetType) {
    case "amendment":
      throw conflictError(
        "Un signalement d'amendement ne peut être résolu que par une confirmation explicite de compatibilité ou une nouvelle version approuvée de l'amendement.",
      );
    case "module":
    case "sequence":
    case "seance":
      return "structural_acknowledged";
    case "session_template":
      return "template_re_review_acknowledged";
    default:
      throw conflictError("Type de signalement de révision non pris en charge.");
  }
}

/**
 * Resolves a structural (`module` | `sequence` | `seance` → `structural_acknowledged`)
 * or session-template (`session_template` → `template_re_review_acknowledged`)
 * future-session re-review flag with a mandatory trimmed Formateur acknowledgement
 * (ADR-07 §4.10, ADR-09 §1.2, ADR-10 D1 §1.4).
 *
 * Refuses `amendment` flags, which resolve exclusively via Ticket 05 compatibility
 * confirmation or a superseding approved amendment.
 */
export async function resolveReReviewFlag(
  db: Db,
  input: { flagId: string; actorId: string; resolutionNote: string },
): Promise<CurriculumReReviewFlagDto> {
  const { subjectId } = await assertReReviewFlagAccess(db, input.actorId, input.flagId);

  const parsedNote = resolveReReviewFlagRequestSchema.safeParse({
    resolutionNote: input.resolutionNote,
  });
  if (!parsedNote.success) {
    throw validationError(
      parsedNote.error.issues.map((issue) => ({
        field: issue.path.map(String).join(".") || "resolutionNote",
        message: issue.message,
      })),
    );
  }
  const trimmedNote = parsedNote.data.resolutionNote;

  const resolved = await db.transaction(async (tx) => {
    await lockSubjectForUpdate(tx, subjectId, input.actorId);

    const rows = await tx
      .select()
      .from(curriculumReReviewFlags)
      .where(eq(curriculumReReviewFlags.id, input.flagId))
      .for("update");
    const flag = rows[0];
    if (!flag) throw forbiddenError();

    const resolutionTrigger = resolveManualFlagTrigger(flag.targetType);
    if (flag.status !== "pending_re_review") {
      throw conflictError("Ce signalement de révision est déjà résolu et immuable.");
    }

    const updated = requireFirst(
      await tx
        .update(curriculumReReviewFlags)
        .set({
          status: "resolved",
          resolutionTrigger,
          resolvedBy: input.actorId,
          resolvedAt: sql`now()`,
          resolutionNote: trimmedNote,
        })
        .where(
          and(
            eq(curriculumReReviewFlags.id, flag.id),
            eq(curriculumReReviewFlags.status, "pending_re_review"),
          ),
        )
        .returning(),
      "résolution du signalement de révision",
    );

    await tx.insert(auditEvents).values({
      actorId: input.actorId,
      action: "re_review_flag_resolved",
      targetType: "curriculum_re_review_flag",
      targetId: updated.id,
      metadata: {
        subjectId,
        fromVersionId: updated.fromVersionId,
        toVersionId: updated.toVersionId,
        targetType: updated.targetType,
        ...(updated.targetType === "session_template" && updated.sessionTemplateId
          ? { sessionTemplateId: updated.sessionTemplateId }
          : {}),
        targetKey: updated.targetKey,
        resolutionTrigger,
        resolutionNote: trimmedNote,
      },
    });

    return updated;
  });

  const versionRows = await db
    .select({ id: curriculumVersions.id, versionNumber: curriculumVersions.versionNumber })
    .from(curriculumVersions)
    .where(inArray(curriculumVersions.id, [resolved.fromVersionId, resolved.toVersionId]));
  const versionNumberById = new Map(versionRows.map((v) => [v.id, v.versionNumber] as const));

  return toReReviewFlagDto(resolved, versionNumberById);
}
