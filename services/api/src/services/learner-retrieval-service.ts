import type { EmbeddingIdentity, LearnerRetrievalResult } from "@ipa/contracts";
import type { Db } from "../db/client.js";
import {
  describeEmbeddingMismatch,
  embeddingIdentitiesEqual,
} from "../domain/embedding-identity.js";
import { rankRetrievalCandidates, type RankingOptions } from "../domain/retrieval-ranking.js";
import type { WorkerConfigEnv } from "../env.js";
import { AppError } from "../http/errors.js";
import type { AiEngineClient } from "../ports/ai-engine-client.js";
import { queryLearnerRetrievalCandidates } from "../repositories/learner-retrieval-repository.js";
import {
  getManifestBySubjectId,
  markManifestReembedRequired,
} from "../repositories/source-index-repository.js";
import { assertAiAvailable } from "./ai-status-service.js";
import { extractManifestEmbeddingIdentity } from "./source-indexing-service.js";

export interface LearnerRetrievalServiceDeps {
  env: WorkerConfigEnv;
  db: Db;
  aiEngineClient: AiEngineClient;
}

/**
 * Internal Learner-scoped retrieval service (Spec4 §8.7, Decisions A–C & E).
 *
 * Strictly separated from Formateur retrieval:
 * - Never imports `formateur-retrieval-repository.ts` or `formateur-retrieval-service.ts`.
 * - Delegates DB reads exclusively to `queryLearnerRetrievalCandidates()` which runs
 *   inside `BEGIN READ ONLY` + `SET LOCAL ROLE ipa_learner_reader` over
 *   `learner_eligible_source_chunks`.
 * - Session access is enforced strictly via server-derived `unlockedSessionKeys`
 *   (fail-closed when empty).
 * - NOT exposed over HTTP in Ticket 07 (reserved for future learner/tutor tickets).
 */
export async function queryLearnerGroundedSources(
  deps: LearnerRetrievalServiceDeps,
  input: {
    subjectId: string;
    curriculumVersionId: string;
    unlockedSessionKeys: ReadonlySet<string>;
    query: string;
    topK?: number;
    rankingOptions?: Omit<RankingOptions, "topK">;
  },
): Promise<LearnerRetrievalResult> {
  // 1. Two-layer AI kill switch.
  await assertAiAvailable(deps);

  // 2. Fail-closed before embedding or DB access when no sessions are unlocked.
  if (input.unlockedSessionKeys.size === 0) {
    return {
      status: "source_not_found",
      evidenceStatus: "source_not_found",
      subjectId: input.subjectId,
      curriculumVersionId: input.curriculumVersionId,
      manifestGeneration: 0,
      chunks: [],
    };
  }

  const trimmedQuery = input.query.trim();
  if (!trimmedQuery) {
    return {
      status: "source_not_found",
      evidenceStatus: "source_not_found",
      subjectId: input.subjectId,
      curriculumVersionId: input.curriculumVersionId,
      manifestGeneration: 0,
      chunks: [],
    };
  }

  // 3. Embed query and obtain authoritative 5-tuple identity.
  const embedRes = await deps.aiEngineClient.embedTexts([trimmedQuery]);
  const queryVector = embedRes.vectors[0]!;
  const activeIdentity: EmbeddingIdentity = {
    provider: embedRes.provider,
    model: embedRes.model,
    modelDigest: embedRes.model_digest,
    dimensions: embedRes.dimensions,
    isMock: embedRes.is_mock,
  };

  // 4. Verify active manifest generation & exact 5-tuple embedding identity.
  const manifest = await getManifestBySubjectId(deps.db, input.subjectId);
  if (!manifest || manifest.activeGeneration === 0) {
    return {
      status: "source_not_found",
      evidenceStatus: "source_not_found",
      subjectId: input.subjectId,
      curriculumVersionId: input.curriculumVersionId,
      manifestGeneration: 0,
      chunks: [],
    };
  }

  const indexedIdentity = extractManifestEmbeddingIdentity(manifest);
  if (!indexedIdentity || !embeddingIdentitiesEqual(indexedIdentity, activeIdentity)) {
    const diffs = indexedIdentity
      ? describeEmbeddingMismatch(indexedIdentity, activeIdentity)
      : ["manifest embedding identity missing"];
    await markManifestReembedRequired(
      deps.db,
      input.subjectId,
      `EMBEDDING_MODEL_MISMATCH: ${diffs.join(", ")}`,
    );
    throw new AppError(
      409,
      "EMBEDDING_MODEL_MISMATCH",
      "L'index des ressources pédagogiques nécessite une réindexation avant toute recherche.",
    );
  }

  const topK = input.topK ?? 8;
  const candidates = await queryLearnerRetrievalCandidates(deps.db, {
    subjectId: input.subjectId,
    curriculumVersionId: input.curriculumVersionId,
    unlockedSessionKeys: input.unlockedSessionKeys,
    queryText: trimmedQuery,
    queryEmbedding: queryVector,
    embeddingIdentity: activeIdentity,
    candidateLimit: Math.max(topK * 4, 32),
  });

  const rankedResult = rankRetrievalCandidates(candidates, trimmedQuery, {
    ...input.rankingOptions,
    topK,
  });

  return {
    status: rankedResult.status,
    evidenceStatus: rankedResult.evidenceStatus,
    subjectId: input.subjectId,
    curriculumVersionId: input.curriculumVersionId,
    manifestGeneration: manifest.activeGeneration,
    chunks: rankedResult.ranked.map((item) => ({
      chunkId: item.chunkId,
      subjectId: item.subjectId,
      curriculumVersionId: item.curriculumVersionId,
      origin: "instructor_defined",
      sourceKind: "instructor_amendment",
      visibility: "apprenant",
      amendmentId: item.amendmentId,
      amendmentKind: item.amendmentKind,
      chunkIndex: item.chunkIndex,
      elementKind: "amendment",
      location: item.location,
      content: item.content,
      contentSha256: item.contentSha256,
      vectorScore: item.vectorScore,
      lexicalScore: item.lexicalScore,
      exactCodeBoost: item.exactCodeBoost,
      combinedScore: item.combinedScore,
    })),
  };
}
