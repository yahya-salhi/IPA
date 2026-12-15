import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type {
  AiRunDetail,
  AiRunEventsResponse,
  AiRunListQuery,
  AiRunListResponse,
  AiRunSummary,
  CreateAiRunRequest,
  CreateAiRunResponse,
  VerifiedAiRunSource,
} from "@ipa/contracts";
import type { Logger } from "pino";
import type { Db } from "../db/client.js";
import {
  aiRunCheckpoints,
  aiRunEvents,
  aiRunOutputs,
  aiRunSources,
  aiRuns,
  backgroundJobs,
  curriculumVersions,
  jobOutbox,
  sessionTemplates,
  sourceDocumentVersions,
  sourceDocuments,
  sourceIndexManifests,
  subjects,
} from "../db/schema.js";
import type { AppConfigEnv } from "../env.js";
import { AppError, conflictError, forbiddenError, validationError } from "../http/errors.js";
import type { AiEngineClient } from "../ports/ai-engine-client.js";
import type { AiRunQueue } from "../ports/ai-queue.js";
import { assertAiAvailable } from "./ai-status-service.js";
import { publishPendingOutboxBatch } from "./ai-worker-service.js";
import { logAuditEvent } from "./audit-service.js";
import { assertSessionTemplateAccess, assertSubjectAccess } from "./subject-access.js";

export interface AiRunsServiceDeps {
  env: AppConfigEnv;
  db: Db;
  logger: Logger;
  aiEngineClient: AiEngineClient;
  aiQueue: AiRunQueue;
}

export interface CreateAiRunHooks {
  beforeCommit?: () => Promise<void>;
}

function buildBullMqJobId(runId: string, retryEpoch: number, dispatchSeq: number): string {
  return `${runId}:e${retryEpoch}:a${dispatchSeq}`;
}

export async function createAiRun(
  deps: AiRunsServiceDeps,
  input: {
    actorId: string;
    body: CreateAiRunRequest;
    idempotencyKey?: string;
    hooks?: CreateAiRunHooks;
  },
): Promise<CreateAiRunResponse> {
  // 1. Authorization first (never leak cross-Formateur existence).
  await assertSubjectAccess(deps.db, input.actorId, input.body.subjectId);

  // 2. Two-layer Kill Switch enforcement (API + Engine + DB runtime toggle).
  const availability = await assertAiAvailable(deps);

  // Guard: mockScenario is strictly forbidden outside non-production MockProvider.
  if (input.body.mockScenario !== undefined && !availability.isMockProvider) {
    throw validationError([
      {
        field: "mockScenario",
        message:
          "Le paramètre mockScenario est réservé au fournisseur simulé hors production.",
      },
    ]);
  }

  const normalizedIdempotencyKey = input.idempotencyKey?.trim() || null;

  // 3. Submission idempotency check before allocating new records.
  if (normalizedIdempotencyKey) {
    const existing = await deps.db
      .select()
      .from(aiRuns)
      .where(
        and(
          eq(aiRuns.requestedBy, input.actorId),
          eq(aiRuns.workflow, input.body.workflow),
          eq(aiRuns.idempotencyKey, normalizedIdempotencyKey),
        ),
      );
    if (existing[0]) {
      return {
        runId: existing[0].id,
        status: existing[0].status,
        retryEpoch: existing[0].retryEpoch,
        workflow: existing[0].workflow,
        replayed: true,
      };
    }
  }

  // 4. Verify curriculumVersionId (optional) and every selected sourceDocumentVersionId belong to subjectId.
  if (input.body.curriculumVersionId) {
    const cvRows = await deps.db
      .select({ id: curriculumVersions.id, subjectId: curriculumVersions.subjectId })
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, input.body.curriculumVersionId));
    if (!cvRows[0] || cvRows[0].subjectId !== input.body.subjectId) {
      throw forbiddenError();
    }
  }

  const uniqueVersionIds = Array.from(new Set(input.body.sourceDocumentVersionIds));
  const versionRows = await deps.db
    .select({
      versionId: sourceDocumentVersions.id,
      documentId: sourceDocuments.id,
      subjectId: sourceDocuments.subjectId,
      category: sourceDocuments.category,
      originalFilename: sourceDocumentVersions.originalFilename,
      fallbackFilename: sourceDocuments.originalFilename,
      mimeType: sourceDocumentVersions.mimeType,
      fallbackMimeType: sourceDocuments.mimeType,
      versionNumber: sourceDocumentVersions.versionNumber,
      pageCount: sourceDocumentVersions.pageCount,
    })
    .from(sourceDocumentVersions)
    .innerJoin(sourceDocuments, eq(sourceDocumentVersions.documentId, sourceDocuments.id))
    .where(inArray(sourceDocumentVersions.id, uniqueVersionIds));

  if (versionRows.length !== uniqueVersionIds.length) {
    throw validationError([
      {
        field: "sourceDocumentVersionIds",
        message: "Une ou plusieurs versions de documents sources sélectionnées sont introuvables.",
      },
    ]);
  }
  if (versionRows.some((row) => row.subjectId !== input.body.subjectId)) {
    throw forbiddenError();
  }

  const authorizedContext: Record<string, unknown> = {
    subjectId: input.body.subjectId,
    curriculumVersionId: input.body.curriculumVersionId ?? null,
    authorizedSourceVersionIds: uniqueVersionIds,
    requestedBy: input.actorId,
  };

  const inputRefs: Record<string, unknown> = {
    subjectId: input.body.subjectId,
    curriculumVersionId: input.body.curriculumVersionId ?? null,
    sourceDocumentVersionIds: uniqueVersionIds,
    diagnosticNote: input.body.diagnosticNote ?? null,
    mockScenario: input.body.mockScenario ?? null,
  };

  // 5. Transactional outbox: atomically create ai_runs + background_jobs + job_outbox + initial event + audit.
  const created = await deps.db.transaction(async (tx) => {
    const [run] = await tx
      .insert(aiRuns)
      .values({
        workflow: input.body.workflow,
        subjectId: input.body.subjectId,
        curriculumVersionId: input.body.curriculumVersionId ?? null,
        requestedBy: input.actorId,
        status: "queued",
        retryEpoch: 1,
        attemptNumber: 0,
        maxAttempts: deps.env.AI_RUN_MAX_ATTEMPTS,
        idempotencyKey: normalizedIdempotencyKey,
        authorizedContextJson: authorizedContext,
        inputRefsJson: inputRefs,
      })
      .returning();

    if (!run) {
      throw new Error("Insertion ai_runs sans ligne retournée.");
    }

    const [job] = await tx
      .insert(backgroundJobs)
      .values({
        runId: run.id,
        retryEpoch: 1,
        jobType: input.body.workflow,
        payloadJson: { runId: run.id, retryEpoch: 1, workflow: input.body.workflow },
        status: "queued",
        attempts: 0,
        maxAttempts: deps.env.AI_RUN_MAX_ATTEMPTS,
        dispatchSeq: 1,
      })
      .returning();

    if (!job) {
      throw new Error("Insertion background_jobs sans ligne retournée.");
    }

    await tx.insert(jobOutbox).values({
      backgroundJobId: job.id,
      runId: run.id,
      retryEpoch: 1,
      dispatchSeq: 1,
      queueName: "ai-runs",
      jobName: input.body.workflow,
      bullmqJobId: buildBullMqJobId(run.id, 1, 1),
      payloadJson: { runId: run.id, retryEpoch: 1, workflow: input.body.workflow },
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
        authorizedSourceCount: uniqueVersionIds.length,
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
        subjectId: run.subjectId,
        retryEpoch: 1,
      },
    });

    if (input.hooks?.beforeCommit) {
      await input.hooks.beforeCommit();
    }

    return run;
  });

  // 6. Best-effort immediate outbox publish after commit; Redis outages leave the row pending for worker sweep.
  try {
    await publishPendingOutboxBatch(deps, { limit: 10 });
  } catch (error) {
    deps.logger.warn(
      { err: error, runId: created.id },
      "Best-effort outbox publish failed; durable outbox row remains pending for worker recovery",
    );
  }

  return {
    runId: created.id,
    status: created.status,
    retryEpoch: created.retryEpoch,
    workflow: created.workflow,
    replayed: false,
  };
}

export async function retryAiRun(
  deps: AiRunsServiceDeps,
  input: { actorId: string; runId: string },
): Promise<CreateAiRunResponse> {
  // 1. Check Formateur owns the run's subject without leaking existence.
  const ownerRows = await deps.db
    .select({
      runId: aiRuns.id,
      subjectId: aiRuns.subjectId,
      createdBy: subjects.createdBy,
    })
    .from(aiRuns)
    .innerJoin(subjects, eq(aiRuns.subjectId, subjects.id))
    .where(eq(aiRuns.id, input.runId));

  if (!ownerRows[0] || ownerRows[0].createdBy !== input.actorId) {
    throw forbiddenError();
  }

  // 2. Enforce two-layer Kill Switch before queueing manual retry.
  const availability = await assertAiAvailable(deps);

  // 3. Serialize manual retry on FOR UPDATE; only failed runs may enter a new retry_epoch.
  //    For pedagogical_plan_generation, extend lock prefix per ADR-07 §4.11:
  //    ai_runs (FOR UPDATE) -> subjects (FOR SHARE) -> curriculum_versions (FOR SHARE)
  //    -> session_templates (FOR UPDATE), verifying approved curriculum, index readiness,
  //    mockScenario production guard, and single-active-run exclusivity while preserving
  //    durable input_refs_json (including parentVersionId).
  const retried = await deps.db.transaction(async (tx) => {
    const lockedRows = await tx
      .select()
      .from(aiRuns)
      .where(eq(aiRuns.id, input.runId))
      .for("update");
    const run = lockedRows[0];
    if (!run) {
      throw forbiddenError();
    }
    if (run.status !== "failed") {
      throw new AppError(
        409,
        "RUN_NOT_RETRYABLE",
        "Seule une exécution en échec peut être relancée manuellement.",
        [{ field: "status", message: run.status }],
      );
    }

    if (run.workflow === "pedagogical_plan_generation") {
      if (!run.sessionTemplateId || !run.curriculumVersionId) {
        throw new AppError(
          500,
          "INTERNAL_ERROR",
          "Exécution de plan pédagogique incohérente : modèle de séance ou version de curriculum manquant.",
        );
      }

      const rawMockScenario = run.inputRefsJson.mockScenario;
      if (
        rawMockScenario !== undefined &&
        rawMockScenario !== null &&
        (deps.env.NODE_ENV === "production" || !availability.isMockProvider)
      ) {
        throw validationError([
          {
            field: "mockScenario",
            message:
              "Le paramètre mockScenario est réservé au fournisseur simulé hors production.",
          },
        ]);
      }

      const lockedSubjectRows = await tx
        .select({ id: subjects.id, createdBy: subjects.createdBy })
        .from(subjects)
        .where(eq(subjects.id, run.subjectId))
        .for("share");
      const lockedSubject = lockedSubjectRows[0];
      if (!lockedSubject || lockedSubject.createdBy !== input.actorId) {
        throw forbiddenError();
      }

      const lockedCvRows = await tx
        .select({ id: curriculumVersions.id, status: curriculumVersions.status })
        .from(curriculumVersions)
        .where(eq(curriculumVersions.id, run.curriculumVersionId))
        .for("share");
      const lockedCv = lockedCvRows[0];
      if (!lockedCv || lockedCv.status !== "approved") {
        throw new AppError(
          409,
          "CURRICULUM_NOT_APPROVED",
          "Impossible de relancer la génération : la version de curriculum épinglée n'est plus approuvée.",
        );
      }

      const lockedTemplateRows = await tx
        .select({
          id: sessionTemplates.id,
          subjectId: sessionTemplates.subjectId,
          curriculumVersionId: sessionTemplates.curriculumVersionId,
        })
        .from(sessionTemplates)
        .where(eq(sessionTemplates.id, run.sessionTemplateId))
        .for("update");
      const lockedTemplate = lockedTemplateRows[0];
      if (
        !lockedTemplate ||
        lockedTemplate.subjectId !== run.subjectId ||
        lockedTemplate.curriculumVersionId !== run.curriculumVersionId
      ) {
        throw forbiddenError();
      }

      const manifestRows = await tx
        .select({
          status: sourceIndexManifests.status,
          activeGeneration: sourceIndexManifests.activeGeneration,
        })
        .from(sourceIndexManifests)
        .where(eq(sourceIndexManifests.subjectId, run.subjectId))
        .limit(1);
      const manifest = manifestRows[0];
      if (!manifest || manifest.status !== "indexed" || manifest.activeGeneration <= 0) {
        throw new AppError(
          409,
          "SOURCE_INDEX_NOT_READY",
          "L'index de recherche documentaire de la matière n'est pas prêt. Lancez une réindexation avant de relancer la génération.",
        );
      }

      const activePlanRuns = await tx
        .select({ id: aiRuns.id })
        .from(aiRuns)
        .where(
          and(
            eq(aiRuns.sessionTemplateId, run.sessionTemplateId),
            eq(aiRuns.workflow, "pedagogical_plan_generation"),
            inArray(aiRuns.status, ["queued", "running"]),
            ne(aiRuns.id, run.id),
          ),
        )
        .limit(1);
      if (activePlanRuns[0]) {
        throw conflictError(
          "Une génération de plan pédagogique est déjà en cours pour ce modèle de séance.",
        );
      }
    }

    const nextEpoch = run.retryEpoch + 1;

    const [updated] = await tx
      .update(aiRuns)
      .set({
        status: "queued",
        retryEpoch: nextEpoch,
        attemptNumber: 0,
        errorCode: null,
        errorMessage: null,
        completedAt: null,
        warningsJson: [],
        rejectedCitationsJson: [],
        updatedAt: sql`now()`,
      })
      .where(eq(aiRuns.id, run.id))
      .returning();

    if (!updated) {
      throw new Error("Mise à jour ai_runs lors de la relance sans ligne retournée.");
    }

    const [job] = await tx
      .insert(backgroundJobs)
      .values({
        runId: run.id,
        retryEpoch: nextEpoch,
        jobType: run.workflow,
        payloadJson: { runId: run.id, retryEpoch: nextEpoch, workflow: run.workflow },
        status: "queued",
        attempts: 0,
        maxAttempts: run.maxAttempts,
        dispatchSeq: 1,
      })
      .returning();

    if (!job) {
      throw new Error("Insertion background_jobs lors de la relance sans ligne retournée.");
    }

    await tx.insert(jobOutbox).values({
      backgroundJobId: job.id,
      runId: run.id,
      retryEpoch: nextEpoch,
      dispatchSeq: 1,
      queueName: "ai-runs",
      jobName: run.workflow,
      bullmqJobId: buildBullMqJobId(run.id, nextEpoch, 1),
      payloadJson: { runId: run.id, retryEpoch: nextEpoch, workflow: run.workflow },
      status: "pending",
    });

    await tx.insert(aiRunEvents).values({
      runId: run.id,
      retryEpoch: nextEpoch,
      attemptNumber: 0,
      seq: 0,
      eventDedupeKey: `e${nextEpoch}:manual_retry_requested`,
      event: "manual_retry_requested",
      payload: {
        previousEpoch: run.retryEpoch,
        nextEpoch,
        requestedBy: input.actorId,
      },
    });

    const parentVersionId =
      run.workflow === "pedagogical_plan_generation" &&
      typeof run.inputRefsJson === "object" &&
      run.inputRefsJson !== null &&
      "parentVersionId" in run.inputRefsJson &&
      typeof run.inputRefsJson.parentVersionId === "string"
        ? run.inputRefsJson.parentVersionId
        : null;

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "ai_run_lifecycle",
      targetType: "ai_run",
      targetId: run.id,
      metadata: {
        lifecycle: "manual_retry_queued",
        workflow: run.workflow,
        subjectId: run.subjectId,
        ...(run.workflow === "pedagogical_plan_generation"
          ? {
              curriculumVersionId: run.curriculumVersionId,
              sessionTemplateId: run.sessionTemplateId,
              parentVersionId,
            }
          : run.sessionTemplateId
            ? { sessionTemplateId: run.sessionTemplateId }
            : {}),
        previousEpoch: run.retryEpoch,
        retryEpoch: nextEpoch,
      },
    });

    return updated;
  });

  try {
    await publishPendingOutboxBatch(deps, { limit: 10 });
  } catch (error) {
    deps.logger.warn(
      { err: error, runId: retried.id },
      "Best-effort outbox publish after manual retry failed; worker sweep will recover",
    );
  }

  return {
    runId: retried.id,
    status: retried.status,
    retryEpoch: retried.retryEpoch,
    workflow: retried.workflow,
    replayed: false,
  };
}

export async function listAiRuns(
  db: Db,
  actorId: string,
  query: AiRunListQuery,
): Promise<AiRunListResponse> {
  if (query.sessionTemplateId) {
    await assertSessionTemplateAccess(db, actorId, query.sessionTemplateId);
  }

  const conditions = [eq(subjects.createdBy, actorId)];
  if (query.status) {
    conditions.push(eq(aiRuns.status, query.status));
  }
  if (query.workflow) {
    conditions.push(eq(aiRuns.workflow, query.workflow));
  }
  if (query.subjectId) {
    conditions.push(eq(aiRuns.subjectId, query.subjectId));
  }
  if (query.sessionTemplateId) {
    conditions.push(eq(aiRuns.sessionTemplateId, query.sessionTemplateId));
  }

  const whereClause = and(...conditions);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(aiRuns)
    .innerJoin(subjects, eq(aiRuns.subjectId, subjects.id))
    .where(whereClause);

  const rows = await db
    .select({
      run: aiRuns,
      subjectCode: subjects.code,
      subjectName: subjects.name,
    })
    .from(aiRuns)
    .innerJoin(subjects, eq(aiRuns.subjectId, subjects.id))
    .where(whereClause)
    .orderBy(desc(aiRuns.createdAt), desc(aiRuns.id))
    .limit(query.limit)
    .offset(query.offset);

  const runIds = rows.map((row) => row.run.id);
  const sourceCounts = new Map<string, number>();
  if (runIds.length > 0) {
    const countRows = await db
      .select({
        runId: aiRunSources.runId,
        retryEpoch: aiRunSources.retryEpoch,
        count: sql<number>`count(*)::int`,
      })
      .from(aiRunSources)
      .where(inArray(aiRunSources.runId, runIds))
      .groupBy(aiRunSources.runId, aiRunSources.retryEpoch);
    for (const entry of countRows) {
      sourceCounts.set(`${entry.runId}:${entry.retryEpoch}`, Number(entry.count));
    }
  }

  const summaries: AiRunSummary[] = rows.map(({ run, subjectCode, subjectName }) => ({
    id: run.id,
    workflow: run.workflow,
    subjectId: run.subjectId,
    subjectCode,
    subjectName,
    curriculumVersionId: run.curriculumVersionId,
    sessionTemplateId: run.sessionTemplateId,
    requestedBy: run.requestedBy,
    status: run.status,
    retryEpoch: run.retryEpoch,
    attemptNumber: run.attemptNumber,
    maxAttempts: run.maxAttempts,
    provider: run.provider,
    model: run.model,
    runtimeVersion: run.runtimeVersion,
    isMock: run.isMock,
    promptVersion: run.promptVersion,
    schemaVersion: run.schemaVersion,
    warningsCount: run.warningsJson.length,
    verifiedSourcesCount: sourceCounts.get(`${run.id}:${run.retryEpoch}`) ?? 0,
    rejectedCitationsCount: run.rejectedCitationsJson.length,
    errorCode: run.errorCode,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt?.toISOString() ?? null,
    completedAt: run.completedAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
  }));

  const hasActiveRuns = summaries.some(
    (item) => item.status === "queued" || item.status === "running",
  );

  return {
    runs: summaries,
    total: Number(countRow?.count ?? 0),
    limit: query.limit,
    offset: query.offset,
    hasActiveRuns,
  };
}

export async function getAiRunDetail(
  db: Db,
  actorId: string,
  runId: string,
): Promise<AiRunDetail> {
  const rows = await db
    .select({
      run: aiRuns,
      subjectCode: subjects.code,
      subjectName: subjects.name,
      subjectCreatedBy: subjects.createdBy,
    })
    .from(aiRuns)
    .innerJoin(subjects, eq(aiRuns.subjectId, subjects.id))
    .where(eq(aiRuns.id, runId));

  const record = rows[0];
  if (!record || record.subjectCreatedBy !== actorId) {
    throw forbiddenError();
  }

  const { run, subjectCode, subjectName } = record;

  const [sourceRows, outputRows, checkpointRows, eventRows] = await Promise.all([
    db
      .select({
        source: aiRunSources,
        documentId: sourceDocumentVersions.documentId,
        originalFilename: sourceDocumentVersions.originalFilename,
        versionNumber: sourceDocumentVersions.versionNumber,
      })
      .from(aiRunSources)
      .leftJoin(
        sourceDocumentVersions,
        eq(aiRunSources.documentVersionId, sourceDocumentVersions.id),
      )
      .where(eq(aiRunSources.runId, run.id))
      .orderBy(asc(aiRunSources.retryEpoch), asc(aiRunSources.createdAt)),
    db
      .select()
      .from(aiRunOutputs)
      .where(eq(aiRunOutputs.runId, run.id))
      .orderBy(asc(aiRunOutputs.retryEpoch), asc(aiRunOutputs.createdAt)),
    db
      .select()
      .from(aiRunCheckpoints)
      .where(eq(aiRunCheckpoints.runId, run.id))
      .orderBy(asc(aiRunCheckpoints.retryEpoch), asc(aiRunCheckpoints.checkpointOrder)),
    db
      .select()
      .from(aiRunEvents)
      .where(eq(aiRunEvents.runId, run.id))
      .orderBy(asc(aiRunEvents.retryEpoch), asc(aiRunEvents.occurredAt), asc(aiRunEvents.seq)),
  ]);

  const mapSource = (entry: (typeof sourceRows)[number]): VerifiedAiRunSource => ({
    id: entry.source.id,
    retryEpoch: entry.source.retryEpoch,
    documentVersionId: entry.source.documentVersionId,
    documentId: entry.documentId ?? undefined,
    originalFilename: entry.originalFilename ?? null,
    versionNumber: entry.versionNumber ?? undefined,
    chunkId: entry.source.chunkId,
    origin: entry.source.origin ?? null,
    documentCategory: entry.source.documentCategory ?? null,
    amendmentId: entry.source.amendmentId ?? null,
    location: entry.source.location ?? null,
    chunkContentSha256: entry.source.chunkContentSha256 ?? null,
    pageNumber: entry.source.pageNumber,
    section: entry.source.section,
    claim: entry.source.claim,
    verificationScope: entry.source.verificationScope,
    createdAt: entry.source.createdAt.toISOString(),
  });

  const allSources = sourceRows.map(mapSource);
  const verifiedSources = allSources.filter((s) => s.retryEpoch === run.retryEpoch);
  const historicalSources = allSources.filter((s) => s.retryEpoch !== run.retryEpoch);

  const allOutputs = outputRows.map((o) => ({
    id: o.id,
    retryEpoch: o.retryEpoch,
    outputKey: o.outputKey,
    outputType: o.outputType,
    schemaVersion: o.schemaVersion,
    payload: o.payloadJson,
    createdAt: o.createdAt.toISOString(),
  }));
  const outputs = allOutputs.filter((o) => o.retryEpoch === run.retryEpoch);
  const historicalOutputs = allOutputs.filter((o) => o.retryEpoch !== run.retryEpoch);

  return {
    id: run.id,
    workflow: run.workflow,
    subjectId: run.subjectId,
    subjectCode,
    subjectName,
    curriculumVersionId: run.curriculumVersionId,
    sessionTemplateId: run.sessionTemplateId,
    requestedBy: run.requestedBy,
    status: run.status,
    retryEpoch: run.retryEpoch,
    attemptNumber: run.attemptNumber,
    maxAttempts: run.maxAttempts,
    provider: run.provider,
    model: run.model,
    runtimeVersion: run.runtimeVersion,
    isMock: run.isMock,
    promptVersion: run.promptVersion,
    schemaVersion: run.schemaVersion,
    warningsCount: run.warningsJson.length,
    verifiedSourcesCount: verifiedSources.length,
    rejectedCitationsCount: run.rejectedCitationsJson.length,
    errorCode: run.errorCode,
    errorMessage: run.errorMessage,
    startedAt: run.startedAt?.toISOString() ?? null,
    completedAt: run.completedAt?.toISOString() ?? null,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    authorizedContext: run.authorizedContextJson,
    inputRefs: run.inputRefsJson,
    warnings: run.warningsJson,
    verifiedSources,
    historicalSources,
    rejectedCitations: run.rejectedCitationsJson,
    outputs,
    historicalOutputs,
    checkpoints: checkpointRows.map((cp) => ({
      id: cp.id,
      retryEpoch: cp.retryEpoch,
      attemptNumber: cp.attemptNumber,
      checkpointKey: cp.checkpointKey,
      checkpointOrder: cp.checkpointOrder,
      frameSchemaVersion: cp.frameSchemaVersion,
      createdAt: cp.createdAt.toISOString(),
    })),
    events: eventRows.map((ev) => ({
      id: ev.id,
      retryEpoch: ev.retryEpoch,
      attemptNumber: ev.attemptNumber,
      seq: ev.seq,
      event: ev.event,
      payload: ev.payload,
      occurredAt: ev.occurredAt.toISOString(),
    })),
  };
}

export async function getAiRunEvents(
  db: Db,
  actorId: string,
  runId: string,
): Promise<AiRunEventsResponse> {
  const detail = await getAiRunDetail(db, actorId, runId);
  return {
    runId: detail.id,
    retryEpoch: detail.retryEpoch,
    events: detail.events,
    checkpoints: detail.checkpoints,
  };
}
