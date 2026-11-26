import { z } from "zod";
import { aiRunStatusSchema, aiRunWarningSchema } from "./ai-runs.js";
import { amendmentKindSchema } from "./amendments.js";
import { sourceCategorySchema } from "./curriculum.js";

/**
 * Canonical content visibility vocabulary (Spec4 Decision B).
 * Reused by both amendments and retrieval chunks — never 'student' or 'instructor'.
 */
export const CONTENT_VISIBILITIES = ["formateur", "apprenant"] as const;
export const contentVisibilitySchema = z.enum(CONTENT_VISIBILITIES);
export type ContentVisibility = z.infer<typeof contentVisibilitySchema>;

export const CHUNK_ORIGINS = ["official", "instructor_defined"] as const;
export const chunkOriginSchema = z.enum(CHUNK_ORIGINS);
export type ChunkOrigin = z.infer<typeof chunkOriginSchema>;

/**
 * Physical isolation boundary (Spec4 Decision A): source_chunks only ever stores
 * official documents and instructor amendments — never answer keys or TP corrections.
 */
export const CHUNK_SOURCE_KINDS = ["official_document", "instructor_amendment"] as const;
export const chunkSourceKindSchema = z.enum(CHUNK_SOURCE_KINDS);
export type ChunkSourceKind = z.infer<typeof chunkSourceKindSchema>;

export const CHUNK_ELEMENT_KINDS = ["text", "table", "heading", "amendment"] as const;
export const chunkElementKindSchema = z.enum(CHUNK_ELEMENT_KINDS);
export type ChunkElementKind = z.infer<typeof chunkElementKindSchema>;

export const SOURCE_INDEX_STATUSES = [
  "pending",
  "indexing",
  "indexed",
  "failed",
  "reembed_required",
] as const;
export const sourceIndexStatusSchema = z.enum(SOURCE_INDEX_STATUSES);
export type SourceIndexStatus = z.infer<typeof sourceIndexStatusSchema>;

export const CLAIM_GROUNDING_MODES = ["official_only", "official_and_enrichment"] as const;
export const claimGroundingModeSchema = z.enum(CLAIM_GROUNDING_MODES);
export type ClaimGroundingMode = z.infer<typeof claimGroundingModeSchema>;

/**
 * Approved 5-tuple embedding identity (Spec4 Decision E).
 * Every comparison is exact and NULL-safe (`IS NOT DISTINCT FROM` on modelDigest).
 */
export const embeddingIdentitySchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  modelDigest: z.string().min(1).nullable(),
  dimensions: z.number().int().positive(),
  isMock: z.boolean(),
});
export type EmbeddingIdentity = z.infer<typeof embeddingIdentitySchema>;

export const formateurRetrievalQueryRequestSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1, "La requête de recherche ne peut pas être vide.")
      .max(2000, "La requête ne peut pas dépasser 2 000 caractères."),
    curriculumVersionId: z.uuid("L'identifiant de version de curriculum est invalide.").optional(),
    topK: z.number().int().min(1).max(30).default(8),
    claimGroundingMode: claimGroundingModeSchema.default("official_and_enrichment"),
    documentCategories: z.array(sourceCategorySchema).min(1).max(3).optional(),
    includeEnrichment: z.boolean().default(true),
  })
  .strict();
export type FormateurRetrievalQueryRequest = z.infer<typeof formateurRetrievalQueryRequestSchema>;

/**
 * Formateur-scoped retrieved chunk DTO (separate named type from LearnerRetrievedChunk — Spec4 §20).
 */
export const formateurRetrievedChunkSchema = z.object({
  chunkId: z.uuid(),
  subjectId: z.uuid(),
  curriculumVersionId: z.uuid(),
  origin: chunkOriginSchema,
  sourceKind: chunkSourceKindSchema,
  visibility: contentVisibilitySchema,
  documentVersionId: z.uuid().nullable(),
  documentCategory: sourceCategorySchema.nullable(),
  amendmentId: z.uuid().nullable(),
  amendmentKind: amendmentKindSchema.nullable(),
  pinnedCurriculumVersionId: z.uuid().nullable(),
  enrichmentCompatibilityConfirmed: z.boolean(),
  chunkIndex: z.number().int().nonnegative(),
  elementKind: chunkElementKindSchema,
  pageNumber: z.number().int().positive().nullable(),
  section: z.string().nullable(),
  location: z.string().min(1),
  content: z.string().min(1),
  contentSha256: z.string().length(64),
  embeddingIdentity: embeddingIdentitySchema,
  vectorScore: z.number(),
  lexicalScore: z.number(),
  exactCodeBoost: z.number(),
  combinedScore: z.number(),
});
export type FormateurRetrievedChunk = z.infer<typeof formateurRetrievedChunkSchema>;

/**
 * Learner-scoped retrieved chunk DTO (separate named type — Spec4 §20).
 * Never carries documentVersionId, documentCategory, or instructor-only fields.
 */
export const learnerRetrievedChunkSchema = z.object({
  chunkId: z.uuid(),
  subjectId: z.uuid(),
  curriculumVersionId: z.uuid(),
  origin: z.literal("instructor_defined"),
  sourceKind: z.literal("instructor_amendment"),
  visibility: z.literal("apprenant"),
  amendmentId: z.uuid(),
  amendmentKind: amendmentKindSchema,
  chunkIndex: z.number().int().nonnegative(),
  elementKind: z.literal("amendment"),
  location: z.string().min(1),
  content: z.string().min(1),
  contentSha256: z.string().length(64),
  vectorScore: z.number(),
  lexicalScore: z.number(),
  exactCodeBoost: z.number(),
  combinedScore: z.number(),
});
export type LearnerRetrievedChunk = z.infer<typeof learnerRetrievedChunkSchema>;

export const formateurRetrievalQueryResponseSchema = z.object({
  status: z.enum(["grounded", "source_not_found"]),
  evidenceStatus: z.enum(["sufficient", "source_not_found"]),
  subjectId: z.uuid(),
  curriculumVersionId: z.uuid(),
  claimGroundingMode: claimGroundingModeSchema,
  manifestGeneration: z.number().int().nonnegative(),
  embeddingIdentity: embeddingIdentitySchema,
  chunks: z.array(formateurRetrievedChunkSchema),
  warnings: z.array(aiRunWarningSchema),
});
export type FormateurRetrievalQueryResponse = z.infer<typeof formateurRetrievalQueryResponseSchema>;

export const learnerRetrievalResultSchema = z.object({
  status: z.enum(["grounded", "source_not_found"]),
  evidenceStatus: z.enum(["sufficient", "source_not_found"]),
  subjectId: z.uuid(),
  curriculumVersionId: z.uuid(),
  manifestGeneration: z.number().int().nonnegative(),
  chunks: z.array(learnerRetrievedChunkSchema),
});
export type LearnerRetrievalResult = z.infer<typeof learnerRetrievalResultSchema>;

export const sourceIndexStatusResponseSchema = z.object({
  subjectId: z.uuid(),
  manifestId: z.uuid().nullable(),
  status: sourceIndexStatusSchema,
  activeGeneration: z.number().int().nonnegative(),
  nextGeneration: z.number().int().positive(),
  chunkCount: z.number().int().nonnegative(),
  embeddingIdentity: embeddingIdentitySchema.nullable(),
  activeProviderEmbeddingIdentity: embeddingIdentitySchema.nullable(),
  reembedRequired: z.boolean(),
  lastError: z.string().nullable(),
  indexedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime().nullable(),
});
export type SourceIndexStatusResponse = z.infer<typeof sourceIndexStatusResponseSchema>;

export const triggerReindexRequestSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .max(300, "Le motif de réindexation ne peut pas dépasser 300 caractères.")
      .optional(),
    forceReembed: z.boolean().default(false),
  })
  .strict();
export type TriggerReindexRequest = z.infer<typeof triggerReindexRequestSchema>;

export const triggerReindexResponseSchema = z.object({
  runId: z.uuid(),
  status: aiRunStatusSchema,
  retryEpoch: z.number().int().positive(),
  workflow: z.literal("source_index_rebuild"),
  replayed: z.boolean().default(false),
});
export type TriggerReindexResponse = z.infer<typeof triggerReindexResponseSchema>;

/** Credential-free Node -> Python /embeddings wire contracts. */
export const engineEmbedRequestSchema = z
  .object({
    texts: z.array(z.string().min(1)).min(1).max(128),
  })
  .strict();
export type EngineEmbedRequest = z.infer<typeof engineEmbedRequestSchema>;

export const engineEmbedResponseSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  model_digest: z.string().min(1).nullable(),
  dimensions: z.number().int().positive(),
  is_mock: z.boolean(),
  vectors: z.array(z.array(z.number())),
});
export type EngineEmbedResponse = z.infer<typeof engineEmbedResponseSchema>;
