import {
  amendmentApproveRequestSchema,
  amendmentCompatibilityResponseSchema,
  amendmentConfirmCompatibilityRequestSchema,
  amendmentCreateRequestSchema,
  amendmentListResponseSchema,
  amendmentNewVersionRequestSchema,
  amendmentRejectRequestSchema,
  amendmentResponseSchema,
  amendmentRevokeCompatibilityRequestSchema,
  amendmentUpdateDraftRequestSchema,
  curriculumApprovalResponseSchema,
  curriculumCompareResponseSchema,
  curriculumCorrectionSchema,
  curriculumVersionHierarchyResponseSchema,
  curriculumVersionListResponseSchema,
  extractionResponseSchema,
  issueResolutionRequestSchema,
  issueResolutionResponseSchema,
  reReviewFlagListResponseSchema,
  resolveReReviewFlagRequestSchema,
  resolveReReviewFlagResponseSchema,
  sourceDocumentListResponseSchema,
  sourceDocumentSchema,
  sourceDocumentVersionHistoryResponseSchema,
  type AmendmentCompatibilityResponse,
  type AmendmentCreateRequest,
  type AmendmentListResponse,
  type AmendmentNewVersionRequest,
  type AmendmentUpdateDraftRequest,
  type CurriculumCompareResponse,
  type CurriculumCorrection,
  type CurriculumReReviewFlagDto,
  type CurriculumVersionHierarchyResponse,
  type CurriculumVersionSummaryDto,
  type ExtractionResponse,
  type InstructorAmendmentDto,
  type ReReviewFlagStatus,
  type SourceCategory,
  type SourceDocument,
  type SourceDocumentVersionHistoryResponse,
} from "@ipa/contracts";
import { apiFetch, apiUpload } from "../../api/api-client";

const MIME_BY_EXTENSION: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

/**
 * Resolves a standard MIME type from the filename extension when the browser omits
 * `File.type` or supplies `application/octet-stream` (common on Windows for Office files).
 */
export function inferSourceMimeType(file: File): string {
  if (file.type && file.type !== "application/octet-stream") {
    return file.type;
  }
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

function buildSourceQuery(filename: string, category: SourceCategory): string {
  const params = new URLSearchParams({ filename, category });
  return params.toString();
}

export async function fetchSubjectSources(subjectId: string): Promise<SourceDocument[]> {
  const raw = await apiFetch(`/api/curriculum/subjects/${encodeURIComponent(subjectId)}/sources`);
  return sourceDocumentListResponseSchema.parse(raw).documents;
}

export async function fetchSourceVersionHistory(
  sourceId: string,
): Promise<SourceDocumentVersionHistoryResponse> {
  const raw = await apiFetch(`/api/curriculum/sources/${encodeURIComponent(sourceId)}/versions`);
  return sourceDocumentVersionHistoryResponseSchema.parse(raw);
}

export async function uploadSubjectSource(
  subjectId: string,
  input: { file: File; category: SourceCategory },
): Promise<SourceDocument> {
  const query = buildSourceQuery(input.file.name, input.category);
  const raw = await apiUpload(
    `/api/curriculum/subjects/${encodeURIComponent(subjectId)}/sources?${query}`,
    input.file,
    inferSourceMimeType(input.file),
  );
  return sourceDocumentSchema.parse(raw);
}

export async function replaceSourceDocument(
  sourceId: string,
  input: { file: File; category: SourceCategory },
): Promise<SourceDocument> {
  const query = buildSourceQuery(input.file.name, input.category);
  const raw = await apiUpload(
    `/api/curriculum/sources/${encodeURIComponent(sourceId)}/replace?${query}`,
    input.file,
    inferSourceMimeType(input.file),
  );
  return sourceDocumentSchema.parse(raw);
}

export async function fetchSubjectVersions(
  subjectId: string,
): Promise<CurriculumVersionSummaryDto[]> {
  const raw = await apiFetch(`/api/curriculum/subjects/${encodeURIComponent(subjectId)}/versions`);
  return curriculumVersionListResponseSchema.parse(raw).versions;
}

export async function extractSubjectCurriculum(subjectId: string): Promise<ExtractionResponse> {
  const raw = await apiFetch(`/api/curriculum/subjects/${encodeURIComponent(subjectId)}/extract`, {
    method: "POST",
    body: {},
  });
  return extractionResponseSchema.parse(raw);
}

export async function fetchCurriculumVersion(versionId: string): Promise<ExtractionResponse> {
  const raw = await apiFetch(`/api/curriculum/versions/${encodeURIComponent(versionId)}`);
  return extractionResponseSchema.parse(raw);
}

/**
 * C1 persisted curriculum hierarchy (modules -> sequences -> seances with DB UUIDs).
 * Returns 200 for approved and read-only superseded versions; 409 CURRICULUM_NOT_APPROVED for draft.
 */
export async function fetchCurriculumVersionHierarchy(
  versionId: string,
): Promise<CurriculumVersionHierarchyResponse> {
  const raw = await apiFetch(`/api/curriculum/versions/${encodeURIComponent(versionId)}/hierarchy`);
  return curriculumVersionHierarchyResponseSchema.parse(raw);
}

export async function applyCurriculumCorrection(
  versionId: string,
  input: CurriculumCorrection,
): Promise<ExtractionResponse> {
  const body = curriculumCorrectionSchema.parse(input);
  const raw = await apiFetch(
    `/api/curriculum/versions/${encodeURIComponent(versionId)}/corrections`,
    {
      method: "PATCH",
      body,
    },
  );
  return extractionResponseSchema.parse(raw);
}

export async function resolveCurriculumIssue(
  issueId: string,
  decision: string,
): Promise<{ issueId: string; decision: string }> {
  const body = issueResolutionRequestSchema.parse({ decision });
  const raw = await apiFetch(`/api/curriculum/issues/${encodeURIComponent(issueId)}/resolve`, {
    method: "POST",
    body,
  });
  return issueResolutionResponseSchema.parse(raw);
}

export async function approveCurriculumVersion(
  versionId: string,
  note?: string,
): Promise<{ versionId: string; status: "approved"; approvedBy: string; approvedAt: string }> {
  const trimmed = note?.trim();
  const raw = await apiFetch(`/api/curriculum/versions/${encodeURIComponent(versionId)}/approve`, {
    method: "POST",
    body: trimmed ? { note: trimmed } : {},
  });
  return curriculumApprovalResponseSchema.parse(raw);
}

export async function compareCurriculumVersions(
  subjectId: string,
  fromVersionId: string,
  toVersionId: string,
): Promise<CurriculumCompareResponse> {
  const params = new URLSearchParams({ fromVersionId, toVersionId });
  const raw = await apiFetch(
    `/api/curriculum/subjects/${encodeURIComponent(subjectId)}/compare?${params.toString()}`,
  );
  return curriculumCompareResponseSchema.parse(raw);
}

export async function fetchReReviewFlags(
  subjectId: string,
  options?: { toVersionId?: string; status?: ReReviewFlagStatus },
): Promise<CurriculumReReviewFlagDto[]> {
  const params = new URLSearchParams();
  if (options?.toVersionId) params.set("toVersionId", options.toVersionId);
  if (options?.status) params.set("status", options.status);
  const query = params.toString();
  const raw = await apiFetch(
    `/api/curriculum/subjects/${encodeURIComponent(subjectId)}/re-review-flags${query ? `?${query}` : ""}`,
  );
  return reReviewFlagListResponseSchema.parse(raw).flags;
}

export async function resolveReReviewFlag(
  flagId: string,
  resolutionNote: string,
): Promise<CurriculumReReviewFlagDto> {
  const body = resolveReReviewFlagRequestSchema.parse({ resolutionNote });
  const raw = await apiFetch(
    `/api/curriculum/re-review-flags/${encodeURIComponent(flagId)}/resolve`,
    {
      method: "POST",
      body,
    },
  );
  return resolveReReviewFlagResponseSchema.parse(raw).flag;
}

export async function resolveStructuralReReviewFlag(
  flagId: string,
  resolutionNote: string,
): Promise<CurriculumReReviewFlagDto> {
  return resolveReReviewFlag(flagId, resolutionNote);
}

export async function fetchSubjectAmendments(
  subjectId: string,
  curriculumVersionId?: string,
): Promise<AmendmentListResponse> {
  const query = curriculumVersionId
    ? `?${new URLSearchParams({ curriculumVersionId }).toString()}`
    : "";
  const raw = await apiFetch(
    `/api/curriculum/subjects/${encodeURIComponent(subjectId)}/amendments${query}`,
  );
  return amendmentListResponseSchema.parse(raw);
}

export async function createAmendment(
  subjectId: string,
  input: AmendmentCreateRequest,
): Promise<InstructorAmendmentDto> {
  const body = amendmentCreateRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/curriculum/subjects/${encodeURIComponent(subjectId)}/amendments`,
    {
      method: "POST",
      body,
    },
  );
  return amendmentResponseSchema.parse(raw).amendment;
}

export async function updateAmendmentDraft(
  amendmentId: string,
  input: AmendmentUpdateDraftRequest,
): Promise<InstructorAmendmentDto> {
  const body = amendmentUpdateDraftRequestSchema.parse(input);
  const raw = await apiFetch(`/api/curriculum/amendments/${encodeURIComponent(amendmentId)}`, {
    method: "PATCH",
    body,
  });
  return amendmentResponseSchema.parse(raw).amendment;
}

export async function createNewAmendmentVersion(
  amendmentId: string,
  input: AmendmentNewVersionRequest,
): Promise<InstructorAmendmentDto> {
  const body = amendmentNewVersionRequestSchema.parse(input);
  const raw = await apiFetch(
    `/api/curriculum/amendments/${encodeURIComponent(amendmentId)}/versions`,
    {
      method: "POST",
      body,
    },
  );
  return amendmentResponseSchema.parse(raw).amendment;
}

export async function submitAmendmentForReview(
  amendmentId: string,
): Promise<InstructorAmendmentDto> {
  const raw = await apiFetch(
    `/api/curriculum/amendments/${encodeURIComponent(amendmentId)}/submit`,
    {
      method: "POST",
      body: {},
    },
  );
  return amendmentResponseSchema.parse(raw).amendment;
}

export async function approveAmendment(
  amendmentId: string,
  reviewNote?: string,
): Promise<InstructorAmendmentDto> {
  const trimmed = reviewNote?.trim();
  const body = amendmentApproveRequestSchema.parse(trimmed ? { reviewNote: trimmed } : {});
  const raw = await apiFetch(
    `/api/curriculum/amendments/${encodeURIComponent(amendmentId)}/approve`,
    {
      method: "POST",
      body,
    },
  );
  return amendmentResponseSchema.parse(raw).amendment;
}

export async function rejectAmendment(
  amendmentId: string,
  reviewNote: string,
): Promise<InstructorAmendmentDto> {
  const body = amendmentRejectRequestSchema.parse({ reviewNote });
  const raw = await apiFetch(
    `/api/curriculum/amendments/${encodeURIComponent(amendmentId)}/reject`,
    {
      method: "POST",
      body,
    },
  );
  return amendmentResponseSchema.parse(raw).amendment;
}

export async function confirmAmendmentCompatibility(
  amendmentId: string,
  curriculumVersionId: string,
  note?: string,
): Promise<AmendmentCompatibilityResponse> {
  const trimmed = note?.trim();
  const body = amendmentConfirmCompatibilityRequestSchema.parse(
    trimmed ? { curriculumVersionId, note: trimmed } : { curriculumVersionId },
  );
  const raw = await apiFetch(
    `/api/curriculum/amendments/${encodeURIComponent(amendmentId)}/compatibility`,
    {
      method: "POST",
      body,
    },
  );
  return amendmentCompatibilityResponseSchema.parse(raw);
}

export async function revokeAmendmentCompatibility(
  amendmentId: string,
  compatibilityId: string,
  revocationReason: string,
): Promise<AmendmentCompatibilityResponse> {
  const body = amendmentRevokeCompatibilityRequestSchema.parse({ revocationReason });
  const raw = await apiFetch(
    `/api/curriculum/amendments/${encodeURIComponent(amendmentId)}/compatibility/${encodeURIComponent(compatibilityId)}/revoke`,
    {
      method: "POST",
      body,
    },
  );
  return amendmentCompatibilityResponseSchema.parse(raw);
}
