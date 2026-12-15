import type {
  AiProviderHealthStatus,
  ChunkOrigin,
  EngineEmbedResponse,
  NdjsonStreamFrame,
  NdjsonStreamFrameV11,
  PlanMockScenario,
  PlanRetrievalBucketStatus,
  SessionDeliveryType,
  SourceCategory,
} from "@ipa/contracts";

export interface EngineProviderHealthSnapshot {
  status: AiProviderHealthStatus;
  provider: string | null;
  model: string | null;
  isMock: boolean;
  runtimeVersion: string | null;
  detail: string | null;
}

export interface EngineHealthSnapshot {
  reachable: boolean;
  aiEngineEnabled: boolean | null;
  providerHealth: EngineProviderHealthSnapshot;
}

export interface EngineAuthorizedSource {
  document_id: string;
  document_version_id: string;
  category: string;
  original_filename: string;
  mime_type: string;
  version_number: number;
  page_count: number | null;
  known_locations: string[];
}

export interface EngineExecuteWorkflowInput {
  run_id: string;
  retry_epoch: number;
  attempt_number: number;
  workflow: "source_grounding_check";
  subject_id: string;
  curriculum_version_id: string | null;
  requested_by: string;
  authorized_sources: EngineAuthorizedSource[];
  diagnostic_note?: string | null;
  mock_scenario?: string | null;
  foreign_document_version_id?: string | null;
  resume_checkpoint?: {
    checkpoint_key: string;
    checkpoint_order: number;
    state: Record<string, unknown>;
  } | null;
}

export interface EnginePlanTemplateContextInput {
  code: string;
  title: string;
  description?: string | null;
  planned_minutes: number;
  delivery_type: SessionDeliveryType;
}

export interface EnginePlanBaselineObjectiveInput {
  baseline_ref: string;
  scope: "sequence" | "module";
  official_text: string;
}

export interface EnginePlanBaselineCodeInput {
  baseline_ref: string;
  code: string;
  description: string;
}

export interface EnginePlanStructuredBaselineInput {
  module_code: string;
  module_title: string;
  module_baseline_ref: string;
  sequence_code: string;
  sequence_title: string;
  sequence_baseline_ref: string;
  seance_baseline_ref?: string | null;
  seance_title?: string | null;
  seance_planned_minutes?: number | null;
  official_objectives: EnginePlanBaselineObjectiveInput[];
  official_competencies: EnginePlanBaselineCodeInput[];
  official_evaluation_criteria: EnginePlanBaselineCodeInput[];
}

export interface EnginePlanRetrievedChunkInput {
  chunk_id: string;
  origin: ChunkOrigin;
  document_category?: SourceCategory | null;
  document_version_id?: string | null;
  amendment_id?: string | null;
  location?: string | null;
  content: string;
}

export interface EnginePlanRetrievalBucketStatusesInput {
  pdm: PlanRetrievalBucketStatus;
  guide_pedagogique: PlanRetrievalBucketStatus;
  guide_evaluation: PlanRetrievalBucketStatus;
  instructor_enrichment: PlanRetrievalBucketStatus;
}

export interface EnginePlanGenerationInputsWire {
  target_learner_level?: string | null;
  local_constraints?: string | null;
  planning_notes?: string | null;
  include_enrichment: boolean;
}

export interface EnginePlanRepairContextInput {
  raw_output: string;
  validation_error: string;
}

export type EnginePlanWorkflowMode = "generate" | "repair";

export interface EnginePlanWorkflowInputBase {
  run_id: string;
  retry_epoch: number;
  attempt_number: number;
  workflow: "pedagogical_plan_generation";
  subject_id: string;
  curriculum_version_id: string;
  session_template_id: string;
  requested_by: string;
  template_context: EnginePlanTemplateContextInput;
  planning_baseline: EnginePlanStructuredBaselineInput;
  retrieved_chunks: EnginePlanRetrievedChunkInput[];
  retrieval_bucket_statuses: EnginePlanRetrievalBucketStatusesInput;
  plan_inputs: EnginePlanGenerationInputsWire;
  mock_scenario?: PlanMockScenario | null;
}

export type EnginePlanWorkflowInput =
  | (EnginePlanWorkflowInputBase & {
      mode: "generate";
      repair_context?: null;
    })
  | (EnginePlanWorkflowInputBase & {
      mode: "repair";
      repair_context: EnginePlanRepairContextInput;
    });

export class AiEngineRequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;

  constructor(
    code: string,
    message: string,
    status: number,
    retryable: boolean,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "AiEngineRequestError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Base AI Engine client contract (Tickets 06/07): health, embeddings, and the
 * `source_grounding_check` NDJSON workflow. Consumers that only need these
 * operations (status, retrieval, indexing, routes) depend on this interface only.
 *
 * Ticket 08 workflows live on {@link PlanWorkflowEngineClient} so adding a
 * workflow capability never changes this contract (ADR-10 Decision 9, Clarification 4).
 */
export interface AiEngineClient {
  getHealth(): Promise<EngineHealthSnapshot>;
  embedTexts(
    texts: readonly string[],
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<EngineEmbedResponse>;
  executeWorkflow(
    input: EngineExecuteWorkflowInput,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): AsyncIterable<NdjsonStreamFrame>;
}

/**
 * Capability extension (Ticket 08): clients able to stream the
 * `pedagogical_plan_generation` NDJSON `"1.1"` workflow.
 *
 * Required explicitly by the plan worker pipeline and by production worker wiring.
 */
export interface PlanWorkflowEngineClient extends AiEngineClient {
  executePlanWorkflow(
    input: EnginePlanWorkflowInput,
    options?: { signal?: AbortSignal; timeoutMs?: number },
  ): AsyncIterable<NdjsonStreamFrameV11>;
}

/**
 * Narrows a base client to {@link PlanWorkflowEngineClient}.
 *
 * Only needed where the workflow is DB-driven (the worker dispatches on the persisted
 * `ai_runs.workflow` value, which cannot be known statically). It never fabricates or
 * substitutes a capability: callers must fail closed when it returns `false`.
 */
export function supportsPlanWorkflow(client: AiEngineClient): client is PlanWorkflowEngineClient {
  return "executePlanWorkflow" in client && typeof client.executePlanWorkflow === "function";
}
