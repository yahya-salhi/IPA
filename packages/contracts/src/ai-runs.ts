import { z } from "zod";

export const AI_RUN_WORKFLOWS = ["source_grounding_check", "source_index_rebuild"] as const;
export const aiRunWorkflowSchema = z.enum(AI_RUN_WORKFLOWS);
export type AiRunWorkflow = z.infer<typeof aiRunWorkflowSchema>;

export const AI_RUN_STATUSES = [
  "queued",
  "running",
  "succeeded",
  "needs_review",
  "failed",
] as const;
export const aiRunStatusSchema = z.enum(AI_RUN_STATUSES);
export type AiRunStatus = z.infer<typeof aiRunStatusSchema>;

export const AI_PROVIDERS = [
  "mock",
  "ollama",
  "openai",
  "gemini",
  "anthropic",
  "openrouter",
  "vllm",
] as const;
export const aiProviderSchema = z.enum(AI_PROVIDERS);
export type AiProviderName = z.infer<typeof aiProviderSchema>;

export const AI_DISABLE_REASONS = [
  "env_api_disabled",
  "env_engine_disabled",
  "runtime_disabled",
  "engine_unreachable",
] as const;
export const aiDisableReasonSchema = z.enum(AI_DISABLE_REASONS);
export type AiDisableReason = z.infer<typeof aiDisableReasonSchema>;

export const AI_PROVIDER_HEALTH_STATUSES = [
  "healthy",
  "unhealthy",
  "disabled",
  "unreachable",
] as const;
export const aiProviderHealthStatusSchema = z.enum(AI_PROVIDER_HEALTH_STATUSES);
export type AiProviderHealthStatus = z.infer<typeof aiProviderHealthStatusSchema>;

export const CITATION_REJECTION_REASONS = [
  "SOURCE_NOT_FOUND",
  "OUT_OF_SUBJECT_SCOPE",
  "OUT_OF_AUTHORIZED_VERSION_SCOPE",
  "INVALID_PAGE_NUMBER",
  "PAGE_OUT_OF_BOUNDS",
  "PDF_PAGE_SEMANTICS_ON_NON_PDF",
  "INVALID_LOCATION_REFERENCE",
  "CHUNK_NOT_IN_RETRIEVED_SET",
  "CHUNK_PROVENANCE_MISMATCH",
  "OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN",
  "INSUFFICIENT_EVIDENCE_SOURCE_NOT_FOUND",
] as const;
export const citationRejectionReasonSchema = z.enum(CITATION_REJECTION_REASONS);
export type CitationRejectionReason = z.infer<typeof citationRejectionReasonSchema>;

export const aiRunWarningSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  requiresInstructorReview: z.boolean().default(false),
});
export type AiRunWarning = z.infer<typeof aiRunWarningSchema>;

export const verifiedAiRunSourceSchema = z.object({
  id: z.uuid(),
  retryEpoch: z.number().int().positive(),
  documentVersionId: z.uuid().nullable(),
  documentId: z.uuid().optional(),
  originalFilename: z.string().nullable().optional(),
  versionNumber: z.number().int().positive().optional(),
  chunkId: z.uuid().nullable(),
  origin: z.enum(["official", "instructor_defined"]).nullable().optional(),
  documentCategory: z.enum(["pdm", "guide_pedagogique", "guide_evaluation"]).nullable().optional(),
  amendmentId: z.uuid().nullable().optional(),
  location: z.string().nullable().optional(),
  chunkContentSha256: z.string().length(64).nullable().optional(),
  pageNumber: z.number().int().positive().nullable(),
  section: z.string().nullable(),
  claim: z.string().min(1),
  verificationScope: z.enum(["identity_and_scope_only", "retrieved_chunk_membership"]),
  createdAt: z.iso.datetime(),
});
export type VerifiedAiRunSource = z.infer<typeof verifiedAiRunSourceSchema>;

export const rejectedAiCitationSchema = z.object({
  retryEpoch: z.number().int().positive(),
  documentVersionId: z.string(),
  chunkId: z.string().nullable().optional(),
  pageNumber: z.number().int().nullable().optional(),
  section: z.string().nullable().optional(),
  claim: z.string(),
  reason: citationRejectionReasonSchema,
  detail: z.string().min(1),
});
export type RejectedAiCitation = z.infer<typeof rejectedAiCitationSchema>;

export const aiRunCheckpointSchema = z.object({
  id: z.uuid(),
  retryEpoch: z.number().int().positive(),
  attemptNumber: z.number().int().positive(),
  checkpointKey: z.string().min(1),
  checkpointOrder: z.number().int().positive(),
  frameSchemaVersion: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type AiRunCheckpoint = z.infer<typeof aiRunCheckpointSchema>;

export const aiRunEventSchema = z.object({
  id: z.uuid(),
  retryEpoch: z.number().int().positive(),
  attemptNumber: z.number().int().nonnegative(),
  seq: z.number().int().nonnegative(),
  event: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  occurredAt: z.iso.datetime(),
});
export type AiRunEvent = z.infer<typeof aiRunEventSchema>;

export const aiRunOutputSchema = z.object({
  id: z.uuid(),
  retryEpoch: z.number().int().positive(),
  outputKey: z.string().min(1),
  outputType: z.string().min(1),
  schemaVersion: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  createdAt: z.iso.datetime(),
});
export type AiRunOutput = z.infer<typeof aiRunOutputSchema>;

export const diagnosticMockScenarioSchema = z.enum([
  "valid",
  "invalid_citation",
  "mixed_citations",
  "cross_subject_citation",
  "invalid_page_citation",
  "malformed_then_repaired",
  "malformed_unrecoverable",
]);
export type DiagnosticMockScenario = z.infer<typeof diagnosticMockScenarioSchema>;

export const createAiRunRequestSchema = z
  .object({
    workflow: z.literal("source_grounding_check"),
    subjectId: z.uuid("L'identifiant de matière est invalide."),
    curriculumVersionId: z.uuid("L'identifiant de version de curriculum est invalide.").optional(),
    sourceDocumentVersionIds: z
      .array(z.uuid("Identifiant de version de document source invalide."))
      .min(1, "Sélectionnez au moins une version de document source persistée.")
      .max(20, "Maximum 20 versions de documents sources par exécution diagnostique."),
    diagnosticNote: z
      .string()
      .trim()
      .max(300, "La note diagnostique ne peut pas dépasser 300 caractères.")
      .optional(),
    /** Optional deterministic scenario selector respected ONLY by MockProvider in non-production. */
    mockScenario: diagnosticMockScenarioSchema.optional(),
  })
  .strict();
export type CreateAiRunRequest = z.infer<typeof createAiRunRequestSchema>;

export const createAiRunResponseSchema = z.object({
  runId: z.uuid(),
  status: aiRunStatusSchema,
  retryEpoch: z.number().int().positive(),
  workflow: aiRunWorkflowSchema,
  replayed: z.boolean().default(false),
});
export type CreateAiRunResponse = z.infer<typeof createAiRunResponseSchema>;

export const aiRunSummarySchema = z.object({
  id: z.uuid(),
  workflow: aiRunWorkflowSchema,
  subjectId: z.uuid(),
  subjectCode: z.string().optional(),
  subjectName: z.string().optional(),
  curriculumVersionId: z.uuid().nullable(),
  requestedBy: z.uuid(),
  status: aiRunStatusSchema,
  retryEpoch: z.number().int().positive(),
  attemptNumber: z.number().int().nonnegative(),
  maxAttempts: z.number().int().positive(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  runtimeVersion: z.string().nullable(),
  isMock: z.boolean(),
  promptVersion: z.string().nullable(),
  schemaVersion: z.string().nullable(),
  warningsCount: z.number().int().nonnegative(),
  verifiedSourcesCount: z.number().int().nonnegative(),
  rejectedCitationsCount: z.number().int().nonnegative(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  startedAt: z.iso.datetime().nullable(),
  completedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AiRunSummary = z.infer<typeof aiRunSummarySchema>;

export const aiRunDetailSchema = aiRunSummarySchema.extend({
  authorizedContext: z.record(z.string(), z.unknown()),
  inputRefs: z.record(z.string(), z.unknown()),
  warnings: z.array(aiRunWarningSchema),
  verifiedSources: z.array(verifiedAiRunSourceSchema),
  historicalSources: z.array(verifiedAiRunSourceSchema),
  rejectedCitations: z.array(rejectedAiCitationSchema),
  outputs: z.array(aiRunOutputSchema),
  historicalOutputs: z.array(aiRunOutputSchema),
  checkpoints: z.array(aiRunCheckpointSchema),
  events: z.array(aiRunEventSchema),
});
export type AiRunDetail = z.infer<typeof aiRunDetailSchema>;

export const aiRunListQuerySchema = z.object({
  status: aiRunStatusSchema.optional(),
  workflow: aiRunWorkflowSchema.optional(),
  subjectId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});
export type AiRunListQuery = z.infer<typeof aiRunListQuerySchema>;

export const aiRunListResponseSchema = z.object({
  runs: z.array(aiRunSummarySchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  hasActiveRuns: z.boolean(),
});
export type AiRunListResponse = z.infer<typeof aiRunListResponseSchema>;

export const aiRunEventsResponseSchema = z.object({
  runId: z.uuid(),
  retryEpoch: z.number().int().positive(),
  events: z.array(aiRunEventSchema),
  checkpoints: z.array(aiRunCheckpointSchema),
});
export type AiRunEventsResponse = z.infer<typeof aiRunEventsResponseSchema>;

export const aiStatusResponseSchema = z.object({
  killSwitch: z.object({
    effectiveEnabled: z.boolean(),
    envApiEnabled: z.boolean(),
    envEngineEnabled: z.boolean().nullable(),
    runtimeEnabled: z.boolean(),
    disableReasons: z.array(aiDisableReasonSchema),
    canToggleRuntime: z.boolean(),
    runtimeUpdatedBy: z.uuid().nullable(),
    runtimeUpdatedAt: z.iso.datetime().nullable(),
    runtimeReason: z.string().nullable(),
  }),
  providerHealth: z.object({
    status: aiProviderHealthStatusSchema,
    provider: z.string().nullable(),
    model: z.string().nullable(),
    isMock: z.boolean(),
    checkedAt: z.iso.datetime(),
    detail: z.string().nullable(),
  }),
  queueHealth: z.object({
    redisStatus: z.enum(["healthy", "unavailable"]),
    pendingOutboxCount: z.number().int().nonnegative(),
  }),
});
export type AiStatusResponse = z.infer<typeof aiStatusResponseSchema>;

export const updateAiRuntimeToggleRequestSchema = z
  .object({
    enabled: z.boolean(),
    reason: z
      .string()
      .trim()
      .max(300, "La raison ne peut pas dépasser 300 caractères.")
      .optional(),
  })
  .strict();
export type UpdateAiRuntimeToggleRequest = z.infer<typeof updateAiRuntimeToggleRequestSchema>;

/** Internal typed NDJSON frame contract streamed from credential-free Python engine to Node worker. */
export const ndjsonSourceCitationSchema = z.object({
  document_version_id: z.string(),
  chunk_id: z.string().nullable().optional(),
  page_number: z.number().int().nullable().optional(),
  section: z.string().nullable().optional(),
  claim: z.string(),
});
export type NdjsonSourceCitation = z.infer<typeof ndjsonSourceCitationSchema>;

export const ndjsonWarningSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
  requires_instructor_review: z.boolean().default(false),
});

export const ndjsonMetadataSchema = z.object({
  workflow: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  runtime_version: z.string().nullable().optional(),
  is_mock: z.boolean(),
  prompt_version: z.string().min(1),
  schema_version: z.string().min(1),
});

const ndjsonFrameBaseSchema = z.object({
  frame_schema_version: z.literal("1.0"),
  run_id: z.uuid(),
  retry_epoch: z.number().int().positive(),
  attempt_number: z.number().int().positive(),
  seq: z.number().int().nonnegative(),
  dedupe_key: z.string().min(1),
  emitted_at: z.iso.datetime(),
});

export const ndjsonCheckpointFrameSchema = ndjsonFrameBaseSchema.extend({
  frame_type: z.literal("checkpoint"),
  payload: z.object({
    checkpoint_key: z.string().min(1),
    checkpoint_order: z.number().int().positive(),
    state: z.record(z.string(), z.unknown()),
  }),
});

export const ndjsonEventFrameSchema = ndjsonFrameBaseSchema.extend({
  frame_type: z.literal("event"),
  payload: z.object({
    event: z.string().min(1),
    details: z.record(z.string(), z.unknown()).default({}),
  }),
});

export const ndjsonResultFrameSchema = ndjsonFrameBaseSchema.extend({
  frame_type: z.literal("result"),
  payload: z.object({
    status: z.enum(["success", "needs_review", "failed"]),
    data: z.record(z.string(), z.unknown()).default({}),
    sources: z.array(ndjsonSourceCitationSchema).default([]),
    warnings: z.array(ndjsonWarningSchema).default([]),
    metadata: ndjsonMetadataSchema,
    error_code: z.string().nullable().optional(),
    error_message: z.string().nullable().optional(),
  }),
});

export const ndjsonStreamFrameSchema = z.discriminatedUnion("frame_type", [
  ndjsonCheckpointFrameSchema,
  ndjsonEventFrameSchema,
  ndjsonResultFrameSchema,
]);
export type NdjsonStreamFrame = z.infer<typeof ndjsonStreamFrameSchema>;
