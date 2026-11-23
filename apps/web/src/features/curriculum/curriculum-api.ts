import {
  curriculumApprovalResponseSchema,
  curriculumCorrectionSchema,
  curriculumVersionListResponseSchema,
  extractionResponseSchema,
  issueResolutionRequestSchema,
  issueResolutionResponseSchema,
  sourceDocumentListResponseSchema,
  sourceDocumentSchema,
  type CurriculumCorrection,
  type CurriculumVersionSummaryDto,
  type ExtractionResponse,
  type SourceCategory,
  type SourceDocument,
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
