import { sql } from "drizzle-orm";
import type {
  AmendmentKind,
  ChunkElementKind,
  ChunkOrigin,
  ChunkSourceKind,
  ClaimGroundingMode,
  ContentVisibility,
  EmbeddingIdentity,
  SourceCategory,
} from "@ipa/contracts";
import type { Db } from "../db/client.js";
import { formatVectorLiteral } from "../domain/embedding-identity.js";
import type { RawRetrievalCandidate } from "../domain/retrieval-ranking.js";

export interface FormateurRetrievalCandidate extends RawRetrievalCandidate {
  subjectId: string;
  curriculumVersionId: string;
  origin: ChunkOrigin;
  sourceKind: ChunkSourceKind;
  visibility: ContentVisibility;
  documentVersionId: string | null;
  documentCategory: SourceCategory | null;
  amendmentId: string | null;
  amendmentKind: AmendmentKind | null;
  pinnedCurriculumVersionId: string | null;
  enrichmentCompatibilityConfirmed: boolean;
  chunkIndex: number;
  elementKind: ChunkElementKind;
  pageNumber: number | null;
  section: string | null;
  contentSha256: string;
  embeddingIdentity: EmbeddingIdentity;
}

interface RawFormateurSqlRow {
  [key: string]: unknown;
  chunk_id: string;
  subject_id: string;
  curriculum_version_id: string;
  origin: ChunkOrigin;
  source_kind: ChunkSourceKind;
  visibility: ContentVisibility;
  document_version_id: string | null;
  document_category: SourceCategory | null;
  amendment_id: string | null;
  amendment_kind: AmendmentKind | null;
  pinned_curriculum_version_id: string | null;
  enrichment_compatibility_confirmed: boolean;
  chunk_index: number;
  element_kind: ChunkElementKind;
  page_number: number | null;
  section: string | null;
  location: string;
  content: string;
  content_sha256: string;
  embedding_provider: string;
  embedding_model: string;
  embedding_model_digest: string | null;
  embedding_dimensions: number;
  is_mock: boolean;
  cosine_distance: number;
  lexical_rank: number;
}

/**
 * Formateur-only retrieval repository (Spec4 §8.7, Decision A & C).
 * NEVER imported by learner services or learner handlers.
 *
 * Pre-retrieval SQL filtering enforces:
 * - subject scoping (subjects.id = subjectId)
 * - approved curriculum version scoping (curriculum_versions.status = 'approved')
 * - official chunks MUST belong live to `curriculum_version_sources` for that version
 * - enrichment chunks (when allowed by claimGroundingMode + includeEnrichment) MUST
 *   be live approved, non-superseded, and either pinned to that version or linked by
 *   an active unrevoked `amendment_version_compatibilities` row
 * - exact 5-tuple EmbeddingIdentity match (NULL-safe `IS NOT DISTINCT FROM` on digest)
 * - `metadata_json` is NEVER consulted for authorization or eligibility.
 */
export async function queryFormateurRetrievalCandidates(
  db: Db,
  input: {
    subjectId: string;
    curriculumVersionId: string;
    queryText: string;
    queryEmbedding: readonly number[];
    embeddingIdentity: EmbeddingIdentity;
    claimGroundingMode: ClaimGroundingMode;
    includeEnrichment: boolean;
    documentCategories?: readonly SourceCategory[];
    candidateLimit: number;
  },
): Promise<FormateurRetrievalCandidate[]> {
  const vectorLiteral = formatVectorLiteral(input.queryEmbedding);
  const allowEnrichment =
    input.claimGroundingMode !== "official_only" && input.includeEnrichment;

  const hasCategoryFilter =
    input.documentCategories !== undefined && input.documentCategories.length > 0;
  const categoryClause = hasCategoryFilter
    ? sql`AND sc.document_category IN (${sql.join(
        input.documentCategories!.map((cat) => sql`${cat}`),
        sql`, `,
      )})`
    : sql``;

  const officialBranch = sql`
    SELECT
      sc.id AS chunk_id,
      sc.subject_id,
      cv.id AS curriculum_version_id,
      sc.origin,
      sc.source_kind,
      sc.visibility,
      sc.document_version_id,
      sc.document_category,
      sc.amendment_id,
      sc.amendment_kind,
      sc.pinned_curriculum_version_id,
      false AS enrichment_compatibility_confirmed,
      sc.chunk_index,
      sc.element_kind,
      sc.page_number,
      sc.section,
      sc.location,
      sc.content,
      sc.content_sha256,
      sc.embedding_provider,
      sc.embedding_model,
      sc.embedding_model_digest,
      sc.embedding_dimensions,
      sc.is_mock,
      (sc.embedding <=> ${vectorLiteral}::vector)::double precision AS cosine_distance,
      (
        CASE
          WHEN plainto_tsquery('french', ${input.queryText})::text = '' THEN 0::double precision
          ELSE (
            ts_rank_cd(sc.search_tsv, plainto_tsquery('french', ${input.queryText}))
            + 0.5 * ts_rank_cd(
              sc.search_tsv,
              replace(plainto_tsquery('french', ${input.queryText})::text, ' & ', ' | ')::tsquery
            )
          )::double precision
        END
      ) AS lexical_rank
    FROM source_chunks sc
    INNER JOIN curriculum_versions cv
      ON cv.id = ${input.curriculumVersionId}::uuid
      AND cv.subject_id = ${input.subjectId}::uuid
      AND cv.status = 'approved'
    INNER JOIN curriculum_version_sources cvs
      ON cvs.curriculum_version_id = cv.id
      AND cvs.source_document_version_id = sc.document_version_id
    WHERE sc.is_active = true
      AND sc.subject_id = ${input.subjectId}::uuid
      AND sc.origin = 'official'
      AND sc.source_kind = 'official_document'
      AND sc.embedding_provider = ${input.embeddingIdentity.provider}
      AND sc.embedding_model = ${input.embeddingIdentity.model}
      AND sc.embedding_model_digest IS NOT DISTINCT FROM ${input.embeddingIdentity.modelDigest}
      AND sc.embedding_dimensions = ${input.embeddingIdentity.dimensions}::int
      AND sc.is_mock = ${input.embeddingIdentity.isMock}
      ${categoryClause}
  `;

  const enrichmentBranch = sql`
    SELECT
      sc.id AS chunk_id,
      sc.subject_id,
      cv.id AS curriculum_version_id,
      sc.origin,
      sc.source_kind,
      ia.visibility,
      sc.document_version_id,
      sc.document_category,
      sc.amendment_id,
      sc.amendment_kind,
      sc.pinned_curriculum_version_id,
      (ia.pinned_curriculum_version_id <> cv.id) AS enrichment_compatibility_confirmed,
      sc.chunk_index,
      sc.element_kind,
      sc.page_number,
      sc.section,
      sc.location,
      sc.content,
      sc.content_sha256,
      sc.embedding_provider,
      sc.embedding_model,
      sc.embedding_model_digest,
      sc.embedding_dimensions,
      sc.is_mock,
      (sc.embedding <=> ${vectorLiteral}::vector)::double precision AS cosine_distance,
      (
        CASE
          WHEN plainto_tsquery('french', ${input.queryText})::text = '' THEN 0::double precision
          ELSE (
            ts_rank_cd(sc.search_tsv, plainto_tsquery('french', ${input.queryText}))
            + 0.5 * ts_rank_cd(
              sc.search_tsv,
              replace(plainto_tsquery('french', ${input.queryText})::text, ' & ', ' | ')::tsquery
            )
          )::double precision
        END
      ) AS lexical_rank
    FROM source_chunks sc
    INNER JOIN curriculum_versions cv
      ON cv.id = ${input.curriculumVersionId}::uuid
      AND cv.subject_id = ${input.subjectId}::uuid
      AND cv.status = 'approved'
    INNER JOIN instructor_amendments ia
      ON ia.id = sc.amendment_id
      AND ia.subject_id = ${input.subjectId}::uuid
      AND ia.lifecycle_status = 'approved'
      AND ia.superseded_by_id IS NULL
    WHERE sc.is_active = true
      AND sc.subject_id = ${input.subjectId}::uuid
      AND sc.origin = 'instructor_defined'
      AND sc.source_kind = 'instructor_amendment'
      AND sc.embedding_provider = ${input.embeddingIdentity.provider}
      AND sc.embedding_model = ${input.embeddingIdentity.model}
      AND sc.embedding_model_digest IS NOT DISTINCT FROM ${input.embeddingIdentity.modelDigest}
      AND sc.embedding_dimensions = ${input.embeddingIdentity.dimensions}::int
      AND sc.is_mock = ${input.embeddingIdentity.isMock}
      AND (
        ia.pinned_curriculum_version_id = cv.id
        OR EXISTS (
          SELECT 1
          FROM amendment_version_compatibilities avc
          WHERE avc.amendment_id = ia.id
            AND avc.curriculum_version_id = cv.id
            AND avc.subject_id = ${input.subjectId}::uuid
            AND avc.revoked_at IS NULL
        )
      )
  `;

  const combinedQuery = allowEnrichment
    ? sql`
        WITH eligible AS (
          ${officialBranch}
          UNION ALL
          ${enrichmentBranch}
        )
        SELECT *
        FROM eligible
        ORDER BY cosine_distance ASC, lexical_rank DESC, chunk_id ASC
        LIMIT ${input.candidateLimit}::int
      `
    : sql`
        WITH eligible AS (
          ${officialBranch}
        )
        SELECT *
        FROM eligible
        ORDER BY cosine_distance ASC, lexical_rank DESC, chunk_id ASC
        LIMIT ${input.candidateLimit}::int
      `;

  const rows = await db.execute<RawFormateurSqlRow>(combinedQuery);

  return rows.map(mapRawFormateurRow);
}

export interface FormateurEnrichmentRetrievalInput {
  subjectId: string;
  curriculumVersionId: string;
  amendmentIds: readonly string[];
  queryText: string;
  queryEmbedding: readonly number[];
  embeddingIdentity: EmbeddingIdentity;
  candidateLimit: number;
}

/**
 * Dedicated Stage 1 Formateur enrichment-only retrieval helper (Ticket 08 D3 / ADR-03).
 *
 * Enforces strict fail-closed pre-retrieval authorization:
 * - Returns `[]` immediately without executing SQL when `amendmentIds` is empty.
 * - Queries ONLY `origin = 'instructor_defined'`, `source_kind = 'instructor_amendment'`,
 *   `document_category IS NULL`, `is_active = true`, `amendment_id IN (amendmentIds)`.
 * - Joins live with `curriculum_versions (status = 'approved')`,
 *   `instructor_amendments (lifecycle_status = 'approved' AND superseded_by_id IS NULL)`,
 *   and `(pinned_curriculum_version_id = cv.id OR EXISTS active unrevoked compatibility)`.
 * - Enforces exact 5-tuple `EmbeddingIdentity` (`IS NOT DISTINCT FROM` on `embedding_model_digest`).
 * - NEVER consults `metadata_json` for authorization; NEVER falls back to subject-wide enrichment.
 */
export async function queryFormateurEnrichmentCandidates(
  db: Db,
  input: FormateurEnrichmentRetrievalInput,
): Promise<FormateurRetrievalCandidate[]> {
  const uniqueAmendmentIds = Array.from(
    new Set(input.amendmentIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  );
  if (uniqueAmendmentIds.length === 0) {
    return [];
  }

  const vectorLiteral = formatVectorLiteral(input.queryEmbedding);
  const amendmentIdList = sql.join(
    uniqueAmendmentIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

  const query = sql`
    SELECT
      sc.id AS chunk_id,
      sc.subject_id,
      cv.id AS curriculum_version_id,
      sc.origin,
      sc.source_kind,
      ia.visibility,
      sc.document_version_id,
      sc.document_category,
      sc.amendment_id,
      sc.amendment_kind,
      sc.pinned_curriculum_version_id,
      (ia.pinned_curriculum_version_id <> cv.id) AS enrichment_compatibility_confirmed,
      sc.chunk_index,
      sc.element_kind,
      sc.page_number,
      sc.section,
      sc.location,
      sc.content,
      sc.content_sha256,
      sc.embedding_provider,
      sc.embedding_model,
      sc.embedding_model_digest,
      sc.embedding_dimensions,
      sc.is_mock,
      (sc.embedding <=> ${vectorLiteral}::vector)::double precision AS cosine_distance,
      (
        CASE
          WHEN plainto_tsquery('french', ${input.queryText})::text = '' THEN 0::double precision
          ELSE (
            ts_rank_cd(sc.search_tsv, plainto_tsquery('french', ${input.queryText}))
            + 0.5 * ts_rank_cd(
              sc.search_tsv,
              replace(plainto_tsquery('french', ${input.queryText})::text, ' & ', ' | ')::tsquery
            )
          )::double precision
        END
      ) AS lexical_rank
    FROM source_chunks sc
    INNER JOIN curriculum_versions cv
      ON cv.id = ${input.curriculumVersionId}::uuid
      AND cv.subject_id = ${input.subjectId}::uuid
      AND cv.status = 'approved'
    INNER JOIN instructor_amendments ia
      ON ia.id = sc.amendment_id
      AND ia.subject_id = ${input.subjectId}::uuid
      AND ia.lifecycle_status = 'approved'
      AND ia.superseded_by_id IS NULL
    WHERE sc.is_active = true
      AND sc.subject_id = ${input.subjectId}::uuid
      AND sc.origin = 'instructor_defined'
      AND sc.source_kind = 'instructor_amendment'
      AND sc.document_category IS NULL
      AND sc.amendment_id IN (${amendmentIdList})
      AND sc.embedding_provider = ${input.embeddingIdentity.provider}
      AND sc.embedding_model = ${input.embeddingIdentity.model}
      AND sc.embedding_model_digest IS NOT DISTINCT FROM ${input.embeddingIdentity.modelDigest}
      AND sc.embedding_dimensions = ${input.embeddingIdentity.dimensions}::int
      AND sc.is_mock = ${input.embeddingIdentity.isMock}
      AND (
        ia.pinned_curriculum_version_id = cv.id
        OR EXISTS (
          SELECT 1
          FROM amendment_version_compatibilities avc
          WHERE avc.amendment_id = ia.id
            AND avc.curriculum_version_id = cv.id
            AND avc.subject_id = ${input.subjectId}::uuid
            AND avc.revoked_at IS NULL
        )
      )
    ORDER BY cosine_distance ASC, lexical_rank DESC, chunk_id ASC
    LIMIT ${input.candidateLimit}::int
  `;

  const rows = await db.execute<RawFormateurSqlRow>(query);

  return rows.map(mapRawFormateurRow);
}

function mapRawFormateurRow(row: RawFormateurSqlRow): FormateurRetrievalCandidate {
  return {
    chunkId: row.chunk_id,
    subjectId: row.subject_id,
    curriculumVersionId: row.curriculum_version_id,
    origin: row.origin,
    sourceKind: row.source_kind,
    visibility: row.visibility,
    documentVersionId: row.document_version_id,
    documentCategory: row.document_category,
    amendmentId: row.amendment_id,
    amendmentKind: row.amendment_kind,
    pinnedCurriculumVersionId: row.pinned_curriculum_version_id,
    enrichmentCompatibilityConfirmed: Boolean(row.enrichment_compatibility_confirmed),
    chunkIndex: Number(row.chunk_index),
    elementKind: row.element_kind,
    pageNumber: row.page_number === null ? null : Number(row.page_number),
    section: row.section,
    location: row.location,
    content: row.content,
    contentSha256: row.content_sha256,
    embeddingIdentity: {
      provider: row.embedding_provider,
      model: row.embedding_model,
      modelDigest: row.embedding_model_digest,
      dimensions: Number(row.embedding_dimensions),
      isMock: Boolean(row.is_mock),
    },
    cosineDistance: Number(row.cosine_distance),
    lexicalRank: Number(row.lexical_rank),
  };
}
