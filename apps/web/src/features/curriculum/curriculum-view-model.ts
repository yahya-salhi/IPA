import type {
  AppliedCorrection,
  CurriculumIssue,
  CurriculumProposal,
  CurriculumVersionMetadata,
  ExtractedConflict,
  ModuleOccurrenceKind,
  ModuleProposal,
  ModuleReconciliationStatus,
  ProvenanceReference,
  SourceCategory,
  SourceDocument,
} from "@ipa/contracts";

export const RESOLVABLE_ISSUE_CODES = new Set<string>([
  "unresolved_conflict",
  "duplicate_module_occurrence",
  "module_title_collision",
]);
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
  compactCode: string;
  label: string;
  description: string;
}

export const SOURCE_CATEGORY_META: readonly SourceCategoryMeta[] = [
  {
    category: "pdm",
    shortLabel: "Programme d'études",
    compactCode: "PE",
    label: "Programme d'études",
    description:
      "Programme officiel : structure modulaire, séquences, volumes horaires officiels et compétences.",
  },
  {
    category: "guide_pedagogique",
    shortLabel: "Guide Pédagogique",
    compactCode: "GP",
    label: "Guide Pédagogique",
    description: "Orientations méthodologiques, progression didactique et contraintes d'atelier.",
  },
  {
    category: "guide_evaluation",
    shortLabel: "Guide d'Évaluation",
    compactCode: "GE",
    label: "Guide d'Évaluation",
    description: "Critères d'évaluation, grilles d'observation et exigences certificatives.",
  },
];

export const RECONCILIATION_STATUS_LABELS: Record<ModuleReconciliationStatus, string> = {
  confirmed: "Correspondance confirmée",
  missing_source: "Source manquante",
  conflict: "Conflit à résoudre",
  unidentified_number: "Numéro non identifié",
  potential_duplicate: "Doublon potentiel",
};

export const OCCURRENCE_KIND_LABELS: Record<ModuleOccurrenceKind, string> = {
  pdm_definition: "Définition officielle (Programme d'études)",
  gp_presentation: "Fiche de présentation (GP)",
  gp_planning: "Tableau pédagogique (GP)",
  ge_analysis: "Analyse du programme (GE)",
  ge_practical_spec: "Épreuve pratique (GE)",
  ge_knowledge_spec: "Connaissances pratiques (GE)",
  generic: "Section extraite",
};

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
  modulesWithMissingHoursCount: number;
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

export function getModuleDisplayNumber(module: ModuleProposal): string {
  return module.moduleNumber?.value ?? module.code.value;
}

export function countModuleIssues(
  moduleIndex: number,
  issues: readonly CurriculumIssue[],
): { openBlockers: number; warnings: number } {
  const prefix = `modules[${moduleIndex}]`;
  let openBlockers = 0;
  let warnings = 0;
  for (const issue of issues) {
    if (!issue.fieldPath.startsWith(prefix)) continue;
    if (isEffectiveBlockingIssue(issue)) {
      if (isBlockingIssueOpen(issue)) openBlockers += 1;
    } else {
      warnings += 1;
    }
  }
  return { openBlockers, warnings };
}

export function deriveModuleReconciliationStatus(
  module: ModuleProposal,
  moduleIndex: number,
  issues: readonly CurriculumIssue[],
): ModuleReconciliationStatus {
  const prefix = `modules[${moduleIndex}]`;
  const moduleIssues = issues.filter((issue) => issue.fieldPath.startsWith(prefix));
  if (
    moduleIssues.some(
      (issue) =>
        (issue.code === "unresolved_conflict" || issue.code === "module_title_collision") &&
        isBlockingIssueOpen(issue),
    )
  ) {
    return "conflict";
  }
  if (
    moduleIssues.some(
      (issue) => issue.code === "duplicate_module_occurrence" && isBlockingIssueOpen(issue),
    )
  ) {
    return "potential_duplicate";
  }
  if (module.reconciliationStatus) {
    return module.reconciliationStatus;
  }
  const coverage = module.sourceCoverage ?? [];
  if (coverage.length > 0 && coverage.length < SOURCE_CATEGORY_META.length) {
    return "missing_source";
  }
  return "confirmed";
}

export function indexAppliedCorrections(
  corrections: readonly AppliedCorrection[] | undefined,
): ReadonlyMap<string, AppliedCorrection> {
  const map = new Map<string, AppliedCorrection>();
  for (const correction of corrections ?? []) {
    map.set(correction.fieldPath, correction);
  }
  return map;
}

/**
 * Separates official programme hours (`approvedTotalsHours` + official conflicts),
 * extracted module totals (never treating missing hours as 0), and the Formateur's
 * subject `plannedHours` (D-15).
 */
export function summarizeHoursState(
  proposal: CurriculumProposal,
  issues: readonly CurriculumIssue[],
  subjectPlannedHours: number,
): HoursSummaryState {
  let moduleHoursSum = 0;
  let modulesWithMissingHoursCount = 0;
  for (const mod of proposal.modules) {
    if (mod.plannedHours !== undefined) {
      moduleHoursSum += mod.plannedHours.value;
    } else {
      modulesWithMissingHoursCount += 1;
    }
  }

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
    modulesWithMissingHoursCount,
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
