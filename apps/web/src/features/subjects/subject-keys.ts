/** Typed query-key factory mirroring the /api/subjects REST structure. */
export const subjectKeys = {
  all: ["subjects"] as const,
  list: () => [...subjectKeys.all, "list"] as const,
  detail: (subjectId: string) => [...subjectKeys.all, "detail", subjectId] as const,
};
