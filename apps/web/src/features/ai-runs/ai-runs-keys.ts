import type { AiRunListQuery } from "@ipa/contracts";

export const aiRunsKeys = {
  all: ["ai-runs"] as const,
  status: () => [...aiRunsKeys.all, "status"] as const,
  list: (filters: Partial<AiRunListQuery>) => [...aiRunsKeys.all, "list", filters] as const,
  detail: (runId: string) => [...aiRunsKeys.all, "detail", runId] as const,
  retrievalStatus: (subjectId: string) => [...aiRunsKeys.all, "retrieval-status", subjectId] as const,
};
