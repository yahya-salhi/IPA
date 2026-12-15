import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type {
  AiRunStatus,
  AiRunWarning,
  NdjsonStreamFrame,
  RejectedAiCitation,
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
  curriculumSourceLinks,
  jobOutbox,
  sourceDocumentVersions,
  sourceDocuments,
} from "../db/schema.js";
import {
  verifyModelCitations,
  type AuthorizedSourceMetadata,
  type KnownSourceVersionOwner,
} from "../domain/citation-verifier.js";
import type { WorkerConfigEnv } from "../env.js";
import {
  AiEngineRequestError,
  supportsPlanWorkflow,
  type AiEngineClient,
  type EngineAuthorizedSource,
  type EngineExecuteWorkflowInput,
  type PlanWorkflowEngineClient,
} from "../ports/ai-engine-client.js";
import type { AiRunQueue } from "../ports/ai-queue.js";
import type { SourceParser } from "../ports/source-parser.js";
import { reapOrphanedManifestLeases } from "../repositories/source-index-repository.js";
import { evaluateEffectiveAiAvailability, readRuntimeToggle } from "./ai-status-service.js";
import { logAuditEvent } from "./audit-service.js";
import { executePedagogicalPlanJob } from "./plan-worker-pipeline.js";
import { executeSourceIndexRebuild } from "./source-indexing-service.js";

export interface AiWorkerDeps {
  env: WorkerConfigEnv;
  db: Db;
  logger: Logger;
  parser?: SourceParser;
  aiEngineClient: AiEngineClient;
  aiQueue: AiRunQueue;
}

/**
 * Worker dependencies for processes that execute `pedagogical_plan_generation` (Ticket 08).
 * Production worker wiring and the plan pipeline require this type statically; the base
 * {@link AiWorkerDeps} stays valid for consumers that never run the plan workflow.
 */
export interface PlanCapableAiWorkerDeps extends AiWorkerDeps {
  aiEngineClient: PlanWorkflowEngineClient;
}

/**
 * Fail-closed narrowing for the DB-driven dispatch in {@link processAiRunJob}: the run's
 * workflow is persisted data, so plan capability cannot be proven at compile time there.
 * Never substitutes, stubs, or skips the capability.
 */
export function requirePlanCapableWorkerDeps<TDeps extends { aiEngineClient: AiEngineClient }>(
  deps: TDeps,
): Omit<TDeps, "aiEngineClient"> & { aiEngineClient: PlanWorkflowEngineClient } {
  const client = deps.aiEngineClient;
  if (!supportsPlanWorkflow(client)) {
    throw new AiEngineRequestError(
      "PLAN_WORKFLOW_UNSUPPORTED",
      "Le client du moteur IA de ce travailleur ne prend pas en charge le workflow de plan pédagogique.",
      500,
      false,
    );
  }
  return { ...deps, aiEngineClient: client };
}

export interface OutboxPublishHooks {
  afterEnqueueBeforeMarkPublished?: (outboxId: string, bullmqJobId: string) => Promise<void>;
}

export interface ProcessJobHooks {
  beforeClaim?: () => Promise<void>;
  afterClaim?: (info: { jobId: string; leaseToken: string }) => Promise<void>;
  afterCheckpointCommitted?: (checkpointKey: string) => Promise<void>;
  beforeFinalCommit?: (info: { jobId: string; leaseToken: string }) => Promise<void>;
  /** Ticket 08 optional hook invoked after repairable generate result, before H1-A pre-claim check. */
  beforeRepairClaimCheck?: () => Promise<void>;
  /** Ticket 08 optional hook invoked after schema_repair_claimed commits, before H1-T3 sequential final check. */
  afterRepairClaimCommitted?: () => Promise<void>;
}

export interface ProcessJobOutcome {
  outcome:
    | "completed"
    | "failed"
    | "requeued_for_retry"
    | "deferred_ai_disabled"
    | "skipped_duplicate"
    | "lease_lost";
  status?: AiRunStatus;
}

class LeaseLostError extends Error {
  constructor() {
    super("Worker lease token is no longer active");
    this.name = "LeaseLostError";
  }
}

function buildBullMqJobId(runId: string, retryEpoch: number, dispatchSeq: number): string {
  return `${runId}:e${retryEpoch}:a${dispatchSeq}`;
}

async function isAiEffectivelyEnabled(deps: AiWorkerDeps): Promise<boolean> {
  if (!deps.env.AI_ENABLED) {
    return false;
  }
  const [runtime, engineHealth] = await Promise.all([
    readRuntimeToggle(deps.db),
    deps.aiEngineClient.getHealth(),
  ]);
  const evaluated = evaluateEffectiveAiAvailability({
    envApiEnabled: deps.env.AI_ENABLED,
    engineReachable: engineHealth.reachable,
    envEngineEnabled: engineHealth.aiEngineEnabled,
    runtimeEnabled: runtime.aiEnabled,
  });
  return evaluated.effectiveEnabled;
}

/**
 * Drains pending transactional outbox rows into BullMQ (spec4 D-16).
 * Safe under concurrent publishers (`FOR UPDATE SKIP LOCKED`), Redis outages,
 * and crashes between Redis enqueue and DB publication commit.
 */
export async function publishPendingOutboxBatch(
  deps: AiWorkerDeps,
  options?: { limit?: number; hooks?: OutboxPublishHooks },
): Promise<{ published: number; skippedAlreadyActive: number; failed: number }> {
  const aiAvailable = await isAiEffectivelyEnabled(deps);
  if (!aiAvailable) {
    return { published: 0, skippedAlreadyActive: 0, failed: 0 };
  }

  const limit = options?.limit ?? 20;
  let published = 0;
  let skippedAlreadyActive = 0;
  let failed = 0;

  for (let i = 0; i < limit; i += 1) {
    const result = await deps.db.transaction(async (tx) => {
      const pendingRows = await tx
        .select()
        .from(jobOutbox)
        .where(and(eq(jobOutbox.status, "pending"), lte(jobOutbox.nextAttemptAt, sql`now()`)))
        .orderBy(jobOutbox.createdAt)
        .limit(1)
        .for("update", { skipLocked: true });

      const outbox = pendingRows[0];
      if (!outbox) {
        return "empty" as const;
      }

      const [job] = await tx
        .select({ status: backgroundJobs.status })
        .from(backgroundJobs)
        .where(eq(backgroundJobs.id, outbox.backgroundJobId));

      // Crash-recovery guard: if the job is already running or terminal, do not re-enqueue.
      if (!job || job.status !== "queued") {
        await tx
          .update(jobOutbox)
          .set({ status: "published", publishedAt: sql`now()`, updatedAt: sql`now()` })
          .where(eq(jobOutbox.id, outbox.id));
        return "skipped" as const;
      }

      try {
        await deps.aiQueue.enqueue({
          queueName: outbox.queueName,
          jobName: outbox.jobName,
          jobId: outbox.bullmqJobId,
          payload: outbox.payloadJson,
        });
      } catch (error) {
        const nextAttempts = outbox.publishAttempts + 1;
        const backoffSeconds = Math.min(30, 2 ** Math.min(nextAttempts, 4));
        const message = error instanceof Error ? error.message : "Redis enqueue error";
        await tx
          .update(jobOutbox)
          .set({
            publishAttempts: nextAttempts,
            lastError: message.slice(0, 500),
            nextAttemptAt: sql`now() + make_interval(secs => ${backoffSeconds})`,
            updatedAt: sql`now()`,
          })
          .where(eq(jobOutbox.id, outbox.id));
        return "failed" as const;
      }

      if (options?.hooks?.afterEnqueueBeforeMarkPublished) {
        await options.hooks.afterEnqueueBeforeMarkPublished(outbox.id, outbox.bullmqJobId);
      }

      await tx
        .update(jobOutbox)
        .set({
          status: "published",
          publishedAt: sql`now()`,
          lastError: null,
          updatedAt: sql`now()`,
        })
        .where(eq(jobOutbox.id, outbox.id));
      return "published" as const;
    });

    if (result === "empty") break;
    if (result === "published") published += 1;
    if (result === "skipped") skippedAlreadyActive += 1;
    if (result === "failed") failed += 1;
  }

  return { published, skippedAlreadyActive, failed };
}

/**
 * Reaps expired worker leases safely via `FOR UPDATE SKIP LOCKED`, serializing
 * against heartbeat renewal and final completion on the same `background_jobs` row.
 */
export async function reapExpiredLeases(
  deps: AiWorkerDeps,
): Promise<{ requeued: number; failed: number; reapedManifests: number; deletedStagingChunks: number }> {
  let requeued = 0;
  let failed = 0;

  while (true) {
    const step = await deps.db.transaction(async (tx) => {
      const expiredRows = await tx
        .select()
        .from(backgroundJobs)
        .where(
          and(
            eq(backgroundJobs.status, "running"),
            lte(backgroundJobs.leaseExpiresAt, sql`now()`),
          ),
        )
        .limit(1)
        .for("update", { skipLocked: true });

      const job = expiredRows[0];
      if (!job) {
        return "empty" as const;
      }

      const [run] = await tx
        .select()
        .from(aiRuns)
        .where(eq(aiRuns.id, job.runId))
        .for("update");
      if (!run || run.status !== "running" || run.retryEpoch !== job.retryEpoch) {
        return "skip" as const;
      }

      if (job.attempts < job.maxAttempts) {
        const nextDispatchSeq = job.dispatchSeq + 1;
        await tx
          .update(backgroundJobs)
          .set({
            status: "queued",
            dispatchSeq: nextDispatchSeq,
            leaseToken: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: "WORKER_LEASE_EXPIRED",
            updatedAt: sql`now()`,
          })
          .where(eq(backgroundJobs.id, job.id));

        await tx
          .update(aiRuns)
          .set({ status: "queued", updatedAt: sql`now()` })
          .where(eq(aiRuns.id, run.id));

        await tx
          .insert(jobOutbox)
          .values({
            backgroundJobId: job.id,
            runId: run.id,
            retryEpoch: job.retryEpoch,
            dispatchSeq: nextDispatchSeq,
            queueName: "ai-runs",
            jobName: job.jobType,
            bullmqJobId: buildBullMqJobId(run.id, job.retryEpoch, nextDispatchSeq),
            payloadJson: job.payloadJson,
            status: "pending",
          })
          .onConflictDoNothing();

        await tx
          .insert(aiRunEvents)
          .values({
            runId: run.id,
            retryEpoch: job.retryEpoch,
            attemptNumber: job.attempts,
            seq: 999,
            eventDedupeKey: `e${job.retryEpoch}:a${job.attempts}:lease_expired_requeued`,
            event: "lease_expired_requeued",
            payload: { previousLeaseOwner: job.leaseOwner, attempts: job.attempts },
          })
          .onConflictDoNothing();

        return "requeued" as const;
      }

      await tx
        .update(backgroundJobs)
        .set({
          status: "failed",
          leaseToken: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: "WORKER_LEASE_EXPIRED",
          updatedAt: sql`now()`,
        })
        .where(eq(backgroundJobs.id, job.id));

      await tx
        .update(aiRuns)
        .set({
          status: "failed",
          errorCode: "WORKER_LEASE_EXPIRED",
          errorMessage: "Le travailleur n'a pas pu terminer l'exécution dans le délai imparti.",
          completedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(aiRuns.id, run.id));

      await tx
        .insert(aiRunEvents)
        .values({
          runId: run.id,
          retryEpoch: job.retryEpoch,
          attemptNumber: job.attempts,
          seq: 1000,
          eventDedupeKey: `e${job.retryEpoch}:a${job.attempts}:lease_expired_failed`,
          event: "lease_expired_failed",
          payload: { attempts: job.attempts, maxAttempts: job.maxAttempts },
        })
        .onConflictDoNothing();

      await logAuditEvent(tx, {
        actorId: run.requestedBy,
        action: "ai_run_lifecycle",
        targetType: "ai_run",
        targetId: run.id,
        metadata: {
          lifecycle: "failed",
          errorCode: "WORKER_LEASE_EXPIRED",
          retryEpoch: job.retryEpoch,
          attempts: job.attempts,
        },
      });

      return "failed" as const;
    });

    if (step === "empty") break;
    if (step === "requeued") requeued += 1;
    if (step === "failed") failed += 1;
  }

  // Reap expired manifest leases in isolated manifest-only transactions,
  // preserving global lock order (background_jobs -> ai_runs -> source_index_manifests).
  const manifestReap = await reapOrphanedManifestLeases(deps.db);

  return {
    requeued,
    failed,
    reapedManifests: manifestReap.reapedManifests,
    deletedStagingChunks: manifestReap.deletedStagingChunks,
  };
}

async function ensurePendingOutboxForQueuedJob(
  db: Db,
  runId: string,
  retryEpoch: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(backgroundJobs)
      .where(and(eq(backgroundJobs.runId, runId), eq(backgroundJobs.retryEpoch, retryEpoch)))
      .for("update");
    if (!job || job.status !== "queued") {
      return;
    }
    const existingPending = await tx
      .select({ id: jobOutbox.id })
      .from(jobOutbox)
      .where(and(eq(jobOutbox.backgroundJobId, job.id), eq(jobOutbox.status, "pending")));
    if (existingPending[0]) {
      return;
    }
    const nextDispatchSeq = job.dispatchSeq + 1;
    await tx
      .update(backgroundJobs)
      .set({ dispatchSeq: nextDispatchSeq, updatedAt: sql`now()` })
      .where(eq(backgroundJobs.id, job.id));

    await tx
      .insert(jobOutbox)
      .values({
        backgroundJobId: job.id,
        runId: job.runId,
        retryEpoch: job.retryEpoch,
        dispatchSeq: nextDispatchSeq,
        queueName: "ai-runs",
        jobName: job.jobType,
        bullmqJobId: buildBullMqJobId(job.runId, job.retryEpoch, nextDispatchSeq),
        payloadJson: job.payloadJson,
        status: "pending",
      })
      .onConflictDoNothing();
  });
}

async function releaseLeaseForAiDisabled(
  db: Db,
  input: { jobId: string; runId: string; retryEpoch: number; attemptNumber: number; leaseToken: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, input.jobId))
      .for("update");
    if (!job || job.status !== "running" || job.leaseToken !== input.leaseToken) {
      return false;
    }
    const [run] = await tx
      .select()
      .from(aiRuns)
      .where(eq(aiRuns.id, input.runId))
      .for("update");
    if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
      return false;
    }

    const nextDispatchSeq = job.dispatchSeq + 1;
    await tx
      .update(backgroundJobs)
      .set({
        status: "queued",
        dispatchSeq: nextDispatchSeq,
        leaseToken: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: sql`now()`,
      })
      .where(eq(backgroundJobs.id, job.id));

    await tx
      .update(aiRuns)
      .set({ status: "queued", updatedAt: sql`now()` })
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
        bullmqJobId: buildBullMqJobId(run.id, input.retryEpoch, nextDispatchSeq),
        payloadJson: job.payloadJson,
        status: "pending",
      })
      .onConflictDoNothing();

    await tx
      .insert(aiRunEvents)
      .values({
        runId: run.id,
        retryEpoch: input.retryEpoch,
        attemptNumber: input.attemptNumber,
        seq: 998,
        eventDedupeKey: `e${input.retryEpoch}:a${input.attemptNumber}:deferred_ai_disabled`,
        event: "execution_deferred_ai_disabled",
        payload: {
          reason: "AI Kill Switch activé entre deux étapes ; reprise sûre depuis le dernier point de contrôle.",
        },
      })
      .onConflictDoNothing();

    return true;
  });
}

async function renewLease(
  db: Db,
  jobId: string,
  leaseToken: string,
  leaseMs: number,
): Promise<boolean> {
  const leaseSeconds = Math.max(1, Math.ceil(leaseMs / 1000));
  const updated = await db
    .update(backgroundJobs)
    .set({
      leaseExpiresAt: sql`now() + make_interval(secs => ${leaseSeconds})`,
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(backgroundJobs.id, jobId),
        eq(backgroundJobs.status, "running"),
        eq(backgroundJobs.leaseToken, leaseToken),
      ),
    )
    .returning({ id: backgroundJobs.id });
  return updated.length > 0;
}

async function loadAuthorizedSourcesForRun(
  db: Db,
  subjectId: string,
  versionIds: readonly string[],
): Promise<{
  engineSources: EngineAuthorizedSource[];
  authorizedMap: Map<string, AuthorizedSourceMetadata>;
}> {
  const rows = await db
    .select({
      documentId: sourceDocuments.id,
      documentVersionId: sourceDocumentVersions.id,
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
    .where(
      and(
        eq(sourceDocuments.subjectId, subjectId),
        inArray(sourceDocumentVersions.id, [...versionIds]),
      ),
    );

  const linkRows =
    rows.length > 0
      ? await db
          .select({
            documentVersionId: curriculumSourceLinks.documentVersionId,
            location: curriculumSourceLinks.location,
          })
          .from(curriculumSourceLinks)
          .where(
            inArray(
              curriculumSourceLinks.documentVersionId,
              rows.map((r) => r.documentVersionId),
            ),
          )
      : [];

  const locationsByVersion = new Map<string, Set<string>>();
  for (const link of linkRows) {
    const set = locationsByVersion.get(link.documentVersionId) ?? new Set<string>();
    set.add(link.location);
    locationsByVersion.set(link.documentVersionId, set);
  }

  const authorizedMap = new Map<string, AuthorizedSourceMetadata>();
  const engineSources: EngineAuthorizedSource[] = [];

  for (const row of rows) {
    const knownLocations = locationsByVersion.get(row.documentVersionId) ?? new Set<string>();
    const originalFilename = row.originalFilename ?? row.fallbackFilename;
    const mimeType = row.mimeType ?? row.fallbackMimeType;
    authorizedMap.set(row.documentVersionId, {
      documentId: row.documentId,
      documentVersionId: row.documentVersionId,
      subjectId: row.subjectId,
      mimeType,
      originalFilename,
      versionNumber: row.versionNumber,
      pageCount: row.pageCount,
      knownLocations,
    });
    engineSources.push({
      document_id: row.documentId,
      document_version_id: row.documentVersionId,
      category: row.category,
      original_filename: originalFilename,
      mime_type: mimeType,
      version_number: row.versionNumber,
      page_count: row.pageCount,
      known_locations: Array.from(knownLocations),
    });
  }

  return { engineSources, authorizedMap };
}

async function loadKnownVersionOwners(
  db: Db,
  candidateIds: readonly string[],
): Promise<Map<string, KnownSourceVersionOwner>> {
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const validUuids = Array.from(new Set(candidateIds.filter((id) => uuidRegex.test(id))));
  const owners = new Map<string, KnownSourceVersionOwner>();
  if (validUuids.length === 0) {
    return owners;
  }
  const rows = await db
    .select({
      documentVersionId: sourceDocumentVersions.id,
      subjectId: sourceDocuments.subjectId,
    })
    .from(sourceDocumentVersions)
    .innerJoin(sourceDocuments, eq(sourceDocumentVersions.documentId, sourceDocuments.id))
    .where(inArray(sourceDocumentVersions.id, validUuids));
  for (const row of rows) {
    owners.set(row.documentVersionId, row);
  }
  return owners;
}

/**
 * Core worker execution function (used both by the BullMQ Worker container and
 * deterministic in-process tests). Enforces fenced leases, pre-claim and
 * between-steps Kill Switch checks, durably committed NDJSON checkpoints,
 * server-side citation verification, and idempotent epoch-scoped persistence.
 */
export async function processAiRunJob(
  deps: AiWorkerDeps,
  input: {
    runId: string;
    retryEpoch: number;
    workerId?: string;
    hooks?: ProcessJobHooks;
  },
): Promise<ProcessJobOutcome> {
  const workerId = input.workerId ?? `worker-${process.pid}`;

  if (input.hooks?.beforeClaim) {
    await input.hooks.beforeClaim();
  }

  // 1. Pre-claim Kill Switch check: keep already-queued jobs durable without failing or burning attempts.
  if (!(await isAiEffectivelyEnabled(deps))) {
    await ensurePendingOutboxForQueuedJob(deps.db, input.runId, input.retryEpoch);
    return { outcome: "deferred_ai_disabled", status: "queued" };
  }

  // 2. Atomic fenced claim in PostgreSQL.
  const leaseToken = randomUUID();
  const leaseSeconds = Math.max(1, Math.ceil(deps.env.AI_WORKER_LEASE_MS / 1000));

  const claimed = await deps.db.transaction(async (tx) => {
    const [job] = await tx
      .select()
      .from(backgroundJobs)
      .where(
        and(
          eq(backgroundJobs.runId, input.runId),
          eq(backgroundJobs.retryEpoch, input.retryEpoch),
        ),
      )
      .for("update");
    if (!job || job.status !== "queued") {
      return null;
    }

    const [run] = await tx
      .select()
      .from(aiRuns)
      .where(eq(aiRuns.id, input.runId))
      .for("update");
    if (!run || run.status !== "queued" || run.retryEpoch !== input.retryEpoch) {
      return null;
    }

    const nextAttempt = job.attempts + 1;

    await tx
      .update(backgroundJobs)
      .set({
        status: "running",
        attempts: nextAttempt,
        leaseToken,
        leaseOwner: workerId,
        leaseExpiresAt: sql`now() + make_interval(secs => ${leaseSeconds})`,
        updatedAt: sql`now()`,
      })
      .where(eq(backgroundJobs.id, job.id));

    await tx
      .update(aiRuns)
      .set({
        status: "running",
        attemptNumber: nextAttempt,
        startedAt: sql`coalesce(${aiRuns.startedAt}, now())`,
        updatedAt: sql`now()`,
      })
      .where(eq(aiRuns.id, run.id));

    await tx
      .insert(aiRunEvents)
      .values({
        runId: run.id,
        retryEpoch: input.retryEpoch,
        attemptNumber: nextAttempt,
        seq: 0,
        eventDedupeKey: `e${input.retryEpoch}:a${nextAttempt}:attempt_started`,
        event: "attempt_started",
        payload: { workerId, attemptNumber: nextAttempt },
      })
      .onConflictDoNothing();

    return { jobId: job.id, run, attemptNumber: nextAttempt, maxAttempts: job.maxAttempts };
  });

  if (!claimed) {
    return { outcome: "skipped_duplicate" };
  }

  if (input.hooks?.afterClaim) {
    await input.hooks.afterClaim({ jobId: claimed.jobId, leaseToken });
  }

  // Ticket 08: Delegate `pedagogical_plan_generation` BEFORE the generic post-claim Kill Switch
  // deferral so a redelivered job holding `schema_repair_claimed` without CP #3 terminates
  // deterministically under ADR-05 §4.3 instead of being deferred as an ordinary Kill Switch pause.
  if (claimed.run.workflow === "pedagogical_plan_generation") {
    return executePedagogicalPlanJob(requirePlanCapableWorkerDeps(deps), {
      claimed,
      retryEpoch: input.retryEpoch,
      leaseToken,
      hooks: input.hooks,
      shared: {
        isAiEffectivelyEnabled,
        releaseLeaseForAiDisabled,
        buildBullMqJobId,
        renewLease,
      },
    });
  }

  // Re-check Kill Switch right after claim before invoking Python (covers claim-time race).
  if (!(await isAiEffectivelyEnabled(deps))) {
    const released = await releaseLeaseForAiDisabled(deps.db, {
      jobId: claimed.jobId,
      runId: claimed.run.id,
      retryEpoch: input.retryEpoch,
      attemptNumber: claimed.attemptNumber,
      leaseToken,
    });
    return released
      ? { outcome: "deferred_ai_disabled", status: "queued" }
      : { outcome: "lease_lost" };
  }

  // 3. Branch on workflow: Ticket 07 `source_index_rebuild` runs directly on the Node worker
  //    using Python /parse + /embeddings ports and atomic generational manifest fencing.
  if (claimed.run.workflow === "source_index_rebuild") {
    const abortController = new AbortController();
    let leaseLost = false;
    const renewIntervalMs = Math.max(250, Math.floor(deps.env.AI_WORKER_LEASE_MS / 3));
    const heartbeat = setInterval(() => {
      void renewLease(deps.db, claimed.jobId, leaseToken, deps.env.AI_WORKER_LEASE_MS)
        .then((ok) => {
          if (!ok) {
            leaseLost = true;
            abortController.abort(new LeaseLostError());
          }
        })
        .catch(() => {
          // Next fenced DB write verifies lease ownership.
        });
    }, renewIntervalMs);

    try {
      if (!deps.parser) {
        throw new AiEngineRequestError(
          "PARSER_NOT_CONFIGURED",
          "Le parseur documentaire n'est pas configuré sur ce travailleur.",
          500,
          false,
        );
      }

      const rebuild = await executeSourceIndexRebuild(
        {
          env: deps.env,
          db: deps.db,
          logger: deps.logger,
          parser: deps.parser,
          aiEngineClient: deps.aiEngineClient,
        },
        {
          subjectId: claimed.run.subjectId,
          indexingJobId: claimed.jobId,
          leaseOwner: workerId,
          signal: abortController.signal,
        },
      );

      if (leaseLost || abortController.signal.aborted) {
        throw new LeaseLostError();
      }

      if (input.hooks?.beforeFinalCommit) {
        await input.hooks.beforeFinalCommit({ jobId: claimed.jobId, leaseToken });
      }

      await deps.db.transaction(async (tx) => {
        const [job] = await tx
          .select()
          .from(backgroundJobs)
          .where(eq(backgroundJobs.id, claimed.jobId))
          .for("update");
        if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
          throw new LeaseLostError();
        }

        const [run] = await tx
          .select()
          .from(aiRuns)
          .where(eq(aiRuns.id, claimed.run.id))
          .for("update");
        if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
          throw new LeaseLostError();
        }

        await tx
          .insert(aiRunOutputs)
          .values({
            runId: run.id,
            retryEpoch: input.retryEpoch,
            outputKey: "index_rebuild_summary",
            outputType: "source_index_rebuild",
            schemaVersion: "1.0",
            payloadJson: {
              manifestId: rebuild.manifestId,
              activeGeneration: rebuild.activeGeneration,
              chunkCount: rebuild.chunkCount,
              officialDocumentVersionCount: rebuild.officialDocumentVersionCount,
              approvedAmendmentCount: rebuild.approvedAmendmentCount,
              embeddingIdentity: rebuild.embeddingIdentity,
            },
          })
          .onConflictDoNothing();

        await tx
          .update(aiRuns)
          .set({
            status: "succeeded",
            provider: rebuild.embeddingIdentity.provider,
            model: rebuild.embeddingIdentity.model,
            runtimeVersion: rebuild.embeddingIdentity.modelDigest,
            isMock: rebuild.embeddingIdentity.isMock,
            schemaVersion: "1.0",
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

        await tx
          .insert(aiRunEvents)
          .values({
            runId: run.id,
            retryEpoch: input.retryEpoch,
            attemptNumber: claimed.attemptNumber,
            seq: 900,
            eventDedupeKey: `e${input.retryEpoch}:a${claimed.attemptNumber}:run_succeeded`,
            event: "run_succeeded",
            payload: {
              manifestId: rebuild.manifestId,
              activeGeneration: rebuild.activeGeneration,
              chunkCount: rebuild.chunkCount,
              embeddingIdentity: rebuild.embeddingIdentity,
            },
          })
          .onConflictDoNothing();

        await logAuditEvent(tx, {
          actorId: run.requestedBy,
          action: "ai_run_lifecycle",
          targetType: "ai_run",
          targetId: run.id,
          metadata: {
            lifecycle: "succeeded",
            workflow: run.workflow,
            retryEpoch: input.retryEpoch,
            attemptNumber: claimed.attemptNumber,
            activeGeneration: rebuild.activeGeneration,
            chunkCount: rebuild.chunkCount,
            provider: rebuild.embeddingIdentity.provider,
            model: rebuild.embeddingIdentity.model,
            isMock: rebuild.embeddingIdentity.isMock,
          },
        });
      });

      return { outcome: "completed", status: "succeeded" };
    } catch (error) {
      if (error instanceof LeaseLostError || leaseLost) {
        return { outcome: "lease_lost" };
      }

      if (error instanceof AiEngineRequestError && error.code === "AI_DISABLED") {
        const released = await releaseLeaseForAiDisabled(deps.db, {
          jobId: claimed.jobId,
          runId: claimed.run.id,
          retryEpoch: input.retryEpoch,
          attemptNumber: claimed.attemptNumber,
          leaseToken,
        });
        return released
          ? { outcome: "deferred_ai_disabled", status: "queued" }
          : { outcome: "lease_lost" };
      }

      const errorCode =
        error instanceof AiEngineRequestError ? error.code : "INDEX_REBUILD_FAILED";
      const errorMessage =
        error instanceof AiEngineRequestError
          ? error.message
          : error instanceof Error
            ? error.message.slice(0, 500)
            : "Une erreur technique est survenue pendant la réindexation.";
      const retryable = error instanceof AiEngineRequestError ? error.retryable : true;

      const recovery = await deps.db.transaction(async (tx) => {
        const [job] = await tx
          .select()
          .from(backgroundJobs)
          .where(eq(backgroundJobs.id, claimed.jobId))
          .for("update");
        if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
          return "lease_lost" as const;
        }
        const [run] = await tx
          .select()
          .from(aiRuns)
          .where(eq(aiRuns.id, claimed.run.id))
          .for("update");
        if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
          return "lease_lost" as const;
        }

        if (retryable && job.attempts < job.maxAttempts) {
          const nextDispatchSeq = job.dispatchSeq + 1;
          const backoffSeconds = Math.min(30, 2 ** job.attempts);
          await tx
            .update(backgroundJobs)
            .set({
              status: "queued",
              dispatchSeq: nextDispatchSeq,
              leaseToken: null,
              leaseOwner: null,
              leaseExpiresAt: null,
              lastError: errorCode,
              updatedAt: sql`now()`,
            })
            .where(eq(backgroundJobs.id, job.id));

          await tx
            .update(aiRuns)
            .set({ status: "queued", updatedAt: sql`now()` })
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
              bullmqJobId: buildBullMqJobId(run.id, input.retryEpoch, nextDispatchSeq),
              payloadJson: job.payloadJson,
              status: "pending",
              nextAttemptAt: sql`now() + make_interval(secs => ${backoffSeconds})`,
            })
            .onConflictDoNothing();

          return "requeued" as const;
        }

        await tx
          .update(backgroundJobs)
          .set({
            status: "failed",
            leaseToken: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: errorCode,
            updatedAt: sql`now()`,
          })
          .where(eq(backgroundJobs.id, job.id));

        await tx
          .update(aiRuns)
          .set({
            status: "failed",
            errorCode,
            errorMessage,
            completedAt: sql`now()`,
            updatedAt: sql`now()`,
          })
          .where(eq(aiRuns.id, run.id));

        await logAuditEvent(tx, {
          actorId: run.requestedBy,
          action: "ai_run_lifecycle",
          targetType: "ai_run",
          targetId: run.id,
          metadata: {
            lifecycle: "failed",
            workflow: run.workflow,
            errorCode,
            retryEpoch: input.retryEpoch,
            attempts: job.attempts,
          },
        });

        return "failed" as const;
      });

      if (recovery === "lease_lost") return { outcome: "lease_lost" };
      if (recovery === "requeued") return { outcome: "requeued_for_retry", status: "queued" };
      return { outcome: "failed", status: "failed" };
    } finally {
      clearInterval(heartbeat);
    }
  }

  // 3. Load authorized sources and latest durably committed checkpoint for (run_id, retry_epoch).
  const rawSourceIds = Array.isArray(claimed.run.authorizedContextJson.authorizedSourceVersionIds)
    ? claimed.run.authorizedContextJson.authorizedSourceVersionIds.filter(
        (v): v is string => typeof v === "string",
      )
    : [];

  const [{ engineSources, authorizedMap }, latestCheckpoints] = await Promise.all([
    loadAuthorizedSourcesForRun(deps.db, claimed.run.subjectId, rawSourceIds),
    deps.db
      .select()
      .from(aiRunCheckpoints)
      .where(
        and(
          eq(aiRunCheckpoints.runId, claimed.run.id),
          eq(aiRunCheckpoints.retryEpoch, input.retryEpoch),
        ),
      )
      .orderBy(desc(aiRunCheckpoints.checkpointOrder))
      .limit(1),
  ]);

  const latestCheckpoint = latestCheckpoints[0] ?? null;

  if (claimed.run.workflow !== "source_grounding_check") {
    throw new Error(`Unsupported workflow in source_grounding_check path: ${claimed.run.workflow}`);
  }

  const executeInput: EngineExecuteWorkflowInput = {
    run_id: claimed.run.id,
    retry_epoch: input.retryEpoch,
    attempt_number: claimed.attemptNumber,
    workflow: claimed.run.workflow,
    subject_id: claimed.run.subjectId,
    curriculum_version_id: claimed.run.curriculumVersionId,
    requested_by: claimed.run.requestedBy,
    authorized_sources: engineSources,
    diagnostic_note:
      typeof claimed.run.inputRefsJson.diagnosticNote === "string"
        ? claimed.run.inputRefsJson.diagnosticNote
        : null,
    mock_scenario:
      typeof claimed.run.inputRefsJson.mockScenario === "string"
        ? claimed.run.inputRefsJson.mockScenario
        : null,
    foreign_document_version_id:
      typeof claimed.run.inputRefsJson.foreignDocumentVersionId === "string"
        ? claimed.run.inputRefsJson.foreignDocumentVersionId
        : null,
    resume_checkpoint: latestCheckpoint
      ? {
          checkpoint_key: latestCheckpoint.checkpointKey,
          checkpoint_order: latestCheckpoint.checkpointOrder,
          state: latestCheckpoint.stateJson,
        }
      : null,
  };

  // 4. Start fenced lease heartbeat renewal.
  const abortController = new AbortController();
  let leaseLost = false;
  const renewIntervalMs = Math.max(250, Math.floor(deps.env.AI_WORKER_LEASE_MS / 3));
  const heartbeat = setInterval(() => {
    void renewLease(deps.db, claimed.jobId, leaseToken, deps.env.AI_WORKER_LEASE_MS)
      .then((ok) => {
        if (!ok) {
          leaseLost = true;
          abortController.abort(new LeaseLostError());
        }
      })
      .catch(() => {
        // Keep running; next fenced DB write will verify lease ownership.
      });
  }, renewIntervalMs);

  let finalResultFrame: Extract<NdjsonStreamFrame, { frame_type: "result" }> | null = null;

  try {
    for await (const frame of deps.aiEngineClient.executeWorkflow(executeInput, {
      signal: abortController.signal,
      timeoutMs: deps.env.AI_RUN_TIMEOUT_MS,
    })) {
      if (leaseLost || abortController.signal.aborted) {
        throw new LeaseLostError();
      }

      if (frame.frame_type === "checkpoint") {
        await deps.db.transaction(async (tx) => {
          const [job] = await tx
            .select({ status: backgroundJobs.status, leaseToken: backgroundJobs.leaseToken })
            .from(backgroundJobs)
            .where(eq(backgroundJobs.id, claimed.jobId))
            .for("update");
          if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
            throw new LeaseLostError();
          }
          await tx
            .insert(aiRunCheckpoints)
            .values({
              runId: claimed.run.id,
              retryEpoch: input.retryEpoch,
              attemptNumber: claimed.attemptNumber,
              checkpointKey: frame.payload.checkpoint_key,
              checkpointOrder: frame.payload.checkpoint_order,
              frameSchemaVersion: frame.frame_schema_version,
              stateJson: frame.payload.state,
            })
            .onConflictDoNothing();
        });

        if (input.hooks?.afterCheckpointCommitted) {
          await input.hooks.afterCheckpointCommitted(frame.payload.checkpoint_key);
        }

        // Between-steps Kill Switch enforcement: if disabled before final result assembly,
        // stop starting any further AI operations and release the fenced lease cleanly.
        if (
          frame.payload.checkpoint_key !== "result_assembled" &&
          !(await isAiEffectivelyEnabled(deps))
        ) {
          abortController.abort(new Error("AI_DISABLED_MID_RUN"));
          const released = await releaseLeaseForAiDisabled(deps.db, {
            jobId: claimed.jobId,
            runId: claimed.run.id,
            retryEpoch: input.retryEpoch,
            attemptNumber: claimed.attemptNumber,
            leaseToken,
          });
          return released
            ? { outcome: "deferred_ai_disabled", status: "queued" }
            : { outcome: "lease_lost" };
        }
      } else if (frame.frame_type === "event") {
        await deps.db.transaction(async (tx) => {
          const [job] = await tx
            .select({ status: backgroundJobs.status, leaseToken: backgroundJobs.leaseToken })
            .from(backgroundJobs)
            .where(eq(backgroundJobs.id, claimed.jobId))
            .for("update");
          if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
            throw new LeaseLostError();
          }
          await tx
            .insert(aiRunEvents)
            .values({
              runId: claimed.run.id,
              retryEpoch: input.retryEpoch,
              attemptNumber: claimed.attemptNumber,
              seq: frame.seq,
              eventDedupeKey: frame.dedupe_key,
              event: frame.payload.event,
              payload: frame.payload.details,
            })
            .onConflictDoNothing();
        });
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

    // 5. Server-side citation verification (strictly separate from Python schema repair).
    const proposedCitations = finalResultFrame.payload.sources;
    const knownOwners = await loadKnownVersionOwners(
      deps.db,
      proposedCitations.map((c) => c.document_version_id),
    );
    const citationCheck = verifyModelCitations({
      retryEpoch: input.retryEpoch,
      subjectId: claimed.run.subjectId,
      proposedCitations,
      authorizedSources: authorizedMap,
      knownVersionOwners: knownOwners,
    });

    const engineWarnings: AiRunWarning[] = finalResultFrame.payload.warnings.map((w) => ({
      code: w.code,
      message: w.message,
      requiresInstructorReview: w.requires_instructor_review,
    }));
    const mergedWarnings: AiRunWarning[] = [...engineWarnings, ...citationCheck.warnings];
    const rejectedCitations: RejectedAiCitation[] = citationCheck.rejected;

    let finalStatus: AiRunStatus;
    if (finalResultFrame.payload.status === "failed") {
      finalStatus = "failed";
    } else if (
      finalResultFrame.payload.status === "needs_review" ||
      rejectedCitations.length > 0 ||
      mergedWarnings.some((w) => w.requiresInstructorReview)
    ) {
      finalStatus = "needs_review";
    } else {
      finalStatus = "succeeded";
    }

    if (input.hooks?.beforeFinalCommit) {
      await input.hooks.beforeFinalCommit({ jobId: claimed.jobId, leaseToken });
    }

    // 6. Fenced atomic terminal commit in PostgreSQL.
    const meta = finalResultFrame.payload.metadata;
    await deps.db.transaction(async (tx) => {
      const [job] = await tx
        .select()
        .from(backgroundJobs)
        .where(eq(backgroundJobs.id, claimed.jobId))
        .for("update");
      if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
        throw new LeaseLostError();
      }

      const [run] = await tx
        .select()
        .from(aiRuns)
        .where(eq(aiRuns.id, claimed.run.id))
        .for("update");
      if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
        throw new LeaseLostError();
      }

      // Persist ONLY verified citations into ai_run_sources.
      for (const src of citationCheck.verified) {
        await tx
          .insert(aiRunSources)
          .values({
            runId: run.id,
            retryEpoch: input.retryEpoch,
            documentVersionId: src.documentVersionId,
            chunkId: src.chunkId,
            chunkKey: src.chunkKey,
            pageNumber: src.pageNumber,
            section: src.section,
            locationKey: src.locationKey,
            claim: src.claim,
            claimHash: src.claimHash,
            verificationScope: src.verificationScope,
          })
          .onConflictDoNothing();
      }

      // Audit every rejected citation in ai_run_events (never inserted into ai_run_sources).
      for (const [idx, rej] of rejectedCitations.entries()) {
        await tx
          .insert(aiRunEvents)
          .values({
            runId: run.id,
            retryEpoch: input.retryEpoch,
            attemptNumber: claimed.attemptNumber,
            seq: 500 + idx,
            eventDedupeKey: `e${input.retryEpoch}:a${claimed.attemptNumber}:citation_rejected:${idx}`,
            event: "citation_rejected",
            payload: {
              documentVersionId: rej.documentVersionId,
              pageNumber: rej.pageNumber ?? null,
              section: rej.section ?? null,
              reason: rej.reason,
              detail: rej.detail,
            },
          })
          .onConflictDoNothing();
      }

      // Persist epoch-scoped idempotent output on non-failed runs.
      if (finalStatus !== "failed") {
        await tx
          .insert(aiRunOutputs)
          .values({
            runId: run.id,
            retryEpoch: input.retryEpoch,
            outputKey: "primary_result",
            outputType: claimed.run.workflow,
            schemaVersion: meta.schema_version,
            payloadJson: {
              ...finalResultFrame!.payload.data,
              verificationScope: "identity_and_scope_only",
              verifiedCitationCount: citationCheck.verified.length,
              rejectedCitationCount: rejectedCitations.length,
            },
          })
          .onConflictDoNothing();
      }

      await tx
        .update(aiRuns)
        .set({
          status: finalStatus,
          provider: meta.provider,
          model: meta.model,
          runtimeVersion: meta.runtime_version ?? null,
          isMock: meta.is_mock,
          promptVersion: meta.prompt_version,
          schemaVersion: meta.schema_version,
          warningsJson: mergedWarnings,
          rejectedCitationsJson: rejectedCitations,
          errorCode: finalStatus === "failed" ? (finalResultFrame!.payload.error_code ?? "WORKFLOW_FAILED") : null,
          errorMessage:
            finalStatus === "failed"
              ? (finalResultFrame!.payload.error_message ?? "L'exécution du workflow a échoué.")
              : null,
          completedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(aiRuns.id, run.id));

      await tx
        .update(backgroundJobs)
        .set({
          status: finalStatus === "failed" ? "failed" : "completed",
          leaseToken: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: finalStatus === "failed" ? (finalResultFrame!.payload.error_code ?? "WORKFLOW_FAILED") : null,
          updatedAt: sql`now()`,
        })
        .where(eq(backgroundJobs.id, job.id));

      await tx
        .insert(aiRunEvents)
        .values({
          runId: run.id,
          retryEpoch: input.retryEpoch,
          attemptNumber: claimed.attemptNumber,
          seq: 900,
          eventDedupeKey: `e${input.retryEpoch}:a${claimed.attemptNumber}:run_${finalStatus}`,
          event: `run_${finalStatus}`,
          payload: {
            provider: meta.provider,
            model: meta.model,
            isMock: meta.is_mock,
            verifiedCitationsCount: citationCheck.verified.length,
            rejectedCitationsCount: rejectedCitations.length,
            warningsCount: mergedWarnings.length,
          },
        })
        .onConflictDoNothing();

      await logAuditEvent(tx, {
        actorId: run.requestedBy,
        action: "ai_run_lifecycle",
        targetType: "ai_run",
        targetId: run.id,
        metadata: {
          lifecycle: finalStatus,
          workflow: run.workflow,
          retryEpoch: input.retryEpoch,
          attemptNumber: claimed.attemptNumber,
          provider: meta.provider,
          model: meta.model,
          isMock: meta.is_mock,
        },
      });
    });

    return {
      outcome: finalStatus === "failed" ? "failed" : "completed",
      status: finalStatus,
    };
  } catch (error) {
    if (error instanceof LeaseLostError || leaseLost) {
      return { outcome: "lease_lost" };
    }

    // If AI was toggled off mid-execution and the engine rejected with AI_DISABLED, defer durably.
    if (error instanceof AiEngineRequestError && error.code === "AI_DISABLED") {
      const released = await releaseLeaseForAiDisabled(deps.db, {
        jobId: claimed.jobId,
        runId: claimed.run.id,
        retryEpoch: input.retryEpoch,
        attemptNumber: claimed.attemptNumber,
        leaseToken,
      });
      return released
        ? { outcome: "deferred_ai_disabled", status: "queued" }
        : { outcome: "lease_lost" };
    }

    const errorCode =
      error instanceof AiEngineRequestError ? error.code : "WORKER_EXECUTION_ERROR";
    const errorMessage =
      error instanceof AiEngineRequestError
        ? error.message
        : "Une erreur technique est survenue pendant l'exécution IA.";
    const retryable = error instanceof AiEngineRequestError ? error.retryable : true;

    const recovery = await deps.db.transaction(async (tx) => {
      const [job] = await tx
        .select()
        .from(backgroundJobs)
        .where(eq(backgroundJobs.id, claimed.jobId))
        .for("update");
      if (!job || job.status !== "running" || job.leaseToken !== leaseToken) {
        return "lease_lost" as const;
      }

      const [run] = await tx
        .select()
        .from(aiRuns)
        .where(eq(aiRuns.id, claimed.run.id))
        .for("update");
      if (!run || run.status !== "running" || run.retryEpoch !== input.retryEpoch) {
        return "lease_lost" as const;
      }

      if (retryable && job.attempts < job.maxAttempts) {
        const nextDispatchSeq = job.dispatchSeq + 1;
        const backoffSeconds = Math.min(30, 2 ** job.attempts);
        await tx
          .update(backgroundJobs)
          .set({
            status: "queued",
            dispatchSeq: nextDispatchSeq,
            leaseToken: null,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastError: errorCode,
            updatedAt: sql`now()`,
          })
          .where(eq(backgroundJobs.id, job.id));

        await tx
          .update(aiRuns)
          .set({ status: "queued", updatedAt: sql`now()` })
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
            bullmqJobId: buildBullMqJobId(run.id, input.retryEpoch, nextDispatchSeq),
            payloadJson: job.payloadJson,
            status: "pending",
            nextAttemptAt: sql`now() + make_interval(secs => ${backoffSeconds})`,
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
            payload: { errorCode, attempts: job.attempts, maxAttempts: job.maxAttempts },
          })
          .onConflictDoNothing();

        return "requeued" as const;
      }

      await tx
        .update(backgroundJobs)
        .set({
          status: "failed",
          leaseToken: null,
          leaseOwner: null,
          leaseExpiresAt: null,
          lastError: errorCode,
          updatedAt: sql`now()`,
        })
        .where(eq(backgroundJobs.id, job.id));

      await tx
        .update(aiRuns)
        .set({
          status: "failed",
          errorCode,
          errorMessage,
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
          payload: { errorCode, attempts: job.attempts, maxAttempts: job.maxAttempts },
        })
        .onConflictDoNothing();

      await logAuditEvent(tx, {
        actorId: run.requestedBy,
        action: "ai_run_lifecycle",
        targetType: "ai_run",
        targetId: run.id,
        metadata: {
          lifecycle: "failed",
          errorCode,
          retryEpoch: input.retryEpoch,
          attempts: job.attempts,
        },
      });

      return "failed" as const;
    });

    if (recovery === "lease_lost") return { outcome: "lease_lost" };
    if (recovery === "requeued") return { outcome: "requeued_for_retry", status: "queued" };
    return { outcome: "failed", status: "failed" };
  } finally {
    clearInterval(heartbeat);
  }
}
