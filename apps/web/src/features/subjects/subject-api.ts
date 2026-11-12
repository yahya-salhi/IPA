import {
  subjectListResponseSchema,
  subjectSchema,
  type Subject,
  type SubjectCreateInput,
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

/** Archive/reactivate a subject (spec §12.2: subjects have no DELETE route). */
export async function setSubjectStatus(subjectId: string, status: SubjectStatus): Promise<Subject> {
  return subjectSchema.parse(
    await apiFetch(`/api/subjects/${encodeURIComponent(subjectId)}`, {
      method: "PATCH",
      body: { status },
    }),
  );
}
