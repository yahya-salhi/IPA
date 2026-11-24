import {
  CURRICULUM_ISSUE_MESSAGES,
  type CurriculumIssue,
  type CurriculumIssueCode,
  type CurriculumProposal,
  type CurriculumValidationReport,
  type ProvenanceReference,
} from "@ipa/contracts";
import { normalizeModuleNumber, normalizeTitleForComparison } from "./module-identity.js";

export interface CurriculumValidationContext {
  subjectPlannedHours?: number;
}

const WARNING_CODES = new Set<CurriculumIssueCode>([
  "instructor_defined_code",
  "unmapped_content",
  "subject_hours_discrepancy",
  "missing_module_source",
]);

function makeIssue(
  code: CurriculumIssueCode,
  fieldPath: string,
  references: ProvenanceReference[],
  competingReferences: ProvenanceReference[] = [],
): CurriculumIssue {
  return {
    code,
    severity: WARNING_CODES.has(code) ? "warning" : "blocking",
    fieldPath,
    message: CURRICULUM_ISSUE_MESSAGES[code],
    references,
    competingReferences,
  };
}

function dedupeReferences(refs: readonly ProvenanceReference[]): ProvenanceReference[] {
  const seen = new Set<string>();
  const unique: ProvenanceReference[] = [];
  for (const ref of refs) {
    const key = `${ref.documentId}:${ref.documentVersionId}:${ref.location}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(ref);
    }
  }
  return unique;
}

function moduleMatchesCode(
  module: CurriculumProposal["modules"][number],
  sequenceModuleCode: string,
): boolean {
  if (module.code.value === sequenceModuleCode) return true;
  if (module.moduleNumber?.value === sequenceModuleCode) return true;
  const modNorm =
    module.normalizedModuleNumber ??
    normalizeModuleNumber(module.moduleNumber?.value ?? module.code.value);
  const seqNorm = normalizeModuleNumber(sequenceModuleCode);
  return modNorm !== null && seqNorm !== null && modNorm === seqNorm;
}

/** Pure deterministic validation of an extracted curriculum proposal (spec4 §3.4). */
export function validateCurriculumProposal(
  proposal: CurriculumProposal,
  context?: CurriculumValidationContext,
): CurriculumValidationReport {
  const issues: CurriculumIssue[] = [];
  const referencedFields: Array<{ path: string; references: ProvenanceReference[] }> = [];

  proposal.modules.forEach((module, index) => {
    if (module.moduleNumber !== undefined) {
      referencedFields.push({
        path: `modules[${index}].moduleNumber`,
        references: module.moduleNumber.references,
      });
    }
    referencedFields.push(
      { path: `modules[${index}].code`, references: module.code.references },
      { path: `modules[${index}].title`, references: module.title.references },
    );
    if (module.competencyStatement !== undefined) {
      referencedFields.push({
        path: `modules[${index}].competencyStatement`,
        references: module.competencyStatement.references,
      });
    }
    if (module.plannedHours !== undefined) {
      referencedFields.push({
        path: `modules[${index}].plannedHours`,
        references: module.plannedHours.references,
      });
    }
    if (module.evaluationDurationHours !== undefined) {
      referencedFields.push({
        path: `modules[${index}].evaluationDurationHours`,
        references: module.evaluationDurationHours.references,
      });
    }
    (module.objectives ?? []).forEach((objective, objIndex) => {
      referencedFields.push({
        path: `modules[${index}].objectives[${objIndex}]`,
        references: objective.references,
      });
    });
    (module.competencyCodes ?? []).forEach((code, codeIndex) => {
      referencedFields.push({
        path: `modules[${index}].competencyCodes[${codeIndex}]`,
        references: code.references,
      });
    });
    (module.evaluationCriteriaCodes ?? []).forEach((code, codeIndex) => {
      referencedFields.push({
        path: `modules[${index}].evaluationCriteriaCodes[${codeIndex}]`,
        references: code.references,
      });
    });
  });

  proposal.sequences.forEach((sequence, index) => {
    referencedFields.push(
      { path: `sequences[${index}].code`, references: sequence.code.references },
      { path: `sequences[${index}].moduleCode`, references: sequence.moduleCode.references },
      { path: `sequences[${index}].title`, references: sequence.title.references },
      ...sequence.objectives.map((objective, objectiveIndex) => ({
        path: `sequences[${index}].objectives[${objectiveIndex}]`,
        references: objective.references,
      })),
      ...sequence.competencyCodes.map((code, codeIndex) => ({
        path: `sequences[${index}].competencyCodes[${codeIndex}]`,
        references: code.references,
      })),
      ...sequence.seances.flatMap((seance, seanceIndex) => [
        {
          path: `sequences[${index}].seances[${seanceIndex}].title`,
          references: seance.title.references,
        },
        {
          path: `sequences[${index}].seances[${seanceIndex}].plannedMinutes`,
          references: seance.plannedMinutes.references,
        },
      ]),
    );
    if (sequence.plannedHours !== undefined) {
      referencedFields.push({
        path: `sequences[${index}].plannedHours`,
        references: sequence.plannedHours.references,
      });
    }
  });

  proposal.competencies.forEach((competency, index) => {
    referencedFields.push(
      { path: `competencies[${index}].code`, references: competency.code.references },
      { path: `competencies[${index}].description`, references: competency.description.references },
    );
  });

  proposal.evaluationCriteria.forEach((criterion, index) => {
    referencedFields.push(
      { path: `evaluationCriteria[${index}].code`, references: criterion.code.references },
      {
        path: `evaluationCriteria[${index}].description`,
        references: criterion.description.references,
      },
    );
  });

  if (proposal.approvedTotalsHours !== undefined) {
    referencedFields.push({
      path: "approvedTotalsHours",
      references: proposal.approvedTotalsHours.references,
    });
  }

  for (const field of referencedFields) {
    if (field.references.length === 0) {
      issues.push(makeIssue("missing_reference", field.path, []));
    }
  }

  const conflictPaths = new Set<string>();
  for (const conflict of proposal.conflicts) {
    conflictPaths.add(conflict.fieldPath);
    issues.push(
      makeIssue(
        "unresolved_conflict",
        conflict.fieldPath,
        [],
        conflict.values.map((value) => value.reference),
      ),
    );
  }

  // If the subject targets a specific official module number, it must be found in the sources.
  if (proposal.targetModuleNumber !== undefined && proposal.modules.length === 0) {
    issues.push(makeIssue("target_module_not_found", "targetModuleNumber", []));
  }

  // Case E: Unassigned module occurrences without an identified/assigned official module number
  (proposal.unassignedOccurrences ?? []).forEach((occurrence, index) => {
    if (!occurrence.assignedModuleNumber) {
      issues.push(
        makeIssue("unidentified_module_number", `unassignedOccurrences[${index}]`, [
          occurrence.reference,
        ]),
      );
    }
  });

  // Case F: Duplicate occurrences of the same section kind within the same document version
  const occurrencesById = new Map(
    (proposal.moduleOccurrences ?? []).map((occ) => [occ.id, occ] as const),
  );
  proposal.modules.forEach((module, index) => {
    const occs = (module.occurrenceIds ?? [])
      .map((id) => occurrencesById.get(id))
      .filter((occ): occ is NonNullable<typeof occ> => occ !== undefined);
    const byDocAndKind = new Map<string, typeof occs>();
    for (const occ of occs) {
      const key = `${occ.reference.documentVersionId}:${occ.kind}`;
      const list = byDocAndKind.get(key) ?? [];
      list.push(occ);
      byDocAndKind.set(key, list);
    }
    const duplicateRefs: ProvenanceReference[] = [];
    for (const list of byDocAndKind.values()) {
      if (list.length > 1) {
        duplicateRefs.push(...list.map((item) => item.reference));
      }
    }
    if (duplicateRefs.length > 0) {
      issues.push(
        makeIssue(
          "duplicate_module_occurrence",
          `modules[${index}].moduleNumber`,
          [],
          dedupeReferences(duplicateRefs),
        ),
      );
    }
  });

  // Case D: Same normalized module title appearing under distinct official module numbers
  const modulesByTitle = new Map<string, number[]>();
  proposal.modules.forEach((module, index) => {
    const normTitle = normalizeTitleForComparison(module.title.value);
    if (normTitle.length < 4) return;
    const list = modulesByTitle.get(normTitle) ?? [];
    list.push(index);
    modulesByTitle.set(normTitle, list);
  });
  for (const indices of modulesByTitle.values()) {
    if (indices.length < 2) continue;
    const competingRefs = dedupeReferences(
      indices.flatMap((idx) => proposal.modules[idx]!.title.references),
    );
    issues.push(
      makeIssue("module_title_collision", `modules[${indices[0]}].title`, [], competingRefs),
    );
  }

  // Module-to-sequence hours reconciliation: never treat absent sequence breakdown as 0.
  proposal.modules.forEach((module, index) => {
    if (module.plannedHours === undefined) return;
    const childSequences = proposal.sequences.filter((sequence) =>
      moduleMatchesCode(module, sequence.moduleCode.value),
    );
    if (childSequences.length === 0) return;

    const anyMissingSequenceHours = childSequences.some(
      (sequence) => sequence.plannedHours === undefined,
    );
    const knownSum = childSequences.reduce(
      (sum, sequence) => sum + (sequence.plannedHours?.value ?? 0),
      0,
    );
    if (anyMissingSequenceHours || knownSum !== module.plannedHours.value) {
      issues.push(
        makeIssue(
          "module_hours_mismatch",
          `modules[${index}].plannedHours`,
          module.plannedHours.references,
        ),
      );
    }
  });

  // Official programme total reconciliation (D-15): never treat missing module hours as 0.
  if (proposal.approvedTotalsHours !== undefined) {
    const officialTotal = proposal.approvedTotalsHours.value;
    const knownModuleSum = proposal.modules.reduce(
      (sum, module) => sum + (module.plannedHours?.value ?? 0),
      0,
    );
    const missingUnconflictedModuleHours = proposal.modules.some(
      (module, index) =>
        module.plannedHours === undefined && !conflictPaths.has(`modules[${index}].plannedHours`),
    );
    const allModulesHaveHours = proposal.modules.every(
      (module) => module.plannedHours !== undefined,
    );

    if (
      (allModulesHaveHours && knownModuleSum !== officialTotal) ||
      knownModuleSum > officialTotal ||
      missingUnconflictedModuleHours
    ) {
      issues.push(
        makeIssue(
          "total_hours_mismatch",
          "approvedTotalsHours",
          proposal.approvedTotalsHours.references.length > 0
            ? proposal.approvedTotalsHours.references
            : proposal.modules.flatMap((module) => module.plannedHours?.references ?? []),
        ),
      );
    }
    if (
      context?.subjectPlannedHours !== undefined &&
      officialTotal !== context.subjectPlannedHours
    ) {
      issues.push(
        makeIssue(
          "subject_hours_discrepancy",
          "approvedTotalsHours",
          proposal.approvedTotalsHours.references,
        ),
      );
    }
  }

  const traceableOfficialCodes = new Set(
    proposal.competencies
      .filter(
        (competency) => competency.origin === "official" && competency.code.references.length > 0,
      )
      .map((competency) => competency.code.value),
  );
  const instructorDefinedCodes = new Set(
    proposal.competencies
      .filter((competency) => competency.origin === "instructor_defined")
      .map((competency) => competency.code.value),
  );

  const seenCompetencyCodes = new Set<string>();
  proposal.competencies.forEach((competency, index) => {
    if (seenCompetencyCodes.has(competency.code.value)) {
      issues.push(
        makeIssue(
          "duplicate_competency_code",
          `competencies[${index}].code`,
          competency.code.references,
        ),
      );
    } else {
      seenCompetencyCodes.add(competency.code.value);
    }
    if (competency.origin === "instructor_defined") {
      issues.push(
        makeIssue(
          "instructor_defined_code",
          `competencies[${index}].code`,
          competency.code.references,
        ),
      );
    }
  });

  proposal.sequences.forEach((sequence, index) => {
    if (!proposal.modules.some((module) => moduleMatchesCode(module, sequence.moduleCode.value))) {
      issues.push(
        makeIssue(
          "sequence_outside_module",
          `sequences[${index}].moduleCode`,
          sequence.moduleCode.references,
        ),
      );
    }
    sequence.competencyCodes.forEach((code, codeIndex) => {
      if (instructorDefinedCodes.has(code.value) || traceableOfficialCodes.has(code.value)) return;
      issues.push(
        makeIssue(
          "untraceable_competency_code",
          `sequences[${index}].competencyCodes[${codeIndex}]`,
          code.references,
        ),
      );
    });
  });

  return { issues };
}

/**
 * Only contradictory sources and documented cross-document ambiguities may be closed
 * by a documented Formateur decision (spec4 §3.3).
 * Deterministic validation failures need corrected data and a fresh revalidation.
 */
export const RESOLVABLE_ISSUE_CODES = new Set([
  "unresolved_conflict",
  "duplicate_module_occurrence",
  "module_title_collision",
]);

/** Issues produced outside deterministic revalidation must be carried forward. */
export const EXTRACTION_ISSUE_CODES = new Set([
  "unmapped_content",
  "empty_page",
  "empty_or_scanned_page",
  "malformed_page",
  "missing_source_category",
  "missing_module_source",
]);

/** Legacy or extraction issue codes that must always block approval regardless of stored severity. */
export const ALWAYS_BLOCKING_EXTRACTION_CODES = new Set([
  "empty_page",
  "empty_or_scanned_page",
  "malformed_page",
  "missing_source_category",
]);

export function canApproveCurriculum(report: CurriculumValidationReport): boolean {
  return !report.issues.some(
    (issue) =>
      issue.severity === "blocking" &&
      !(RESOLVABLE_ISSUE_CODES.has(issue.code) && issue.resolution),
  );
}
