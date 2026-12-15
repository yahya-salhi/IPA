export const curriculumKeys = {
  all: ["curriculum"] as const,
  subject: (subjectId: string) => [...curriculumKeys.all, "subject", subjectId] as const,
  sources: (subjectId: string) => [...curriculumKeys.subject(subjectId), "sources"] as const,
  sourceVersions: (sourceId: string) =>
    [...curriculumKeys.all, "source-versions", sourceId] as const,
  versions: (subjectId: string) => [...curriculumKeys.subject(subjectId), "versions"] as const,
  version: (versionId: string) => [...curriculumKeys.all, "version", versionId] as const,
  hierarchy: (versionId: string) => [...curriculumKeys.all, "hierarchy", versionId] as const,
  amendments: (subjectId: string, curriculumVersionId?: string) =>
    [...curriculumKeys.subject(subjectId), "amendments", curriculumVersionId ?? "active"] as const,
  reReviewFlagsRoot: (subjectId: string) =>
    [...curriculumKeys.subject(subjectId), "re-review-flags"] as const,
  reReviewFlags: (subjectId: string, toVersionId?: string, status?: string) =>
    [
      ...curriculumKeys.subject(subjectId),
      "re-review-flags",
      toVersionId ?? "all",
      status ?? "all",
    ] as const,
  compare: (subjectId: string, fromVersionId: string, toVersionId: string) =>
    [...curriculumKeys.subject(subjectId), "compare", fromVersionId, toVersionId] as const,
};
