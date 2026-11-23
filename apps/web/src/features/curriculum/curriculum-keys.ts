export const curriculumKeys = {
  all: ["curriculum"] as const,
  subject: (subjectId: string) => [...curriculumKeys.all, "subject", subjectId] as const,
  sources: (subjectId: string) => [...curriculumKeys.subject(subjectId), "sources"] as const,
  versions: (subjectId: string) => [...curriculumKeys.subject(subjectId), "versions"] as const,
  version: (versionId: string) => [...curriculumKeys.all, "version", versionId] as const,
};
