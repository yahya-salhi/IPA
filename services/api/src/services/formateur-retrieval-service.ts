import { and, desc, eq } from "drizzle-orm";
import type {
  AiRunWarning,
  EmbeddingIdentity,
  FormateurRetrievalQueryRequest,
  FormateurRetrievalQueryResponse,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { curriculumVersions } from "../db/schema.js";
import {
  describeEmbeddingMismatch,
  embeddingIdentitiesEqual,
} from "../domain/embedding-identity.js";
import { rankRetrievalCandidates, type RankingOptions } from "../domain/retrieval-ranking.js";
import type { WorkerConfigEnv } from "../env.js";
import { AppError, forbiddenError } from "../http/errors.js";
import type { AiEngineClient } from "../ports/ai-engine-client.js";
import { queryFormateurRetrievalCandidates } from "../repositories/formateur-retrieval-repository.js";
import {
  getManifestBySubjectId,
  markManifestReembedRequired,
} from "../repositories/source-index-repository.js";
import { assertAiAvailable } from "./ai-status-service.js";
import { extractManifestEmbeddingIdentity } from "./source-indexing-service.js";
import { assertSubjectAccess } from "./subject-access.js";

export interface FormateurRetrievalServiceDeps {
  env: WorkerConfigEnv;
  db: Db;
  aiEngineClient: AiEngineClient;
}

/**
 * Formateur-scoped grounded retrieval service (Spec4 §8.7, Decisions A–C & E–F).
 * Strictly separated from Learner retrieval — never imports learner repository.
 *
 * Enforces in strict order:
 * 1. Formateur subject authorization (403 uniform denial).
 * 2. Two-layer AI kill switch.
 * 3. Approved curriculum version resolution inside the authorized subject.
 * 4. Exact 5-tuple embedding identity verification (fail-closed EMBEDDING_MODEL_MISMATCH).
 * 5. Pre-retrieval relational SQL filtering (official sources + approved compatible enrichment).
 * 6. Hybrid vector + French lexical + exact-code boost ranking with explicit source_not_found.
 */
export async function queryFormateurGroundedSources(
  deps: FormateurRetrievalServiceDeps,
  input: {
    actorId: string;
    subjectId: string;
    body: FormateurRetrievalQueryRequest;
    rankingOptions?: Omit<RankingOptions, "topK">;
  },
): Promise<FormateurRetrievalQueryResponse> {
  // 1. Authorization BEFORE any retrieval or embedding work.
  await assertSubjectAccess(deps.db, input.actorId, input.subjectId);

  // 2. Two-layer AI kill switch.
  await assertAiAvailable(deps);

  // 3. Resolve approved curriculum version within the Formateur's subject.
  let targetVersionId: string;
  if (input.body.curriculumVersionId) {
    const [cv] = await deps.db
      .select({
        id: curriculumVersions.id,
        subjectId: curriculumVersions.subjectId,
        status: curriculumVersions.status,
      })
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, input.body.curriculumVersionId));

    if (!cv || cv.subjectId !== input.subjectId) {
      throw forbiddenError();
    }
    if (cv.status !== "approved") {
      throw new AppError(
        409,
        "CURRICULUM_NOT_APPROVED",
        "La version de curriculum sélectionnée doit être approuvée pour la recherche ancrée.",
      );
    }
    targetVersionId = cv.id;
  } else {
    const [latestApproved] = await deps.db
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

    if (!latestApproved) {
      throw new AppError(
        409,
        "CURRICULUM_NOT_APPROVED",
        "Aucun programme officiel approuvé n'est disponible pour cette matière.",
      );
    }
    targetVersionId = latestApproved.id;
  }

  // 4. Compute query embedding & authoritative 5-tuple identity via Python Provider.
  const embedRes = await deps.aiEngineClient.embedTexts([input.body.query]);
  const queryVector = embedRes.vectors[0]!;
  const activeIdentity: EmbeddingIdentity = {
    provider: embedRes.provider,
    model: embedRes.model,
    modelDigest: embedRes.model_digest,
    dimensions: embedRes.dimensions,
    isMock: embedRes.is_mock,
  };

  // 5. Verify manifest exists and its active generation matches the 5-tuple embedding identity.
  const manifest = await getManifestBySubjectId(deps.db, input.subjectId);
  if (!manifest || manifest.activeGeneration === 0) {
    const warnings: AiRunWarning[] = [
      {
        code: "SOURCE_INDEX_NOT_READY",
        message: "Aucun index actif n'est encore construit pour cette matière.",
        requiresInstructorReview: false,
      },
    ];
    return {
      status: "source_not_found",
      evidenceStatus: "source_not_found",
      subjectId: input.subjectId,
      curriculumVersionId: targetVersionId,
      claimGroundingMode: input.body.claimGroundingMode,
      manifestGeneration: 0,
      embeddingIdentity: activeIdentity,
      chunks: [],
      warnings,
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
      "Le modèle d'embedding actif ne correspond plus à l'index courant. Une réindexation contrôlée est requise.",
      diffs.map((d) => ({ field: "embeddingIdentity", message: d })),
    );
  }

  // 6. Pre-retrieval authorized SQL search.
  const includeEnrichment =
    input.body.claimGroundingMode === "official_only" ? false : input.body.includeEnrichment;

  const candidates = await queryFormateurRetrievalCandidates(deps.db, {
    subjectId: input.subjectId,
    curriculumVersionId: targetVersionId,
    queryText: input.body.query,
    queryEmbedding: queryVector,
    embeddingIdentity: activeIdentity,
    claimGroundingMode: input.body.claimGroundingMode,
    includeEnrichment,
    documentCategories: input.body.documentCategories,
    candidateLimit: Math.max(input.body.topK * 4, 32),
  });

  // 7. Hybrid scoring + evidence-sufficiency check (explicit source_not_found when insufficient).
  const rankedResult = rankRetrievalCandidates(candidates, input.body.query, {
    ...input.rankingOptions,
    topK: input.body.topK,
  });

  const warnings: AiRunWarning[] = [];
  if (rankedResult.status === "source_not_found") {
    warnings.push({
      code: "SOURCE_NOT_FOUND",
      message: "Aucune source autorisée pertinente n'a été trouvée pour cette requête.",
      requiresInstructorReview: false,
    });
  }

  return {
    status: rankedResult.status,
    evidenceStatus: rankedResult.evidenceStatus,
    subjectId: input.subjectId,
    curriculumVersionId: targetVersionId,
    claimGroundingMode: input.body.claimGroundingMode,
    manifestGeneration: manifest.activeGeneration,
    embeddingIdentity: activeIdentity,
    chunks: rankedResult.ranked.map((item) => ({
      chunkId: item.chunkId,
      subjectId: item.subjectId,
      curriculumVersionId: item.curriculumVersionId,
      origin: item.origin,
      sourceKind: item.sourceKind,
      visibility: item.visibility,
      documentVersionId: item.documentVersionId,
      documentCategory: item.documentCategory,
      amendmentId: item.amendmentId,
      amendmentKind: item.amendmentKind,
      pinnedCurriculumVersionId: item.pinnedCurriculumVersionId,
      enrichmentCompatibilityConfirmed: item.enrichmentCompatibilityConfirmed,
      chunkIndex: item.chunkIndex,
      elementKind: item.elementKind,
      pageNumber: item.pageNumber,
      section: item.section,
      location: item.location,
      content: item.content,
      contentSha256: item.contentSha256,
      embeddingIdentity: item.embeddingIdentity,
      vectorScore: item.vectorScore,
      lexicalScore: item.lexicalScore,
      exactCodeBoost: item.exactCodeBoost,
      combinedScore: item.combinedScore,
    })),
    warnings,
  };
}
