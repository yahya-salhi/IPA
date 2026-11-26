import { sql } from "drizzle-orm";
import {
  affectedSessionRefSchema,
  type AffectedSessionRef,
  type AmendmentKind,
  type EmbeddingIdentity,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { formatVectorLiteral } from "../domain/embedding-identity.js";
import {
  matchesUnlockedSessionKeys,
  type RawRetrievalCandidate,
} from "../domain/retrieval-ranking.js";

export interface LearnerRetrievalCandidate extends RawRetrievalCandidate {
  subjectId: string;
  curriculumVersionId: string;
  origin: "instructor_defined";
  sourceKind: "instructor_amendment";
  visibility: "apprenant";
  amendmentId: string;
  amendmentKind: AmendmentKind;
  chunkIndex: number;
  elementKind: "amendment";
  contentSha256: string;
}

interface RawLearnerViewRow {
  [key: string]: unknown;
  chunk_id: string;
  subject_id: string;
  curriculum_version_id: string;
  origin: "instructor_defined";
  source_kind: "instructor_amendment";
  visibility: "apprenant";
  amendment_id: string;
  amendment_kind: AmendmentKind;
  affected_sessions: unknown;
  chunk_index: number;
  element_kind: "amendment";
  location: string;
  content: string;
  content_sha256: string;
  cosine_distance: number;
  lexical_rank: number;
}

function parseAffectedSessions(raw: unknown): AffectedSessionRef[] {
  if (!Array.isArray(raw)) return [];
  const parsed: AffectedSessionRef[] = [];
  for (const item of raw) {
    const result = affectedSessionRefSchema.safeParse(item);
    if (result.success) {
      parsed.push(result.data);
    }
  }
  return parsed;
}

/**
 * Learner-only retrieval repository (Spec4 §8.7, Decision A & C).
 *
 * Security boundary:
 * - Runs inside a `READ ONLY` transaction with `SET LOCAL ROLE ipa_learner_reader`.
 * - Queries ONLY the privilege-restricted `learner_eligible_source_chunks` view
 *   (owned by `ipa_learner_view_owner`, `security_barrier = true`, `security_invoker = false`).
 * - `ipa_learner_reader` has ZERO privileges on `source_chunks` or any instructor/base table.
 * - Filters against server-derived `unlockedSessionKeys` using authoritative
 *   `instructor_amendments.affected_sessions` exposed by the view (NEVER `metadata_json`).
 * - Fail-closed: empty `unlockedSessionKeys` immediately returns `[]`.
 * - Internal repository role only: never exposed as direct learner DB credentials.
 */
export async function queryLearnerRetrievalCandidates(
  db: Db,
  input: {
    subjectId: string;
    curriculumVersionId: string;
    unlockedSessionKeys: ReadonlySet<string>;
    queryText: string;
    queryEmbedding: readonly number[];
    embeddingIdentity: EmbeddingIdentity;
    candidateLimit: number;
  },
): Promise<LearnerRetrievalCandidate[]> {
  // Fail-closed: learners with zero unlocked sessions receive zero chunks.
  if (input.unlockedSessionKeys.size === 0) {
    return [];
  }

  const vectorLiteral = formatVectorLiteral(input.queryEmbedding);
  // Fetch extra headroom before server-side session filtering so topK stays populated.
  const sqlLimit = Math.max(input.candidateLimit * 3, 60);

  const rows = await db.transaction(
    async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE ipa_learner_reader`);

      return tx.execute<RawLearnerViewRow>(sql`
        SELECT
          chunk_id,
          subject_id,
          curriculum_version_id,
          origin,
          source_kind,
          visibility,
          amendment_id,
          amendment_kind,
          affected_sessions,
          chunk_index,
          element_kind,
          location,
          content,
          content_sha256,
          (embedding <=> ${vectorLiteral}::vector)::double precision AS cosine_distance,
          (
            CASE
              WHEN plainto_tsquery('french', ${input.queryText})::text = '' THEN 0::double precision
              ELSE (
                ts_rank_cd(search_tsv, plainto_tsquery('french', ${input.queryText}))
                + 0.5 * ts_rank_cd(
                  search_tsv,
                  replace(plainto_tsquery('french', ${input.queryText})::text, ' & ', ' | ')::tsquery
                )
              )::double precision
            END
          ) AS lexical_rank
        FROM learner_eligible_source_chunks
        WHERE subject_id = ${input.subjectId}::uuid
          AND curriculum_version_id = ${input.curriculumVersionId}::uuid
          AND embedding_provider = ${input.embeddingIdentity.provider}
          AND embedding_model = ${input.embeddingIdentity.model}
          AND embedding_model_digest IS NOT DISTINCT FROM ${input.embeddingIdentity.modelDigest}
          AND embedding_dimensions = ${input.embeddingIdentity.dimensions}::int
          AND is_mock = ${input.embeddingIdentity.isMock}
        ORDER BY cosine_distance ASC, lexical_rank DESC, chunk_id ASC
        LIMIT ${sqlLimit}::int
      `);
    },
    { accessMode: "read only" },
  );

  const authorized: LearnerRetrievalCandidate[] = [];
  for (const row of rows) {
    const affectedSessions = parseAffectedSessions(row.affected_sessions);
    if (!matchesUnlockedSessionKeys(affectedSessions, input.unlockedSessionKeys)) {
      continue;
    }
    authorized.push({
      chunkId: row.chunk_id,
      subjectId: row.subject_id,
      curriculumVersionId: row.curriculum_version_id,
      origin: "instructor_defined",
      sourceKind: "instructor_amendment",
      visibility: "apprenant",
      amendmentId: row.amendment_id,
      amendmentKind: row.amendment_kind,
      chunkIndex: Number(row.chunk_index),
      elementKind: "amendment",
      location: row.location,
      content: row.content,
      contentSha256: row.content_sha256,
      cosineDistance: Number(row.cosine_distance),
      lexicalRank: Number(row.lexical_rank),
    });
    if (authorized.length >= input.candidateLimit) {
      break;
    }
  }

  return authorized;
}
