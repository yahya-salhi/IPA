import { describe, expect, it } from "vitest";
import type {
  CurriculumIssue,
  CurriculumProposal,
  CurriculumVersionMetadata,
  ProvenanceReference,
} from "@ipa/contracts";
import {
  OCCURRENCE_KIND_LABELS,
  SOURCE_CATEGORY_META,
  canApproveVersion,
  deriveModuleReconciliationStatus,
  isBlockingIssueOpen,
  partitionCurriculumIssues,
  summarizeHoursState,
} from "../src/features/curriculum/curriculum-view-model";

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const DOC_VERSION_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const ISSUE_ID = "44444444-4444-4444-8444-444444444444";

function ref(location = "page 1"): ProvenanceReference {
  return { documentId: DOC_ID, documentVersionId: DOC_VERSION_ID, location };
}

function baseProposal(): CurriculumProposal {
  return {
    subjectId: "55555555-5555-4555-8555-555555555555",
    modules: [
      {
        code: { value: "M01", references: [ref("page 1")] },
        title: { value: "Maintenance", references: [ref("page 1")] },
        plannedHours: { value: 100, references: [ref("page 1")] },
      },
    ],
    sequences: [],
    competencies: [],
    evaluationCriteria: [],
    conflicts: [],
    unmappedLocations: [],
  };
}

function draftMeta(overrides: Partial<CurriculumVersionMetadata> = {}): CurriculumVersionMetadata {
  return {
    versionNumber: 1,
    status: "draft",
    staleRevision: false,
    approvedBy: null,
    approvedAt: null,
    ...overrides,
  };
}

describe("curriculum-view-model", () => {
  it("sépare total officiel, somme des modules et prévision Formateur sans inventer de total", () => {
    const absent = summarizeHoursState(baseProposal(), [], 300);
    expect(absent.officialTotal).toEqual({ kind: "absent" });
    expect(absent.moduleHoursSum).toBe(100);
    expect(absent.subjectPlannedHours).toBe(300);

    const presentProposal: CurriculumProposal = {
      ...baseProposal(),
      approvedTotalsHours: { value: 100, references: [ref("page 1")] },
    };
    const discrepancyIssue: CurriculumIssue = {
      id: ISSUE_ID,
      code: "subject_hours_discrepancy",
      severity: "warning",
      fieldPath: "approvedTotalsHours",
      message: "Écart avec la matière.",
      references: [ref("page 1")],
      competingReferences: [],
    };
    const present = summarizeHoursState(presentProposal, [discrepancyIssue], 300);
    expect(present.officialTotal).toEqual({
      kind: "present",
      value: 100,
      references: [ref("page 1")],
    });
    expect(present.subjectHoursDiscrepancyIssue).toEqual(discrepancyIssue);
  });

  it("identifie un conflit de total officiel sans sélectionner de valeur", () => {
    const proposal: CurriculumProposal = {
      ...baseProposal(),
      conflicts: [
        {
          fieldPath: "approvedTotalsHours",
          values: [
            { value: "300", reference: ref("page 1") },
            { value: "280", reference: ref("page 4") },
          ],
        },
      ],
    };
    const summary = summarizeHoursState(proposal, [], 300);
    expect(summary.officialTotal.kind).toBe("conflict");
  });

  it("n'autorise jamais un contournement textuel des blocages déterministes ou de staleness", () => {
    const deterministicWithNote: CurriculumIssue = {
      id: ISSUE_ID,
      code: "total_hours_mismatch",
      severity: "blocking",
      fieldPath: "approvedTotalsHours",
      message: "Écart bloquant.",
      references: [ref()],
      competingReferences: [],
      resolution: {
        decision: "Tentative de contournement",
        decidedBy: USER_ID,
        decidedAt: "2026-11-23T10:00:00.000Z",
      },
    };
    expect(isBlockingIssueOpen(deterministicWithNote)).toBe(true);
    expect(canApproveVersion(draftMeta(), [deterministicWithNote])).toBe(false);

    const scannedLegacyWarning: CurriculumIssue = {
      id: ISSUE_ID,
      code: "empty_or_scanned_page",
      severity: "warning",
      fieldPath: "PDM.pdf:page 2",
      message: "Page scannée.",
      references: [ref("page 2")],
      competingReferences: [],
    };
    expect(isBlockingIssueOpen(scannedLegacyWarning)).toBe(true);
    expect(canApproveVersion(draftMeta(), [scannedLegacyWarning])).toBe(false);

    const resolvedConflict: CurriculumIssue = {
      id: ISSUE_ID,
      code: "unresolved_conflict",
      severity: "blocking",
      fieldPath: "approvedTotalsHours",
      message: "Conflit.",
      references: [],
      competingReferences: [ref("page 1"), ref("page 2")],
      resolution: {
        decision: "Le PDM fait foi.",
        decidedBy: USER_ID,
        decidedAt: "2026-11-23T10:00:00.000Z",
      },
    };
    const warningOnly: CurriculumIssue = {
      code: "subject_hours_discrepancy",
      severity: "warning",
      fieldPath: "approvedTotalsHours",
      message: "Avertissement.",
      references: [ref("page 1")],
      competingReferences: [],
    };

    const partitioned = partitionCurriculumIssues([resolvedConflict, warningOnly]);
    expect(partitioned.openBlockers).toHaveLength(0);
    expect(partitioned.resolvedBlockers).toHaveLength(1);
    expect(partitioned.warnings).toHaveLength(1);

    expect(canApproveVersion(draftMeta(), [resolvedConflict, warningOnly])).toBe(true);
    expect(canApproveVersion(draftMeta({ staleRevision: true }), [warningOnly])).toBe(false);
    expect(canApproveVersion(draftMeta({ status: "approved" }), [])).toBe(false);
  });

  it("calcule les statuts de réconciliation multi-documents et ne compte jamais une durée absente comme 0", () => {
    const proposal: CurriculumProposal = {
      ...baseProposal(),
      modules: [
        {
          moduleNumber: { value: "01", references: [ref("page 11")] },
          normalizedModuleNumber: "1",
          code: { value: "01", references: [ref("page 11")] },
          title: { value: "Métier et formation", references: [ref("page 11")] },
          plannedHours: { value: 30, references: [ref("page 11")] },
          objectives: [],
          competencyCodes: [],
          evaluationCriteriaCodes: [],
          sourceCoverage: ["pdm", "guide_pedagogique", "guide_evaluation"],
          occurrenceIds: [],
          reconciliationStatus: "confirmed",
        },
        {
          moduleNumber: { value: "15", references: [ref("page 31")] },
          normalizedModuleNumber: "15",
          code: { value: "15", references: [ref("page 31")] },
          title: { value: "Mini projet", references: [ref("page 31")] },
          plannedHours: undefined,
          objectives: [],
          competencyCodes: [],
          evaluationCriteriaCodes: [],
          sourceCoverage: ["pdm", "guide_pedagogique"],
          occurrenceIds: [],
          reconciliationStatus: "conflict",
        },
      ],
      moduleOccurrences: [],
      unassignedOccurrences: [],
    };
    const summary = summarizeHoursState(proposal, [], 300);
    expect(summary.moduleHoursSum).toBe(30);
    expect(summary.modulesWithMissingHoursCount).toBe(1);
    expect(deriveModuleReconciliationStatus(proposal.modules[0]!, 0, [])).toBe("confirmed");
    expect(deriveModuleReconciliationStatus(proposal.modules[1]!, 1, [])).toBe("conflict");
  });

  it("H3: maps internal pdm category and pdm_definition to Programme d'études and compact code PE (preserving GP/GE)", () => {
    const pdmMeta = SOURCE_CATEGORY_META.find((meta) => meta.category === "pdm");
    const gpMeta = SOURCE_CATEGORY_META.find((meta) => meta.category === "guide_pedagogique");
    const geMeta = SOURCE_CATEGORY_META.find((meta) => meta.category === "guide_evaluation");

    expect(pdmMeta).toBeDefined();
    expect(pdmMeta?.label).toBe("Programme d'études");
    expect(pdmMeta?.shortLabel).toBe("Programme d'études");
    expect(pdmMeta?.compactCode).toBe("PE");
    expect(gpMeta?.compactCode).toBe("GP");
    expect(geMeta?.compactCode).toBe("GE");

    expect(OCCURRENCE_KIND_LABELS.pdm_definition).toBe(
      "Définition officielle (Programme d'études)",
    );

    // Internal keys preserved while user-facing labels never expose PDM
    expect(Object.keys(OCCURRENCE_KIND_LABELS)).toContain("pdm_definition");
    for (const meta of SOURCE_CATEGORY_META) {
      expect(meta.label).not.toMatch(/\bPDM\b/);
      expect(meta.shortLabel).not.toMatch(/\bPDM\b/);
      expect(meta.compactCode).not.toMatch(/\bPDM\b/);
    }
    for (const label of Object.values(OCCURRENCE_KIND_LABELS)) {
      expect(label).not.toMatch(/\bPDM\b/);
    }
  });
});
