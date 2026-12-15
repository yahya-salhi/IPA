import { readFile } from "node:fs/promises";
import path from "node:path";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type {
  EmbeddingIdentity,
  SourceIndexStatusResponse,
  TriggerReindexRequest,
  TriggerReindexResponse,
} from "@ipa/contracts";
import type { Logger } from "pino";
import type { Db } from "../db/client.js";
import {
  aiRunEvents,
  aiRuns,
  backgroundJobs,
  curriculumVersionSources,
  curriculumVersions,
  instructorAmendments,
  jobOutbox,
  sourceDocumentVersions,
  sourceDocuments,
} from "../db/schema.js";
import {
  chunkInstructorAmendment,
  chunkOfficialParsedDocument,
  type DraftSourceChunk,
} from "../domain/chunker.js";
import {
  describeEmbeddingMismatch,
  embeddingIdentitiesEqual,
} from "../domain/embedding-identity.js";
import type { WorkerConfigEnv } from "../env.js";
import { AppError } from "../http/errors.js";
import { AiEngineRequestError, type AiEngineClient } from "../ports/ai-engine-client.js";
import type { AiRunQueue } from "../ports/ai-queue.js";
import type { SourceParser } from "../ports/source-parser.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  cleanupAbandonedStagingGeneration,
  ensureManifestForSubject,
  getManifestBySubjectId,
  markManifestReembedRequired,
  releaseFailedManifestLease,
  renewManifestIndexingLease,
  stageSourceChunksBatch,
  type SourceIndexManifestRow,
} from "../repositories/source-index-repository.js";
import {
  assertAiAvailable,
  evaluateEffectiveAiAvailability,
  readRuntimeToggle,
} from "./ai-status-service.js";
import { logAuditEvent } from "./audit-service.js";
import { resolveStorageRoot } from "./storage-paths.js";
import { assertSubjectAccess } from "./subject-access.js";

export interface SourceIndexingServiceDeps {
  env: WorkerConfigEnv;
  db: Db;
  logger: Logger;
  parser: SourceParser;
  aiEngineClient: AiEngineClient;
  aiQueue: AiRunQueue;
}

export interface ExecuteIndexRebuildHooks {
  afterLeaseClaimed?: (info: {
    manifestId: string;
    generation: number;
    fencingToken: bigint;
    leaseToken: string;
  }) => Promise<void>;
  afterStagingBatch?: (info: {
    manifestId: string;
    generation: number;
    fencingToken: bigint;
    leaseToken: string;
    stagedCount: number;
  }) => Promise<void>;
  beforeActivate?: (info: {
    manifestId: string;
    generation: number;
    fencingToken: bigint;
    leaseToken: string;
  }) => Promise<void>;
}

export interface ExecuteIndexRebuildResult {
  manifestId: string;
  activeGeneration: number;
  chunkCount: number;
  officialDocumentVersionCount: number;
  approvedAmendmentCount: number;
  embeddingIdentity: EmbeddingIdentity;
}

const EMBED_BATCH_SIZE = 32;

function buildBullMqJobId(runId: string, retryEpoch: number, dispatchSeq: number): string {
  return `${runId}:e${retryEpoch}:a${dispatchSeq}`;
}

export function extractManifestEmbeddingIdentity(
  manifest: SourceIndexManifestRow | null,
): EmbeddingIdentity | null {
  if (
    !manifest ||
    !manifest.embeddingProvider ||
    !manifest.embeddingModel ||
    !manifest.embeddingDimensions
  ) {
    return null;
  }
  return {
    provider: manifest.embeddingProvider,
    model: manifest.embeddingModel,
    modelDigest: manifest.embeddingModelDigest ?? null,
    dimensions: manifest.embeddingDimensions,
    isMock: manifest.isMock,
  };
}

export async function probeActiveEmbeddingIdentity(deps: {
  env: WorkerConfigEnv;
  db: Db;
  aiEngineClient: AiEngineClient;
}): Promise<EmbeddingIdentity | null> {
  if (!deps.env.AI_ENABLED) return null;
  const [runtime, health] = await Promise.all([
    readRuntimeToggle(deps.db),
    deps.aiEngineClient.getHealth(),
  ]);
  const evaluated = evaluateEffectiveAiAvailability({
    envApiEnabled: deps.env.AI_ENABLED,
    engineReachable: health.reachable,
    envEngineEnabled: health.aiEngineEnabled,
    runtimeEnabled: runtime.aiEnabled,
  });
  if (!evaluated.effectiveEnabled || health.providerHealth.status !== "healthy") {
    return null;
  }
  try {
    const res = await deps.aiEngineClient.embedTexts(["ipa_embedding_identity_probe"]);
    return {
      provider: res.provider,
      model: res.model,
      modelDigest: res.model_digest,
      dimensions: res.dimensions,
      isMock: res.is_mock,
    };
  } catch {
    return null;
  }
}

export async function getSourceIndexStatus(
  deps: Pick<SourceIndexingServiceDeps, "env" | "db" | "aiEngineClient">,
  input: { actorId: string; subjectId: string },
): Promise<SourceIndexStatusResponse> {
  await assertSubjectAccess(deps.db, input.actorId, input.subjectId);

  const [manifest, activeProviderIdentity] = await Promise.all([
    getManifestBySubjectId(deps.db, input.subjectId),
    probeActiveEmbeddingIdentity(deps),
  ]);

  const indexedIdentity = extractManifestEmbeddingIdentity(manifest);
  const mismatch =
    manifest !== null &&
    manifest.activeGeneration > 0 &&
    indexedIdentity !== null &&
    activeProviderIdentity !== null &&
    !embeddingIdentitiesEqual(indexedIdentity, activeProviderIdentity);

  if (mismatch && manifest.status === "indexed") {
    const diffs = describeEmbeddingMismatch(indexedIdentity, activeProviderIdentity);
    await markManifestReembedRequired(
      deps.db,
      input.subjectId,
      `EMBEDDING_MODEL_MISMATCH: ${diffs.join(", ")}`,
    );
  }

  const effectiveStatus =
    mismatch && manifest?.status === "indexed"
      ? "reembed_required"
      : (manifest?.status ?? "pending");

  return {
    subjectId: input.subjectId,
    manifestId: manifest?.id ?? null,
    status: effectiveStatus,
    activeGeneration: manifest?.activeGeneration ?? 0,
    nextGeneration: manifest?.nextGeneration ?? 1,
    chunkCount: manifest?.chunkCount ?? 0,
    embeddingIdentity: indexedIdentity,
    activeProviderEmbeddingIdentity: activeProviderIdentity,
    reembedRequired: effectiveStatus === "reembed_required" || mismatch,
    lastError: manifest?.lastError ?? null,
    indexedAt: manifest?.indexedAt?.toISOString() ?? null,
    updatedAt: manifest?.updatedAt?.toISOString() ?? null,
  };
}

export async function enqueueSubjectReindex(
  deps: Pick<SourceIndexingServiceDeps, "env" | "db" | "logger" | "aiEngineClient" | "aiQueue">,
  input: {
    actorId: string;
    subjectId: string;
    body: TriggerReindexRequest;
    idempotencyKey?: string;
    publishOutbox: () => Promise<unknown>;
  },
): Promise<TriggerReindexResponse> {
  // 1. Authorization first (uniform 403 across Formateurs).
  await assertSubjectAccess(deps.db, input.actorId, input.subjectId);

  // 2. Enforce two-layer AI kill switch before creating a reindex run.
  await assertAiAvailable(deps);

  const normalizedIdempotencyKey = input.idempotencyKey?.trim() || null;
  if (normalizedIdempotencyKey) {
    const existing = await deps.db
      .select()
      .from(aiRuns)
      .where(
        and(
          eq(aiRuns.requestedBy, input.actorId),
          eq(aiRuns.workflow, "source_index_rebuild"),
          eq(aiRuns.idempotencyKey, normalizedIdempotencyKey),
        ),
      );
    if (existing[0]) {
      return {
        runId: existing[0].id,
        status: existing[0].status,
        retryEpoch: existing[0].retryEpoch,
        workflow: "source_index_rebuild",
        replayed: true,
      };
    }
  }

  // 3. Require at least one approved curriculum version for this subject.
  const [approvedVersion] = await deps.db
    .select({ id: curriculumVersions.id })
    .from(curriculumVersions)
    .where(
      and(
        eq(curriculumVersions.subjectId, input.subjectId),
        eq(curriculumVersions.status, "approved"),
      ),
    )
    .orderBy(desc(curriculumVersions.versionNumber))
    .limit(1);

  if (!approvedVersion) {
    throw new AppError(
      409,
      "CURRICULUM_NOT_APPROVED",
      "Un programme officiel approuvé est requis avant l'indexation des sources.",
    );
  }

  await ensureManifestForSubject(deps.db, input.subjectId);

  const created = await deps.db.transaction(async (tx) => {
    const [run] = await tx
      .insert(aiRuns)
      .values({
        workflow: "source_index_rebuild",
        subjectId: input.subjectId,
        curriculumVersionId: approvedVersion.id,
        requestedBy: input.actorId,
        status: "queued",
        retryEpoch: 1,
        attemptNumber: 0,
        maxAttempts: deps.env.AI_RUN_MAX_ATTEMPTS,
        idempotencyKey: normalizedIdempotencyKey,
        authorizedContextJson: {
          subjectId: input.subjectId,
          curriculumVersionId: approvedVersion.id,
          requestedBy: input.actorId,
        },
        inputRefsJson: {
          subjectId: input.subjectId,
          reason: input.body.reason ?? null,
          forceReembed: input.body.forceReembed,
        },
      })
      .returning();

    if (!run) {
      throw new Error("Insertion ai_runs (source_index_rebuild) sans ligne retournée.");
    }

    const [job] = await tx
      .insert(backgroundJobs)
      .values({
        runId: run.id,
        retryEpoch: 1,
        jobType: "source_index_rebuild",
        payloadJson: { runId: run.id, retryEpoch: 1, workflow: "source_index_rebuild" },
        status: "queued",
        attempts: 0,
        maxAttempts: deps.env.AI_RUN_MAX_ATTEMPTS,
        dispatchSeq: 1,
      })
      .returning();

    if (!job) {
      throw new Error("Insertion background_jobs (source_index_rebuild) sans ligne retournée.");
    }

    await tx.insert(jobOutbox).values({
      backgroundJobId: job.id,
      runId: run.id,
      retryEpoch: 1,
      dispatchSeq: 1,
      queueName: "ai-runs",
      jobName: "source_index_rebuild",
      bullmqJobId: buildBullMqJobId(run.id, 1, 1),
      payloadJson: { runId: run.id, retryEpoch: 1, workflow: "source_index_rebuild" },
      status: "pending",
    });

    await tx.insert(aiRunEvents).values({
      runId: run.id,
      retryEpoch: 1,
      attemptNumber: 0,
      seq: 0,
      eventDedupeKey: "e1:reindex_queued",
      event: "reindex_queued",
      payload: {
        subjectId: input.subjectId,
        forceReembed: input.body.forceReembed,
        reason: input.body.reason ?? null,
      },
    });

    await logAuditEvent(tx, {
      actorId: input.actorId,
      action: "ai_run_lifecycle",
      targetType: "ai_run",
      targetId: run.id,
      metadata: {
        lifecycle: "queued",
        workflow: "source_index_rebuild",
        subjectId: input.subjectId,
        retryEpoch: 1,
      },
    });

    return run;
  });

  try {
    await input.publishOutbox();
  } catch (error) {
    deps.logger.warn(
      { err: error, runId: created.id },
      "Best-effort outbox publish after reindex enqueue failed; worker sweep will recover",
    );
  }

  return {
    runId: created.id,
    status: created.status,
    retryEpoch: created.retryEpoch,
    workflow: "source_index_rebuild",
    replayed: false,
  };
}

/**
 * Executes a full generational rebuild of `source_chunks` for a subject:
 * 1. Claims monotonic `(generation, fencingToken, leaseToken)` on `source_index_manifests`.
 * 2. Parses approved official documents (via Python parser port) and chunks approved amendments.
 * 3. Embeds in batches via credential-free Python `/embeddings`, asserting uniform 5-tuple identity.
 * 4. Stages chunks under fenced `staging` GUC, then atomically activates & purges old generations
 *    under constant `activation` GUC.
 * 5. On any error, preserves previously active generation intact and cleans abandoned staging rows.
 */
export async function executeSourceIndexRebuild(
  deps: Pick<SourceIndexingServiceDeps, "env" | "db" | "logger" | "parser" | "aiEngineClient">,
  input: {
    subjectId: string;
    indexingJobId?: string | null;
    leaseOwner: string;
    signal?: AbortSignal;
    hooks?: ExecuteIndexRebuildHooks;
  },
): Promise<ExecuteIndexRebuildResult> {
  const claimed = await claimManifestIndexingLease(deps.db, {
    subjectId: input.subjectId,
    leaseOwner: input.leaseOwner,
    leaseMs: deps.env.AI_WORKER_LEASE_MS,
    indexingJobId: input.indexingJobId ?? null,
  });

  if (!claimed) {
    throw new AiEngineRequestError(
      "MANIFEST_LEASE_BUSY",
      "Une autre indexation est déjà en cours pour cette matière.",
      409,
      true,
    );
  }

  // Clean up any previously abandoned expired staging attempt in its own isolated TX.
  if (claimed.previousAbandonedAttempt) {
    await cleanupAbandonedStagingGeneration(deps.db, {
      manifestId: claimed.manifestId,
      abandonedGeneration: claimed.previousAbandonedAttempt.generation,
      abandonedFencingToken: claimed.previousAbandonedAttempt.fencingToken,
    });
  }

  if (input.hooks?.afterLeaseClaimed) {
    await input.hooks.afterLeaseClaimed({
      manifestId: claimed.manifestId,
      generation: claimed.generation,
      fencingToken: claimed.fencingToken,
      leaseToken: claimed.leaseToken,
    });
  }

  const renewIntervalMs = Math.max(250, Math.floor(deps.env.AI_WORKER_LEASE_MS / 3));
  let leaseLost = false;
  const heartbeat = setInterval(() => {
    void renewManifestIndexingLease(deps.db, {
      manifestId: claimed.manifestId,
      leaseToken: claimed.leaseToken,
      fencingToken: claimed.fencingToken,
      leaseMs: deps.env.AI_WORKER_LEASE_MS,
    })
      .then((ok) => {
        if (!ok) leaseLost = true;
      })
      .catch(() => {
        // Next fenced write verifies lease ownership at DB level.
      });
  }, renewIntervalMs);

  let activated = false;

  try {
    // 1. Load approved official source document versions linked to approved curriculum versions.
    const approvedCurriculumRows = await deps.db
      .select({ id: curriculumVersions.id })
      .from(curriculumVersions)
      .where(
        and(
          eq(curriculumVersions.subjectId, input.subjectId),
          eq(curriculumVersions.status, "approved"),
        ),
      );
    const approvedVersionIds = approvedCurriculumRows.map((row) => row.id);
    if (approvedVersionIds.length === 0) {
      throw new AiEngineRequestError(
        "CURRICULUM_NOT_APPROVED",
        "Aucune version officielle approuvée disponible pour l'indexation.",
        409,
        false,
      );
    }

    const officialSourceRows = await deps.db
      .selectDistinct({
        documentVersionId: sourceDocumentVersions.id,
        category: sourceDocuments.category,
        storageKey: sourceDocumentVersions.storageKey,
        originalFilename: sourceDocumentVersions.originalFilename,
        fallbackFilename: sourceDocuments.originalFilename,
        mimeType: sourceDocumentVersions.mimeType,
        fallbackMimeType: sourceDocuments.mimeType,
      })
      .from(curriculumVersionSources)
      .innerJoin(
        sourceDocumentVersions,
        eq(curriculumVersionSources.sourceDocumentVersionId, sourceDocumentVersions.id),
      )
      .innerJoin(sourceDocuments, eq(sourceDocumentVersions.documentId, sourceDocuments.id))
      .where(
        and(
          inArray(curriculumVersionSources.curriculumVersionId, approvedVersionIds),
          eq(sourceDocuments.subjectId, input.subjectId),
        ),
      );

    // 2. Load current approved, non-superseded instructor amendments (both formateur & apprenant).
    // Live approval/compatibility/visibility checks still run at retrieval time; indexing never grants access.
    const approvedAmendments = await deps.db
      .select()
      .from(instructorAmendments)
      .where(
        and(
          eq(instructorAmendments.subjectId, input.subjectId),
          eq(instructorAmendments.lifecycleStatus, "approved"),
          isNull(instructorAmendments.supersededById),
        ),
      );

    const storageRoot = resolveStorageRoot(deps.env.STORAGE_ROOT);
    const draftChunks: DraftSourceChunk[] = [];

    for (const src of officialSourceRows) {
      if (leaseLost || input.signal?.aborted) {
        throw new AiEngineRequestError(
          "STALE_INDEXING_LEASE",
          "Le bail d'indexation a expiré pendant la lecture des sources.",
          409,
          true,
        );
      }
      const filename = src.originalFilename ?? src.fallbackFilename;
      const mimeType = src.mimeType ?? src.fallbackMimeType;
      const filePath = path.resolve(storageRoot, src.storageKey);
      const bytes = await readFile(filePath);
      const parsed = await deps.parser.parse({
        filename,
        bytes,
        maxPages: mimeType === "application/pdf" ? deps.env.MAX_PAGES : undefined,
      });
      const chunks = chunkOfficialParsedDocument({
        documentVersionId: src.documentVersionId,
        documentCategory: src.category,
        originalFilename: filename,
        parsed,
      });
      draftChunks.push(...chunks);
    }

    for (const amendment of approvedAmendments) {
      const chunks = chunkInstructorAmendment({
        amendmentId: amendment.id,
        versionNumber: amendment.versionNumber,
        amendmentKind: amendment.kind,
        pinnedCurriculumVersionId: amendment.pinnedCurriculumVersionId,
        visibility: amendment.visibility,
        title: amendment.title,
        content: amendment.content,
        reason: amendment.reason,
      });
      draftChunks.push(...chunks);
    }

    if (draftChunks.length === 0) {
      throw new AiEngineRequestError(
        "NO_INDEXABLE_CONTENT",
        "Aucun contenu exploitable n'a pu être extrait pour cette matière.",
        422,
        false,
      );
    }

    // 3. Embed & stage chunks in batches, enforcing a single consistent 5-tuple EmbeddingIdentity.
    let runIdentity: EmbeddingIdentity | null = null;
    let stagedCount = 0;

    for (let offset = 0; offset < draftChunks.length; offset += EMBED_BATCH_SIZE) {
      if (leaseLost || input.signal?.aborted) {
        throw new AiEngineRequestError(
          "STALE_INDEXING_LEASE",
          "Le bail d'indexation a été perdu pendant la vectorisation.",
          409,
          true,
        );
      }

      const batch = draftChunks.slice(offset, offset + EMBED_BATCH_SIZE);
      const embedRes = await deps.aiEngineClient.embedTexts(
        batch.map((c) => c.content),
        { signal: input.signal, timeoutMs: deps.env.AI_RUN_TIMEOUT_MS },
      );

      const batchIdentity: EmbeddingIdentity = {
        provider: embedRes.provider,
        model: embedRes.model,
        modelDigest: embedRes.model_digest,
        dimensions: embedRes.dimensions,
        isMock: embedRes.is_mock,
      };

      if (runIdentity === null) {
        runIdentity = batchIdentity;
      } else if (!embeddingIdentitiesEqual(runIdentity, batchIdentity)) {
        throw new AiEngineRequestError(
          "EMBEDDING_IDENTITY_DRIFT_MID_BUILD",
          "L'identité du modèle d'embedding a changé en cours d'indexation ; génération annulée.",
          409,
          true,
        );
      }

      await stageSourceChunksBatch(deps.db, {
        manifestId: claimed.manifestId,
        subjectId: input.subjectId,
        generation: claimed.generation,
        leaseToken: claimed.leaseToken,
        fencingToken: claimed.fencingToken,
        embeddingIdentity: batchIdentity,
        items: batch.map((chunk, idx) => ({
          chunk,
          embedding: embedRes.vectors[idx]!,
        })),
      });

      stagedCount += batch.length;
      if (input.hooks?.afterStagingBatch) {
        await input.hooks.afterStagingBatch({
          manifestId: claimed.manifestId,
          generation: claimed.generation,
          fencingToken: claimed.fencingToken,
          leaseToken: claimed.leaseToken,
          stagedCount,
        });
      }
    }

    if (!runIdentity) {
      throw new AiEngineRequestError(
        "NO_INDEXABLE_CONTENT",
        "Aucun vecteur d'embedding généré.",
        422,
        false,
      );
    }

    if (input.hooks?.beforeActivate) {
      await input.hooks.beforeActivate({
        manifestId: claimed.manifestId,
        generation: claimed.generation,
        fencingToken: claimed.fencingToken,
        leaseToken: claimed.leaseToken,
      });
    }

    // 4. Atomic activation + old-generation purge under single constant 'activation' GUC.
    const activation = await activateStagedGeneration(deps.db, {
      manifestId: claimed.manifestId,
      generation: claimed.generation,
      leaseToken: claimed.leaseToken,
      fencingToken: claimed.fencingToken,
      expectedChunkCount: stagedCount,
      embeddingIdentity: runIdentity,
    });
    activated = true;

    return {
      manifestId: claimed.manifestId,
      activeGeneration: activation.activeGeneration,
      chunkCount: activation.chunkCount,
      officialDocumentVersionCount: officialSourceRows.length,
      approvedAmendmentCount: approvedAmendments.length,
      embeddingIdentity: runIdentity,
    };
  } catch (error) {
    if (!activated) {
      const msg = error instanceof Error ? error.message : "INDEXING_FAILED";
      await releaseFailedManifestLease(deps.db, {
        manifestId: claimed.manifestId,
        leaseToken: claimed.leaseToken,
        fencingToken: claimed.fencingToken,
        generation: claimed.generation,
        errorMessage: msg,
      }).catch((cleanupErr) => {
        deps.logger.warn(
          { err: cleanupErr, manifestId: claimed.manifestId },
          "Best-effort failed-lease cleanup failed; reaper sweep will recover",
        );
      });
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
}
