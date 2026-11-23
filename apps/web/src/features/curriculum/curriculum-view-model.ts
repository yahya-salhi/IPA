import type {
  CurriculumIssue,
  CurriculumProposal,
  CurriculumVersionMetadata,
  ExtractedConflict,
  ProvenanceReference,
  SourceCategory,
  SourceDocument,
} from "@ipa/contracts";

export const RESOLVABLE_ISSUE_CODES = new Set<string>(["unresolved_conflict"]);
export const DOCUMENTABLE_WARNING_CODES = new Set<string>(["unmapped_content"]);
export const ALWAYS_BLOCKING_EXTRACTION_CODES = new Set<string>([
  "empty_page",
  "empty_or_scanned_page",
  "malformed_page",
  "missing_source_category",
]);

export interface SourceCategoryMeta {
  category: SourceCategory;
  shortLabel: string;
  label: string;
  description: string;
}

export const SOURCE_CATEGORY_META: readonly SourceCategoryMeta[] = [
  {
    category: "pdm",
    shortLabel: "PDM",
    label: "Programme d'Études / PDM",
    description:
      "Programme officiel : structure modulaire, séquences, volumes horaires officiels et compétences.",
  },
  {
    category: "guide_pedagogique",
    shortLabel: "Guide Pédagogique",
    label: "Guide Pédagogique",
    description: "Orientations méthodologiques, progression didactique et contraintes d'atelier.",
  },
  {
    category: "guide_evaluation",
    shortLabel: "Guide d'Évaluation",
    label: "Guide d'Évaluation",
    description: "Critères d'évaluation, grilles d'observation et exigences certificatives.",
  },
];

export type OfficialTotalState =
  | {
      kind: "present";
      value: number;
      references: ProvenanceReference[];
    }
  | {
      kind: "conflict";
      conflict: ExtractedConflict;
      issue?: CurriculumIssue;
    }
  | {
      kind: "absent";
    };

export interface HoursSummaryState {
  moduleHoursSum: number;
  subjectPlannedHours: number;
  officialTotal: OfficialTotalState;
  totalHoursMismatchIssue?: CurriculumIssue;
  subjectHoursDiscrepancyIssue?: CurriculumIssue;
}

export interface PartitionedIssues {
  openBlockers: CurriculumIssue[];
  resolvedBlockers: CurriculumIssue[];
  warnings: CurriculumIssue[];
}

/** Matches backend approval logic: deterministic/structural blockers cannot be bypassed. */
export function isEffectiveBlockingIssue(issue: CurriculumIssue): boolean {
  return issue.severity === "blocking" || ALWAYS_BLOCKING_EXTRACTION_CODES.has(issue.code);
}

export function isBlockingIssueOpen(issue: CurriculumIssue): boolean {
  if (!isEffectiveBlockingIssue(issue)) return false;
  if (RESOLVABLE_ISSUE_CODES.has(issue.code)) {
    return issue.resolution === undefined;
  }
  return true;
}

export function partitionCurriculumIssues(issues: readonly CurriculumIssue[]): PartitionedIssues {
  const openBlockers: CurriculumIssue[] = [];
  const resolvedBlockers: CurriculumIssue[] = [];
  const warnings: CurriculumIssue[] = [];

  for (const issue of issues) {
    if (isEffectiveBlockingIssue(issue)) {
      if (isBlockingIssueOpen(issue)) {
        openBlockers.push(issue);
      } else {
        resolvedBlockers.push(issue);
      }
    } else {
      warnings.push(issue);
    }
  }
  return { openBlockers, resolvedBlockers, warnings };
}

/**
 * Separates official programme hours (`approvedTotalsHours` + official conflicts),
 * extracted module totals, and the Formateur's subject `plannedHours` (D-15).
 */
export function summarizeHoursState(
  proposal: CurriculumProposal,
  issues: readonly CurriculumIssue[],
  subjectPlannedHours: number,
): HoursSummaryState {
  const moduleHoursSum = proposal.modules.reduce((sum, mod) => sum + mod.plannedHours.value, 0);
  const officialConflict = proposal.conflicts.find(
    (conflict) => conflict.fieldPath === "approvedTotalsHours",
  );
  const conflictIssue = issues.find(
    (issue) => issue.code === "unresolved_conflict" && issue.fieldPath === "approvedTotalsHours",
  );

  let officialTotal: OfficialTotalState;
  if (proposal.approvedTotalsHours !== undefined) {
    officialTotal = {
      kind: "present",
      value: proposal.approvedTotalsHours.value,
      references: proposal.approvedTotalsHours.references,
    };
  } else if (officialConflict !== undefined) {
    officialTotal = {
      kind: "conflict",
      conflict: officialConflict,
      issue: conflictIssue,
    };
  } else {
    officialTotal = { kind: "absent" };
  }

  return {
    moduleHoursSum,
    subjectPlannedHours,
    officialTotal,
    totalHoursMismatchIssue: issues.find((issue) => issue.code === "total_hours_mismatch"),
    subjectHoursDiscrepancyIssue: issues.find(
      (issue) => issue.code === "subject_hours_discrepancy",
    ),
  };
}

/** Mirrors server approval gate strictly from persisted version state and blockers. */
export function canApproveVersion(
  version: CurriculumVersionMetadata | undefined,
  issues: readonly CurriculumIssue[],
): boolean {
  if (!version) return false;
  if (version.status !== "draft" || version.staleRevision) return false;
  return issues.every((issue) => !isBlockingIssueOpen(issue));
}

export function formatProvenanceLabel(
  reference: ProvenanceReference,
  sourcesById: ReadonlyMap<string, SourceDocument>,
): string {
  const source = sourcesById.get(reference.documentId);
  const sourceName = source ? source.originalFilename : "Source officielle";
  return `${sourceName} · ${reference.location}`;
}

export function formatFileSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} o`;
  if (sizeBytes < 1024 * 1024) return `${Math.round(sizeBytes / 1024)} Ko`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function formatShortHash(sha256: string): string {
  if (sha256.length <= 16) return sha256;
  return `${sha256.slice(0, 12)}…`;
}

export function formatFrenchDateTime(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "short" });
}
