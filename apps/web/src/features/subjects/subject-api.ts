import {
  subjectDeleteResponseSchema,
  subjectListResponseSchema,
  subjectSchema,
  type Subject,
  type SubjectCreateInput,
  type SubjectDeleteResponse,
  type SubjectStatus,
  type SubjectUpdateInput,
} from "@ipa/contracts";
import { apiFetch } from "../../api/api-client";

export async function fetchSubjects(limit = 200): Promise<Subject[]> {
  const raw = await apiFetch(`/api/subjects?limit=${limit}`);
  return subjectListResponseSchema.parse(raw).subjects;
}

export async function fetchSubject(subjectId: string): Promise<Subject> {
  return subjectSchema.parse(await apiFetch(`/api/subjects/${encodeURIComponent(subjectId)}`));
}

export async function createSubject(input: SubjectCreateInput): Promise<Subject> {
  return subjectSchema.parse(await apiFetch("/api/subjects", { method: "POST", body: input }));
}

export async function updateSubject(
  subjectId: string,
  input: SubjectUpdateInput,
): Promise<Subject> {
  return subjectSchema.parse(
    await apiFetch(`/api/subjects/${encodeURIComponent(subjectId)}`, {
      method: "PATCH",
      body: input,
    }),
  );
}

/** Archive/reactivate a subject (preserves official curriculum history). */
export async function setSubjectStatus(subjectId: string, status: SubjectStatus): Promise<Subject> {
  return subjectSchema.parse(
    await apiFetch(`/api/subjects/${encodeURIComponent(subjectId)}`, {
      method: "PATCH",
      body: { status },
    }),
  );
}

/**
 * Safe hard delete restricted by the server to completely empty subjects
 * (0 sources, 0 curriculum versions, 0 amendments).
 */
export async function deleteEmptySubject(subjectId: string): Promise<SubjectDeleteResponse> {
  return subjectDeleteResponseSchema.parse(
    await apiFetch(`/api/subjects/${encodeURIComponent(subjectId)}`, {
      method: "DELETE",
    }),
  );
}
