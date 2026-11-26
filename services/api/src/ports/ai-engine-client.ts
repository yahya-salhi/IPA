import type {
  AiProviderHealthStatus,
  EngineEmbedResponse,
  NdjsonStreamFrame,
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

export class AiEngineRequestError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: string, message: string, status: number, retryable: boolean) {
    super(message);
    this.name = "AiEngineRequestError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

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
