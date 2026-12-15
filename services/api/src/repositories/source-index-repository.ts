import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { EmbeddingIdentity } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { sourceChunks, sourceIndexManifests } from "../db/schema.js";
import type { DraftSourceChunk } from "../domain/chunker.js";
import { formatVectorLiteral } from "../domain/embedding-identity.js";

export type IndexingTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type IndexingOperation = "staging" | "activation" | "reaper_cleanup";

export type IndexingTxContext =
  | {
      op: "staging" | "activation";
      leaseToken: string;
      fencingToken: bigint;
    }
  | {
      op: "reaper_cleanup";
      cleanupGeneration: number;
      cleanupFencingToken: bigint;
    };

export type SourceIndexManifestRow = typeof sourceIndexManifests.$inferSelect;

export interface ClaimedManifestLease {
  manifestId: string;
  subjectId: string;
  generation: number;
  fencingToken: bigint;
  leaseToken: string;
  leaseOwner: string;
  leaseExpiresAt: Date;
  previousAbandonedAttempt: {
    generation: number;
    fencingToken: bigint;
  } | null;
}

const txContextInitialized = new WeakSet<object>();

/**
 * Centralized indexing GUC context helper (Ticket 07 Section 3.C).
 *
 * Sets `ipa.indexing_op`, `ipa.indexing_lease_token`, and `ipa.indexing_fencing_token`
 * (or `ipa.cleanup_generation` / `ipa.cleanup_fencing_token` for `reaper_cleanup`)
 * exactly ONCE per database transaction using transaction-local `set_config(..., true)`.
 *
 * TRUST BOUNDARY NOTE:
 * Single-assignment GUC immutability is an APPLICATION-ENFORCED REPOSITORY INVARIANT
 * (guarded here via `txContextInitialized`), NOT a PostgreSQL privilege boundary against
 * a privileged database role calling `set_config()` directly. Database-side fail-closed
 * protection comes from `source_chunks_commit_fence` (DEFERRABLE INITIALLY DEFERRED),
 * which aborts `COMMIT` if any GUC is mutated inconsistently mid-transaction.
 */
export async function setIndexingTxContext(
  tx: IndexingTx,
  context: IndexingTxContext,
): Promise<void> {
  if (txContextInitialized.has(tx)) {
    throw new Error(
      "INDEXING_TX_CONTEXT_ALREADY_SET: indexing GUCs may be set only once per transaction.",
    );
  }
  txContextInitialized.add(tx);

  if (context.op === "reaper_cleanup") {
    await tx.execute(sql`
      SELECT
        set_config('ipa.indexing_op', 'reaper_cleanup', true),
        set_config('ipa.cleanup_generation', ${String(context.cleanupGeneration)}, true),
        set_config('ipa.cleanup_fencing_token', ${context.cleanupFencingToken.toString()}, true)
    `);
    return;
  }

  await tx.execute(sql`
    SELECT
      set_config('ipa.indexing_op', ${context.op}, true),
      set_config('ipa.indexing_lease_token', ${context.leaseToken}, true),
      set_config('ipa.indexing_fencing_token', ${context.fencingToken.toString()}, true)
  `);
}

export async function ensureManifestForSubject(
  db: Db,
  subjectId: string,
): Promise<SourceIndexManifestRow> {
  // C2 Conflict 2 Option A1: explicit single-column INSERT (subject_id) so PG17 column-level
  // INSERT (subject_id) privilege on source_index_manifests succeeds for both ipa_api and ipa_worker.
  await db.execute(sql`
    INSERT INTO public.source_index_manifests (subject_id)
    VALUES (${subjectId}::uuid)
    ON CONFLICT (subject_id) DO NOTHING
  `);

  const [row] = await db
    .select()
    .from(sourceIndexManifests)
    .where(eq(sourceIndexManifests.subjectId, subjectId));
  if (!row) {
    throw new Error(`Unable to ensure source_index_manifests row for subject ${subjectId}.`);
  }
  return row;
}

export async function getManifestBySubjectId(
  db: Db,
  subjectId: string,
): Promise<SourceIndexManifestRow | null> {
  const [row] = await db
    .select()
    .from(sourceIndexManifests)
    .where(eq(sourceIndexManifests.subjectId, subjectId));
  return row ?? null;
}

/**
 * Claims an exclusive monotonic generational lease on a subject's manifest.
 * Returns `null` if another live lease is currently active (never preempts a live worker).
 * If a previous lease expired, atomically advances fencing token + generation so the
 * expired worker is fenced out, and returns `previousAbandonedAttempt` for separate cleanup.
 */
export async function claimManifestIndexingLease(
  db: Db,
  input: {
    subjectId: string;
    leaseOwner: string;
    leaseMs: number;
    indexingJobId?: string | null;
  },
): Promise<ClaimedManifestLease | null> {
  await ensureManifestForSubject(db, input.subjectId);
  const leaseSeconds = Math.max(1, Math.ceil(input.leaseMs / 1000));
  const leaseToken = randomUUID();

  return db.transaction(async (tx) => {
    const [manifest] = await tx
      .select()
      .from(sourceIndexManifests)
      .where(eq(sourceIndexManifests.subjectId, input.subjectId))
      .for("update");
    if (!manifest) {
      return null;
    }

    const [clockRow] = await tx.execute<{ is_live: boolean }>(sql`
      SELECT (
        indexing_lease_token IS NOT NULL
        AND indexing_lease_expires_at > clock_timestamp()
      ) AS is_live
      FROM source_index_manifests
      WHERE id = ${manifest.id}::uuid
    `);
    if (clockRow?.is_live) {
      return null;
    }

    const previousAbandonedAttempt =
      manifest.leasedGeneration !== null && manifest.activeFencingToken > 0n
        ? {
            generation: manifest.leasedGeneration,
            fencingToken: manifest.activeFencingToken,
          }
        : null;

    const generation = manifest.nextGeneration;
    const nextGeneration = generation + 1;
    const fencingToken = manifest.activeFencingToken + 1n;

    const [updated] = await tx
      .update(sourceIndexManifests)
      .set({
        leasedGeneration: generation,
        nextGeneration,
        activeFencingToken: fencingToken,
        indexingLeaseToken: leaseToken,
        indexingLeaseOwner: input.leaseOwner,
        indexingLeaseExpiresAt: sql`clock_timestamp() + make_interval(secs => ${leaseSeconds})`,
        indexingJobId: input.indexingJobId ?? null,
        status: "indexing",
        lastError: null,
        updatedAt: sql`clock_timestamp()`,
      })
      .where(eq(sourceIndexManifests.id, manifest.id))
      .returning();

    if (!updated || !updated.indexingLeaseExpiresAt) {
      return null;
    }

    return {
      manifestId: updated.id,
      subjectId: updated.subjectId,
      generation,
      fencingToken,
      leaseToken,
      leaseOwner: input.leaseOwner,
      leaseExpiresAt: updated.indexingLeaseExpiresAt,
      previousAbandonedAttempt,
    };
  });
}

export async function renewManifestIndexingLease(
  db: Db,
  input: {
    manifestId: string;
    leaseToken: string;
    fencingToken: bigint;
    leaseMs: number;
  },
): Promise<boolean> {
  const leaseSeconds = Math.max(1, Math.ceil(input.leaseMs / 1000));
  const updated = await db
    .update(sourceIndexManifests)
    .set({
      indexingLeaseExpiresAt: sql`clock_timestamp() + make_interval(secs => ${leaseSeconds})`,
      updatedAt: sql`clock_timestamp()`,
    })
    .where(
      and(
        eq(sourceIndexManifests.id, input.manifestId),
        eq(sourceIndexManifests.indexingLeaseToken, input.leaseToken),
        eq(sourceIndexManifests.activeFencingToken, input.fencingToken),
        sql`${sourceIndexManifests.indexingLeaseExpiresAt} > clock_timestamp()`,
      ),
    )
    .returning({ id: sourceIndexManifests.id });
  return updated.length > 0;
}

export interface StagedChunkWithEmbedding {
  chunk: DraftSourceChunk;
  embedding: readonly number[];
}

export async function stageSourceChunksBatch(
  db: Db,
  input: {
    manifestId: string;
    subjectId: string;
    generation: number;
    leaseToken: string;
    fencingToken: bigint;
    embeddingIdentity: EmbeddingIdentity;
    items: readonly StagedChunkWithEmbedding[];
  },
): Promise<string[]> {
  if (input.items.length === 0) return [];

  return db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT id FROM source_index_manifests WHERE id = ${input.manifestId} FOR KEY SHARE
    `);
    await setIndexingTxContext(tx, {
      op: "staging",
      leaseToken: input.leaseToken,
      fencingToken: input.fencingToken,
    });

    const insertedIds: string[] = [];
    for (const item of input.items) {
      const vectorLiteral = formatVectorLiteral(item.embedding);
      const [inserted] = await tx.execute<{ id: string }>(sql`
        INSERT INTO source_chunks (
          manifest_id,
          index_generation,
          staging_fencing_token,
          is_active,
          subject_id,
          origin,
          source_kind,
          document_version_id,
          document_category,
          amendment_id,
          amendment_kind,
          pinned_curriculum_version_id,
          visibility,
          chunk_index,
          element_kind,
          page_number,
          section,
          location,
          content,
          content_sha256,
          embedding,
          embedding_provider,
          embedding_model,
          embedding_model_digest,
          embedding_dimensions,
          is_mock,
          metadata_json
        ) VALUES (
          ${input.manifestId}::uuid,
          ${input.generation}::int,
          ${input.fencingToken.toString()}::bigint,
          false,
          ${input.subjectId}::uuid,
          ${item.chunk.origin},
          ${item.chunk.sourceKind},
          ${item.chunk.documentVersionId}::uuid,
          ${item.chunk.documentCategory},
          ${item.chunk.amendmentId}::uuid,
          ${item.chunk.amendmentKind},
          ${item.chunk.pinnedCurriculumVersionId}::uuid,
          ${item.chunk.visibility},
          ${item.chunk.chunkIndex}::int,
          ${item.chunk.elementKind},
          ${item.chunk.pageNumber}::int,
          ${item.chunk.section},
          ${item.chunk.location},
          ${item.chunk.content},
          ${item.chunk.contentSha256},
          ${vectorLiteral}::vector,
          ${input.embeddingIdentity.provider},
          ${input.embeddingIdentity.model},
          ${input.embeddingIdentity.modelDigest},
          ${input.embeddingIdentity.dimensions}::int,
          ${input.embeddingIdentity.isMock},
          ${JSON.stringify(item.chunk.metadataJson)}::jsonb
        )
        RETURNING id
      `);
      if (inserted?.id) {
        insertedIds.push(inserted.id);
      }
    }
    return insertedIds;
  });
}

/**
 * Atomically activates a staged generation and purges previously active generations
 * inside a SINGLE PostgreSQL transaction with constant `ipa.indexing_op = 'activation'`.
 * Never introduces `activation_purge`. Any trigger/lease failure aborts and leaves the
 * previously active generation completely intact.
 */
export async function activateStagedGeneration(
  db: Db,
  input: {
    manifestId: string;
    generation: number;
    leaseToken: string;
    fencingToken: bigint;
    expectedChunkCount: number;
    embeddingIdentity: EmbeddingIdentity;
    /** Test-only hook invoked after activation+purge statements, strictly before COMMIT. */
    beforeCommitHook?: (tx: IndexingTx) => Promise<void>;
  },
): Promise<{ activeGeneration: number; chunkCount: number }> {
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(sourceIndexManifests)
      .where(eq(sourceIndexManifests.id, input.manifestId))
      .for("update");
    if (!locked) {
      throw new Error("MANIFEST_NOT_FOUND");
    }

    await setIndexingTxContext(tx, {
      op: "activation",
      leaseToken: input.leaseToken,
      fencingToken: input.fencingToken,
    });

    // 1. Deactivate any currently active older-generation chunks.
    await tx
      .update(sourceChunks)
      .set({ isActive: false })
      .where(
        and(
          eq(sourceChunks.manifestId, input.manifestId),
          eq(sourceChunks.isActive, true),
          sql`${sourceChunks.indexGeneration} < ${input.generation}`,
        ),
      );

    // 2. Activate every staged chunk of the target (generation, fencingToken).
    await tx
      .update(sourceChunks)
      .set({ isActive: true })
      .where(
        and(
          eq(sourceChunks.manifestId, input.manifestId),
          eq(sourceChunks.indexGeneration, input.generation),
          eq(sourceChunks.stagingFencingToken, input.fencingToken),
        ),
      );

    // 3. Advance manifest active_generation (enforced by enforce_manifest_activation_fence()).
    const [activated] = await tx
      .update(sourceIndexManifests)
      .set({
        activeGeneration: input.generation,
        leasedGeneration: null,
        indexingLeaseToken: null,
        indexingLeaseOwner: null,
        indexingLeaseExpiresAt: null,
        indexingJobId: null,
        embeddingProvider: input.embeddingIdentity.provider,
        embeddingModel: input.embeddingIdentity.model,
        embeddingModelDigest: input.embeddingIdentity.modelDigest,
        embeddingDimensions: input.embeddingIdentity.dimensions,
        isMock: input.embeddingIdentity.isMock,
        chunkCount: input.expectedChunkCount,
        status: "indexed",
        lastError: null,
        indexedAt: sql`clock_timestamp()`,
        updatedAt: sql`clock_timestamp()`,
      })
      .where(
        and(
          eq(sourceIndexManifests.id, input.manifestId),
          eq(sourceIndexManifests.indexingLeaseToken, input.leaseToken),
          eq(sourceIndexManifests.activeFencingToken, input.fencingToken),
          eq(sourceIndexManifests.leasedGeneration, input.generation),
          sql`${sourceIndexManifests.indexingLeaseExpiresAt} > clock_timestamp()`,
        ),
      )
      .returning({
        activeGeneration: sourceIndexManifests.activeGeneration,
        chunkCount: sourceIndexManifests.chunkCount,
      });

    if (!activated) {
      throw new Error("STALE_INDEXING_LEASE: manifest activation lost lease race");
    }

    // 4. Purge older deactivated generations under the SAME constant 'activation' GUC.
    await tx
      .delete(sourceChunks)
      .where(
        and(
          eq(sourceChunks.manifestId, input.manifestId),
          eq(sourceChunks.isActive, false),
          sql`${sourceChunks.indexGeneration} < ${input.generation}`,
        ),
      );

    if (input.beforeCommitHook) {
      await input.beforeCommitHook(tx);
    }

    return activated;
  });
}

/**
 * Deletes inactive staging chunks strictly scoped to ONE abandoned (generation, fencingToken)
 * attempt using `ipa.indexing_op = 'reaper_cleanup'`. Never touches active chunks or a newer
 * live worker's staging generation.
 */
export async function cleanupAbandonedStagingGeneration(
  db: Db,
  input: {
    manifestId: string;
    abandonedGeneration: number;
    abandonedFencingToken: bigint;
  },
): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      SELECT id FROM source_index_manifests WHERE id = ${input.manifestId} FOR KEY SHARE
    `);
    await setIndexingTxContext(tx, {
      op: "reaper_cleanup",
      cleanupGeneration: input.abandonedGeneration,
      cleanupFencingToken: input.abandonedFencingToken,
    });

    const deleted = await tx
      .delete(sourceChunks)
      .where(
        and(
          eq(sourceChunks.manifestId, input.manifestId),
          eq(sourceChunks.isActive, false),
          eq(sourceChunks.indexGeneration, input.abandonedGeneration),
          eq(sourceChunks.stagingFencingToken, input.abandonedFencingToken),
        ),
      )
      .returning({ id: sourceChunks.id });

    return deleted.length;
  });
}

/**
 * Releases a failed indexing lease while preserving any previously active generation intact,
 * bumps active_fencing_token to fence out any late stale writes, and cleans up the abandoned
 * staging generation in a separate `reaper_cleanup` transaction.
 */
export async function releaseFailedManifestLease(
  db: Db,
  input: {
    manifestId: string;
    leaseToken: string;
    fencingToken: bigint;
    generation: number;
    errorMessage: string;
  },
): Promise<boolean> {
  const released = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(sourceIndexManifests)
      .where(eq(sourceIndexManifests.id, input.manifestId))
      .for("update");
    if (
      !locked ||
      locked.indexingLeaseToken !== input.leaseToken ||
      locked.activeFencingToken !== input.fencingToken ||
      locked.leasedGeneration !== input.generation
    ) {
      return false;
    }

    await tx
      .update(sourceIndexManifests)
      .set({
        activeFencingToken: locked.activeFencingToken + 1n,
        leasedGeneration: null,
        indexingLeaseToken: null,
        indexingLeaseOwner: null,
        indexingLeaseExpiresAt: null,
        indexingJobId: null,
        status: locked.activeGeneration > 0 ? "indexed" : "failed",
        lastError: input.errorMessage.slice(0, 1000),
        updatedAt: sql`clock_timestamp()`,
      })
      .where(eq(sourceIndexManifests.id, locked.id));

    return true;
  });

  if (released) {
    await cleanupAbandonedStagingGeneration(db, {
      manifestId: input.manifestId,
      abandonedGeneration: input.generation,
      abandonedFencingToken: input.fencingToken,
    });
  }
  return released;
}

/**
 * Reaps expired manifest leases without violating the global lock hierarchy
 * (`background_jobs -> ai_runs -> source_index_manifests`): touches ONLY
 * `source_index_manifests` (`ORDER BY id ASC FOR UPDATE SKIP LOCKED`), bumps
 * `active_fencing_token`, preserves any previously active generation, and cleans
 * abandoned staging rows in a separate `reaper_cleanup` transaction.
 */
export async function reapOrphanedManifestLeases(
  db: Db,
  options?: { limit?: number },
): Promise<{ reapedManifests: number; deletedStagingChunks: number }> {
  const limit = options?.limit ?? 20;
  let reapedManifests = 0;
  let deletedStagingChunks = 0;

  for (let i = 0; i < limit; i += 1) {
    const abandoned = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(sourceIndexManifests)
        .where(
          and(
            sql`${sourceIndexManifests.indexingLeaseToken} IS NOT NULL`,
            sql`${sourceIndexManifests.indexingLeaseExpiresAt} <= clock_timestamp()`,
          ),
        )
        .orderBy(sourceIndexManifests.id)
        .limit(1)
        .for("update", { skipLocked: true });

      const manifest = rows[0];
      if (!manifest || manifest.leasedGeneration === null) {
        return null;
      }

      const abandonedGeneration = manifest.leasedGeneration;
      const abandonedFencingToken = manifest.activeFencingToken;

      await tx
        .update(sourceIndexManifests)
        .set({
          activeFencingToken: abandonedFencingToken + 1n,
          leasedGeneration: null,
          indexingLeaseToken: null,
          indexingLeaseOwner: null,
          indexingLeaseExpiresAt: null,
          indexingJobId: null,
          status: manifest.activeGeneration > 0 ? "indexed" : "failed",
          lastError: "INDEXING_LEASE_EXPIRED",
          updatedAt: sql`clock_timestamp()`,
        })
        .where(eq(sourceIndexManifests.id, manifest.id));

      return {
        manifestId: manifest.id,
        abandonedGeneration,
        abandonedFencingToken,
      };
    });

    if (!abandoned) break;
    reapedManifests += 1;
    deletedStagingChunks += await cleanupAbandonedStagingGeneration(db, abandoned);
  }

  return { reapedManifests, deletedStagingChunks };
}

export async function markManifestReembedRequired(
  db: Db,
  subjectId: string,
  reason: string,
): Promise<void> {
  await db
    .update(sourceIndexManifests)
    .set({
      status: "reembed_required",
      lastError: reason.slice(0, 1000),
      updatedAt: sql`clock_timestamp()`,
    })
    .where(
      and(
        eq(sourceIndexManifests.subjectId, subjectId),
        eq(sourceIndexManifests.status, "indexed"),
      ),
    );
}
