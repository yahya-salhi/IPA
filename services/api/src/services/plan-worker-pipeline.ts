import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import {
  aiRunWarningSchema,
  chunkOriginSchema,
  embeddingIdentitySchema,
  formateurRetrievedChunkSchema,
  planGenerationInputsSchema,
  planMockScenarioSchema,
  retrievalBucketStatusesSchema,
  sessionDeliveryTypeSchema,
  templatePlanningBaselineSchema,
  type AiRunWarning,
  type NdjsonStreamFrameV11,
  type PlanGenerationInputs,
  type PlanMockScenario,
  type RejectedAiCitation,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  aiRunCheckpoints,
  aiRunEvents,
  aiRunOutputs,
  aiRunSources,
  aiRuns,
  amendmentVersionCompatibilities,
  backgroundJobs,
  curriculumVersions,
  instructorAmendments,
  jobOutbox,
  sessionTemplateVersions,
  subjects,
} from "../db/schema.js";
import {
  verifyPedagogicalPlanCitations,
  type RetrievedChunkForVerification,
  type StructuredBaselineEntryForVerification,
} from "../domain/citation-verifier.js";
import {
  assembleCanonicalPlanFromAiOutput,
  wirePedagogicalPlanOutputSchema,
  type AuthoritativeBaselineObjectiveEntry,
} from "../domain/pedagogical-plan-mapper.js";
import {
  buildPedagogicalPlanValidationReport,
  validatePedagogicalPlanContent,
} from "../domain/pedagogical-plan-validation.js";
import {
  scanForHighConfidenceSecrets,
  scrubSecretsInString,
  type SecretScanFinding,
} from "../domain/secret-scanner.js";
import { AppError } from "../http/errors.js";
import {
  AiEngineRequestError,
  type EnginePlanWorkflowInput,
} from "../ports/ai-engine-client.js";
import { checkSequentialPlanRepairAvailability } from "./ai-status-service.js";
import type {
  AiWorkerDeps,
  PlanCapableAiWorkerDeps,
  ProcessJobHooks,
  ProcessJobOutcome,
} from "./ai-worker-service.js";
import { logAuditEvent } from "./audit-service.js";
import {
  Stage1SourceNotFoundError,
  assemblePlanStage1Context,
  type PlanStage1ContextSnapshot,
} from "./planning-baseline-loader.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Single authoritative ADR-05 §8 transient retry allowlist for `pedagogical_plan_generation` (Decision D2).
 * Applies strictly BEFORE `schema_repair_claimed` commits or AFTER Checkpoint #3 (`model_output_validated`) commits.
 */
export const PLAN_TRANSIENT_ERROR_CODES: ReadonlySet<string> = new Set([
  "AI_ENGINE_UNREACHABLE",
  "AI_RUN_TIMEOUT",
  "AI_PROVIDER_TIMEOUT",
  "AI_PROVIDER_UNAVAILABLE",
  "AI_PROVIDER_RATE_LIMITED",
  "AI_ENGINE_INCOMPLETE_STREAM",
  "WORKER_LEASE_EXPIRED",
]);

const PLAN_NON_RETRYABLE_ENGINE_CODES: ReadonlySet<string> = new Set([
  "AI_DISABLED",
  "AI_ENGINE_INVALID_STREAM",
  "EXECUTION_ABORTED",
  "VALIDATION_FAILED",
  "SCHEMA_VALIDATION_FAILED",
  "AI_PROVIDER_AUTH_FAILED",
  "AI_PROVIDER_MISCONFIGURED",
  "UNSUPPORTED_CAPABILITY",
  "MOCK_SCENARIO_FORBIDDEN",
]);

class PlanLeaseLostError extends Error {
  constructor() {
    super("Worker lease token is no longer active");
    this.name = "PlanLeaseLostError";
  }
}

export type PlanWorkerSharedHelpers = {
  isAiEffectivelyEnabled: (deps: AiWorkerDeps) => Promise<boolean>;
  releaseLeaseForAiDisabled: (
    db: Db,
    input: {
      jobId: string;
      runId: string;
      retryEpoch: number;
      attemptNumber: number;
      leaseToken: string;
    },
  ) => Promise<boolean>;
  buildBullMqJobId: (runId: string, retryEpoch: number, dispatchSeq: number) => string;
  renewLease: (db: Db, jobId: string, leaseToken: string, leaseMs: number) => Promise<boolean>;
};

export type ClaimedPlanJob = {
  jobId: string;
  run: typeof aiRuns.$inferSelect;
  attemptNumber: number;
  maxAttempts: number;
};

export type ExecutePedagogicalPlanJobInput = {
  claimed: ClaimedPlanJob;
  retryEpoch: number;
  leaseToken: string;
  hooks?: ProcessJobHooks;
  shared: PlanWorkerSharedHelpers;
};

type PlanEngineMetadata = {
  workflow: string;
  provider: string;
  model: string;
  runtime_version: string | null;
  is_mock: boolean;
  prompt_version: string;
  schema_version: string;
};

type ParsedInputRefs = {
  planInputs: PlanGenerationInputs;
  parentVersionId: string | null;
  mockScenario: PlanMockScenario | null;
};

type PlanResultFrameV11 = Extract<NdjsonStreamFrameV11, { frame_type: "result" }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Adapts a validated JSON-serializable domain object for Drizzle's `jsonb().$type<Record<string, unknown>>()`
 * column binding. Safety justification: callers only pass Zod-validated plain objects (no class instances,
 * functions, or circular references), and `isRecord` verifies the runtime plain-object shape before returning.
 */
function toJsonObject(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error("Expected a plain JSON-serializable object for JSONB persistence");
  }
  return value;
}

/**
 * Validates a strict non-negative safe integer (preserving `0` distinct from `null`).
 */
export function extractStrictNonNegativeSafeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  return value === 0 ? 0 : value;
}

export function isTransientPlanErrorCode(code: string): boolean {
  return PLAN_TRANSIENT_ERROR_CODES.has(code);
}

/**
 * Worker-owned D2 retry delay calculation with `[1, 60]` clamping and H2-A pre-incremented attempts fallback.
 * - Explicit `retryAfterSeconds !== null` (including `0`): `Math.min(60, Math.max(1, retryAfterSeconds))` (`0 -> 1`).
 * - Absent/invalid `retryAfterSeconds === null`: `Math.min(30, 2 ** currentAttempts)`.
 */
export function computePlanRetryDelaySeconds(
  retryAfterSeconds: number | null,
  currentAttempts: number,
): number {
  if (retryAfterSeconds !== null) {
    return Math.min(60, Math.max(1, retryAfterSeconds));
  }
  return Math.min(30, 2 ** currentAttempts);
}

function extractPgSqlState(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }
  const direct = error.code;
  if (typeof direct === "string" && direct.length === 5) {
    return direct;
  }
  const cause = error.cause;
  if (isRecord(cause)) {
    const nested = cause.code;
    if (typeof nested === "string" && nested.length === 5) {
      return nested;
    }
  }
  return null;
}

function isNetworkTransportError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const msg = error.message.toLowerCase();
  if (
    msg.includes("fetch failed") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("etimedout") ||
    msg.includes("socket hang up") ||
    msg.includes("network")
  ) {
    return true;
  }
  const cause: unknown = error.cause;
  if (isRecord(cause)) {
    const code = cause.code;
    if (
      typeof code === "string" &&
      (code === "ECONNRESET" ||
        code === "ECONNREFUSED" ||
        code === "ETIMEDOUT" ||
        code === "EPIPE" ||
        code.startsWith("UND_ERR_"))
    ) {
      return true;
    }
  }
  return false;
}

function classifyThrownPlanError(error: unknown): {
  code: string;
  message: string;
  retryable: boolean;
  retryAfterSeconds: number | null;
  warnings?: readonly AiRunWarning[];
} {
  if (error instanceof AiEngineRequestError) {
    const retryable =
      PLAN_TRANSIENT_ERROR_CODES.has(error.code) ||
      (error.retryable &&
        error.status >= 500 &&
        !PLAN_NON_RETRYABLE_ENGINE_CODES.has(error.code));
    return {
      code: error.code,
      message: error.message,
      retryable,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  if (error instanceof Stage1SourceNotFoundError) {
    return {
      code: error.code,
      message: error.message,
      retryable: false,
      retryAfterSeconds: null,
      warnings: error.warnings,
    };
  }
  if (error instanceof AppError) {
    const code =
      error.code === "RESOURCE_NOT_ACCESSIBLE" ? "STALE_AUTHORIZATION_CONTEXT" : error.code;
    return {
      code,
      message: error.message,
      retryable: PLAN_TRANSIENT_ERROR_CODES.has(code),
      retryAfterSeconds: null,
    };
  }
  if (isNetworkTransportError(error)) {
    return {
      code: "AI_ENGINE_UNREACHABLE",
      message: "Le moteur IA local est temporairement inaccessible (erreur réseau).",
      retryable: true,
      retryAfterSeconds: null,
    };
  }
  return {
    code: "WORKER_EXECUTION_ERROR",
    message: "Une erreur technique est survenue pendant la génération du plan pédagogique.",
    retryable: false,
    retryAfterSeconds: null,
  };
}

function mapEngineWarnings(
  warnings: readonly {
    code: string;
    message: string;
    requires_instructor_review?: boolean;
    requiresInstructorReview?: boolean;
  }[],
): AiRunWarning[] {
  return warnings.map((w) => ({
    code: w.code,
    message: w.message,
    requiresInstructorReview: Boolean(
      w.requires_instructor_review ?? w.requiresInstructorReview ?? false,
    ),
  }));
}

function mergeRunWarnings(...lists: readonly (readonly AiRunWarning[])[]): AiRunWarning[] {
  const seen = new Set<string>();
  const merged: AiRunWarning[] = [];
  for (const list of lists) {
    for (const w of list) {
      const key = `${w.code}|${w.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(w);
    }
  }
  return merged;
}

function parsePlanInputRefs(rawInputRefs: Record<string, unknown>): ParsedInputRefs | null {
  const parsedInputs = planGenerationInputsSchema.safeParse(rawInputRefs.planInputs ?? {});
  if (!parsedInputs.success) {
    return null;
  }

  let parentVersionId: string | null = null;
  if (rawInputRefs.parentVersionId !== undefined && rawInputRefs.parentVersionId !== null) {
    if (
      typeof rawInputRefs.parentVersionId !== "string" ||
      !UUID_REGEX.test(rawInputRefs.parentVersionId)
    ) {
      return null;
    }
    parentVersionId = rawInputRefs.parentVersionId;
  }

  let mockScenario: PlanMockScenario | null = null;
  if (rawInputRefs.mockScenario !== undefined && rawInputRefs.mockScenario !== null) {
    const parsedScenario = planMockScenarioSchema.safeParse(rawInputRefs.mockScenario);
    if (!parsedScenario.success) {
      return null;
    }
    mockScenario = parsedScenario.data;
  }

  return {
    planInputs: parsedInputs.data,
    parentVersionId,
    mockScenario,
  };
}

const structuredBaselineEntrySchema = z.object({
  baselineRef: z.string().min(1),
  baselineKind: z.enum(["module", "sequence", "seance", "objective", "competency", "criterion"]),
  origin: chunkOriginSchema,
  curriculumVersionId: z.uuid(),
  entityId: z.uuid(),
  isApprovedEvaluationCriterion: z.boolean().optional(),
  officialText: z.string().nullable().optional(),
  sourceReferences: z.array(z.record(z.string(), z.unknown())).optional(),
});

const checkpoint1SnapshotSchema = z.object({
  subjectId: z.uuid(),
  curriculumVersionId: z.uuid(),
  sessionTemplateId: z.uuid(),
  includeEnrichment: z.boolean(),
  enrichmentAuthorization: z.object({
    scopedAmendmentIds: z.array(z.uuid()),
    compatibilityBindings: z.array(
      z.object({
        amendmentId: z.uuid(),
        compatibilityId: z.uuid(),
      }),
    ),
  }),
  templateContext: z.object({
    id: z.uuid(),
    code: z.string().min(1),
    title: z.string().min(1),
    description: z.string().nullable(),
    plannedMinutes: z.number().int().positive(),
    deliveryType: sessionDeliveryTypeSchema,
  }),
  planningBaseline: templatePlanningBaselineSchema,
  baselineRefs: z.object({
    moduleBaselineRef: z.string().min(1),
    sequenceBaselineRef: z.string().min(1),
    seanceBaselineRef: z.string().min(1).nullable(),
  }),
  structuredBaselineEntries: z.array(structuredBaselineEntrySchema),
  authoritativePdmPlannedMinutes: z.number().int().positive().nullable(),
  pdmStructuredBaselineAvailable: z.boolean(),
  retrievalBucketStatuses: retrievalBucketStatusesSchema,
  manifestId: z.uuid(),
  manifestGeneration: z.number().int().positive(),
  embeddingIdentity: embeddingIdentitySchema,
  warnings: z.array(aiRunWarningSchema),
  retrievedChunks: z.array(formateurRetrievedChunkSchema),
});

function parseCheckpoint1Snapshot(state: unknown): PlanStage1ContextSnapshot | null {
  const parsed = checkpoint1SnapshotSchema.safeParse(state);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

function extractCp3Data(state: Record<string, unknown>): {
  rawPlanOutput: unknown;
  metadata: PlanEngineMetadata;
  warnings: AiRunWarning[];
  resultStatus: "success" | "needs_review";
} | null {
  const rawPlanOutput = state.planOutput;
  if (!isRecord(rawPlanOutput)) {
    return null;
  }

  const rawMeta = isRecord(state.metadata) ? state.metadata : null;
  const servedModel =
    typeof state.served_model === "string" && state.served_model.length > 0
      ? state.served_model
      : null;

  const metadata: PlanEngineMetadata = {
    workflow:
      typeof rawMeta?.workflow === "string" ? rawMeta.workflow : "pedagogical_plan_generation",
    provider:
      typeof rawMeta?.provider === "string"
        ? rawMeta.provider
        : typeof state.provider === "string"
          ? state.provider
          : "unknown",
    model:
      typeof rawMeta?.model === "string"
        ? rawMeta.model
        : servedModel ?? (typeof state.model === "string" ? state.model : "unknown"),
    runtime_version:
      typeof rawMeta?.runtime_version === "string" ? rawMeta.runtime_version : null,
    is_mock: rawMeta ? rawMeta.is_mock === true : state.is_mock === true,
    prompt_version:
      typeof rawMeta?.prompt_version === "string"
        ? rawMeta.prompt_version
        : "pedagogical_plan_generation.v1",
    schema_version:
      typeof rawMeta?.schema_version === "string" ? rawMeta.schema_version : "1.0",
  };

  const rawWarnings = Array.isArray(state.warnings) ? state.warnings : [];
  const warnings: AiRunWarning[] = [];
  for (const w of rawWarnings) {
    if (isRecord(w) && typeof w.code === "string" && typeof w.message === "string") {
      warnings.push({
        code: w.code,
        message: w.message,
        requiresInstructorReview: Boolean(
          w.requires_instructor_review ?? w.requiresInstructorReview ?? false,
        ),
      });
    }
  }

  const wasRepaired =
    state.was_repaired === true ||
    warnings.some((w) => w.code === "STRUCTURED_OUTPUT_REPAIRED");
  const resultStatus: "success" | "needs_review" =
    wasRepaired || warnings.some((w) => w.requiresInstructorReview) ? "needs_review" : "success";

  return { rawPlanOutput, metadata, warnings, resultStatus };
}

function buildEnginePlanWorkflowInput(params: {
  claimed: ClaimedPlanJob;
  retryEpoch: number;
  cp1: PlanStage1ContextSnapshot;
  planInputs: PlanGenerationInputs;
  mockScenario: PlanMockScenario | null;
  mode: "generate" | "repair";
  repairContext?: { raw_output: string; validation_error: string };
}): EnginePlanWorkflowInput {
  const { claimed, retryEpoch, cp1, planInputs, mockScenario, mode, repairContext } = params;
  const base = {
    run_id: claimed.run.id,
    retry_epoch: retryEpoch,
    attempt_number: claimed.attemptNumber,
    workflow: "pedagogical_plan_generation" as const,
    subject_id: cp1.subjectId,
    curriculum_version_id: cp1.curriculumVersionId,
    session_template_id: cp1.sessionTemplateId,
    requested_by: claimed.run.requestedBy,
    template_context: {
      code: cp1.templateContext.code,
      title: cp1.templateContext.title,
      description: cp1.templateContext.description,
      planned_minutes: cp1.templateContext.plannedMinutes,
      delivery_type: cp1.templateContext.deliveryType,
    },
    planning_baseline: {
      module_code: cp1.planningBaseline.moduleCode,
      module_title: cp1.planningBaseline.moduleTitle,
      module_baseline_ref: cp1.baselineRefs.moduleBaselineRef,
      sequence_code: cp1.planningBaseline.sequenceCode,
      sequence_title: cp1.planningBaseline.sequenceTitle,
      sequence_baseline_ref: cp1.baselineRefs.sequenceBaselineRef,
      seance_baseline_ref: cp1.baselineRefs.seanceBaselineRef,
      seance_title: cp1.planningBaseline.sourceSeanceTitle,
      seance_planned_minutes: cp1.planningBaseline.sourceSeancePlannedMinutes,
      official_objectives: cp1.planningBaseline.officialObjectives.map((obj) => ({
        baseline_ref: obj.baselineRef,
        scope: obj.scope,
        official_text: obj.officialText,
      })),
      official_competencies: cp1.planningBaseline.officialCompetencies.map((comp) => ({
        baseline_ref: comp.baselineRef,
        code: comp.code,
        description: comp.description,
      })),
      official_evaluation_criteria: cp1.planningBaseline.officialEvaluationCriteria.map((crit) => ({
        baseline_ref: crit.baselineRef,
        code: crit.code,
        description: crit.description,
      })),
    },
    retrieved_chunks: cp1.retrievedChunks.map((ch) => ({
      chunk_id: ch.chunkId,
      origin: ch.origin,
      document_category: ch.documentCategory,
      document_version_id: ch.documentVersionId,
      amendment_id: ch.amendmentId,
      location: ch.location,
      content: ch.content,
    })),
    retrieval_bucket_statuses: {
      pdm: cp1.retrievalBucketStatuses.pdm,
      guide_pedagogique: cp1.retrievalBucketStatuses.guide_pedagogique,
      guide_evaluation: cp1.retrievalBucketStatuses.guide_evaluation,
      instructor_enrichment: cp1.retrievalBucketStatuses.instructor_enrichment,
    },
    plan_inputs: {
      target_learner_level: planInputs.targetLearnerLevel ?? null,
      local_constraints: planInputs.localConstraints ?? null,
      planning_notes: planInputs.planningNotes ?? null,
      include_enrichment: cp1.includeEnrichment,
    },
    mock_scenario: mockScenario,
  };

  if (mode === "repair") {
    return {
      ...base,
      mode: "repair",
      repair_context: repairContext ?? { raw_output: "", validation_error: "Schema validation error" },
    };
  }
  return {
    ...base,
    mode: "generate",
    repair_context: null,
  };
}

async function commitFencedCheckpoint(
  db: Db,
  input: {
    jobId: string;
    leaseToken: string;
    runId: string;
    retryEpoch: number;
    attemptNumber: number;
    checkpointKey: string;
    checkpointOrder: number;
    frameSchemaVersion: string;
    stateJson: Record<string, unknown>;
  },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select({
        status: backgroundJobs.status,
        leaseToken: backgroundJobs.leaseToken,
        isLeaseFresh: sql<boolean>`${backgroundJobs.leaseExpiresAt} IS NOT NULL AND ${backgroundJobs.leaseExpiresAt} > pg_catalog.clock_timestamp()`,
      })
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, input.jobId))
      .for("update");

    if (!job || job.status !== "running" || job.leaseToken !== input.leaseToken || !job.isLeaseFresh) {
      throw new PlanLeaseLostError();
    }

    const inserted = await tx
      .insert(aiRunCheckpoints)
      .values({
        runId: input.runId,
        retryEpoch: input.retryEpoch,
        attemptNumber: input.attemptNumber,
        checkpointKey: input.checkpointKey,
        checkpointOrder: input.checkpointOrder,
        frameSchemaVersion: input.frameSchemaVersion,
        stateJson: input.stateJson,
      })
      .onConflictDoNothing()
      .returning({ id: aiRunCheckpoints.id });

    return inserted.length > 0;
  });
}

async function commitFencedRunEvent(
  db: Db,
  input: {
    jobId: string;
    leaseToken: string;
    runId: string;
    retryEpoch: number;
    attemptNumber: number;
    seq: number;
    eventDedupeKey: string;
    event: string;
    payload: Record<string, unknown>;
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    const [job] = await tx
      .select({
        status: backgroundJobs.status,
        leaseToken: backgroundJobs.leaseToken,
      })
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, input.jobId))
      .for("update");

    if (!job || job.status !== "running" || job.leaseToken !== input.leaseToken) {
      throw new PlanLeaseLostError();
    }

    await tx
      .insert(aiRunEvents)
      .values({
        runId: input.runId,
        retryEpoch: input.retryEpoch,
        attemptNumber: input.attemptNumber,
        seq: input.seq,
        eventDedupeKey: input.eventDedupeKey,
        event: input.event,
        payload: input.payload,
      })
      .onConflictDoNothing();
  });
}

async function requeuePlanRunForRetry(
  db: Db,
  input: {
    claimed: ClaimedPlanJob;
    retryEpoch: number;
    leaseToken: string;
    errorCode: string;
    errorMessage: string;
    retryAfterSeconds: number | null;
    metadata?: PlanEngineMetadata | null;
    warnings?: readonly AiRunWarning[];
    parentVersionId: string | null;
    buildBullMqJobId: PlanWorkerSharedHelpers["buildBullMqJobId"];
  },
): Promise<ProcessJobOutcome> {
  const safeMessage = scrubSecretsInString(input.errorMessage).slice(0, 500);

  const recovery = await db.transaction(async (tx) => {
    const [job] = await tx
      .select({
        id: backgroundJobs.id,
        runId: backgroundJobs.runId,
        retryEpoch: backgroundJobs.retryEpoch,
        jobType: backgroundJobs.jobType,
        payloadJson: backgroundJobs.payloadJson,
        status: backgroundJobs.status,
        attempts: backgroundJobs.attempts,
        maxAttempts: backgroundJobs.maxAttempts,
        dispatchSeq: backgroundJobs.dispatchSeq,
        leaseToken: backgroundJobs.leaseToken,
        isLeaseFresh: sql<boolean>`${backgroundJobs.leaseExpiresAt} IS NOT NULL AND ${backgroundJobs.leaseExpiresAt} > pg_catalog.clock_timestamp()`,
      })
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, input.claimed.jobId))
      .for("update");

    if (!job || job.status !== "running" || job.leaseToken !== input.leaseToken || !job.isLeaseFresh) {
      return "lease_lost" as const;
    }

    const [run] = await tx
      .select()
      .from(aiRuns)
      .where(eq(aiRuns.id, input.claimed.run.id))
      .for("update");

    if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
      return "lease_lost" as const;
    }

    if (job.attempts < job.maxAttempts) {
      const nextDispatchSeq = job.dispatchSeq + 1;
      const delaySeconds = computePlanRetryDelaySeconds(input.retryAfterSeconds, job.attempts);

      await tx
        .update(backgroundJobs)
        .set({
          status: "queued",
          dispatchSeq: nextDispatchSeq,
          leaseToken: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: input.errorCode,
          updatedAt: sql`now()`,
        })
        .where(eq(backgroundJobs.id, job.id));

      await tx
        .update(aiRuns)
        .set({
          status: "queued",
          updatedAt: sql`now()`,
        })
        .where(eq(aiRuns.id, run.id));

      await tx
        .insert(jobOutbox)
        .values({
          backgroundJobId: job.id,
          runId: run.id,
          retryEpoch: input.retryEpoch,
          dispatchSeq: nextDispatchSeq,
          queueName: "ai-runs",
          jobName: job.jobType,
          bullmqJobId: input.buildBullMqJobId(run.id, input.retryEpoch, nextDispatchSeq),
          payloadJson: job.payloadJson,
          status: "pending",
          nextAttemptAt: sql`now() + make_interval(secs => ${delaySeconds})`,
        })
        .onConflictDoNothing();

      await tx
        .insert(aiRunEvents)
        .values({
          runId: run.id,
          retryEpoch: input.retryEpoch,
          attemptNumber: job.attempts,
          seq: 950,
          eventDedupeKey: `e${input.retryEpoch}:a${job.attempts}:attempt_failed_retrying`,
          event: "attempt_failed_retrying",
          payload: {
            errorCode: input.errorCode,
            attempts: job.attempts,
            maxAttempts: job.maxAttempts,
            delaySeconds,
          },
        })
        .onConflictDoNothing();

      return "requeued" as const;
    }

    // Attempts exhausted -> terminal failure
    await tx
      .update(backgroundJobs)
      .set({
        status: "failed",
        leaseToken: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: input.errorCode,
        updatedAt: sql`now()`,
      })
      .where(eq(backgroundJobs.id, job.id));

    await tx
      .update(aiRuns)
      .set({
        status: "failed",
        ...(input.metadata
          ? {
              provider: input.metadata.provider,
              model: input.metadata.model,
              runtimeVersion: input.metadata.runtime_version ?? null,
              isMock: input.metadata.is_mock,
              promptVersion: input.metadata.prompt_version,
              schemaVersion: input.metadata.schema_version,
            }
          : {}),
        ...(input.warnings !== undefined ? { warningsJson: [...input.warnings] } : {}),
        errorCode: input.errorCode,
        errorMessage: safeMessage,
        completedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(aiRuns.id, run.id));

    await tx
      .insert(aiRunEvents)
      .values({
        runId: run.id,
        retryEpoch: input.retryEpoch,
        attemptNumber: job.attempts,
        seq: 960,
        eventDedupeKey: `e${input.retryEpoch}:a${job.attempts}:run_failed`,
        event: "run_failed",
        payload: {
          errorCode: input.errorCode,
          attempts: job.attempts,
          maxAttempts: job.maxAttempts,
        },
      })
      .onConflictDoNothing();

    await logAuditEvent(tx, {
      actorId: run.requestedBy,
      action: "ai_run_lifecycle",
      targetType: "ai_run",
      targetId: run.id,
      metadata: {
        lifecycle: "failed",
        workflow: run.workflow,
        subjectId: run.subjectId,
        sessionTemplateId: run.sessionTemplateId,
        curriculumVersionId: run.curriculumVersionId,
        parentVersionId: input.parentVersionId,
        retryEpoch: input.retryEpoch,
        attemptNumber: job.attempts,
        errorCode: input.errorCode,
        rejectedCitationsCount: 0,
      },
    });

    return "failed" as const;
  });

  if (recovery === "lease_lost") return { outcome: "lease_lost" };
  if (recovery === "requeued") return { outcome: "requeued_for_retry", status: "queued" };
  return { outcome: "failed", status: "failed" };
}

/**
 * Fenced terminal failure transaction (also serves as Stage 5 C2 Conflict 1 TX 2).
 * Locks ONLY `background_jobs (FOR UPDATE)` -> `ai_runs (FOR UPDATE)` and re-verifies
 * `status = 'running'`, `lease_token`, and `lease_expires_at > pg_catalog.clock_timestamp()`.
 * Performs ZERO intervening awaited operations before `db.transaction(...)`.
 */
async function finalizePlanRunTerminalFailure(
  db: Db,
  input: {
    claimed: ClaimedPlanJob;
    retryEpoch: number;
    leaseToken: string;
    errorCode: string;
    errorMessage: string;
    metadata?: PlanEngineMetadata | null;
    warnings?: readonly AiRunWarning[];
    rejectedCitations?: readonly RejectedAiCitation[];
    parentVersionId: string | null;
    extraRunFailedPayload?: Record<string, unknown>;
  },
): Promise<ProcessJobOutcome> {
  const safeMessage = scrubSecretsInString(input.errorMessage).slice(0, 500);
  const rejectedList = input.rejectedCitations ? [...input.rejectedCitations] : [];

  const result = await db.transaction(async (tx) => {
    const [job] = await tx
      .select({
        id: backgroundJobs.id,
        runId: backgroundJobs.runId,
        retryEpoch: backgroundJobs.retryEpoch,
        status: backgroundJobs.status,
        attempts: backgroundJobs.attempts,
        maxAttempts: backgroundJobs.maxAttempts,
        leaseToken: backgroundJobs.leaseToken,
        isLeaseFresh: sql<boolean>`${backgroundJobs.leaseExpiresAt} IS NOT NULL AND ${backgroundJobs.leaseExpiresAt} > pg_catalog.clock_timestamp()`,
      })
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, input.claimed.jobId))
      .for("update");

    if (
      !job ||
      job.status !== "running" ||
      job.leaseToken !== input.leaseToken ||
      !job.isLeaseFresh ||
      job.runId !== input.claimed.run.id ||
      job.retryEpoch !== input.retryEpoch
    ) {
      return "lease_lost" as const;
    }

    const [run] = await tx
      .select()
      .from(aiRuns)
      .where(eq(aiRuns.id, input.claimed.run.id))
      .for("update");

    if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
      return "lease_lost" as const;
    }

    for (const [idx, rej] of rejectedList.entries()) {
      await tx
        .insert(aiRunEvents)
        .values({
          runId: run.id,
          retryEpoch: input.retryEpoch,
          attemptNumber: job.attempts,
          seq: 500 + idx,
          eventDedupeKey: `e${input.retryEpoch}:a${job.attempts}:citation_rejected:${idx}`,
          event: "citation_rejected",
          payload: {
            documentVersionId: rej.documentVersionId,
            chunkId: rej.chunkId ?? null,
            pageNumber: rej.pageNumber ?? null,
            section: rej.section ?? null,
            reason: rej.reason,
            detail: rej.detail,
          },
        })
        .onConflictDoNothing();
    }

    await tx
      .update(backgroundJobs)
      .set({
        status: "failed",
        leaseToken: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastError: input.errorCode,
        updatedAt: sql`now()`,
      })
      .where(eq(backgroundJobs.id, job.id));

    await tx
      .update(aiRuns)
      .set({
        status: "failed",
        ...(input.metadata
          ? {
              provider: input.metadata.provider,
              model: input.metadata.model,
              runtimeVersion: input.metadata.runtime_version ?? null,
              isMock: input.metadata.is_mock,
              promptVersion: input.metadata.prompt_version,
              schemaVersion: input.metadata.schema_version,
            }
          : {}),
        ...(input.warnings !== undefined ? { warningsJson: [...input.warnings] } : {}),
        ...(input.rejectedCitations !== undefined ? { rejectedCitationsJson: rejectedList } : {}),
        errorCode: input.errorCode,
        errorMessage: safeMessage,
        completedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(aiRuns.id, run.id));

    await tx
      .insert(aiRunEvents)
      .values({
        runId: run.id,
        retryEpoch: input.retryEpoch,
        attemptNumber: job.attempts,
        seq: 960,
        eventDedupeKey: `e${input.retryEpoch}:a${job.attempts}:run_failed`,
        event: "run_failed",
        payload: {
          errorCode: input.errorCode,
          attempts: job.attempts,
          maxAttempts: job.maxAttempts,
          ...(rejectedList.length > 0 ? { rejectedCitationsCount: rejectedList.length } : {}),
          ...(input.extraRunFailedPayload ?? {}),
        },
      })
      .onConflictDoNothing();

    await logAuditEvent(tx, {
      actorId: run.requestedBy,
      action: "ai_run_lifecycle",
      targetType: "ai_run",
      targetId: run.id,
      metadata: {
        lifecycle: "failed",
        workflow: run.workflow,
        subjectId: run.subjectId,
        sessionTemplateId: run.sessionTemplateId,
        curriculumVersionId: run.curriculumVersionId,
        parentVersionId: input.parentVersionId,
        retryEpoch: input.retryEpoch,
        attemptNumber: job.attempts,
        errorCode: input.errorCode,
        rejectedCitationsCount: rejectedList.length,
      },
    });

    return "failed" as const;
  });

  if (result === "lease_lost") {
    return { outcome: "lease_lost" };
  }
  return { outcome: "failed", status: "failed" };
}

type EnginePassOutcome =
  | {
      kind: "succeeded";
      rawPlanOutput: unknown;
      metadata: PlanEngineMetadata;
      warnings: AiRunWarning[];
      resultStatus: "success" | "needs_review";
    }
  | {
      kind: "failed_frame";
      resultFrame: PlanResultFrameV11;
      cp3Committed: boolean;
    }
  | {
      kind: "secret_detected";
      findings: readonly SecretScanFinding[];
      metadata: PlanEngineMetadata | null;
      warnings: AiRunWarning[];
    }
  | {
      kind: "deferred_or_lease_lost";
      outcome: ProcessJobOutcome;
    };

/**
 * Invokes `aiEngineClient.executePlanWorkflow` immediately (zero intervening awaited calls before
 * calling `executePlanWorkflow`, preserving H1-T3d!), persists streamed events and checkpoints
 * under fenced lease verification, and handles post-CP #3 Kill Switch deferral (H1-T3g).
 */
async function runEnginePlanPass(
  deps: PlanCapableAiWorkerDeps,
  params: {
    claimed: ClaimedPlanJob;
    retryEpoch: number;
    leaseToken: string;
    engineInput: EnginePlanWorkflowInput;
    abortController: AbortController;
    isLeaseLost: () => boolean;
    hooks?: ProcessJobHooks;
    shared: PlanWorkerSharedHelpers;
    mode: "generate" | "repair";
    onCp3Committed?: () => void;
  },
): Promise<EnginePassOutcome> {
  // CRITICAL (H1-T3d): First statement invokes executePlanWorkflow immediately with zero prior awaits!
  const stream = deps.aiEngineClient.executePlanWorkflow(params.engineInput, {
    signal: params.abortController.signal,
    timeoutMs: deps.env.AI_RUN_TIMEOUT_MS,
  });

  let finalResultFrame: PlanResultFrameV11 | null = null;
  let cp3Committed = false;
  let capturedEventMeta: {
    provider?: string;
    model?: string;
    is_mock?: boolean;
  } = {};

  for await (const frame of stream) {
    if (params.isLeaseLost() || params.abortController.signal.aborted) {
      throw new PlanLeaseLostError();
    }

    if (frame.frame_type === "event") {
      await commitFencedRunEvent(deps.db, {
        jobId: params.claimed.jobId,
        leaseToken: params.leaseToken,
        runId: params.claimed.run.id,
        retryEpoch: params.retryEpoch,
        attemptNumber: params.claimed.attemptNumber,
        seq: frame.seq,
        eventDedupeKey: frame.dedupe_key,
        event: frame.payload.event,
        payload: frame.payload.details,
      });

      if (
        frame.payload.event === "model_output_validated" ||
        frame.payload.event === "bounded_repair_succeeded"
      ) {
        capturedEventMeta = {
          provider:
            typeof frame.payload.details.provider === "string"
              ? frame.payload.details.provider
              : undefined,
          model:
            typeof frame.payload.details.model === "string"
              ? frame.payload.details.model
              : undefined,
          is_mock:
            typeof frame.payload.details.is_mock === "boolean"
              ? frame.payload.details.is_mock
              : undefined,
        };
      }
    } else if (frame.frame_type === "checkpoint") {
      if (frame.payload.checkpoint_key === "model_output_validated") {
        // ADR-09 D3 §3.6: Scan validated model output for high-confidence secrets STRICTLY BEFORE
        // committing immutable CP #3 (`ai_run_checkpoints`) so secrets never persist in any table.
        const cp3SecretScan = scanForHighConfidenceSecrets(frame.payload.state, "planOutput");
        if (cp3SecretScan.detected) {
          params.abortController.abort(new Error("SECRET_DETECTED_IN_OUTPUT"));
          return {
            kind: "secret_detected",
            findings: cp3SecretScan.findings,
            metadata:
              capturedEventMeta.provider !== undefined || capturedEventMeta.model !== undefined
                ? {
                    workflow: "pedagogical_plan_generation",
                    provider: capturedEventMeta.provider ?? "unknown",
                    model: capturedEventMeta.model ?? "unknown",
                    runtime_version: null,
                    is_mock: capturedEventMeta.is_mock === true,
                    prompt_version: "pedagogical_plan_generation.v1",
                    schema_version: "1.0",
                  }
                : null,
            warnings: [],
          };
        }

        // Preserve Migration 0013 frozen path: state_json -> 'planOutput' -> 'source_references'
        const cp3State: Record<string, unknown> = {
          ...frame.payload.state,
          was_repaired: params.mode === "repair",
          ...(capturedEventMeta.provider !== undefined
            ? { provider: capturedEventMeta.provider }
            : {}),
          ...(capturedEventMeta.model !== undefined ? { model: capturedEventMeta.model } : {}),
          ...(capturedEventMeta.is_mock !== undefined ? { is_mock: capturedEventMeta.is_mock } : {}),
        };

        await commitFencedCheckpoint(deps.db, {
          jobId: params.claimed.jobId,
          leaseToken: params.leaseToken,
          runId: params.claimed.run.id,
          retryEpoch: params.retryEpoch,
          attemptNumber: params.claimed.attemptNumber,
          checkpointKey: "model_output_validated",
          checkpointOrder: 3,
          frameSchemaVersion: frame.frame_schema_version,
          stateJson: cp3State,
        });
        cp3Committed = true;
        params.onCp3Committed?.();

        if (params.hooks?.afterCheckpointCommitted) {
          await params.hooks.afterCheckpointCommitted("model_output_validated");
        }

        // H1-T3g: Post-Checkpoint #3 Kill Switch deferral preserves CP #3 & skips Stage 3/4/5 while OFF.
        if (!(await params.shared.isAiEffectivelyEnabled(deps))) {
          params.abortController.abort(new Error("AI_DISABLED_AFTER_CP3"));
          const released = await params.shared.releaseLeaseForAiDisabled(deps.db, {
            jobId: params.claimed.jobId,
            runId: params.claimed.run.id,
            retryEpoch: params.retryEpoch,
            attemptNumber: params.claimed.attemptNumber,
            leaseToken: params.leaseToken,
          });
          return {
            kind: "deferred_or_lease_lost",
            outcome: released
              ? { outcome: "deferred_ai_disabled", status: "queued" }
              : { outcome: "lease_lost" },
          };
        }
      } else {
        await commitFencedCheckpoint(deps.db, {
          jobId: params.claimed.jobId,
          leaseToken: params.leaseToken,
          runId: params.claimed.run.id,
          retryEpoch: params.retryEpoch,
          attemptNumber: params.claimed.attemptNumber,
          checkpointKey: frame.payload.checkpoint_key,
          checkpointOrder: frame.payload.checkpoint_order,
          frameSchemaVersion: frame.frame_schema_version,
          stateJson: frame.payload.state,
        });

        if (params.hooks?.afterCheckpointCommitted) {
          await params.hooks.afterCheckpointCommitted(frame.payload.checkpoint_key);
        }
      }
    } else if (frame.frame_type === "result") {
      finalResultFrame = frame;
    }
  }

  if (!finalResultFrame) {
    throw new AiEngineRequestError(
      "AI_ENGINE_INCOMPLETE_STREAM",
      "Le moteur IA a terminé le flux sans résultat final.",
      502,
      true,
    );
  }

  if (finalResultFrame.payload.status === "failed") {
    return { kind: "failed_frame", resultFrame: finalResultFrame, cp3Committed };
  }

  const meta: PlanEngineMetadata = {
    workflow: finalResultFrame.payload.metadata.workflow,
    provider: finalResultFrame.payload.metadata.provider,
    model: finalResultFrame.payload.metadata.model,
    runtime_version: finalResultFrame.payload.metadata.runtime_version ?? null,
    is_mock: finalResultFrame.payload.metadata.is_mock,
    prompt_version: finalResultFrame.payload.metadata.prompt_version,
    schema_version: finalResultFrame.payload.metadata.schema_version,
  };
  const warnings = mapEngineWarnings(finalResultFrame.payload.warnings);

  // If the engine stream omitted a separate CP #3 checkpoint frame, scan BEFORE committing CP #3.
  if (!cp3Committed) {
    const resultSecretScan = scanForHighConfidenceSecrets(
      finalResultFrame.payload.data,
      "planOutput",
    );
    if (resultSecretScan.detected) {
      return {
        kind: "secret_detected",
        findings: resultSecretScan.findings,
        metadata: meta,
        warnings,
      };
    }

    await commitFencedCheckpoint(deps.db, {
      jobId: params.claimed.jobId,
      leaseToken: params.leaseToken,
      runId: params.claimed.run.id,
      retryEpoch: params.retryEpoch,
      attemptNumber: params.claimed.attemptNumber,
      checkpointKey: "model_output_validated",
      checkpointOrder: 3,
      frameSchemaVersion: finalResultFrame.frame_schema_version,
      stateJson: {
        planOutput: finalResultFrame.payload.data,
        served_model: meta.model,
        warnings: finalResultFrame.payload.warnings,
        metadata: meta,
        was_repaired: params.mode === "repair",
      },
    });
    cp3Committed = true;
    params.onCp3Committed?.();

    if (params.hooks?.afterCheckpointCommitted) {
      await params.hooks.afterCheckpointCommitted("model_output_validated");
    }

    // H1-T3g: Check Kill Switch after CP #3 commits before entering Stage 3/4/5.
    if (!(await params.shared.isAiEffectivelyEnabled(deps))) {
      const released = await params.shared.releaseLeaseForAiDisabled(deps.db, {
        jobId: params.claimed.jobId,
        runId: params.claimed.run.id,
        retryEpoch: params.retryEpoch,
        attemptNumber: params.claimed.attemptNumber,
        leaseToken: params.leaseToken,
      });
      return {
        kind: "deferred_or_lease_lost",
        outcome: released
          ? { outcome: "deferred_ai_disabled", status: "queued" }
          : { outcome: "lease_lost" },
      };
    }
  }

  return {
    kind: "succeeded",
    rawPlanOutput: finalResultFrame.payload.data,
    metadata: meta,
    warnings,
    resultStatus: finalResultFrame.payload.status,
  };
}

type LiveResumeAuthResult =
  | { ok: true }
  | {
      ok: false;
      errorCode: "CURRICULUM_NOT_APPROVED" | "STALE_AUTHORIZATION_CONTEXT";
      errorMessage: string;
    };

/**
 * Unconditional live authorization & enrichment recheck on BOTH CP #1 and CP #3 resume (ADR-05 §7).
 * Uses `SELECT`-only queries permitted under `ipa_worker`; Stage 5 subsequently re-verifies under `FOR SHARE`.
 */
async function verifyLiveResumeAuthorization(
  db: Db,
  input: {
    actorId: string;
    subjectId: string;
    curriculumVersionId: string;
    cp1: PlanStage1ContextSnapshot;
  },
): Promise<LiveResumeAuthResult> {
  const [subjRow] = await db
    .select({ createdBy: subjects.createdBy })
    .from(subjects)
    .where(eq(subjects.id, input.subjectId))
    .limit(1);
  if (!subjRow || subjRow.createdBy !== input.actorId) {
    return {
      ok: false,
      errorCode: "STALE_AUTHORIZATION_CONTEXT",
      errorMessage: "La propriété de la matière ne correspond plus au demandeur de l'exécution.",
    };
  }

  const [cvRow] = await db
    .select({ status: curriculumVersions.status })
    .from(curriculumVersions)
    .where(
      and(
        eq(curriculumVersions.id, input.curriculumVersionId),
        eq(curriculumVersions.subjectId, input.subjectId),
      ),
    )
    .limit(1);
  if (!cvRow || cvRow.status !== "approved") {
    return {
      ok: false,
      errorCode: "CURRICULUM_NOT_APPROVED",
      errorMessage: "La version de curriculum épinglée n'est plus approuvée ; reprise annulée.",
    };
  }

  const allAmendmentIds = Array.from(
    new Set([
      ...input.cp1.enrichmentAuthorization.scopedAmendmentIds,
      ...input.cp1.retrievedChunks
        .map((c) => c.amendmentId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ]),
  ).sort();

  const compatIds = Array.from(
    new Set(input.cp1.enrichmentAuthorization.compatibilityBindings.map((b) => b.compatibilityId)),
  ).sort();

  if (allAmendmentIds.length === 0 && compatIds.length === 0) {
    return { ok: true };
  }

  const amendmentById = new Map<
    string,
    {
      id: string;
      subjectId: string;
      pinnedCurriculumVersionId: string;
      lifecycleStatus: string;
      supersededById: string | null;
    }
  >();

  if (allAmendmentIds.length > 0) {
    const amendmentRows = await db
      .select({
        id: instructorAmendments.id,
        subjectId: instructorAmendments.subjectId,
        pinnedCurriculumVersionId: instructorAmendments.pinnedCurriculumVersionId,
        lifecycleStatus: instructorAmendments.lifecycleStatus,
        supersededById: instructorAmendments.supersededById,
      })
      .from(instructorAmendments)
      .where(inArray(instructorAmendments.id, allAmendmentIds));

    for (const row of amendmentRows) {
      amendmentById.set(row.id, row);
    }

    for (const amendmentId of allAmendmentIds) {
      const row = amendmentById.get(amendmentId);
      if (
        !row ||
        row.subjectId !== input.subjectId ||
        row.lifecycleStatus !== "approved" ||
        row.supersededById !== null
      ) {
        return {
          ok: false,
          errorCode: "STALE_AUTHORIZATION_CONTEXT",
          errorMessage:
            "Un enrichissement Formateur autorisé à l'étape 1 n'est plus approuvé ou a été remplacé ; reprise annulée.",
        };
      }
    }
  }

  const activeCompatByAmendmentId = new Set<string>();
  if (compatIds.length > 0) {
    const compatRows = await db
      .select({
        id: amendmentVersionCompatibilities.id,
        subjectId: amendmentVersionCompatibilities.subjectId,
        amendmentId: amendmentVersionCompatibilities.amendmentId,
        curriculumVersionId: amendmentVersionCompatibilities.curriculumVersionId,
        revokedAt: amendmentVersionCompatibilities.revokedAt,
      })
      .from(amendmentVersionCompatibilities)
      .where(inArray(amendmentVersionCompatibilities.id, compatIds));

    const compatById = new Map(compatRows.map((row) => [row.id, row] as const));
    for (const compatId of compatIds) {
      const row = compatById.get(compatId);
      if (
        !row ||
        row.subjectId !== input.subjectId ||
        row.curriculumVersionId !== input.curriculumVersionId ||
        row.revokedAt !== null
      ) {
        return {
          ok: false,
          errorCode: "STALE_AUTHORIZATION_CONTEXT",
          errorMessage:
            "Une confirmation de compatibilité d'enrichissement a été révoquée ou invalidée ; reprise annulée.",
        };
      }
      activeCompatByAmendmentId.add(row.amendmentId);
    }
  }

  for (const amendmentId of allAmendmentIds) {
    const row = amendmentById.get(amendmentId);
    if (
      row &&
      row.pinnedCurriculumVersionId !== input.curriculumVersionId &&
      !activeCompatByAmendmentId.has(amendmentId)
    ) {
      return {
        ok: false,
        errorCode: "STALE_AUTHORIZATION_CONTEXT",
        errorMessage:
          "Un enrichissement non épinglé ne dispose plus d'une compatibilité active pour cette version ; reprise annulée.",
      };
    }
  }

  return { ok: true };
}

function mapStage5CategoryBSqlState(sqlState: string): {
  errorCode: "PLAN_INTEGRITY_FAILED" | "CURRICULUM_NOT_APPROVED" | "STALE_AUTHORIZATION_CONTEXT";
  message: string;
} | null {
  switch (sqlState) {
    case "IP501":
    case "IP503":
    case "IP504":
    case "IP507":
      return {
        errorCode: "PLAN_INTEGRITY_FAILED",
        message:
          "Vérification d'intégrité ou de provenance échouée lors de la persistance finale du plan pédagogique.",
      };
    case "IP505":
      return {
        errorCode: "CURRICULUM_NOT_APPROVED",
        message:
          "La version de curriculum épinglée n'est plus approuvée ; la persistance du plan a été annulée.",
      };
    case "IP506":
      return {
        errorCode: "STALE_AUTHORIZATION_CONTEXT",
        message:
          "Le contexte d'autorisation (propriété ou enrichissements approuvés/compatibles) a changé depuis l'étape 1 ; le plan n'a pas été persisté.",
      };
    default:
      return null;
  }
}

/**
 * Ticket 08 — Dedicated 5-Stage `pedagogical_plan_generation` Worker Pipeline
 * (Decisions D2, H1-A, H1-T3 Option A, H2-A, Repair-Mode `AI_DISABLED`, R1, Stage 5 Two-TX Fencing).
 *
 * Runs strictly under the least-privilege `ipa_worker` PostgreSQL role.
 */
export async function executePedagogicalPlanJob(
  deps: PlanCapableAiWorkerDeps,
  input: ExecutePedagogicalPlanJobInput,
): Promise<ProcessJobOutcome> {
  const { claimed, retryEpoch, leaseToken, hooks, shared } = input;
  const runId = claimed.run.id;
  const subjectId = claimed.run.subjectId;
  const curriculumVersionId = claimed.run.curriculumVersionId;
  const sessionTemplateId = claimed.run.sessionTemplateId;

  const parsedInputRefs = parsePlanInputRefs(claimed.run.inputRefsJson);
  const parentVersionId = parsedInputRefs?.parentVersionId ?? null;

  // Start fenced lease heartbeat renewal for the full duration of the 5-stage pipeline.
  const abortController = new AbortController();
  let leaseLost = false;
  const renewIntervalMs = Math.max(250, Math.floor(deps.env.AI_WORKER_LEASE_MS / 3));
  const heartbeat = setInterval(() => {
    void shared
      .renewLease(deps.db, claimed.jobId, leaseToken, deps.env.AI_WORKER_LEASE_MS)
      .then((ok) => {
        if (!ok) {
          leaseLost = true;
          abortController.abort(new PlanLeaseLostError());
        }
      })
      .catch(() => {
        // Next fenced DB write verifies lease ownership.
      });
  }, renewIntervalMs);

  let inUnfinishedRepairInterval = false;

  try {
    // -------------------------------------------------------------------------
    // 0. Checkpoint Resume Loader for (run_id, retry_epoch)
    //    CRITICAL: Executed BEFORE post-claim Kill Switch deferral so a
    //    redelivered job holding `schema_repair_claimed` without CP #3 is NEVER
    //    treated as an ordinary Kill Switch deferral (ADR-05 §4.3 / H1-T3j / H1-T4).
    // -------------------------------------------------------------------------
    const existingCheckpoints = await deps.db
      .select()
      .from(aiRunCheckpoints)
      .where(
        and(
          eq(aiRunCheckpoints.runId, runId),
          eq(aiRunCheckpoints.retryEpoch, retryEpoch),
        ),
      )
      .orderBy(asc(aiRunCheckpoints.checkpointOrder));

    const cp1Row =
      existingCheckpoints.find((c) => c.checkpointKey === "context_snapshot_assembled") ?? null;
    const cp2Row =
      existingCheckpoints.find((c) => c.checkpointKey === "schema_repair_claimed") ?? null;
    const cp3Row =
      existingCheckpoints.find((c) => c.checkpointKey === "model_output_validated") ?? null;

    // ADR-05 §4.3: Committed schema_repair_claimed WITHOUT model_output_validated -> terminal failed immediately.
    if (cp2Row !== null && cp3Row === null) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "SCHEMA_VALIDATION_FAILED",
        errorMessage:
          "La tentative unique de réparation de schéma pour cette époque a déjà été consommée sans sortie validée.",
        parentVersionId,
        extraRunFailedPayload: {
          reason: "schema_repair_claimed_without_model_output_validated",
        },
      });
    }

    // Now outside the forbidden (CP#2 without CP#3) interval: enforce post-claim Kill Switch deferral.
    if (!(await shared.isAiEffectivelyEnabled(deps))) {
      const released = await shared.releaseLeaseForAiDisabled(deps.db, {
        jobId: claimed.jobId,
        runId,
        retryEpoch,
        attemptNumber: claimed.attemptNumber,
        leaseToken,
      });
      return released
        ? { outcome: "deferred_ai_disabled", status: "queued" }
        : { outcome: "lease_lost" };
    }

    // Validate required domain bindings & input_refs_json
    if (!curriculumVersionId || !sessionTemplateId || !parsedInputRefs) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "PLAN_INTEGRITY_FAILED",
        errorMessage:
          "Les références de domaine ou paramètres d'entrée de l'exécution de plan sont invalides.",
        parentVersionId,
      });
    }

    // Defense-in-depth high-confidence secret scan on Formateur free-text inputs (ADR-09 D3 §3.6)
    const inputSecretScan = scanForHighConfidenceSecrets(parsedInputRefs.planInputs, "planInputs");
    if (inputSecretScan.detected) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "PLAN_INTEGRITY_FAILED",
        errorMessage:
          "Les paramètres de planification contiennent un motif de secret ou d'identifiant sensible et ont été rejetés.",
        parentVersionId,
        extraRunFailedPayload: {
          secretCategories: Array.from(
            new Set(inputSecretScan.findings.map((f) => f.category)),
          ).sort(),
          secretFieldPaths: inputSecretScan.findings.map((f) => f.fieldPath),
        },
      });
    }

    // -------------------------------------------------------------------------
    // 1. Stage 1 — Authorized Context Assembly & CP #1 (or Resume from CP #1)
    // -------------------------------------------------------------------------
    let cp1: PlanStage1ContextSnapshot;

    if (cp1Row !== null) {
      const parsedCp1 = parseCheckpoint1Snapshot(cp1Row.stateJson);
      if (!parsedCp1) {
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: "PLAN_INTEGRITY_FAILED",
          errorMessage:
            "Le point de contrôle #1 (context_snapshot_assembled) est corrompu ou incomplet.",
          parentVersionId,
        });
      }
      cp1 = parsedCp1;

      // ADR-05 §7: Unconditionally re-verify live subject ownership, approved curriculum, and live
      // enrichment/compatibility authorization on BOTH CP #1 and CP #3 resume (before Stage 2 or 3/4).
      const liveAuth = await verifyLiveResumeAuthorization(deps.db, {
        actorId: claimed.run.requestedBy,
        subjectId,
        curriculumVersionId,
        cp1,
      });
      if (!liveAuth.ok) {
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: liveAuth.errorCode,
          errorMessage: liveAuth.errorMessage,
          warnings: cp1.warnings,
          parentVersionId,
        });
      }
    } else {
      if (cp3Row !== null) {
        // CP #3 without CP #1 violates provenance integrity
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: "PLAN_INTEGRITY_FAILED",
          errorMessage:
            "Point de contrôle #1 manquant alors que le point de contrôle #3 est présent.",
          parentVersionId,
        });
      }

      cp1 = await assemblePlanStage1Context(
        { db: deps.db, aiEngineClient: deps.aiEngineClient },
        {
          actorId: claimed.run.requestedBy,
          subjectId,
          curriculumVersionId,
          sessionTemplateId,
          includeEnrichment: parsedInputRefs.planInputs.includeEnrichment,
          signal: abortController.signal,
          embedTimeoutMs: deps.env.AI_RUN_TIMEOUT_MS,
        },
      );

      if (leaseLost || abortController.signal.aborted) {
        throw new PlanLeaseLostError();
      }

      await commitFencedCheckpoint(deps.db, {
        jobId: claimed.jobId,
        leaseToken,
        runId,
        retryEpoch,
        attemptNumber: claimed.attemptNumber,
        checkpointKey: "context_snapshot_assembled",
        checkpointOrder: 1,
        frameSchemaVersion: "1.1",
        stateJson: toJsonObject(cp1),
      });

      if (hooks?.afterCheckpointCommitted) {
        await hooks.afterCheckpointCommitted("context_snapshot_assembled");
      }

      // Between-stage Kill Switch check right after CP #1 commits
      if (!(await shared.isAiEffectivelyEnabled(deps))) {
        const released = await shared.releaseLeaseForAiDisabled(deps.db, {
          jobId: claimed.jobId,
          runId,
          retryEpoch,
          attemptNumber: claimed.attemptNumber,
          leaseToken,
        });
        return released
          ? { outcome: "deferred_ai_disabled", status: "queued" }
          : { outcome: "lease_lost" };
      }
    }

    // -------------------------------------------------------------------------
    // 2. Stage 2 — Structured Generation + Durable Repair (or Resume from CP #3)
    // -------------------------------------------------------------------------
    let rawPlanOutput: unknown;
    let engineMeta: PlanEngineMetadata;
    let stage2Warnings: AiRunWarning[] = [];
    let stage2ResultStatus: "success" | "needs_review" = "success";

    if (cp3Row !== null) {
      // Resume directly from CP #3 (skipping Stage 1 & Stage 2 LLM calls)
      const extracted = extractCp3Data(cp3Row.stateJson);
      if (!extracted) {
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: "PLAN_INTEGRITY_FAILED",
          errorMessage:
            "Le point de contrôle #3 (model_output_validated) est corrompu ou incomplet.",
          warnings: cp1.warnings,
          parentVersionId,
        });
      }
      rawPlanOutput = extracted.rawPlanOutput;
      engineMeta = extracted.metadata;
      stage2Warnings = extracted.warnings;
      stage2ResultStatus = extracted.resultStatus;
    } else {
      // Live Kill Switch check right before invoking Python mode = "generate"
      if (!(await shared.isAiEffectivelyEnabled(deps))) {
        const released = await shared.releaseLeaseForAiDisabled(deps.db, {
          jobId: claimed.jobId,
          runId,
          retryEpoch,
          attemptNumber: claimed.attemptNumber,
          leaseToken,
        });
        return released
          ? { outcome: "deferred_ai_disabled", status: "queued" }
          : { outcome: "lease_lost" };
      }

      const generateInput = buildEnginePlanWorkflowInput({
        claimed,
        retryEpoch,
        cp1,
        planInputs: parsedInputRefs.planInputs,
        mockScenario: parsedInputRefs.mockScenario,
        mode: "generate",
      });

      const generatePass = await runEnginePlanPass(deps, {
        claimed,
        retryEpoch,
        leaseToken,
        engineInput: generateInput,
        abortController,
        isLeaseLost: () => leaseLost,
        hooks,
        shared,
        mode: "generate",
      });

      if (generatePass.kind === "deferred_or_lease_lost") {
        return generatePass.outcome;
      }

      if (generatePass.kind === "secret_detected") {
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: "PLAN_INTEGRITY_FAILED",
          errorMessage:
            "La sortie générée contient un motif de secret ou d'identifiant sensible et a été rejetée avant persistance.",
          metadata: generatePass.metadata,
          warnings: mergeRunWarnings(cp1.warnings, generatePass.warnings),
          parentVersionId,
          extraRunFailedPayload: {
            secretCategories: Array.from(
              new Set(generatePass.findings.map((f) => f.category)),
            ).sort(),
            secretFieldPaths: generatePass.findings.map((f) => f.fieldPath),
          },
        });
      }

      if (generatePass.kind === "succeeded") {
        rawPlanOutput = generatePass.rawPlanOutput;
        engineMeta = generatePass.metadata;
        stage2Warnings = generatePass.warnings;
        stage2ResultStatus = generatePass.resultStatus;
      } else {
        // mode = "generate" returned ResultFrameV11(status = "failed")
        const failFrame = generatePass.resultFrame;
        const genErrorCode = failFrame.payload.error_code ?? "WORKFLOW_EXECUTION_FAILED";
        const genErrorMessage =
          failFrame.payload.error_message ??
          "L'exécution de la génération de plan pédagogique a échoué.";
        const genMeta: PlanEngineMetadata = {
          workflow: failFrame.payload.metadata.workflow,
          provider: failFrame.payload.metadata.provider,
          model: failFrame.payload.metadata.model,
          runtime_version: failFrame.payload.metadata.runtime_version ?? null,
          is_mock: failFrame.payload.metadata.is_mock,
          prompt_version: failFrame.payload.metadata.prompt_version,
          schema_version: failFrame.payload.metadata.schema_version,
        };
        const genWarnings = mergeRunWarnings(
          cp1.warnings,
          mapEngineWarnings(failFrame.payload.warnings),
        );

        // H1-T1b: Python AI_DISABLED in mode = "generate" before schema_repair_claimed -> ordinary deferral
        if (genErrorCode === "AI_DISABLED") {
          const released = await shared.releaseLeaseForAiDisabled(deps.db, {
            jobId: claimed.jobId,
            runId,
            retryEpoch,
            attemptNumber: claimed.attemptNumber,
            leaseToken,
          });
          return released
            ? { outcome: "deferred_ai_disabled", status: "queued" }
            : { outcome: "lease_lost" };
        }

        // H1-A + H1-T3: Bounded 1-repair-per-epoch transition
        if (genErrorCode === "SCHEMA_VALIDATION_REPAIRABLE") {
          const rawOutput =
            typeof failFrame.payload.data.raw_output === "string"
              ? failFrame.payload.data.raw_output
              : "";
          const validationError =
            typeof failFrame.payload.data.validation_error === "string"
              ? failFrame.payload.data.validation_error
              : "Erreur de validation du schéma de sortie.";

          if (hooks?.beforeRepairClaimCheck) {
            await hooks.beforeRepairClaimCheck();
          }

          // H1-A: Evaluate effective AI availability STRICTLY BEFORE committing schema_repair_claimed!
          if (!(await shared.isAiEffectivelyEnabled(deps))) {
            const released = await shared.releaseLeaseForAiDisabled(deps.db, {
              jobId: claimed.jobId,
              runId,
              retryEpoch,
              attemptNumber: claimed.attemptNumber,
              leaseToken,
            });
            return released
              ? { outcome: "deferred_ai_disabled", status: "queued" }
              : { outcome: "lease_lost" };
          }

          // Commit durable repair claim (CP #2, checkpoint_order = 2, ON CONFLICT DO NOTHING RETURNING id)
          const claimInserted = await commitFencedCheckpoint(deps.db, {
            jobId: claimed.jobId,
            leaseToken,
            runId,
            retryEpoch,
            attemptNumber: claimed.attemptNumber,
            checkpointKey: "schema_repair_claimed",
            checkpointOrder: 2,
            frameSchemaVersion: "1.1",
            stateJson: {
              raw_output: rawOutput,
              validation_error: validationError,
              claimed_by_attempt: claimed.attemptNumber,
            },
          });

          if (!claimInserted) {
            // H1-T3f: Already claimed in this epoch -> terminal failed immediately
            return await finalizePlanRunTerminalFailure(deps.db, {
              claimed,
              retryEpoch,
              leaseToken,
              errorCode: "SCHEMA_VALIDATION_FAILED",
              errorMessage:
                "La tentative unique de réparation de schéma pour cette époque a déjà été consommée.",
              metadata: genMeta,
              warnings: genWarnings,
              parentVersionId,
            });
          }

          // Irreversible post-claim boundary crossed until CP #3 commits!
          inUnfinishedRepairInterval = true;

          if (hooks?.afterCheckpointCommitted) {
            await hooks.afterCheckpointCommitted("schema_repair_claimed");
          }
          if (hooks?.afterRepairClaimCommitted) {
            await hooks.afterRepairClaimCommitted();
          }

          if (leaseLost || abortController.signal.aborted) {
            return { outcome: "lease_lost" };
          }

          // Pre-build repair input synchronously BEFORE the H1-T3 sequential final check
          // so zero helper/DB/engine/event/log calls sit between the final DB read and dispatch.
          const repairInput = buildEnginePlanWorkflowInput({
            claimed,
            retryEpoch,
            cp1,
            planInputs: parsedInputRefs.planInputs,
            mockScenario: parsedInputRefs.mockScenario,
            mode: "repair",
            repairContext: {
              raw_output: rawOutput,
              validation_error: validationError,
            },
          });

          // H1-T3 Option A: Sequential final availability check (never Promise.all)
          const finalAvailability = await checkSequentialPlanRepairAvailability({
            env: deps.env,
            db: deps.db,
            aiEngineClient: deps.aiEngineClient,
          });

          if (!finalAvailability.enabled) {
            return await finalizePlanRunTerminalFailure(deps.db, {
              claimed,
              retryEpoch,
              leaseToken,
              errorCode: "SCHEMA_VALIDATION_FAILED",
              errorMessage:
                "La réparation de schéma n'a pas pu être lancée car l'IA a été désactivée après réservation de la tentative unique.",
              metadata: genMeta,
              warnings: genWarnings,
              parentVersionId,
              extraRunFailedPayload: {
                disableReasons: finalAvailability.disableReasons,
              },
            });
          }

          // H1-T3d: ZERO intervening awaited calls between finalAvailability and executePlanWorkflow!
          const repairPass = await runEnginePlanPass(deps, {
            claimed,
            retryEpoch,
            leaseToken,
            engineInput: repairInput,
            abortController,
            isLeaseLost: () => leaseLost,
            hooks,
            shared,
            mode: "repair",
            onCp3Committed: () => {
              inUnfinishedRepairInterval = false;
            },
          });

          if (repairPass.kind === "deferred_or_lease_lost") {
            return repairPass.outcome;
          }

          if (repairPass.kind === "secret_detected") {
            return await finalizePlanRunTerminalFailure(deps.db, {
              claimed,
              retryEpoch,
              leaseToken,
              errorCode: "PLAN_INTEGRITY_FAILED",
              errorMessage:
                "La sortie réparée contient un motif de secret ou d'identifiant sensible et a été rejetée avant persistance.",
              metadata: repairPass.metadata,
              warnings: mergeRunWarnings(cp1.warnings, repairPass.warnings),
              parentVersionId,
              extraRunFailedPayload: {
                secretCategories: Array.from(
                  new Set(repairPass.findings.map((f) => f.category)),
                ).sort(),
                secretFieldPaths: repairPass.findings.map((f) => f.fieldPath),
              },
            });
          }

          if (repairPass.kind === "failed_frame") {
            const repFrame = repairPass.resultFrame;
            const repRawCode = repFrame.payload.error_code ?? "SCHEMA_VALIDATION_FAILED";
            const repMeta: PlanEngineMetadata = {
              workflow: repFrame.payload.metadata.workflow,
              provider: repFrame.payload.metadata.provider,
              model: repFrame.payload.metadata.model,
              runtime_version: repFrame.payload.metadata.runtime_version ?? null,
              is_mock: repFrame.payload.metadata.is_mock,
              prompt_version: repFrame.payload.metadata.prompt_version,
              schema_version: repFrame.payload.metadata.schema_version,
            };
            const repWarnings = mergeRunWarnings(
              cp1.warnings,
              mapEngineWarnings(repFrame.payload.warnings),
            );

            // H1-T3h: Engine-side AI_DISABLED in mode = "repair" after claim -> terminal SCHEMA_VALIDATION_FAILED + env_engine_disabled
            if (repRawCode === "AI_DISABLED") {
              return await finalizePlanRunTerminalFailure(deps.db, {
                claimed,
                retryEpoch,
                leaseToken,
                errorCode: "SCHEMA_VALIDATION_FAILED",
                errorMessage:
                  "La réparation de schéma a échoué car le moteur IA est désactivé.",
                metadata: repMeta,
                warnings: repWarnings,
                parentVersionId,
                extraRunFailedPayload: {
                  disableReasons: ["env_engine_disabled"],
                },
              });
            }

            // H1-T3i / H1-T5: Any other failure in mode = "repair" -> terminal failed preserving ADR-05 §4.2 exact error code!
            return await finalizePlanRunTerminalFailure(deps.db, {
              claimed,
              retryEpoch,
              leaseToken,
              errorCode: repRawCode,
              errorMessage:
                repFrame.payload.error_message ??
                "La tentative bornée de réparation de schéma a échoué.",
              metadata: repMeta,
              warnings: repWarnings,
              parentVersionId,
            });
          }

          // Repair succeeded and CP #3 committed
          inUnfinishedRepairInterval = false;
          rawPlanOutput = repairPass.rawPlanOutput;
          engineMeta = repairPass.metadata;
          stage2Warnings = repairPass.warnings;
          stage2ResultStatus = repairPass.resultStatus;
        } else {
          // Non-repairable failure frame in mode = "generate" (before schema_repair_claimed)
          const rawRetryAfter = extractStrictNonNegativeSafeInt(
            failFrame.payload.data.retry_after_seconds,
          );
          if (isTransientPlanErrorCode(genErrorCode)) {
            return await requeuePlanRunForRetry(deps.db, {
              claimed,
              retryEpoch,
              leaseToken,
              errorCode: genErrorCode,
              errorMessage: genErrorMessage,
              retryAfterSeconds: rawRetryAfter,
              metadata: genMeta,
              warnings: genWarnings,
              parentVersionId,
              buildBullMqJobId: shared.buildBullMqJobId,
            });
          }

          return await finalizePlanRunTerminalFailure(deps.db, {
            claimed,
            retryEpoch,
            leaseToken,
            errorCode: genErrorCode,
            errorMessage: genErrorMessage,
            metadata: genMeta,
            warnings: genWarnings,
            parentVersionId,
          });
        }
      }
    }

    // -------------------------------------------------------------------------
    // 3. Stage 3 — Server-Side Citation Membership, Provenance & Role Verification
    // -------------------------------------------------------------------------
    const parsedWire = wirePedagogicalPlanOutputSchema.safeParse(rawPlanOutput);
    if (!parsedWire.success) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "PLAN_INTEGRITY_FAILED",
        errorMessage:
          "La sortie du modèle validée au point de contrôle #3 ne respecte pas le contrat PedagogicalPlanOutput v1.0.",
        metadata: engineMeta,
        warnings: mergeRunWarnings(cp1.warnings, stage2Warnings),
        parentVersionId,
      });
    }
    const wireOutput = parsedWire.data;

    const retrievedChunksMap = new Map<string, RetrievedChunkForVerification>();
    for (const chunk of cp1.retrievedChunks) {
      retrievedChunksMap.set(chunk.chunkId, {
        chunkId: chunk.chunkId,
        subjectId: chunk.subjectId,
        origin: chunk.origin,
        documentVersionId: chunk.documentVersionId,
        documentCategory: chunk.documentCategory,
        amendmentId: chunk.amendmentId,
        pageNumber: chunk.pageNumber,
        section: chunk.section,
        location: chunk.location,
        contentSha256: chunk.contentSha256,
      });
    }

    const structuredBaselineMap = new Map<string, StructuredBaselineEntryForVerification>();
    for (const entry of cp1.structuredBaselineEntries) {
      structuredBaselineMap.set(entry.baselineRef, entry);
    }

    const scopedAmendmentIdsSet = new Set<string>(
      cp1.enrichmentAuthorization.scopedAmendmentIds,
    );

    const stage3 = verifyPedagogicalPlanCitations({
      retryEpoch,
      subjectId: cp1.subjectId,
      curriculumVersionId: cp1.curriculumVersionId,
      retrievedChunks: retrievedChunksMap,
      scopedAmendmentIds: scopedAmendmentIdsSet,
      structuredBaseline: structuredBaselineMap,
      proposedCitations: wireOutput.source_references,
    });

    if (stage3.rejected.length > 0) {
      // ADR-05 §3.2: Fail closed with CITATION_VERIFICATION_FAILED; zero repair, zero auto-retry, zero plan/sources/outputs.
      const mergedWarnings = mergeRunWarnings(cp1.warnings, stage2Warnings, stage3.warnings);
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "CITATION_VERIFICATION_FAILED",
        errorMessage:
          "Une ou plusieurs citations proposées par le modèle ont échoué à la vérification d'appartenance, de provenance ou de rôle documentaire.",
        metadata: engineMeta,
        warnings: mergedWarnings,
        rejectedCitations: stage3.rejected,
        parentVersionId,
      });
    }

    // -------------------------------------------------------------------------
    // 4. Stage 4 — Secret Scan, Canonical Mapping & Deterministic 3-Tier Validation
    // -------------------------------------------------------------------------
    const outputSecretScan = scanForHighConfidenceSecrets(rawPlanOutput, "planOutput");
    if (outputSecretScan.detected) {
      // ADR-09 D3 §3.6: Fail closed with zero plan/sources/outputs and ZERO echoed secret substring.
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "PLAN_INTEGRITY_FAILED",
        errorMessage:
          "La sortie générée contient un motif de secret ou d'identifiant sensible et a été rejetée avant persistance.",
        metadata: engineMeta,
        warnings: mergeRunWarnings(cp1.warnings, stage2Warnings, stage3.warnings),
        parentVersionId,
        extraRunFailedPayload: {
          secretCategories: Array.from(
            new Set(outputSecretScan.findings.map((f) => f.category)),
          ).sort(),
          secretFieldPaths: outputSecretScan.findings.map((f) => f.fieldPath),
        },
      });
    }

    const baselineObjectives = new Map<string, AuthoritativeBaselineObjectiveEntry>();
    for (const obj of cp1.planningBaseline.officialObjectives) {
      baselineObjectives.set(obj.baselineRef, {
        baselineRef: obj.baselineRef,
        baselineKind: "objective",
        origin: "official",
        officialText: obj.officialText,
      });
    }

    const assembled = assembleCanonicalPlanFromAiOutput({
      wireOutput,
      authoritativePlannedMinutes: cp1.templateContext.plannedMinutes,
      stage3Result: stage3,
      baselineObjectives,
    });

    if (!assembled.ok) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "PLAN_INTEGRITY_FAILED",
        errorMessage:
          "Échec d'assemblage canonique du plan pédagogique (violation d'intégrité structurelle Tier 1).",
        metadata: engineMeta,
        warnings: mergeRunWarnings(cp1.warnings, stage2Warnings, stage3.warnings),
        parentVersionId,
        extraRunFailedPayload: {
          tier1IssueCodes: Array.from(new Set(assembled.tier1Issues.map((i) => i.code))).sort(),
        },
      });
    }

    const initialDowngradedObjectiveIds = assembled.downgradedObjectives.map((d) => d.objectiveId);
    const validation = validatePedagogicalPlanContent({
      content: assembled.content,
      approvedOfficialCompetencyCodes: new Set(
        cp1.planningBaseline.officialCompetencies.map((c) => c.code),
      ),
      approvedOfficialEvaluationCriteriaCodes: new Set(
        cp1.planningBaseline.officialEvaluationCriteria.map((c) => c.code),
      ),
      hasApprovedModuleOrSequenceEvaluationCriteria:
        cp1.planningBaseline.officialEvaluationCriteria.length > 0,
      authoritativePdmPlannedMinutes: cp1.authoritativePdmPlannedMinutes,
      sourceSeancePlannedMinutes: cp1.planningBaseline.sourceSeancePlannedMinutes,
      availableOfficialCategories: new Set(cp1.planningBaseline.availableOfficialCategories),
      guideEvaluationRetrievalUnavailable:
        cp1.retrievalBucketStatuses.guide_evaluation === "source_not_found" ||
        cp1.retrievalBucketStatuses.guide_evaluation === "document_not_provided",
      guidePedagogiqueRetrievalUnavailable:
        cp1.retrievalBucketStatuses.guide_pedagogique === "source_not_found" ||
        cp1.retrievalBucketStatuses.guide_pedagogique === "document_not_provided",
      currentDowngradedObjectiveIds: new Set(initialDowngradedObjectiveIds),
    });

    if (validation.tier1Issues.length > 0 || !validation.canonicalContent) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: "PLAN_INTEGRITY_FAILED",
        errorMessage:
          "Violation d'intégrité structurelle Tier 1 détectée lors de la validation déterministe du plan.",
        metadata: engineMeta,
        warnings: mergeRunWarnings(cp1.warnings, stage2Warnings, stage3.warnings),
        parentVersionId,
        extraRunFailedPayload: {
          tier1IssueCodes: Array.from(new Set(validation.tier1Issues.map((i) => i.code))).sort(),
        },
      });
    }

    const canonicalContent = validation.canonicalContent;
    const revisionId = randomUUID();
    // context/03-code-standards.md §9: database clock supplies stored timestamps, never app clock.
    const [clockRow] = await deps.db.execute<{ now_iso: string }>(
      sql`SELECT to_char(pg_catalog.clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS now_iso`,
    );
    const validatedAt = clockRow?.now_iso;
    if (!validatedAt) {
      throw new Error("Failed to read database clock_timestamp() for validation report");
    }
    const validationReport = buildPedagogicalPlanValidationReport({
      validation,
      postEditDrift: [],
      revisionId,
      validatedAt,
    });

    const stage4RunWarnings: AiRunWarning[] = assembled.downgradedObjectives.map((d) => ({
      code: "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
      message: `Objectif « ${d.objectiveId} » reclassé de ${d.proposedClassification} vers ${d.assignedClassification}.`,
      requiresInstructorReview: true,
    }));

    const mergedRunWarnings = mergeRunWarnings(
      cp1.warnings,
      stage2Warnings,
      stage3.warnings,
      stage4RunWarnings,
    );

    const finalRunStatus: "succeeded" | "needs_review" =
      stage2ResultStatus === "needs_review" ||
      validationReport.blockingCount > 0 ||
      validationReport.warningCount > 0 ||
      mergedRunWarnings.some((w) => w.requiresInstructorReview)
        ? "needs_review"
        : "succeeded";

    // -------------------------------------------------------------------------
    // 5. Stage 5 — Two-TX Fencing (C2 Conflict 1 — Migration 0013)
    // -------------------------------------------------------------------------
    if (leaseLost || abortController.signal.aborted) {
      return { outcome: "lease_lost" };
    }

    if (hooks?.beforeFinalCommit) {
      await hooks.beforeFinalCommit({ jobId: claimed.jobId, leaseToken });
    }

    const citedAmendmentIds = Array.from(
      new Set(
        stage3.verifiedChunkCitations
          .map((c) => c.amendmentId)
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ).sort();

    try {
      // TX 1 (ZERO nested savepoints!)
      await deps.db.transaction(async (tx) => {
        // 1. Lock background_jobs FOR UPDATE
        const [job] = await tx
          .select({
            id: backgroundJobs.id,
            status: backgroundJobs.status,
            leaseToken: backgroundJobs.leaseToken,
          })
          .from(backgroundJobs)
          .where(eq(backgroundJobs.id, claimed.jobId))
          .for("update");

        if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
          throw new PlanLeaseLostError();
        }

        // 2. Lock ai_runs FOR UPDATE
        const [run] = await tx
          .select()
          .from(aiRuns)
          .where(eq(aiRuns.id, runId))
          .for("update");

        if (!run || run.status !== "running" || run.retryEpoch !== retryEpoch) {
          throw new PlanLeaseLostError();
        }

        // 3. Call SECURITY DEFINER helper ipa_internal.lock_and_verify_plan_stage5_context
        const citedAmendmentsSql =
          citedAmendmentIds.length === 0
            ? sql`ARRAY[]::uuid[]`
            : sql`ARRAY[${sql.join(
                citedAmendmentIds.map((id) => sql`${id}::uuid`),
                sql`, `,
              )}]::uuid[]`;

        await tx.execute(
          sql`SELECT ipa_internal.lock_and_verify_plan_stage5_context(
            ${job.id}::uuid,
            ${run.id}::uuid,
            ${retryEpoch}::integer,
            ${leaseToken}::uuid,
            ${citedAmendmentsSql}
          )`,
        );

        // 4. Persist verified retrieved_chunk ai_run_sources (BEFORE citation_provenance_map)
        const sourceIdByDedupeKey = new Map<string, string>();
        for (const src of stage3.uniqueChunkSourcesToPersist) {
          const inserted = await tx
            .insert(aiRunSources)
            .values({
              runId: run.id,
              retryEpoch,
              documentVersionId: src.documentVersionId,
              chunkId: src.chunkId,
              chunkKey: src.chunkKey,
              origin: src.origin,
              documentCategory: src.documentCategory,
              amendmentId: src.amendmentId,
              location: src.location,
              chunkContentSha256: src.chunkContentSha256,
              pageNumber: src.pageNumber,
              section: src.section,
              locationKey: src.locationKey,
              claim: src.claim,
              claimHash: src.claimHash,
              verificationScope: src.verificationScope,
            })
            .onConflictDoNothing()
            .returning({ id: aiRunSources.id });

          let sourceId = inserted[0]?.id ?? null;
          if (!sourceId) {
            const existing = await tx
              .select({ id: aiRunSources.id })
              .from(aiRunSources)
              .where(
                and(
                  eq(aiRunSources.runId, run.id),
                  eq(aiRunSources.retryEpoch, retryEpoch),
                  eq(aiRunSources.chunkKey, src.chunkKey),
                  eq(aiRunSources.locationKey, src.locationKey),
                  eq(aiRunSources.claimHash, src.claimHash),
                  src.documentVersionId !== null
                    ? eq(aiRunSources.documentVersionId, src.documentVersionId)
                    : eq(aiRunSources.amendmentId, src.amendmentId!),
                ),
              )
              .limit(1);
            sourceId = existing[0]?.id ?? null;
          }
          if (!sourceId) {
            throw new Error(`Unable to resolve ai_run_sources id for ${src.sourceDedupeKey}`);
          }
          sourceIdByDedupeKey.set(src.sourceDedupeKey, sourceId);
        }

        // 5. Build citation_provenance_map preserving every citationId -> aiRunSourceId mapping
        const verifiedChunkCitationsMap = stage3.verifiedChunkCitations.map((cit) => {
          const aiRunSourceId = sourceIdByDedupeKey.get(cit.sourceDedupeKey);
          if (!aiRunSourceId) {
            throw new Error(`Missing aiRunSourceId for citation ${cit.citationId}`);
          }
          return {
            citationId: cit.citationId,
            aiRunSourceId,
            chunkId: cit.chunkId,
            origin: cit.origin,
            documentCategory: cit.documentCategory,
            documentVersionId: cit.documentVersionId,
            amendmentId: cit.amendmentId,
            location: cit.location,
            pageNumber: cit.pageNumber,
            section: cit.section,
            chunkContentSha256: cit.chunkContentSha256,
            claimType: cit.claimType,
            targetSection: cit.targetSection,
            linkedObjectiveIds: assembled.citationLinkedObjectives.get(cit.citationId) ?? [],
            claim: cit.claim,
          };
        });

        const verifiedBaselineCitationsMap = stage3.verifiedBaselineCitations.map((cit) => ({
          citationId: cit.citationId,
          baselineRef: cit.baselineRef,
          baselineKind: cit.baselineKind,
          origin: cit.origin,
          curriculumVersionId: cit.curriculumVersionId,
          entityId: cit.entityId,
          sourceReferences: [...cit.sourceReferences],
          claimType: cit.claimType,
          targetSection: cit.targetSection,
          linkedObjectiveIds: assembled.citationLinkedObjectives.get(cit.citationId) ?? [],
          claim: cit.claim,
        }));

        // 6. Insert all 3 ADR-09 Decision 2 ai_run_outputs rows
        //    Preserve exact rawPlanOutput from CP #3 so verify_plan_stage5_provenance_completeness
        //    sees byte-identical source_references JSONB against model_output_validated.
        await tx
          .insert(aiRunOutputs)
          .values({
            runId: run.id,
            retryEpoch,
            outputKey: "raw_plan_output",
            outputType: "pedagogical_plan_output",
            schemaVersion: "1.0",
            payloadJson: toJsonObject(rawPlanOutput),
          })
          .onConflictDoNothing();

        await tx
          .insert(aiRunOutputs)
          .values({
            runId: run.id,
            retryEpoch,
            outputKey: "canonical_plan_baseline",
            outputType: "pedagogical_plan_content",
            schemaVersion: "1.0",
            payloadJson: toJsonObject(canonicalContent),
          })
          .onConflictDoNothing();

        await tx
          .insert(aiRunOutputs)
          .values({
            runId: run.id,
            retryEpoch,
            outputKey: "citation_provenance_map",
            outputType: "pedagogical_plan_citation_map",
            schemaVersion: "1.0",
            payloadJson: {
              citationCoverage: stage3.citationCoverage,
              retrievalBucketStatuses: cp1.retrievalBucketStatuses,
              verifiedChunkCitations: verifiedChunkCitationsMap,
              verifiedBaselineCitations: verifiedBaselineCitationsMap,
              initialDowngradedObjectiveIds,
            },
          })
          .onConflictDoNothing();

        // 7. Allocate next version_number & idempotently insert session_template_versions (draft)
        const existingVersionRows = await tx
          .select({
            id: sessionTemplateVersions.id,
            versionNumber: sessionTemplateVersions.versionNumber,
          })
          .from(sessionTemplateVersions)
          .where(
            and(
              eq(sessionTemplateVersions.aiRunId, run.id),
              eq(sessionTemplateVersions.aiRunRetryEpoch, retryEpoch),
            ),
          )
          .limit(1);

        let createdVersionId: string;
        let versionNumber: number;
        let insertedNewVersion = false;

        const existingVersion = existingVersionRows[0];
        if (existingVersion) {
          createdVersionId = existingVersion.id;
          versionNumber = existingVersion.versionNumber;
        } else {
          const [maxRow] = await tx
            .select({
              nextVersion: sql<number>`coalesce(max(${sessionTemplateVersions.versionNumber}), 0) + 1`,
            })
            .from(sessionTemplateVersions)
            .where(eq(sessionTemplateVersions.sessionTemplateId, sessionTemplateId));

          const nextVersionNumber = Number(maxRow?.nextVersion ?? 1);
          const [insertedVersion] = await tx
            .insert(sessionTemplateVersions)
            .values({
              sessionTemplateId,
              versionNumber: nextVersionNumber,
              status: "draft",
              creationMode: "ai_assisted",
              parentVersionId,
              aiRunId: run.id,
              aiRunRetryEpoch: retryEpoch,
              revisionId,
              validatedRevisionId: revisionId,
              contentJson: canonicalContent,
              validationReportJson: validationReport,
              hasFormateurEdits: false,
              createdBy: run.requestedBy,
            })
            .returning({
              id: sessionTemplateVersions.id,
              versionNumber: sessionTemplateVersions.versionNumber,
            });

          if (!insertedVersion) {
            throw new Error("Failed to insert session_template_versions row");
          }
          createdVersionId = insertedVersion.id;
          versionNumber = insertedVersion.versionNumber;
          insertedNewVersion = true;
        }

        // 8. Finalize ai_runs & background_jobs
        await tx
          .update(aiRuns)
          .set({
            status: finalRunStatus,
            provider: engineMeta.provider,
            model: engineMeta.model,
            runtimeVersion: engineMeta.runtime_version ?? null,
            isMock: engineMeta.is_mock,
            promptVersion: engineMeta.prompt_version,
            schemaVersion: engineMeta.schema_version,
            warningsJson: mergedRunWarnings,
            rejectedCitationsJson: [],
            errorCode: null,
            errorMessage: null,
            completedAt: sql`now()`,
            updatedAt: sql`now()`,
          })
          .where(eq(aiRuns.id, run.id));

        await tx
          .update(backgroundJobs)
          .set({
            status: "completed",
            leaseToken: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: null,
            updatedAt: sql`now()`,
          })
          .where(eq(backgroundJobs.id, job.id));

        // 9. Append ai_run_events + audit_events (plan_version_created + ai_run_lifecycle)
        await tx
          .insert(aiRunEvents)
          .values({
            runId: run.id,
            retryEpoch,
            attemptNumber: claimed.attemptNumber,
            seq: 900,
            eventDedupeKey: `e${retryEpoch}:a${claimed.attemptNumber}:run_${finalRunStatus}`,
            event: `run_${finalRunStatus}`,
            payload: {
              provider: engineMeta.provider,
              model: engineMeta.model,
              isMock: engineMeta.is_mock,
              createdVersionId,
              versionNumber,
              citationCoverage: stage3.citationCoverage,
              verifiedChunkCitationsCount: stage3.verifiedChunkCitations.length,
              verifiedBaselineCitationsCount: stage3.verifiedBaselineCitations.length,
              blockingCount: validationReport.blockingCount,
              warningCount: validationReport.warningCount,
              warningsCount: mergedRunWarnings.length,
            },
          })
          .onConflictDoNothing();

        if (insertedNewVersion) {
          await logAuditEvent(tx, {
            actorId: run.requestedBy,
            action: "plan_version_created",
            targetType: "session_template_version",
            targetId: createdVersionId,
            metadata: {
              subjectId: run.subjectId,
              sessionTemplateId,
              curriculumVersionId,
              versionNumber,
              revisionId,
              creationMode: "ai_assisted",
              creationOrigin: "ai_generated",
              canApprove: validationReport.canApprove,
              blockingCount: validationReport.blockingCount,
              warningCount: validationReport.warningCount,
              parentVersionId,
              aiRunId: run.id,
              aiRunRetryEpoch: retryEpoch,
            },
          });
        }

        await logAuditEvent(tx, {
          actorId: run.requestedBy,
          action: "ai_run_lifecycle",
          targetType: "ai_run",
          targetId: run.id,
          metadata: {
            lifecycle: finalRunStatus,
            workflow: run.workflow,
            subjectId: run.subjectId,
            sessionTemplateId,
            curriculumVersionId,
            parentVersionId,
            retryEpoch,
            attemptNumber: claimed.attemptNumber,
            rejectedCitationsCount: 0,
            createdVersionId,
            provider: engineMeta.provider,
            model: engineMeta.model,
            isMock: engineMeta.is_mock,
          },
        });
      });

      return { outcome: "completed", status: finalRunStatus };
    } catch (stage5Error) {
      const sqlState = extractPgSqlState(stage5Error);

      // Category A (IP502 / PlanLeaseLostError): TX 1 rolled back -> return lease_lost WITHOUT opening TX 2!
      if (stage5Error instanceof PlanLeaseLostError || sqlState === "IP502" || leaseLost) {
        return { outcome: "lease_lost" };
      }

      // Category B (IP501, IP503-IP507): TX 1 rolled back -> open fenced TX 2 (background_jobs -> ai_runs only)
      if (sqlState !== null) {
        const mapped = mapStage5CategoryBSqlState(sqlState);
        if (mapped) {
          return await finalizePlanRunTerminalFailure(deps.db, {
            claimed,
            retryEpoch,
            leaseToken,
            errorCode: mapped.errorCode,
            errorMessage: mapped.message,
            metadata: engineMeta,
            warnings: mergedRunWarnings,
            parentVersionId,
            extraRunFailedPayload: { stage5SqlState: sqlState },
          });
        }

        // Any other Stage 5 DB constraint/trigger integrity violation -> fail closed via fenced TX 2
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: "PLAN_INTEGRITY_FAILED",
          errorMessage:
            "Contrainte d'intégrité violée lors de la persistance finale du plan pédagogique.",
          metadata: engineMeta,
          warnings: mergedRunWarnings,
          parentVersionId,
          extraRunFailedPayload: { stage5SqlState: sqlState },
        });
      }

      throw stage5Error;
    }
  } catch (error) {
    if (error instanceof PlanLeaseLostError || leaseLost) {
      return { outcome: "lease_lost" };
    }

    // Handle thrown AI_DISABLED cleanly depending on whether we are in the unfinished repair interval!
    if (error instanceof AiEngineRequestError && error.code === "AI_DISABLED") {
      if (inUnfinishedRepairInterval) {
        // H1-T3h: Engine-side AI_DISABLED in mode = "repair" after claim, before CP #3
        return await finalizePlanRunTerminalFailure(deps.db, {
          claimed,
          retryEpoch,
          leaseToken,
          errorCode: "SCHEMA_VALIDATION_FAILED",
          errorMessage:
            "La réparation de schéma a échoué car le moteur IA est désactivé.",
          parentVersionId,
          extraRunFailedPayload: {
            disableReasons: ["env_engine_disabled"],
          },
        });
      }

      // H1-T1b: Pre-repair-claim (or post-CP #3) engine-side AI_DISABLED -> ordinary deferral
      const released = await shared.releaseLeaseForAiDisabled(deps.db, {
        jobId: claimed.jobId,
        runId,
        retryEpoch,
        attemptNumber: claimed.attemptNumber,
        leaseToken,
      });
      return released
        ? { outcome: "deferred_ai_disabled", status: "queued" }
        : { outcome: "lease_lost" };
    }

    const classified = classifyThrownPlanError(error);

    // Irreversible post-schema_repair_claimed boundary (before CP #3): ZERO automatic retry / ZERO requeue!
    if (inUnfinishedRepairInterval) {
      return await finalizePlanRunTerminalFailure(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: classified.code,
        errorMessage: classified.message,
        parentVersionId,
      });
    }

    if (classified.retryable) {
      return await requeuePlanRunForRetry(deps.db, {
        claimed,
        retryEpoch,
        leaseToken,
        errorCode: classified.code,
        errorMessage: classified.message,
        retryAfterSeconds: classified.retryAfterSeconds,
        parentVersionId,
        buildBullMqJobId: shared.buildBullMqJobId,
      });
    }

    return await finalizePlanRunTerminalFailure(deps.db, {
      claimed,
      retryEpoch,
      leaseToken,
      errorCode: classified.code,
      errorMessage: classified.message,
      warnings: classified.warnings,
      parentVersionId,
    });
  } finally {
    clearInterval(heartbeat);
  }
}
