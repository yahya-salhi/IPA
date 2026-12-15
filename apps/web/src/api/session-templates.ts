import {
  approvePlanVersionRequestSchema,
  archivePlanVersionRequestSchema,
  clonePlanVersionRequestSchema,
  createAiRunResponseSchema,
  createManualPlanVersionRequestSchema,
  createSessionTemplateRequestSchema,
  generatePlanRequestSchema,
  rejectPlanVersionRequestSchema,
  revalidatePlanVersionRequestSchema,
  sessionTemplateDetailResponseSchema,
  sessionTemplateListQuerySchema,
  sessionTemplateListResponseSchema,
  sessionTemplateResponseSchema,
  sessionTemplateVersionHistoryResponseSchema,
  sessionTemplateVersionListResponseSchema,
  sessionTemplateVersionResponseSchema,
  submitPlanVersionReviewRequestSchema,
  updatePlanVersionDraftRequestSchema,
  updateSessionTemplateRequestSchema,
  type ApprovePlanVersionRequest,
  type ArchivePlanVersionRequest,
  type ClonePlanVersionRequest,
  type CreateAiRunResponse,
  type CreateManualPlanVersionRequest,
  type CreateSessionTemplateRequest,
  type GeneratePlanRequest,
  type RejectPlanVersionRequest,
  type RevalidatePlanVersionRequest,
  type SessionTemplateDetailResponse,
  type SessionTemplateListQuery,
  type SessionTemplateSummary,
  type SessionTemplateVersionDetail,
  type SessionTemplateVersionHistoryResponse,
  type SessionTemplateVersionSummary,
  type SubmitPlanVersionReviewRequest,
  type UpdatePlanVersionDraftRequest,
  type UpdateSessionTemplateRequest,
} from "@ipa/contracts";
import { apiFetch } from "./api-client";

/**
 * Typed TanStack Query v5 key factory mirroring /api/session-templates (ADR-10 §2.10).
 * Object-syntax queries and targeted mutation invalidations reference these keys exclusively.
 */
export const sessionTemplateKeys = {
  all: ["session-templates"] as const,
  list: (filters: SessionTemplateListQuery = {}) => ["session-templates", filters] as const,
  detail: (sessionId: string) => ["session-template", sessionId] as const,
  versions: (sessionId: string) => ["session-template-versions", sessionId] as const,
  version: (sessionId: string, versionId: string) =>
    ["session-template-version", sessionId, versionId] as const,
  versionHistory: (sessionId: string, versionId: string) =>
    ["session-template-version-history", sessionId, versionId] as const,
};

// 1. POST /api/session-templates
export async function createSessionTemplate(
  input: CreateSessionTemplateRequest,
): Promise<SessionTemplateSummary> {
  const body = createSessionTemplateRequestSchema.parse(input);
  const raw = await apiFetch("/api/session-templates", {
    method: "POST",
    body,
  });
  return sessionTemplateResponseSchema.parse(raw).template;
}

// 2. GET /api/session-templates
export async function fetchSessionTemplates(
  filters: SessionTemplateListQuery = {},
): Promise<SessionTemplateSummary[]> {
  const parsed = sessionTemplateListQuerySchema.parse(filters);
  const params = new URLSearchParams();
  if (parsed.subjectId) params.set("subjectId", parsed.subjectId);
  if (parsed.curriculumVersionId) params.set("curriculumVersionId", parsed.curriculumVersionId);
  if (parsed.sequenceId) params.set("sequenceId", parsed.sequenceId);
  const qs = params.toString();
  const raw = await apiFetch(qs ? `/api/session-templates?${qs}` : "/api/session-templates");
  return sessionTemplateListResponseSchema.parse(raw).templates;
}

// 3. GET /api/session-templates/:sessionId
export async function fetchSessionTemplateDetail(
  sessionId: string,
): Promise<SessionTemplateDetailResponse> {
  const raw = await apiFetch(`/api/session-templates/${encodeURIComponent(sessionId)}`);
  return sessionTemplateDetailResponseSchema.parse(raw);
}

// 4. PATCH /api/session-templates/:sessionId
export async function updateSessionTemplate(
  sessionId: string,
  input: UpdateSessionTemplateRequest,
): Promise<SessionTemplateSummary> {
  const body = updateSessionTemplateRequestSchema.parse(input);
  const raw = await apiFetch(`/api/session-templates/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    body,
  });
  return sessionTemplateResponseSchema.parse(raw).template;
}

// 5. POST /api/session-templates/:sessionId/versions (Complete manual draft)
export async function createManualPlanVersion(
  sessionId: string,
  input: CreateManualPlanVersionRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = createManualPlanVersionRequestSchema.parse(input);
  const raw = await apiFetch(`/api/session-templates/${encodeURIComponent(sessionId)}/versions`, {
    method: "POST",
    body,
  });
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 6. GET /api/session-templates/:sessionId/versions
export async function fetchPlanVersions(
  sessionId: string,
): Promise<SessionTemplateVersionSummary[]> {
  const raw = await apiFetch(`/api/session-templates/${encodeURIComponent(sessionId)}/versions`);
  return sessionTemplateVersionListResponseSchema.parse(raw).versions;
}

// 7. GET /api/session-templates/:sessionId/versions/:versionId
export async function fetchPlanVersionDetail(
  sessionId: string,
  versionId: string,
): Promise<SessionTemplateVersionDetail> {
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}`,
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 8. PATCH /api/session-templates/:sessionId/versions/:versionId
export async function updatePlanVersionDraft(
  sessionId: string,
  versionId: string,
  input: UpdatePlanVersionDraftRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = updatePlanVersionDraftRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}`,
    {
      method: "PATCH",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 9. POST /api/session-templates/:sessionId/versions/:versionId/clone
export async function clonePlanVersion(
  sessionId: string,
  versionId: string,
  input: ClonePlanVersionRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = clonePlanVersionRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/clone`,
    {
      method: "POST",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 10. POST /api/session-templates/:sessionId/versions/:versionId/submit-review
export async function submitPlanVersionForReview(
  sessionId: string,
  versionId: string,
  input: SubmitPlanVersionReviewRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = submitPlanVersionReviewRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/submit-review`,
    {
      method: "POST",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 11. POST /api/session-templates/:sessionId/versions/:versionId/revalidate
export async function revalidatePlanVersion(
  sessionId: string,
  versionId: string,
  input: RevalidatePlanVersionRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = revalidatePlanVersionRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/revalidate`,
    {
      method: "POST",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 12. POST /api/session-templates/:sessionId/versions/:versionId/approve
export async function approvePlanVersion(
  sessionId: string,
  versionId: string,
  input: ApprovePlanVersionRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = approvePlanVersionRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/approve`,
    {
      method: "POST",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 13. POST /api/session-templates/:sessionId/versions/:versionId/reject
export async function rejectPlanVersion(
  sessionId: string,
  versionId: string,
  input: RejectPlanVersionRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = rejectPlanVersionRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/reject`,
    {
      method: "POST",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 14. POST /api/session-templates/:sessionId/versions/:versionId/archive
export async function archivePlanVersion(
  sessionId: string,
  versionId: string,
  input: ArchivePlanVersionRequest,
): Promise<SessionTemplateVersionDetail> {
  const body = archivePlanVersionRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/archive`,
    {
      method: "POST",
      body,
    },
  );
  return sessionTemplateVersionResponseSchema.parse(raw).version;
}

// 15. POST /api/session-templates/:sessionId/generate-plan (Async 202)
export async function generatePedagogicalPlan(
  sessionId: string,
  input: GeneratePlanRequest,
  idempotencyKey?: string,
): Promise<CreateAiRunResponse> {
  const body = generatePlanRequestSchema.parse(input);
  const trimmedKey = idempotencyKey?.trim();
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/generate-plan`,
    {
      method: "POST",
      body,
      headers: trimmedKey ? { "Idempotency-Key": trimmedKey } : undefined,
    },
  );
  return createAiRunResponseSchema.parse(raw);
}

// 16. GET /api/session-templates/:sessionId/versions/:versionId/history
export async function fetchPlanVersionHistory(
  sessionId: string,
  versionId: string,
): Promise<SessionTemplateVersionHistoryResponse> {
  const raw = await apiFetch(
    `/api/session-templates/${encodeURIComponent(sessionId)}/versions/${encodeURIComponent(versionId)}/history`,
  );
  return sessionTemplateVersionHistoryResponseSchema.parse(raw);
}
