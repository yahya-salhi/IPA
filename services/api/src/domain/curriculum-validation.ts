import {
  CURRICULUM_ISSUE_MESSAGES,
  type CurriculumIssue,
  type CurriculumIssueCode,
  type CurriculumProposal,
  type CurriculumValidationReport,
  type ProvenanceReference,
} from "@ipa/contracts";

export interface CurriculumValidationContext {
  subjectPlannedHours?: number;
}

function makeIssue(
  code: CurriculumIssueCode,
  fieldPath: string,
  references: ProvenanceReference[],
  competingReferences: ProvenanceReference[] = [],
): CurriculumIssue {
  return {
    code,
    severity:
      code === "instructor_defined_code" ||
      code === "unmapped_content" ||
      code === "subject_hours_discrepancy"
        ? "warning"
        : "blocking",
    fieldPath,
    message: CURRICULUM_ISSUE_MESSAGES[code],
    references,
    competingReferences,
  };
}

/** Pure deterministic validation of an extracted curriculum proposal (spec4 §3.4). */
export function validateCurriculumProposal(
  proposal: CurriculumProposal,
  context?: CurriculumValidationContext,
): CurriculumValidationReport {
  const issues: CurriculumIssue[] = [];
  const referencedFields: Array<{ path: string; references: ProvenanceReference[] }> = [];

  proposal.modules.forEach((module, index) => {
    referencedFields.push(
      { path: `modules[${index}].code`, references: module.code.references },
      { path: `modules[${index}].title`, references: module.title.references },
      { path: `modules[${index}].plannedHours`, references: module.plannedHours.references },
    );
  });
  proposal.sequences.forEach((sequence, index) => {
    referencedFields.push(
      { path: `sequences[${index}].code`, references: sequence.code.references },
      { path: `sequences[${index}].moduleCode`, references: sequence.moduleCode.references },
      { path: `sequences[${index}].title`, references: sequence.title.references },
      { path: `sequences[${index}].plannedHours`, references: sequence.plannedHours.references },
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

  for (const conflict of proposal.conflicts) {
    issues.push(
      makeIssue(
        "unresolved_conflict",
        conflict.fieldPath,
        [],
        conflict.values.map((value) => value.reference),
      ),
    );
  }

  proposal.modules.forEach((module, index) => {
    const total = proposal.sequences
      .filter((sequence) => sequence.moduleCode.value === module.code.value)
      .reduce((sum, sequence) => sum + sequence.plannedHours.value, 0);
    if (total !== module.plannedHours.value) {
      issues.push(
        makeIssue(
          "module_hours_mismatch",
          `modules[${index}].plannedHours`,
          module.plannedHours.references,
        ),
      );
    }
  });

  if (proposal.approvedTotalsHours !== undefined) {
    const officialTotal = proposal.approvedTotalsHours.value;
    const total = proposal.modules.reduce((sum, module) => sum + module.plannedHours.value, 0);
    if (total !== officialTotal) {
      issues.push(
        makeIssue(
          "total_hours_mismatch",
          "approvedTotalsHours",
          proposal.approvedTotalsHours.references.length > 0
            ? proposal.approvedTotalsHours.references
            : proposal.modules.flatMap((module) => module.plannedHours.references),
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
    if (!proposal.modules.some((module) => module.code.value === sequence.moduleCode.value)) {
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
 * Only contradictory sources may be closed by a documented Formateur decision (spec4 §3.3).
 * Deterministic validation failures need corrected data and a fresh revalidation.
 */
export const RESOLVABLE_ISSUE_CODES = new Set(["unresolved_conflict"]);

/** Issues produced outside deterministic revalidation must be carried forward. */
export const EXTRACTION_ISSUE_CODES = new Set([
  "unmapped_content",
  "empty_page",
  "empty_or_scanned_page",
  "malformed_page",
  "missing_source_category",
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
