import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  aiRunProvenanceSummarySchema,
  aiRunWarningSchema,
  chunkOriginSchema,
  curriculumVersionStatusSchema,
  pedagogicalPlanContentSchema,
  pedagogicalPlanValidationReportSchema,
  planAuditEventSchema,
  planCitationClaimTypeSchema,
  planCitationTargetSectionSchema,
  retrievalBucketStatusesSchema,
  sourceCategorySchema,
  type ActivePlanRunSummary,
  type AiRunProvenanceSummary,
  type ApprovePlanVersionRequest,
  type ArchivePlanVersionRequest,
  type ClonePlanVersionRequest,
  type CreateAiRunResponse,
  type CreateManualPlanVersionRequest,
  type CreateSessionTemplateRequest,
  type CurriculumVersionStatus,
  type GeneratePlanRequest,
  type PedagogicalPlanContent,
  type PedagogicalPlanValidationReport,
  type PlanAuditEvent,
  type RejectPlanVersionRequest,
  type RetrievalBucketStatuses,
  type RevalidatePlanVersionRequest,
  type SessionTemplateDetailResponse,
  type SessionTemplateListQuery,
  type SessionTemplateListResponse,
  type SessionTemplateResponse,
  type SessionTemplateSummary,
  type SessionTemplateVersionDetail,
  type SessionTemplateVersionHistoryResponse,
  type SessionTemplateVersionListResponse,
  type SessionTemplateVersionResponse,
  type SessionTemplateVersionSummary,
  type SubmitPlanVersionReviewRequest,
  type UpdatePlanVersionDraftRequest,
  type UpdateSessionTemplateRequest,
  type VerifiedBaselineCitationProjection,
  type VerifiedChunkCitationProjection,
} from "@ipa/contracts";
import type { Logger } from "pino";
import type { Db } from "../db/client.js";
import {
  aiRunEvents,
  aiRunOutputs,
  aiRuns,
  auditEvents,
  backgroundJobs,
  curriculumVersions,
  jobOutbox,
  seances,
  sequences,
  sessionTemplateVersions,
  sessionTemplates,
  sourceIndexManifests,
  subjects,
} from "../db/schema.js";
import type { AppConfigEnv } from "../env.js";
import type { StructuredBaselineEntryForVerification } from "../domain/citation-verifier.js";
import {
  computeCanonicalPlanDiff,
  computeSessionTemplateMetadataDiff,
} from "../domain/pedagogical-plan-diff.js";
import type { AuthoritativeBaselineObjectiveEntry } from "../domain/pedagogical-plan-mapper.js";
import {
  areValidationFingerprintsEqual,
  buildPedagogicalPlanValidationReport,
  CURRENT_PLAN_VALIDATION_RULE_VERSION,
  detectPostEditCitationDrift,
  normalizeClonedPlanObjectives,
  normalizeFormateurObjectives,
  resolveActiveDowngradedObjectiveIds,
  validatePedagogicalPlanContent,
  verifyApprovalWarningAcknowledgements,
  type CitationProvenanceLinkEntry,
} from "../domain/pedagogical-plan-validation.js";
import { scanForHighConfidenceSecrets } from "../domain/secret-scanner.js";
import { AppError, conflictError, forbiddenError, validationError } from "../http/errors.js";
import type { AiEngineClient } from "../ports/ai-engine-client.js";
import type { AiRunQueue } from "../ports/ai-queue.js";
import { assertAiAvailable } from "./ai-status-service.js";
import { publishPendingOutboxBatch } from "./ai-worker-service.js";
import { logAuditEvent } from "./audit-service.js";
import {
  loadTemplatePlanningBaselineBundle,
  type LoadedPlanningBaselineBundle,
} from "./planning-baseline-loader.js";
import {
  assertSequenceAccess,
  assertSessionTemplateAccess,
  assertSessionTemplateVersionAccess,
  assertSubjectAccess,
  assertVersionAccess,
} from "./subject-access.js";

type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type DbOrTx = Db | DbTx;
type SessionTemplateVersionRow = typeof sessionTemplateVersions.$inferSelect;

export interface SessionTemplateServiceDeps {
  env: AppConfigEnv;
  db: Db;
  logger: Logger;
  aiEngineClient: AiEngineClient;
  aiQueue: AiRunQueue;
}

const persistedChunkCitationMapEntrySchema = z.object({
  citationId: z.string().min(1),
  aiRunSourceId: z.uuid(),
  chunkId: z.uuid(),
  origin: chunkOriginSchema,
  documentCategory: sourceCategorySchema.nullable(),
  documentVersionId: z.uuid().nullable(),
  amendmentId: z.uuid().nullable(),
  location: z.string().nullable(),
  claimType: planCitationClaimTypeSchema,
  targetSection: planCitationTargetSectionSchema,
  linkedObjectiveIds: z.array(z.string().min(1)).default([]),
  claim: z.string().min(1),
});

const persistedBaselineCitationMapEntrySchema = z.object({
  citationId: z.string().min(1),
  baselineRef: z.string().min(1),
  baselineKind: z.enum(["module", "sequence", "seance", "objective", "competency", "criterion"]),
  origin: z.literal("official"),
  claimType: planCitationClaimTypeSchema,
  targetSection: planCitationTargetSectionSchema,
  linkedObjectiveIds: z.array(z.string().min(1)).default([]),
  claim: z.string().min(1),
});

const persistedCitationProvenanceMapSchema = z.object({
  citationCoverage: z.enum(["cited", "none"]),
  retrievalBucketStatuses: retrievalBucketStatusesSchema,
  verifiedChunkCitations: z.array(persistedChunkCitationMapEntrySchema),
  verifiedBaselineCitations: z.array(persistedBaselineCitationMapEntrySchema),
  initialDowngradedObjectiveIds: z.array(z.string().min(1)),
});

const rawPlanOutputUncertaintiesSchema = z.object({
  uncertainties_or_gaps: z.array(z.string().min(1)),
});

type LoadedAiVersionContext = {
  canonicalBaseline: PedagogicalPlanContent;
  citationLinks: CitationProvenanceLinkEntry[];
  initialDowngradedObjectiveIds: string[];
  retrievalBucketStatuses: RetrievalBucketStatuses;
  provenanceSummary: AiRunProvenanceSummary;
};

type LockedTemplateContext = {
  subject: { id: string; createdBy: string };
  curriculumVersion: { id: string; versionNumber: number; status: CurriculumVersionStatus };
  template: typeof sessionTemplates.$inferSelect;
};

type PgErrorMeta = {
  code?: string;
  constraint?: string;
};

function extractPgErrorMeta(error: unknown): PgErrorMeta {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== null && current !== undefined; depth += 1) {
    if (typeof current === "object") {
      const code = "code" in current && typeof current.code === "string" ? current.code : undefined;
      const constraint =
        "constraint_name" in current && typeof current.constraint_name === "string"
          ? current.constraint_name
          : "constraint" in current && typeof current.constraint === "string"
            ? current.constraint
            : undefined;
      if (code || constraint) {
        return { code, constraint };
      }
      current = "cause" in current ? current.cause : undefined;
    } else {
      break;
    }
  }
  return {};
}

function buildBullMqJobId(runId: string, retryEpoch: number, dispatchSeq: number): string {
  return `${runId}:e${retryEpoch}:a${dispatchSeq}`;
}

/**
 * Reads authoritative UTC ISO transaction timestamp from PostgreSQL `now()`
 * (`context/03-code-standards.md` §9: application clock never supplies stored times,
 * and `now()` keeps `approved_at` and `acknowledged_warnings_json.acknowledgedAt` aligned).
 */
async function readDbUtcIsoTimestamp(db: DbOrTx): Promise<string> {
  const rows = await db.execute<{ now_iso: string }>(
    sql`SELECT to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now_iso`,
  );
  const nowIso = rows[0]?.now_iso;
  if (!nowIso) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Impossible de lire l'horodatage de la base de données.",
    );
  }
  return nowIso;
}

function parseCurriculumVersionStatus(rawStatus: string): CurriculumVersionStatus {
  const parsed = curriculumVersionStatusSchema.safeParse(rawStatus);
  if (!parsed.success) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Statut de version de curriculum invalide en base de données.",
    );
  }
  return parsed.data;
}

/**
 * ADR-07 §4.11 deadlock-free lock prefix:
 * `subjects (FOR SHARE)` → `curriculum_versions (FOR SHARE)` → `session_templates (FOR UPDATE)`.
 */
async function lockTemplateContextForMutation(
  tx: DbTx,
  input: {
    actorId: string;
    sessionTemplateId: string;
    subjectId: string;
    curriculumVersionId: string;
    requireApprovedCurriculum: boolean;
  },
): Promise<LockedTemplateContext> {
  const subjectRows = await tx
    .select({ id: subjects.id, createdBy: subjects.createdBy })
    .from(subjects)
    .where(eq(subjects.id, input.subjectId))
    .for("share");
  const subject = subjectRows[0];
  if (!subject || subject.createdBy !== input.actorId) {
    throw forbiddenError();
  }

  const cvRows = await tx
    .select({
      id: curriculumVersions.id,
      versionNumber: curriculumVersions.versionNumber,
      status: curriculumVersions.status,
    })
    .from(curriculumVersions)
    .where(eq(curriculumVersions.id, input.curriculumVersionId))
    .for("share");
  const cv = cvRows[0];
  if (!cv) {
    throw forbiddenError();
  }
  const cvStatus = parseCurriculumVersionStatus(cv.status);
  if (input.requireApprovedCurriculum && cvStatus !== "approved") {
    throw new AppError(
      409,
      "CURRICULUM_NOT_APPROVED",
      "Cette opération requiert une version de curriculum actuellement approuvée.",
    );
  }

  const templateRows = await tx
    .select()
    .from(sessionTemplates)
    .where(eq(sessionTemplates.id, input.sessionTemplateId))
    .for("update");
  const template = templateRows[0];
  if (
    !template ||
    template.subjectId !== subject.id ||
    template.curriculumVersionId !== cv.id
  ) {
    throw forbiddenError();
  }

  return {
    subject,
    curriculumVersion: {
      id: cv.id,
      versionNumber: cv.versionNumber,
      status: cvStatus,
    },
    template,
  };
}

/**
 * Allocates the next monotonic `version_number` for a template while holding
 * `session_templates (FOR UPDATE)` (ADR-08 Decision 3).
 */
async function allocateNextPlanVersionNumber(
  tx: DbTx,
  sessionTemplateId: string,
): Promise<number> {
  const rows = await tx
    .select({
      nextVersion: sql<number>`coalesce(max(${sessionTemplateVersions.versionNumber}), 0)::int + 1`,
    })
    .from(sessionTemplateVersions)
    .where(eq(sessionTemplateVersions.sessionTemplateId, sessionTemplateId));
  return Number(rows[0]?.nextVersion ?? 1);
}

function toVersionSummary(row: SessionTemplateVersionRow): SessionTemplateVersionSummary {
  const report = row.validationReportJson;
  return {
    id: row.id,
    sessionTemplateId: row.sessionTemplateId,
    versionNumber: row.versionNumber,
    status: row.status,
    creationMode: row.creationMode,
    parentVersionId: row.parentVersionId,
    supersededById: row.supersededById,
    isCurrentApproved: row.status === "approved" && row.supersededById === null,
    revisionId: row.revisionId,
    validatedRevisionId: row.validatedRevisionId,
    hasFormateurEdits: row.hasFormateurEdits,
    canApprove: report.canApprove,
    blockingCount: report.blockingCount,
    warningCount: report.warningCount,
    requiresEvaluationGuideReview: report.requiresEvaluationGuideReview,
    aiRunId: row.aiRunId,
    aiRunRetryEpoch: row.aiRunRetryEpoch,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    rejectedBy: row.rejectedBy,
    rejectedAt: row.rejectedAt ? row.rejectedAt.toISOString() : null,
    archivedBy: row.archivedBy,
    archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Loads immutable Layer A provenance (`ai_runs` + 3 required `ai_run_outputs` rows) via
 * plain MVCC SELECT (zero `ai_runs` lock). Fails closed with `500 INTERNAL_ERROR` if any
 * required AI provenance record is missing or corrupted — NEVER returns `null` for `ai_assisted`.
 */
async function loadAiVersionContext(
  db: DbOrTx,
  row: Pick<SessionTemplateVersionRow, "id" | "creationMode" | "aiRunId" | "aiRunRetryEpoch">,
): Promise<LoadedAiVersionContext | null> {
  if (row.creationMode === "manual") {
    return null;
  }

  if (!row.aiRunId || !row.aiRunRetryEpoch) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Intégrité de la provenance IA compromise : identifiant d'exécution manquant sur une version assistée par IA.",
      [],
      { logContext: { sessionTemplateVersionId: row.id } },
    );
  }

  const [runRows, outputRows] = await Promise.all([
    db.select().from(aiRuns).where(eq(aiRuns.id, row.aiRunId)).limit(1),
    db
      .select()
      .from(aiRunOutputs)
      .where(
        and(
          eq(aiRunOutputs.runId, row.aiRunId),
          eq(aiRunOutputs.retryEpoch, row.aiRunRetryEpoch),
        ),
      ),
  ]);

  const run = runRows[0];
  if (!run || run.workflow !== "pedagogical_plan_generation") {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Intégrité de la provenance IA compromise : exécution IA introuvable.",
      [],
      { logContext: { sessionTemplateVersionId: row.id, aiRunId: row.aiRunId } },
    );
  }

  const outputByKey = new Map(outputRows.map((entry) => [entry.outputKey, entry] as const));
  const rawOutputRow = outputByKey.get("raw_plan_output");
  const baselineRow = outputByKey.get("canonical_plan_baseline");
  const citationMapRow = outputByKey.get("citation_provenance_map");

  if (!rawOutputRow || !baselineRow || !citationMapRow) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Intégrité de la provenance IA compromise : artefacts de provenance incomplets.",
      [],
      {
        logContext: {
          sessionTemplateVersionId: row.id,
          aiRunId: row.aiRunId,
          aiRunRetryEpoch: row.aiRunRetryEpoch,
        },
      },
    );
  }

  // ADR-09 Decision 2 §2.5: fail closed on mismatched output_type or schema_version.
  if (
    rawOutputRow.outputType !== "pedagogical_plan_output" ||
    rawOutputRow.schemaVersion !== "1.0" ||
    baselineRow.outputType !== "pedagogical_plan_content" ||
    baselineRow.schemaVersion !== "1.0" ||
    citationMapRow.outputType !== "pedagogical_plan_citation_map" ||
    citationMapRow.schemaVersion !== "1.0"
  ) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Intégrité de la provenance IA compromise : type ou version de schéma d'artefact invalide.",
      [],
      {
        logContext: {
          sessionTemplateVersionId: row.id,
          aiRunId: row.aiRunId,
          aiRunRetryEpoch: row.aiRunRetryEpoch,
        },
      },
    );
  }

  const parsedBaseline = pedagogicalPlanContentSchema.safeParse(baselineRow.payloadJson);
  const parsedCitationMap = persistedCitationProvenanceMapSchema.safeParse(
    citationMapRow.payloadJson,
  );
  const parsedRawOutput = rawPlanOutputUncertaintiesSchema.safeParse(rawOutputRow.payloadJson);
  const parsedWarnings = z.array(aiRunWarningSchema).safeParse(run.warningsJson);

  if (
    !parsedBaseline.success ||
    !parsedCitationMap.success ||
    !parsedRawOutput.success ||
    !parsedWarnings.success
  ) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Intégrité de la provenance IA compromise : charge utile de provenance corrompue.",
      [],
      {
        logContext: {
          sessionTemplateVersionId: row.id,
          aiRunId: row.aiRunId,
          aiRunRetryEpoch: row.aiRunRetryEpoch,
        },
      },
    );
  }

  const citationMap = parsedCitationMap.data;
  const verifiedChunkCitations: VerifiedChunkCitationProjection[] =
    citationMap.verifiedChunkCitations.map((cit) => ({
      citationId: cit.citationId,
      aiRunSourceId: cit.aiRunSourceId,
      chunkId: cit.chunkId,
      origin: cit.origin,
      documentCategory: cit.documentCategory,
      documentVersionId: cit.documentVersionId,
      amendmentId: cit.amendmentId,
      location: cit.location,
      claimType: cit.claimType,
      targetSection: cit.targetSection,
      claim: cit.claim,
    }));

  const verifiedBaselineCitations: VerifiedBaselineCitationProjection[] =
    citationMap.verifiedBaselineCitations.map((cit) => ({
      citationId: cit.citationId,
      baselineRef: cit.baselineRef,
      baselineKind: cit.baselineKind,
      origin: cit.origin,
      claimType: cit.claimType,
      targetSection: cit.targetSection,
      claim: cit.claim,
    }));

  const parsedProvenance = aiRunProvenanceSummarySchema.safeParse({
    aiRunId: run.id,
    retryEpoch: row.aiRunRetryEpoch,
    workflow: "pedagogical_plan_generation",
    status: run.status,
    provider: run.provider,
    model: run.model,
    runtimeVersion: run.runtimeVersion,
    isMock: run.isMock,
    promptVersion: run.promptVersion,
    schemaVersion: run.schemaVersion,
    completedAt: run.completedAt ? run.completedAt.toISOString() : null,
    citationCoverage: citationMap.citationCoverage,
    retrievalBucketStatuses: citationMap.retrievalBucketStatuses,
    verifiedChunkCitations,
    verifiedBaselineCitations,
    initialDowngradedObjectiveIds: citationMap.initialDowngradedObjectiveIds,
    historicalWarnings: parsedWarnings.data,
    uncertaintiesOrGaps: parsedRawOutput.data.uncertainties_or_gaps,
  });
  if (!parsedProvenance.success) {
    throw new AppError(
      500,
      "INTERNAL_ERROR",
      "Intégrité de la provenance IA compromise : résumé de provenance invalide.",
      [],
      {
        logContext: {
          sessionTemplateVersionId: row.id,
          aiRunId: row.aiRunId,
          aiRunRetryEpoch: row.aiRunRetryEpoch,
        },
      },
    );
  }
  const provenanceSummary = parsedProvenance.data;

  const citationLinks: CitationProvenanceLinkEntry[] = [
    ...citationMap.verifiedChunkCitations.map((cit) => ({
      citationId: cit.citationId,
      targetSection: cit.targetSection,
      linkedObjectiveIds: cit.linkedObjectiveIds,
    })),
    ...citationMap.verifiedBaselineCitations.map((cit) => ({
      citationId: cit.citationId,
      targetSection: cit.targetSection,
      linkedObjectiveIds: cit.linkedObjectiveIds,
    })),
  ];

  return {
    canonicalBaseline: parsedBaseline.data,
    citationLinks,
    initialDowngradedObjectiveIds: citationMap.initialDowngradedObjectiveIds,
    retrievalBucketStatuses: citationMap.retrievalBucketStatuses,
    provenanceSummary,
  };
}

function buildBaselineObjectivesMap(
  bundle: LoadedPlanningBaselineBundle,
): Map<string, AuthoritativeBaselineObjectiveEntry> {
  return new Map(
    bundle.planningBaseline.officialObjectives.map((obj) => [
      obj.baselineRef,
      {
        baselineRef: obj.baselineRef,
        baselineKind: obj.baselineKind,
        origin: obj.origin,
        officialText: obj.officialText,
      },
    ]),
  );
}

function buildStructuredBaselineMap(
  bundle: LoadedPlanningBaselineBundle,
): Map<string, StructuredBaselineEntryForVerification> {
  return new Map(
    bundle.structuredBaselineEntries.map((entry) => [entry.baselineRef, entry] as const),
  );
}

/**
 * Extracts `OBJECTIVE_CLASSIFICATION_DOWNGRADED` objective IDs recorded on a stored Layer B report
 * so manual clones (`aiContext === null`) retain ADR-08 §2.5/§2.6 downgrade warnings cleanly across
 * `PATCH`, `revalidate`, and `approve` until the downgraded objective is deleted or re-authored.
 */
function extractStoredDowngradedObjectiveIds(
  report: PedagogicalPlanValidationReport | null | undefined,
): string[] {
  if (!report || !Array.isArray(report.warnings)) {
    return [];
  }
  const ids = new Set<string>();
  for (const warning of report.warnings) {
    if (
      warning.code === "OBJECTIVE_CLASSIFICATION_DOWNGRADED" &&
      typeof warning.entityId === "string" &&
      warning.entityId.length > 0
    ) {
      ids.add(warning.entityId);
    }
  }
  return Array.from(ids).sort();
}

function computeLiveValidationReport(input: {
  bundle: LoadedPlanningBaselineBundle;
  content: PedagogicalPlanContent;
  revisionId: string;
  validatedAt: string;
  aiContext: LoadedAiVersionContext | null;
  manualDowngradedObjectiveIds?: ReadonlySet<string>;
}): { canonicalContent: PedagogicalPlanContent; report: PedagogicalPlanValidationReport } {
  const { bundle, content, revisionId, validatedAt, aiContext, manualDowngradedObjectiveIds } =
    input;
  const baseline = bundle.planningBaseline;

  const postEditDrift = aiContext
    ? detectPostEditCitationDrift({
        baselineContent: aiContext.canonicalBaseline,
        currentContent: content,
        verifiedCitations: aiContext.citationLinks,
      })
    : [];

  const currentDowngradedObjectiveIds = aiContext
    ? resolveActiveDowngradedObjectiveIds({
        initialDowngradedObjectiveIds: aiContext.initialDowngradedObjectiveIds,
        baselineContent: aiContext.canonicalBaseline,
        currentContent: content,
      })
    : new Set<string>(manualDowngradedObjectiveIds ?? []);

  const validation = validatePedagogicalPlanContent({
    content,
    approvedOfficialCompetencyCodes: new Set(baseline.officialCompetencies.map((c) => c.code)),
    approvedOfficialEvaluationCriteriaCodes: new Set(
      baseline.officialEvaluationCriteria.map((c) => c.code),
    ),
    hasApprovedModuleOrSequenceEvaluationCriteria: baseline.officialEvaluationCriteria.length > 0,
    authoritativePdmPlannedMinutes: bundle.authoritativePdmPlannedMinutes,
    sourceSeancePlannedMinutes: baseline.sourceSeancePlannedMinutes,
    availableOfficialCategories: new Set(baseline.availableOfficialCategories),
    guideEvaluationRetrievalUnavailable: aiContext
      ? aiContext.retrievalBucketStatuses.guide_evaluation === "source_not_found" ||
        aiContext.retrievalBucketStatuses.guide_evaluation === "document_not_provided"
      : undefined,
    guidePedagogiqueRetrievalUnavailable: aiContext
      ? aiContext.retrievalBucketStatuses.guide_pedagogique === "source_not_found" ||
        aiContext.retrievalBucketStatuses.guide_pedagogique === "document_not_provided"
      : undefined,
    currentDowngradedObjectiveIds,
  });

  if (validation.tier1Issues.length > 0 || !validation.canonicalContent) {
    throw validationError(
      validation.tier1Issues.map((issue) => ({
        field: issue.fieldPath,
        message: issue.message,
      })),
    );
  }

  const report = buildPedagogicalPlanValidationReport({
    validation,
    postEditDrift,
    revisionId,
    validatedAt,
  });

  return { canonicalContent: validation.canonicalContent, report };
}

async function toVersionDetail(
  db: DbOrTx,
  row: SessionTemplateVersionRow,
  preloadedAiContext?: LoadedAiVersionContext | null,
): Promise<SessionTemplateVersionDetail> {
  const aiContext =
    preloadedAiContext !== undefined ? preloadedAiContext : await loadAiVersionContext(db, row);

  return {
    ...toVersionSummary(row),
    content: row.contentJson,
    validationReport: row.validationReportJson,
    aiRunProvenance: aiContext ? aiContext.provenanceSummary : null,
    acknowledgedWarnings: row.acknowledgedWarningsJson ?? null,
    approvalNote: row.approvalNote,
    rejectionReason: row.rejectionReason,
    archiveNote: row.archiveNote,
  };
}

async function buildSessionTemplateSummaries(
  db: DbOrTx,
  templateRows: Array<{
    template: typeof sessionTemplates.$inferSelect;
    curriculumVersionNumber: number;
    curriculumVersionStatus: string;
    sequenceCode: string;
    sequenceTitle: string;
  }>,
): Promise<SessionTemplateSummary[]> {
  if (templateRows.length === 0) {
    return [];
  }

  const templateIds = templateRows.map((entry) => entry.template.id);

  const [versionRows, activeRunRows] = await Promise.all([
    db
      .select({
        id: sessionTemplateVersions.id,
        sessionTemplateId: sessionTemplateVersions.sessionTemplateId,
        versionNumber: sessionTemplateVersions.versionNumber,
        status: sessionTemplateVersions.status,
        supersededById: sessionTemplateVersions.supersededById,
      })
      .from(sessionTemplateVersions)
      .where(inArray(sessionTemplateVersions.sessionTemplateId, templateIds)),
    db
      .select({
        id: aiRuns.id,
        sessionTemplateId: aiRuns.sessionTemplateId,
        status: aiRuns.status,
        retryEpoch: aiRuns.retryEpoch,
        attemptNumber: aiRuns.attemptNumber,
        createdAt: aiRuns.createdAt,
      })
      .from(aiRuns)
      .where(
        and(
          inArray(aiRuns.sessionTemplateId, templateIds),
          eq(aiRuns.workflow, "pedagogical_plan_generation"),
          inArray(aiRuns.status, ["queued", "running"]),
        ),
      )
      .orderBy(desc(aiRuns.createdAt)),
  ]);

  const versionsByTemplate = new Map<string, typeof versionRows>();
  for (const v of versionRows) {
    const existing = versionsByTemplate.get(v.sessionTemplateId);
    if (existing) {
      existing.push(v);
    } else {
      versionsByTemplate.set(v.sessionTemplateId, [v]);
    }
  }

  const activeRunByTemplate = new Map<string, ActivePlanRunSummary>();
  for (const run of activeRunRows) {
    if (!run.sessionTemplateId || activeRunByTemplate.has(run.sessionTemplateId)) {
      continue;
    }
    activeRunByTemplate.set(run.sessionTemplateId, {
      runId: run.id,
      status: run.status,
      retryEpoch: run.retryEpoch,
      attemptNumber: run.attemptNumber,
      createdAt: run.createdAt.toISOString(),
    });
  }

  return templateRows.map((entry) => {
    const tpl = entry.template;
    const tplVersions = versionsByTemplate.get(tpl.id) ?? [];
    const currentApproved = tplVersions.find(
      (v) => v.status === "approved" && v.supersededById === null,
    );
    const openDraftsCount = tplVersions.filter(
      (v) => v.status === "draft" || v.status === "in_review",
    ).length;

    return {
      id: tpl.id,
      subjectId: tpl.subjectId,
      curriculumVersionId: tpl.curriculumVersionId,
      curriculumVersionNumber: entry.curriculumVersionNumber,
      curriculumVersionStatus: parseCurriculumVersionStatus(entry.curriculumVersionStatus),
      sequenceId: tpl.sequenceId,
      sequenceCode: entry.sequenceCode,
      sequenceTitle: entry.sequenceTitle,
      sourceSeanceId: tpl.sourceSeanceId,
      code: tpl.code,
      title: tpl.title,
      description: tpl.description,
      plannedMinutes: tpl.plannedMinutes,
      deliveryType: tpl.deliveryType,
      currentApprovedVersionId: currentApproved?.id ?? null,
      currentApprovedVersionNumber: currentApproved?.versionNumber ?? null,
      openDraftsCount,
      versionsCount: tplVersions.length,
      activeRun: activeRunByTemplate.get(tpl.id) ?? null,
      createdBy: tpl.createdBy,
      createdAt: tpl.createdAt.toISOString(),
      updatedAt: tpl.updatedAt.toISOString(),
    };
  });
}

async function loadSingleTemplateSummary(
  db: DbOrTx,
  sessionTemplateId: string,
): Promise<SessionTemplateSummary> {
  const rows = await db
    .select({
      template: sessionTemplates,
      curriculumVersionNumber: curriculumVersions.versionNumber,
      curriculumVersionStatus: curriculumVersions.status,
      sequenceCode: sequences.code,
      sequenceTitle: sequences.title,
    })
    .from(sessionTemplates)
    .innerJoin(
      curriculumVersions,
      eq(sessionTemplates.curriculumVersionId, curriculumVersions.id),
    )
    .innerJoin(sequences, eq(sessionTemplates.sequenceId, sequences.id))
    .where(eq(sessionTemplates.id, sessionTemplateId))
    .limit(1);

  const summaries = await buildSessionTemplateSummaries(db, rows);
  const first = summaries[0];
  if (!first) {
    throw forbiddenError();
  }
  return first;
}

// =============================================================================
// Route 1: POST /api/session-templates
// =============================================================================

export async function createSessionTemplate(
  db: Db,
  input: {
    actorId: string;
    body: CreateSessionTemplateRequest;
    requestId?: string;
  },
): Promise<SessionTemplateResponse> {
  const access = await assertSequenceAccess(db, input.actorId, input.body.sequenceId);

  const createdId = await db.transaction(async (tx) => {
    const subjectRows = await tx
      .select({ id: subjects.id, createdBy: subjects.createdBy })
      .from(subjects)
      .where(eq(subjects.id, access.subjectId))
      .for("share");
    if (!subjectRows[0] || subjectRows[0].createdBy !== input.actorId) {
      throw forbiddenError();
    }

    const cvRows = await tx
      .select({ id: curriculumVersions.id, status: curriculumVersions.status })
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, access.curriculumVersionId))
      .for("share");
    const cv = cvRows[0];
    if (!cv || cv.status !== "approved") {
      throw new AppError(
        409,
        "CURRICULUM_NOT_APPROVED",
        "Un modèle de séance ne peut être créé que sur une version de curriculum approuvée.",
      );
    }

    const sourceSeanceId = input.body.sourceSeanceId ?? null;
    if (sourceSeanceId !== null) {
      const seanceRows = await tx
        .select({ id: seances.id, sequenceId: seances.sequenceId })
        .from(seances)
        .where(eq(seances.id, sourceSeanceId))
        .limit(1);
      if (!seanceRows[0] || seanceRows[0].sequenceId !== access.sequenceId) {
        throw forbiddenError();
      }
    }

    let inserted: Array<{ id: string }>;
    try {
      inserted = await tx
        .insert(sessionTemplates)
        .values({
          subjectId: access.subjectId,
          curriculumVersionId: access.curriculumVersionId,
          sequenceId: access.sequenceId,
          sourceSeanceId,
          code: input.body.code,
          title: input.body.title,
          description: input.body.description,
          plannedMinutes: input.body.plannedMinutes,
          deliveryType: input.body.deliveryType,
          createdBy: input.actorId,
        })
        .returning({ id: sessionTemplates.id });
    } catch (error) {
      const pg = extractPgErrorMeta(error);
      if (pg.code === "23505" && pg.constraint === "session_templates_version_code_uidx") {
        throw conflictError("Ce code de séance est déjà utilisé dans cette version du curriculum.");
      }
      throw error;
    }

    const row = inserted[0];
    if (!row) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de création du modèle de séance.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "session_template_created",
      targetType: "session_template",
      targetId: row.id,
      metadata: {
        subjectId: access.subjectId,
        curriculumVersionId: access.curriculumVersionId,
        sequenceId: access.sequenceId,
        sourceSeanceId,
        code: input.body.code,
        plannedMinutes: input.body.plannedMinutes,
        deliveryType: input.body.deliveryType,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return row.id;
  });

  const template = await loadSingleTemplateSummary(db, createdId);
  return { template };
}

// =============================================================================
// Route 2: GET /api/session-templates
// =============================================================================

export async function listSessionTemplates(
  db: Db,
  actorId: string,
  query: SessionTemplateListQuery,
): Promise<SessionTemplateListResponse> {
  if (query.subjectId) {
    await assertSubjectAccess(db, actorId, query.subjectId);
  }
  if (query.curriculumVersionId) {
    await assertVersionAccess(db, actorId, query.curriculumVersionId);
  }
  if (query.sequenceId) {
    await assertSequenceAccess(db, actorId, query.sequenceId);
  }

  const conditions = [eq(subjects.createdBy, actorId)];
  if (query.subjectId) {
    conditions.push(eq(sessionTemplates.subjectId, query.subjectId));
  }
  if (query.curriculumVersionId) {
    conditions.push(eq(sessionTemplates.curriculumVersionId, query.curriculumVersionId));
  }
  if (query.sequenceId) {
    conditions.push(eq(sessionTemplates.sequenceId, query.sequenceId));
  }

  const rows = await db
    .select({
      template: sessionTemplates,
      curriculumVersionNumber: curriculumVersions.versionNumber,
      curriculumVersionStatus: curriculumVersions.status,
      sequenceCode: sequences.code,
      sequenceTitle: sequences.title,
    })
    .from(sessionTemplates)
    .innerJoin(subjects, eq(sessionTemplates.subjectId, subjects.id))
    .innerJoin(
      curriculumVersions,
      eq(sessionTemplates.curriculumVersionId, curriculumVersions.id),
    )
    .innerJoin(sequences, eq(sessionTemplates.sequenceId, sequences.id))
    .where(and(...conditions))
    .orderBy(asc(sessionTemplates.code), asc(sessionTemplates.id));

  const templates = await buildSessionTemplateSummaries(db, rows);
  return { templates };
}

// =============================================================================
// Route 3: GET /api/session-templates/:sessionId
// =============================================================================

export async function getSessionTemplateDetail(
  db: Db,
  actorId: string,
  sessionId: string,
): Promise<SessionTemplateDetailResponse> {
  await assertSessionTemplateAccess(db, actorId, sessionId);

  const [template, versionRows, baselineBundle] = await Promise.all([
    loadSingleTemplateSummary(db, sessionId),
    db
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, sessionId))
      .orderBy(desc(sessionTemplateVersions.versionNumber)),
    loadTemplatePlanningBaselineBundle(db, { sessionTemplateId: sessionId }),
  ]);

  const versions = versionRows.map(toVersionSummary);
  const currentApprovedVersion = versions.find((v) => v.isCurrentApproved) ?? null;

  return {
    template,
    currentApprovedVersion,
    versions,
    planningBaseline: baselineBundle.planningBaseline,
  };
}

// =============================================================================
// Route 4: PATCH /api/session-templates/:sessionId
// =============================================================================

export async function updateSessionTemplate(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    body: UpdateSessionTemplateRequest;
    requestId?: string;
  },
): Promise<SessionTemplateResponse> {
  const access = await assertSessionTemplateAccess(db, input.actorId, input.sessionId);

  await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: true,
    });

    const before = {
      code: locked.template.code,
      title: locked.template.title,
      description: locked.template.description,
      plannedMinutes: locked.template.plannedMinutes,
      deliveryType: locked.template.deliveryType,
    };

    const nextDescription =
      input.body.description === undefined
        ? locked.template.description
        : input.body.description === "" || input.body.description === null
          ? null
          : input.body.description;

    const after = {
      code: input.body.code ?? locked.template.code,
      title: input.body.title ?? locked.template.title,
      description: nextDescription,
      plannedMinutes: input.body.plannedMinutes ?? locked.template.plannedMinutes,
      deliveryType: input.body.deliveryType ?? locked.template.deliveryType,
    };

    const diff = computeSessionTemplateMetadataDiff(before, after);
    if (diff.changes.length === 0) {
      return;
    }

    try {
      await tx
        .update(sessionTemplates)
        .set({
          code: after.code,
          title: after.title,
          description: after.description,
          plannedMinutes: after.plannedMinutes,
          deliveryType: after.deliveryType,
          updatedAt: sql`now()`,
        })
        .where(eq(sessionTemplates.id, locked.template.id));
    } catch (error) {
      const pg = extractPgErrorMeta(error);
      if (pg.code === "23505" && pg.constraint === "session_templates_version_code_uidx") {
        throw conflictError("Ce code de séance est déjà utilisé dans cette version du curriculum.");
      }
      throw error;
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "session_template_updated",
      targetType: "session_template",
      targetId: locked.template.id,
      metadata: {
        subjectId: locked.subject.id,
        curriculumVersionId: locked.curriculumVersion.id,
        changedFields: diff.changedFields,
        changes: diff.changes,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });
  });

  const template = await loadSingleTemplateSummary(db, input.sessionId);
  return { template };
}

// =============================================================================
// Route 5: POST /api/session-templates/:sessionId/versions (Manual Blank Draft)
// =============================================================================

export async function createManualPlanVersion(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    body: CreateManualPlanVersionRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateAccess(db, input.actorId, input.sessionId);

  const createdRow = await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: true,
    });

    const bundle = await loadTemplatePlanningBaselineBundle(tx, {
      sessionTemplateId: locked.template.id,
    });

    const normalizedContent = normalizeFormateurObjectives({
      incomingContent: input.body.content,
      previousContent: null,
      baselineObjectives: buildBaselineObjectivesMap(bundle),
    });

    const revisionId = randomUUID();
    const validatedAt = await readDbUtcIsoTimestamp(tx);
    const { canonicalContent, report } = computeLiveValidationReport({
      bundle,
      content: normalizedContent,
      revisionId,
      validatedAt,
      aiContext: null,
    });

    const versionNumber = await allocateNextPlanVersionNumber(tx, locked.template.id);

    const inserted = await tx
      .insert(sessionTemplateVersions)
      .values({
        sessionTemplateId: locked.template.id,
        versionNumber,
        status: "draft",
        creationMode: "manual",
        parentVersionId: null,
        supersededById: null,
        aiRunId: null,
        aiRunRetryEpoch: null,
        revisionId,
        validatedRevisionId: revisionId,
        contentJson: canonicalContent,
        validationReportJson: report,
        hasFormateurEdits: false,
        createdBy: input.actorId,
      })
      .returning();

    const row = inserted[0];
    if (!row) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de création de la version manuelle.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_version_created",
      targetType: "session_template_version",
      targetId: row.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        curriculumVersionId: locked.curriculumVersion.id,
        versionNumber: row.versionNumber,
        revisionId: row.revisionId,
        creationMode: "manual",
        creationOrigin: "manual_blank",
        parentVersionId: null,
        canApprove: report.canApprove,
        blockingCount: report.blockingCount,
        warningCount: report.warningCount,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return row;
  });

  return { version: await toVersionDetail(db, createdRow, null) };
}

// =============================================================================
// Route 6: GET /api/session-templates/:sessionId/versions
// =============================================================================

export async function listPlanVersions(
  db: Db,
  actorId: string,
  sessionId: string,
): Promise<SessionTemplateVersionListResponse> {
  await assertSessionTemplateAccess(db, actorId, sessionId);

  const rows = await db
    .select()
    .from(sessionTemplateVersions)
    .where(eq(sessionTemplateVersions.sessionTemplateId, sessionId))
    .orderBy(desc(sessionTemplateVersions.versionNumber));

  return { versions: rows.map(toVersionSummary) };
}

// =============================================================================
// Route 7: GET /api/session-templates/:sessionId/versions/:versionId
// =============================================================================

export async function getPlanVersionDetail(
  db: Db,
  actorId: string,
  sessionId: string,
  versionId: string,
): Promise<SessionTemplateVersionResponse> {
  await assertSessionTemplateVersionAccess(db, actorId, sessionId, versionId);

  const rows = await db
    .select()
    .from(sessionTemplateVersions)
    .where(
      and(
        eq(sessionTemplateVersions.id, versionId),
        eq(sessionTemplateVersions.sessionTemplateId, sessionId),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    throw forbiddenError();
  }

  return { version: await toVersionDetail(db, row) };
}

// =============================================================================
// Route 8: PATCH /api/session-templates/:sessionId/versions/:versionId
// =============================================================================

export async function patchPlanDraft(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: UpdatePlanVersionDraftRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const updated = await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: true,
    });

    const versionRows = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.id, access.versionId),
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
        ),
      )
      .for("update");
    const row = versionRows[0];
    if (!row) {
      throw forbiddenError();
    }

    if (row.status !== "draft") {
      throw conflictError("Seul un brouillon peut être modifié.");
    }
    if (row.revisionId !== input.body.expectedRevisionId) {
      throw conflictError(
        "Ce brouillon a été modifié entre-temps. Rechargez la version courante avant d'enregistrer.",
      );
    }

    const bundle = await loadTemplatePlanningBaselineBundle(tx, {
      sessionTemplateId: locked.template.id,
    });
    const aiContext = await loadAiVersionContext(tx, row);

    const normalizedContent = normalizeFormateurObjectives({
      incomingContent: input.body.content,
      previousContent: row.contentJson,
      baselineObjectives: buildBaselineObjectivesMap(bundle),
    });

    const newRevisionId = randomUUID();
    const validatedAt = await readDbUtcIsoTimestamp(tx);
    const manualDowngradedObjectiveIds = aiContext
      ? undefined
      : resolveActiveDowngradedObjectiveIds({
          initialDowngradedObjectiveIds: extractStoredDowngradedObjectiveIds(
            row.validationReportJson,
          ),
          baselineContent: row.contentJson,
          currentContent: normalizedContent,
        });
    const { canonicalContent, report } = computeLiveValidationReport({
      bundle,
      content: normalizedContent,
      revisionId: newRevisionId,
      validatedAt,
      aiContext,
      manualDowngradedObjectiveIds,
    });

    const diff = computeCanonicalPlanDiff(row.contentJson, canonicalContent);
    if (diff.changes.length === 0) {
      return { row, aiContext };
    }

    // ADR-09 §1.4: audit metadata byte ceiling (256 KiB) checked atomically before committing.
    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_draft_edited",
      targetType: "session_template_version",
      targetId: row.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        versionNumber: row.versionNumber,
        previousRevisionId: row.revisionId,
        newRevisionId,
        changedFields: diff.changedFields,
        changes: diff.changes,
        canApprove: report.canApprove,
        blockingCount: report.blockingCount,
        warningCount: report.warningCount,
        driftCount: report.postEditDrift.length,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    const savedRows = await tx
      .update(sessionTemplateVersions)
      .set({
        contentJson: canonicalContent,
        revisionId: newRevisionId,
        validatedRevisionId: newRevisionId,
        validationReportJson: report,
        hasFormateurEdits: true,
        updatedAt: sql`now()`,
      })
      .where(eq(sessionTemplateVersions.id, row.id))
      .returning();

    const saved = savedRows[0];
    if (!saved) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de mise à jour du brouillon.");
    }

    return { row: saved, aiContext };
  });

  return { version: await toVersionDetail(db, updated.row, updated.aiContext) };
}

// =============================================================================
// Route 9: POST /api/session-templates/:sessionId/versions/:versionId/clone
// =============================================================================

export async function clonePlanVersion(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: ClonePlanVersionRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const clonedRow = await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: true,
    });

    const sourceRows = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.id, access.versionId),
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
        ),
      )
      .for("update");
    const source = sourceRows[0];
    if (!source) {
      throw forbiddenError();
    }

    if (source.revisionId !== input.body.expectedSourceRevisionId) {
      throw conflictError(
        "La version source a changé entre-temps. Rechargez avant de créer un clone.",
      );
    }

    const bundle = await loadTemplatePlanningBaselineBundle(tx, {
      sessionTemplateId: locked.template.id,
    });

    const normalized = normalizeClonedPlanObjectives({
      sourceContent: source.contentJson,
      curriculumVersionId: locked.curriculumVersion.id,
      structuredBaseline: buildStructuredBaselineMap(bundle),
    });

    const newRevisionId = randomUUID();
    const validatedAt = await readDbUtcIsoTimestamp(tx);
    const { canonicalContent, report } = computeLiveValidationReport({
      bundle,
      content: normalized.normalizedContent,
      revisionId: newRevisionId,
      validatedAt,
      aiContext: null,
      manualDowngradedObjectiveIds: new Set(normalized.downgradedObjectiveIds),
    });

    const versionNumber = await allocateNextPlanVersionNumber(tx, locked.template.id);

    const inserted = await tx
      .insert(sessionTemplateVersions)
      .values({
        sessionTemplateId: locked.template.id,
        versionNumber,
        status: "draft",
        creationMode: "manual",
        parentVersionId: source.id,
        supersededById: null,
        aiRunId: null,
        aiRunRetryEpoch: null,
        revisionId: newRevisionId,
        validatedRevisionId: newRevisionId,
        contentJson: canonicalContent,
        validationReportJson: report,
        hasFormateurEdits: false,
        createdBy: input.actorId,
      })
      .returning();

    const row = inserted[0];
    if (!row) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de clonage de la version du plan.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_version_created",
      targetType: "session_template_version",
      targetId: row.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        curriculumVersionId: locked.curriculumVersion.id,
        versionNumber: row.versionNumber,
        revisionId: row.revisionId,
        creationMode: "manual",
        creationOrigin: "manual_clone",
        parentVersionId: source.id,
        expectedSourceRevisionId: input.body.expectedSourceRevisionId,
        normalizedDowngradedObjectiveIds: normalized.downgradedObjectiveIds,
        canApprove: report.canApprove,
        blockingCount: report.blockingCount,
        warningCount: report.warningCount,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return row;
  });

  return { version: await toVersionDetail(db, clonedRow, null) };
}

// =============================================================================
// Route 10: POST /api/session-templates/:sessionId/versions/:versionId/submit-review
// =============================================================================

export async function submitPlanForReview(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: SubmitPlanVersionReviewRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const updated = await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: true,
    });

    const versionRows = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.id, access.versionId),
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
        ),
      )
      .for("update");
    const row = versionRows[0];
    if (!row) {
      throw forbiddenError();
    }

    if (row.status !== "draft") {
      throw conflictError("Seul un brouillon peut être soumis pour révision.");
    }
    if (row.revisionId !== input.body.expectedRevisionId) {
      throw conflictError(
        "Ce brouillon a été modifié entre-temps. Rechargez avant de soumettre pour révision.",
      );
    }

    const parsedStoredReport = pedagogicalPlanValidationReportSchema.safeParse(
      row.validationReportJson,
    );
    if (
      !parsedStoredReport.success ||
      row.validatedRevisionId !== row.revisionId ||
      parsedStoredReport.data.revisionId !== row.revisionId ||
      parsedStoredReport.data.ruleVersion !== CURRENT_PLAN_VALIDATION_RULE_VERSION
    ) {
      throw conflictError(
        "Le rapport de validation n'est plus à jour. Relancez la revalidation avant de soumettre pour révision.",
      );
    }
    const storedReport = parsedStoredReport.data;
    if (!storedReport.canApprove || storedReport.blockingCount > 0) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "Le plan contient des blocages de validation qui doivent être corrigés avant soumission.",
        storedReport.blockingIssues.map((issue) => ({
          field: issue.fieldPath,
          message: issue.message,
        })),
      );
    }

    // ADR-07 §3.2 live recomputation check (never silently refreshes stored report).
    const bundle = await loadTemplatePlanningBaselineBundle(tx, {
      sessionTemplateId: locked.template.id,
    });
    const aiContext = await loadAiVersionContext(tx, row);
    const validatedAt = await readDbUtcIsoTimestamp(tx);
    const { report: liveReport } = computeLiveValidationReport({
      bundle,
      content: row.contentJson,
      revisionId: row.revisionId,
      validatedAt,
      aiContext,
    });

    if (!liveReport.canApprove || liveReport.blockingCount > 0) {
      throw new AppError(
        422,
        "VALIDATION_FAILED",
        "La validation en direct a détecté des blocages non résolus avant soumission.",
        liveReport.blockingIssues.map((issue) => ({
          field: issue.fieldPath,
          message: issue.message,
        })),
      );
    }
    if (!areValidationFingerprintsEqual(storedReport, liveReport)) {
      throw conflictError(
        "Les avertissements de validation ont évolué. Relancez la revalidation avant de soumettre pour révision.",
      );
    }

    const savedRows = await tx
      .update(sessionTemplateVersions)
      .set({
        status: "in_review",
        updatedAt: sql`now()`,
      })
      .where(eq(sessionTemplateVersions.id, row.id))
      .returning();
    const saved = savedRows[0];
    if (!saved) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de soumission en révision.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_submitted_for_review",
      targetType: "session_template_version",
      targetId: saved.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        versionNumber: saved.versionNumber,
        revisionId: saved.revisionId,
        ruleVersion: storedReport.ruleVersion,
        warningCount: storedReport.warningCount,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return { row: saved, aiContext };
  });

  return { version: await toVersionDetail(db, updated.row, updated.aiContext) };
}

// =============================================================================
// Route 11: POST /api/session-templates/:sessionId/versions/:versionId/revalidate
// =============================================================================

export async function revalidatePlanVersion(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: RevalidatePlanVersionRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const updated = await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: true,
    });

    const versionRows = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.id, access.versionId),
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
        ),
      )
      .for("update");
    const row = versionRows[0];
    if (!row) {
      throw forbiddenError();
    }

    if (row.status !== "draft" && row.status !== "in_review") {
      throw conflictError("Seule une version en brouillon ou en révision peut être réévaluée.");
    }
    if (row.revisionId !== input.body.expectedRevisionId) {
      throw conflictError(
        "Cette version a changé entre-temps. Rechargez la révision courante avant de réévaluer.",
      );
    }

    const bundle = await loadTemplatePlanningBaselineBundle(tx, {
      sessionTemplateId: locked.template.id,
    });
    const aiContext = await loadAiVersionContext(tx, row);

    const newRevisionId = randomUUID();
    const validatedAt = await readDbUtcIsoTimestamp(tx);
    const manualDowngradedObjectiveIds = aiContext
      ? undefined
      : resolveActiveDowngradedObjectiveIds({
          initialDowngradedObjectiveIds: extractStoredDowngradedObjectiveIds(
            row.validationReportJson,
          ),
          baselineContent: row.contentJson,
          currentContent: row.contentJson,
        });
    const { report: liveReport } = computeLiveValidationReport({
      bundle,
      content: row.contentJson,
      revisionId: newRevisionId,
      validatedAt,
      aiContext,
      manualDowngradedObjectiveIds,
    });

    // Transaction-local GUC enabling Migration 0013 report-only revalidation on draft/in_review.
    await tx.execute(sql`SELECT pg_catalog.set_config('ipa.plan_version_op', 'revalidate', true)`);

    const savedRows = await tx
      .update(sessionTemplateVersions)
      .set({
        revisionId: newRevisionId,
        validatedRevisionId: newRevisionId,
        validationReportJson: liveReport,
        updatedAt: sql`now()`,
      })
      .where(eq(sessionTemplateVersions.id, row.id))
      .returning();
    const saved = savedRows[0];
    if (!saved) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de la revalidation du plan.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_revalidated",
      targetType: "session_template_version",
      targetId: saved.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        versionNumber: saved.versionNumber,
        status: saved.status,
        previousRevisionId: row.revisionId,
        newRevisionId,
        previousRuleVersion: row.validationReportJson.ruleVersion,
        newRuleVersion: liveReport.ruleVersion,
        previousCanApprove: row.validationReportJson.canApprove,
        newCanApprove: liveReport.canApprove,
        blockingCount: liveReport.blockingCount,
        warningCount: liveReport.warningCount,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return { row: saved, aiContext };
  });

  return { version: await toVersionDetail(db, updated.row, updated.aiContext) };
}

// =============================================================================
// Route 12: POST /api/session-templates/:sessionId/versions/:versionId/approve
// =============================================================================

type ApprovalTxOutcome =
  | { ok: true; row: SessionTemplateVersionRow; aiContext: LoadedAiVersionContext | null }
  | { ok: false; error: AppError };

export async function approvePlanVersion(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: ApprovePlanVersionRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  // Anti-enumeration FIRST (zero plan_approval_rejected emitted for unowned/missing IDs).
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const outcome: ApprovalTxOutcome = await db.transaction(async (tx) => {
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: false,
    });

    // Lock candidate + any current approved version in ORDER BY id ASC (ADR-07 §4.11).
    const lockedVersions = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
          or(
            eq(sessionTemplateVersions.id, access.versionId),
            and(
              eq(sessionTemplateVersions.status, "approved"),
              isNull(sessionTemplateVersions.supersededById),
            ),
          ),
        ),
      )
      .orderBy(asc(sessionTemplateVersions.id))
      .for("update");

    const candidate = lockedVersions.find((v) => v.id === access.versionId);
    if (!candidate) {
      throw forbiddenError();
    }
    const priorApproved =
      lockedVersions.find(
        (v) => v.id !== candidate.id && v.status === "approved" && v.supersededById === null,
      ) ?? null;

    if (candidate.status !== "draft" && candidate.status !== "in_review") {
      throw conflictError("Seule une version en brouillon ou en révision peut être approuvée.");
    }

    const refuse = async (params: {
      rejectionCategory: string;
      httpStatus: 409 | 422;
      errorCode: "CONFLICT" | "VALIDATION_FAILED" | "CURRICULUM_NOT_APPROVED";
      message: string;
      details?: Array<{ field: string; message: string }>;
      extraMeta?: Record<string, unknown>;
    }): Promise<ApprovalTxOutcome> => {
      await logAuditEvent(tx, {
        actorId: input.actorId,
        action: "plan_approval_rejected",
        targetType: "session_template_version",
        targetId: candidate.id,
        metadata: {
          subjectId: locked.subject.id,
          sessionTemplateId: locked.template.id,
          versionNumber: candidate.versionNumber,
          expectedRevisionId: input.body.expectedRevisionId,
          rejectionCategory: params.rejectionCategory,
          ...(params.extraMeta ?? {}),
          ...(input.requestId ? { requestId: input.requestId } : {}),
        },
      });
      return {
        ok: false,
        error: new AppError(
          params.httpStatus,
          params.errorCode,
          params.message,
          params.details ?? [],
        ),
      };
    };

    // Gate 0: Pinned curriculum version must still be approved.
    if (locked.curriculumVersion.status !== "approved") {
      return refuse({
        rejectionCategory: "curriculum_not_approved",
        httpStatus: 409,
        errorCode: "CURRICULUM_NOT_APPROVED",
        message:
          "Impossible d'approuver ce plan : la version de curriculum épinglée n'est plus approuvée.",
      });
    }

    // Gate 1: Optimistic concurrency revision check.
    if (candidate.revisionId !== input.body.expectedRevisionId) {
      return refuse({
        rejectionCategory: "stale_revision_or_validation",
        httpStatus: 409,
        errorCode: "CONFLICT",
        message:
          "Cette version a été modifiée entre-temps. Rechargez la révision courante avant d'approuver.",
        extraMeta: { currentRevisionId: candidate.revisionId },
      });
    }

    // Gate 2 & 3 (ADR-06 §6.6): Stored Layer B report must match revisionId, current ruleVersion,
    // and satisfy internal canApprove / blockingCount / warningCount invariants.
    const parsedStored = pedagogicalPlanValidationReportSchema.safeParse(
      candidate.validationReportJson,
    );
    if (
      !parsedStored.success ||
      candidate.validatedRevisionId !== candidate.revisionId ||
      parsedStored.data.revisionId !== candidate.revisionId ||
      parsedStored.data.ruleVersion !== CURRENT_PLAN_VALIDATION_RULE_VERSION ||
      parsedStored.data.canApprove !== (parsedStored.data.blockingIssues.length === 0) ||
      parsedStored.data.blockingCount !== parsedStored.data.blockingIssues.length ||
      parsedStored.data.warningCount !==
        parsedStored.data.warnings.length + parsedStored.data.postEditDrift.length
    ) {
      return refuse({
        rejectionCategory: "stale_revision_or_validation",
        httpStatus: 409,
        errorCode: "CONFLICT",
        message:
          "Le rapport de validation n'est plus à jour. Relancez la revalidation avant d'approuver.",
        extraMeta: { currentRevisionId: candidate.revisionId },
      });
    }
    const storedReport = parsedStored.data;

    // Gate 4: Live deterministic validation & semantic fingerprint parity.
    const bundle = await loadTemplatePlanningBaselineBundle(tx, {
      sessionTemplateId: locked.template.id,
    });
    const aiContext = await loadAiVersionContext(tx, candidate);
    const nowIso = await readDbUtcIsoTimestamp(tx);
    const manualDowngradedObjectiveIds = aiContext
      ? undefined
      : resolveActiveDowngradedObjectiveIds({
          initialDowngradedObjectiveIds: extractStoredDowngradedObjectiveIds(storedReport),
          baselineContent: candidate.contentJson,
          currentContent: candidate.contentJson,
        });
    const { report: liveReport } = computeLiveValidationReport({
      bundle,
      content: candidate.contentJson,
      revisionId: candidate.revisionId,
      validatedAt: nowIso,
      aiContext,
      manualDowngradedObjectiveIds,
    });

    if (!liveReport.canApprove || liveReport.blockingCount > 0) {
      return refuse({
        rejectionCategory: "blocking_validation_issues",
        httpStatus: 422,
        errorCode: "VALIDATION_FAILED",
        message:
          "Impossible d'approuver ce plan : des erreurs de validation bloquantes subsistent.",
        details: liveReport.blockingIssues.map((issue) => ({
          field: issue.fieldPath,
          message: issue.message,
        })),
        extraMeta: {
          blockingCodes: Array.from(new Set(liveReport.blockingIssues.map((i) => i.code))).sort(),
        },
      });
    }

    if (!areValidationFingerprintsEqual(storedReport, liveReport)) {
      return refuse({
        rejectionCategory: "stale_revision_or_validation",
        httpStatus: 409,
        errorCode: "CONFLICT",
        message:
          "Les avertissements de validation ont évolué. Relancez la revalidation avant d'approuver.",
        extraMeta: { currentRevisionId: candidate.revisionId },
      });
    }

    // ADR-07 Decision 1: 6-case Tier 3 warning acknowledgement verification.
    const ackResult = verifyApprovalWarningAcknowledgements({
      submittedCodes: input.body.acknowledgedWarningCodes,
      liveReport,
      revisionId: candidate.revisionId,
      ruleVersion: liveReport.ruleVersion,
      actorId: input.actorId,
      acknowledgedAt: nowIso,
    });

    if (!ackResult.ok) {
      return refuse({
        rejectionCategory: ackResult.rejectionCategory,
        httpStatus: ackResult.httpStatus,
        errorCode: ackResult.errorCode,
        message: ackResult.message,
        details: [
          ...(ackResult.missingWarningCodes ?? []).map((code) => ({
            field: "acknowledgedWarningCodes",
            message: `Avertissement requis non reconnu : ${code}`,
          })),
          ...(ackResult.spuriousWarningCodes ?? []).map((code) => ({
            field: "acknowledgedWarningCodes",
            message: `Avertissement obsolète ou inactif : ${code}`,
          })),
          ...(ackResult.duplicateWarningCodes ?? []).map((code) => ({
            field: "acknowledgedWarningCodes",
            message: `Code d'avertissement dupliqué : ${code}`,
          })),
        ],
        extraMeta: {
          ...(ackResult.missingWarningCodes
            ? { missingWarningCodes: ackResult.missingWarningCodes }
            : {}),
          ...(ackResult.spuriousWarningCodes
            ? { spuriousWarningCodes: ackResult.spuriousWarningCodes }
            : {}),
        },
      });
    }

    // ADR-07 §4.9 Old-first / New-second superseding (frees partial unique index cleanly).
    if (priorApproved) {
      await tx
        .update(sessionTemplateVersions)
        .set({
          supersededById: candidate.id,
          updatedAt: sql`now()`,
        })
        .where(eq(sessionTemplateVersions.id, priorApproved.id));
    }

    const approvalNote =
      input.body.approvalNote && input.body.approvalNote.length > 0
        ? input.body.approvalNote
        : null;

    const approvedRows = await tx
      .update(sessionTemplateVersions)
      .set({
        status: "approved",
        approvedBy: input.actorId,
        approvedAt: sql`now()`,
        approvalNote,
        acknowledgedWarningsJson: ackResult.envelope,
        updatedAt: sql`now()`,
      })
      .where(eq(sessionTemplateVersions.id, candidate.id))
      .returning();

    const approved = approvedRows[0];
    if (!approved) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de l'approbation du plan pédagogique.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_approved",
      targetType: "session_template_version",
      targetId: approved.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        curriculumVersionId: locked.curriculumVersion.id,
        versionNumber: approved.versionNumber,
        revisionId: approved.revisionId,
        ruleVersion: liveReport.ruleVersion,
        previousStatus: candidate.status,
        supersededVersionId: priorApproved?.id ?? null,
        acknowledgedWarningCodes: ackResult.envelope.acknowledgedWarningCodes,
        acknowledgedFindingsCount: ackResult.envelope.acknowledgedFindings.length,
        acknowledgedFindingSummary: ackResult.compactAuditSummary,
        ...(approvalNote ? { approvalNote } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return { ok: true, row: approved, aiContext };
  });

  if (!outcome.ok) {
    throw outcome.error;
  }

  return { version: await toVersionDetail(db, outcome.row, outcome.aiContext) };
}

// =============================================================================
// Route 13: POST /api/session-templates/:sessionId/versions/:versionId/reject
// =============================================================================

export async function rejectPlanVersion(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: RejectPlanVersionRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const updated = await db.transaction(async (tx) => {
    // Retirement allowed even after curriculum supersession (ADR-02 §2.4).
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: false,
    });

    const versionRows = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.id, access.versionId),
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
        ),
      )
      .for("update");
    const row = versionRows[0];
    if (!row) {
      throw forbiddenError();
    }

    if (row.status !== "draft" && row.status !== "in_review") {
      throw conflictError("Seule une version en brouillon ou en révision peut être rejetée.");
    }
    if (row.revisionId !== input.body.expectedRevisionId) {
      throw conflictError("Cette version a changé entre-temps. Rechargez avant de rejeter.");
    }

    const savedRows = await tx
      .update(sessionTemplateVersions)
      .set({
        status: "rejected",
        rejectedBy: input.actorId,
        rejectedAt: sql`now()`,
        rejectionReason: input.body.rejectionReason,
        updatedAt: sql`now()`,
      })
      .where(eq(sessionTemplateVersions.id, row.id))
      .returning();
    const saved = savedRows[0];
    if (!saved) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec du rejet de la version du plan.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_rejected",
      targetType: "session_template_version",
      targetId: saved.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        versionNumber: saved.versionNumber,
        previousStatus: row.status,
        revisionId: saved.revisionId,
        rejectionReason: input.body.rejectionReason,
        afterCurriculumSupersession: locked.curriculumVersion.status !== "approved",
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return saved;
  });

  return { version: await toVersionDetail(db, updated) };
}

// =============================================================================
// Route 14: POST /api/session-templates/:sessionId/versions/:versionId/archive
// =============================================================================

export async function archivePlanVersion(
  db: Db,
  input: {
    actorId: string;
    sessionId: string;
    versionId: string;
    body: ArchivePlanVersionRequest;
    requestId?: string;
  },
): Promise<SessionTemplateVersionResponse> {
  const access = await assertSessionTemplateVersionAccess(
    db,
    input.actorId,
    input.sessionId,
    input.versionId,
  );

  const updated = await db.transaction(async (tx) => {
    // Retirement allowed even after curriculum supersession (ADR-02 §2.4).
    const locked = await lockTemplateContextForMutation(tx, {
      actorId: input.actorId,
      sessionTemplateId: access.sessionTemplateId,
      subjectId: access.subjectId,
      curriculumVersionId: access.curriculumVersionId,
      requireApprovedCurriculum: false,
    });

    const versionRows = await tx
      .select()
      .from(sessionTemplateVersions)
      .where(
        and(
          eq(sessionTemplateVersions.id, access.versionId),
          eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
        ),
      )
      .for("update");
    const row = versionRows[0];
    if (!row) {
      throw forbiddenError();
    }

    if (row.status !== "draft" && row.status !== "in_review") {
      throw conflictError("Seule une version en brouillon ou en révision peut être archivée.");
    }
    if (row.revisionId !== input.body.expectedRevisionId) {
      throw conflictError("Cette version a changé entre-temps. Rechargez avant d'archiver.");
    }

    const archiveNote =
      input.body.archiveNote && input.body.archiveNote.length > 0 ? input.body.archiveNote : null;

    const savedRows = await tx
      .update(sessionTemplateVersions)
      .set({
        status: "archived",
        archivedBy: input.actorId,
        archivedAt: sql`now()`,
        archiveNote,
        updatedAt: sql`now()`,
      })
      .where(eq(sessionTemplateVersions.id, row.id))
      .returning();
    const saved = savedRows[0];
    if (!saved) {
      throw new AppError(500, "INTERNAL_ERROR", "Échec de l'archivage de la version du plan.");
    }

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "plan_archived",
      targetType: "session_template_version",
      targetId: saved.id,
      metadata: {
        subjectId: locked.subject.id,
        sessionTemplateId: locked.template.id,
        versionNumber: saved.versionNumber,
        previousStatus: row.status,
        revisionId: saved.revisionId,
        archiveNote,
        afterCurriculumSupersession: locked.curriculumVersion.status !== "approved",
        ...(input.requestId ? { requestId: input.requestId } : {}),
      },
    });

    return saved;
  });

  return { version: await toVersionDetail(db, updated) };
}

// =============================================================================
// Route 15: POST /api/session-templates/:sessionId/generate-plan (Async 202)
// =============================================================================

export async function enqueuePlanGenerationRun(
  deps: SessionTemplateServiceDeps,
  input: {
    actorId: string;
    sessionId: string;
    body: GeneratePlanRequest;
    idempotencyKey?: string;
    requestId?: string;
  },
): Promise<CreateAiRunResponse> {
  // 1. Authorization first (never leak existence across Formateurs).
  const access = await assertSessionTemplateAccess(deps.db, input.actorId, input.sessionId);

  // 2. Two-layer Kill Switch enforcement.
  const availability = await assertAiAvailable(deps);

  // 3. Server-side non-production MockProvider guard for mockScenario.
  if (
    input.body.mockScenario !== undefined &&
    (deps.env.NODE_ENV === "production" || !availability.isMockProvider)
  ) {
    throw validationError([
      {
        field: "mockScenario",
        message: "Le paramètre mockScenario est réservé au fournisseur simulé hors production.",
      },
    ]);
  }

  // 3b. Pre-persistence high-confidence secret scan on Formateur planInputs (ADR-09 D3 §3.6).
  // Rejects before inserting into ai_runs.input_refs_json without echoing any matched secret.
  const secretScan = scanForHighConfidenceSecrets(input.body.planInputs, "planInputs");
  if (secretScan.detected) {
    throw validationError(
      secretScan.findings.map((finding) => ({
        field: finding.fieldPath,
        message:
          "Ce champ contient un motif de secret ou d'identifiant sensible non autorisé dans les paramètres de planification.",
      })),
    );
  }

  const normalizedIdempotencyKey = input.idempotencyKey?.trim() || null;

  // 4. Submission idempotency check scoped to (requestedBy, workflow, idempotencyKey).
  if (normalizedIdempotencyKey) {
    const existingRows = await deps.db
      .select()
      .from(aiRuns)
      .where(
        and(
          eq(aiRuns.requestedBy, input.actorId),
          eq(aiRuns.workflow, "pedagogical_plan_generation"),
          eq(aiRuns.idempotencyKey, normalizedIdempotencyKey),
        ),
      )
      .limit(1);
    const existing = existingRows[0];
    if (existing) {
      if (existing.sessionTemplateId !== access.sessionTemplateId) {
        throw conflictError(
          "Cette clé d'idempotence a déjà été utilisée pour un autre modèle de séance.",
        );
      }
      return {
        runId: existing.id,
        status: existing.status,
        retryEpoch: existing.retryEpoch,
        workflow: existing.workflow,
        replayed: true,
      };
    }
  }

  // 5. Atomic locked outbox enqueue (ADR-07 §4.11: subjects FOR SHARE -> curriculum_versions FOR SHARE -> session_templates FOR UPDATE).
  let created: { id: string; status: CreateAiRunResponse["status"]; retryEpoch: number; workflow: CreateAiRunResponse["workflow"]; replayed: boolean };
  try {
    created = await deps.db.transaction(async (tx) => {
      const locked = await lockTemplateContextForMutation(tx, {
        actorId: input.actorId,
        sessionTemplateId: access.sessionTemplateId,
        subjectId: access.subjectId,
        curriculumVersionId: access.curriculumVersionId,
        requireApprovedCurriculum: true,
      });

      const manifestRows = await tx
        .select({
          status: sourceIndexManifests.status,
          activeGeneration: sourceIndexManifests.activeGeneration,
        })
        .from(sourceIndexManifests)
        .where(eq(sourceIndexManifests.subjectId, locked.subject.id))
        .limit(1);
      const manifest = manifestRows[0];
      if (!manifest || manifest.status !== "indexed" || manifest.activeGeneration <= 0) {
        throw new AppError(
          409,
          "SOURCE_INDEX_NOT_READY",
          "L'index de recherche documentaire de la matière n'est pas prêt. Lancez une réindexation avant de générer un plan.",
        );
      }

      const parentVersionId = input.body.parentVersionId ?? null;
      if (parentVersionId !== null) {
        const parentRows = await tx
          .select({ id: sessionTemplateVersions.id })
          .from(sessionTemplateVersions)
          .where(
            and(
              eq(sessionTemplateVersions.id, parentVersionId),
              eq(sessionTemplateVersions.sessionTemplateId, locked.template.id),
            ),
          )
          .limit(1);
        if (!parentRows[0]) {
          throw forbiddenError();
        }
      }

      const activeRunRows = await tx
        .select({ id: aiRuns.id })
        .from(aiRuns)
        .where(
          and(
            eq(aiRuns.sessionTemplateId, locked.template.id),
            eq(aiRuns.workflow, "pedagogical_plan_generation"),
            inArray(aiRuns.status, ["queued", "running"]),
          ),
        )
        .limit(1);
      if (activeRunRows[0]) {
        throw conflictError(
          "Une génération de plan pédagogique est déjà en cours pour ce modèle de séance.",
        );
      }

      const [run] = await tx
        .insert(aiRuns)
        .values({
          workflow: "pedagogical_plan_generation",
          subjectId: locked.subject.id,
          curriculumVersionId: locked.curriculumVersion.id,
          sessionTemplateId: locked.template.id,
          requestedBy: input.actorId,
          status: "queued",
          retryEpoch: 1,
          attemptNumber: 0,
          maxAttempts: deps.env.AI_RUN_MAX_ATTEMPTS,
          idempotencyKey: normalizedIdempotencyKey,
          authorizedContextJson: {
            subjectId: locked.subject.id,
            curriculumVersionId: locked.curriculumVersion.id,
            sessionTemplateId: locked.template.id,
            requestedBy: input.actorId,
          },
          // Node-only lineage: parentVersionId is stored durably here and NEVER sent to Python/LLM.
          inputRefsJson: {
            planInputs: input.body.planInputs,
            parentVersionId,
            mockScenario: input.body.mockScenario ?? null,
          },
        })
        .returning();

      if (!run) {
        throw new AppError(500, "INTERNAL_ERROR", "Échec de création de l'exécution IA.");
      }

      const [job] = await tx
        .insert(backgroundJobs)
        .values({
          runId: run.id,
          retryEpoch: 1,
          jobType: "pedagogical_plan_generation",
          payloadJson: {
            runId: run.id,
            retryEpoch: 1,
            workflow: "pedagogical_plan_generation",
          },
          status: "queued",
          attempts: 0,
          maxAttempts: deps.env.AI_RUN_MAX_ATTEMPTS,
          dispatchSeq: 1,
        })
        .returning();

      if (!job) {
        throw new AppError(500, "INTERNAL_ERROR", "Échec de création du travail d'arrière-plan.");
      }

      await tx.insert(jobOutbox).values({
        backgroundJobId: job.id,
        runId: run.id,
        retryEpoch: 1,
        dispatchSeq: 1,
        queueName: "ai-runs",
        jobName: "pedagogical_plan_generation",
        bullmqJobId: buildBullMqJobId(run.id, 1, 1),
        payloadJson: {
          runId: run.id,
          retryEpoch: 1,
          workflow: "pedagogical_plan_generation",
        },
        status: "pending",
      });

      await tx.insert(aiRunEvents).values({
        runId: run.id,
        retryEpoch: 1,
        attemptNumber: 0,
        seq: 0,
        eventDedupeKey: "e1:run_queued",
        event: "run_queued",
        payload: {
          workflow: run.workflow,
          sessionTemplateId: locked.template.id,
          includeEnrichment: input.body.planInputs.includeEnrichment,
          hasParentVersion: parentVersionId !== null,
        },
      });

      await logAuditEvent(tx, {
        actorId: input.actorId,
        action: "ai_run_lifecycle",
        targetType: "ai_run",
        targetId: run.id,
        metadata: {
          lifecycle: "queued",
          workflow: run.workflow,
          subjectId: locked.subject.id,
          curriculumVersionId: locked.curriculumVersion.id,
          sessionTemplateId: locked.template.id,
          retryEpoch: 1,
          ...(parentVersionId ? { parentVersionId } : {}),
          ...(input.requestId ? { requestId: input.requestId } : {}),
        },
      });

      return {
        id: run.id,
        status: run.status,
        retryEpoch: run.retryEpoch,
        workflow: run.workflow,
        replayed: false,
      };
    });
  } catch (error) {
    const pg = extractPgErrorMeta(error);
    if (pg.code === "23505" && pg.constraint === "ai_runs_one_active_plan_run_per_template_uidx") {
      throw conflictError(
        "Une génération de plan pédagogique est déjà en cours pour ce modèle de séance.",
      );
    }
    if (pg.code === "23505" && normalizedIdempotencyKey) {
      const raced = await deps.db
        .select()
        .from(aiRuns)
        .where(
          and(
            eq(aiRuns.requestedBy, input.actorId),
            eq(aiRuns.workflow, "pedagogical_plan_generation"),
            eq(aiRuns.idempotencyKey, normalizedIdempotencyKey),
          ),
        )
        .limit(1);
      if (raced[0]) {
        if (raced[0].sessionTemplateId !== access.sessionTemplateId) {
          throw conflictError(
            "Cette clé d'idempotence a déjà été utilisée pour un autre modèle de séance.",
          );
        }
        return {
          runId: raced[0].id,
          status: raced[0].status,
          retryEpoch: raced[0].retryEpoch,
          workflow: raced[0].workflow,
          replayed: true,
        };
      }
    }
    throw error;
  }

  // Best-effort immediate outbox publish after commit; durable outbox recovers on Redis outage.
  try {
    await publishPendingOutboxBatch(deps, { limit: 10 });
  } catch (error) {
    deps.logger.warn(
      { err: error, runId: created.id },
      "Best-effort outbox publish for plan generation failed; worker sweep will recover",
    );
  }

  return {
    runId: created.id,
    status: created.status,
    retryEpoch: created.retryEpoch,
    workflow: created.workflow,
    replayed: created.replayed,
  };
}

// =============================================================================
// Route 16: GET /api/session-templates/:sessionId/versions/:versionId/history
// =============================================================================

export async function getPlanVersionHistory(
  db: Db,
  actorId: string,
  sessionId: string,
  versionId: string,
): Promise<SessionTemplateVersionHistoryResponse> {
  await assertSessionTemplateVersionAccess(db, actorId, sessionId, versionId);

  const rows = await db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.targetType, "session_template_version"),
        eq(auditEvents.targetId, versionId),
      ),
    )
    .orderBy(asc(auditEvents.occurredAt), asc(auditEvents.id));

  const events: PlanAuditEvent[] = rows.map((row) =>
    planAuditEventSchema.parse({
      id: row.id,
      actorId: row.actorId,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      occurredAt: row.occurredAt.toISOString(),
      metadata: row.metadata,
    }),
  );

  return {
    versionId,
    events,
  };
}
