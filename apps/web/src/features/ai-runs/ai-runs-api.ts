import {
  aiRunDetailSchema,
  aiRunListResponseSchema,
  aiStatusResponseSchema,
  createAiRunResponseSchema,
  sourceIndexStatusResponseSchema,
  type AiRunDetail,
  type AiRunListQuery,
  type AiRunListResponse,
  type AiStatusResponse,
  type CreateAiRunRequest,
  type CreateAiRunResponse,
  type SourceIndexStatusResponse,
  type UpdateAiRuntimeToggleRequest,
} from "@ipa/contracts";
import { apiFetch } from "../../api/api-client";

export async function fetchAiStatus(): Promise<AiStatusResponse> {
  return aiStatusResponseSchema.parse(await apiFetch("/api/ai/status"));
}

export async function updateAiRuntimeToggle(
  input: UpdateAiRuntimeToggleRequest,
): Promise<AiStatusResponse> {
  return aiStatusResponseSchema.parse(
    await apiFetch("/api/ai/status", {
      method: "PATCH",
      body: input,
    }),
  );
}

export async function fetchAiRuns(query: Partial<AiRunListQuery> = {}): Promise<AiRunListResponse> {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.workflow) params.set("workflow", query.workflow);
  if (query.subjectId) params.set("subjectId", query.subjectId);
  if (query.sessionTemplateId) params.set("sessionTemplateId", query.sessionTemplateId);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset !== undefined) params.set("offset", String(query.offset));
  const qs = params.toString();
  const path = qs ? `/api/ai/runs?${qs}` : "/api/ai/runs";
  return aiRunListResponseSchema.parse(await apiFetch(path));
}

export async function fetchAiRunDetail(runId: string): Promise<AiRunDetail> {
  return aiRunDetailSchema.parse(await apiFetch(`/api/ai/runs/${encodeURIComponent(runId)}`));
}

export async function createAiRun(
  input: CreateAiRunRequest,
  idempotencyKey?: string,
): Promise<CreateAiRunResponse> {
  return createAiRunResponseSchema.parse(
    await apiFetch("/api/ai/runs", {
      method: "POST",
      body: input,
      headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : undefined,
    }),
  );
}

export async function retryAiRun(runId: string): Promise<CreateAiRunResponse> {
  return createAiRunResponseSchema.parse(
    await apiFetch(`/api/ai/runs/${encodeURIComponent(runId)}/retry`, {
      method: "POST",
    }),
  );
}

export async function fetchSubjectRetrievalStatus(
  subjectId: string,
): Promise<SourceIndexStatusResponse> {
  return sourceIndexStatusResponseSchema.parse(
    await apiFetch(`/api/ai/subjects/${encodeURIComponent(subjectId)}/retrieval/status`),
  );
}
