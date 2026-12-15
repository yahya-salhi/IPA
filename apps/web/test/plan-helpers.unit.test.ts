import { describe, expect, it } from "vitest";
import type {
  PedagogicalPlanContent,
  PedagogicalPlanValidationReport,
  SessionTemplateVersionDetail,
  SessionTemplateVersionSummary,
} from "@ipa/contracts";
import { computeClientPlanComparison } from "../src/features/sessions/plan-client-diff";
import {
  LAYER_B_WARNING_CODE_LABELS,
  OBJECTIVE_CLASSIFICATION_LABELS,
  SOURCE_CATEGORY_LABELS,
  computeTotalActivityMinutes,
  formatDurationMinutes,
  groupRequiredWarningAcknowledgements,
  partitionPlanVersions,
  resolvePlanVisualState,
  resolveSelectedVersionId,
} from "../src/features/sessions/plan-view-model";

const TEMPLATE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const REV_1 = "33333333-3333-4333-8333-333333333331";
const REV_2 = "33333333-3333-4333-8333-333333333332";
const NOW = "2026-12-14T10:00:00.000Z";

function makeVersionSummary(
  overrides: Partial<SessionTemplateVersionSummary> & { id: string; versionNumber: number },
): SessionTemplateVersionSummary {
  return {
    sessionTemplateId: TEMPLATE_ID,
    status: "draft",
    creationMode: "manual",
    parentVersionId: null,
    supersededById: null,
    isCurrentApproved: false,
    revisionId: REV_1,
    validatedRevisionId: REV_1,
    hasFormateurEdits: false,
    canApprove: true,
    blockingCount: 0,
    warningCount: 0,
    requiresEvaluationGuideReview: false,
    aiRunId: null,
    aiRunRetryEpoch: null,
    createdBy: USER_ID,
    approvedBy: null,
    approvedAt: null,
    rejectedBy: null,
    rejectedAt: null,
    archivedBy: null,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makePlanContent(overrides: Partial<PedagogicalPlanContent> = {}): PedagogicalPlanContent {
  return {
    schemaVersion: "1.0",
    title: "Diagnostic matériel d'un poste informatique",
    description: "Séance dédiée au diagnostic méthodique des pannes matérielles courantes.",
    learnerLevel: "1re année BTP Maintenance",
    plannedMinutes: 90,
    deliveryType: "mixed",
    prerequisites: ["Sécurité électrique de base", "Architecture matérielle"],
    learningObjectives: [
      {
        objectiveId: "obj-1",
        statement: "Identifier l'origine d'une panne d'alimentation sur un poste fixe.",
        classification: "official_requirement",
        competencyCodes: ["C1.1"],
        verifiedSourceRefs: [],
      },
    ],
    competencyCodes: ["C1.1"],
    pedagogicalMethods: [
      {
        methodId: "m-1",
        name: "Démonstration guidée",
        rationale: "Permet d'observer la procédure de test avant la manipulation autonome.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Mise en situation et rappel sécurité",
        phase: "introduction",
        durationMinutes: 15,
        description: "Rappel des consignes ESD et présentation de la panne simulée.",
        methodId: "m-1",
        instructorRole: "Présente le poste en panne et les consignes de sécurité.",
        learnerActivity: "Observe et formule des hypothèses de diagnostic.",
        competencyCodes: ["C1.1"],
        resourceIds: ["r-1"],
      },
      {
        order: 2,
        title: "Atelier de diagnostic guidé",
        phase: "guided_practice",
        durationMinutes: 75,
        description: "Vérification des tensions au multimètre et remplacement d'un bloc.",
        methodId: "m-1",
        instructorRole: "Accompagne les binômes et valide les mesures.",
        learnerActivity: "Exécute le protocole de mesure et consigne les résultats.",
        competencyCodes: ["C1.1"],
        resourceIds: ["r-1"],
      },
    ],
    resources: [
      {
        resourceId: "r-1",
        name: "Multimètre numérique",
        category: "equipment",
        requirementLevel: "mandatory",
        quantityOrSpec: "1 par binôme",
        constraintNote: "Vérifier les piles avant la séance",
      },
    ],
    safetyInstructions: ["Débrancher le secteur avant toute ouverture du boîtier."],
    assessmentApproach: {
      summary: "Observation directe de la démarche de diagnostic et grille TP.",
      methods: ["practical_observation", "tp_checklist"],
      evaluationCriteriaCodes: ["CE1.1"],
      observableEvidence: ["Mesure correcte des rails 12V et 5V consignée sur fiche."],
      requiresEvaluationGuideReview: false,
    },
    ...overrides,
  };
}

function makeReport(
  overrides: Partial<PedagogicalPlanValidationReport> = {},
): PedagogicalPlanValidationReport {
  return {
    reportSchemaVersion: "1.0",
    ruleVersion: "plan-validation.v1",
    revisionId: REV_1,
    validatedAt: NOW,
    canApprove: true,
    blockingCount: 0,
    warningCount: 0,
    requiresEvaluationGuideReview: false,
    evaluationReviewReasons: [],
    blockingIssues: [],
    warnings: [],
    postEditDrift: [],
    ...overrides,
  };
}

function makeVersionDetail(
  summaryOverrides: Partial<SessionTemplateVersionSummary> & { id: string; versionNumber: number },
  contentOverrides: Partial<PedagogicalPlanContent> = {},
): SessionTemplateVersionDetail {
  return {
    ...makeVersionSummary(summaryOverrides),
    content: makePlanContent(contentOverrides),
    validationReport: makeReport(),
    aiRunProvenance: null,
    acknowledgedWarnings: null,
    approvalNote: null,
    rejectionReason: null,
    archiveNote: null,
  };
}

describe("Ticket 08 Slice 5A — plan-view-model pure helpers", () => {
  it("enforces exact 4-state AI-draft visual grammar precedence (ADR-10 §2.3)", () => {
    // 1. Approved AI-assisted version settles to solid border with zero AI tag
    const approvedAi = resolvePlanVisualState({
      status: "approved",
      creationMode: "ai_assisted",
      hasFormateurEdits: true,
      parentVersionId: null,
      isCurrentApproved: true,
    });
    expect(approvedAi.kind).toBe("approved");
    expect(approvedAi.isDashedAiDraft).toBe(false);
    expect(approvedAi.aiTagText).toBeNull();
    expect(approvedAi.containerClassName).not.toContain("border-dashed");

    // 2. Rejected / archived AI-assisted versions are never presented as active AI proposals
    const rejectedAi = resolvePlanVisualState({
      status: "rejected",
      creationMode: "ai_assisted",
      hasFormateurEdits: false,
      parentVersionId: null,
    });
    expect(rejectedAi.kind).toBe("retired");
    expect(rejectedAi.isDashedAiDraft).toBe(false);
    expect(rejectedAi.aiTagText).toBeNull();

    const archivedAi = resolvePlanVisualState({
      status: "archived",
      creationMode: "ai_assisted",
      hasFormateurEdits: true,
      parentVersionId: null,
    });
    expect(archivedAi.kind).toBe("retired");
    expect(archivedAi.isDashedAiDraft).toBe(false);

    // 3. Manual draft (including manual clone) has solid border from birth and zero AI tag
    const manualClone = resolvePlanVisualState(
      {
        status: "draft",
        creationMode: "manual",
        hasFormateurEdits: false,
        parentVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      },
      2,
    );
    expect(manualClone.kind).toBe("manual_draft");
    expect(manualClone.isDashedAiDraft).toBe(false);
    expect(manualClone.aiTagText).toBeNull();
    expect(manualClone.isManualClone).toBe(true);
    expect(manualClone.cloneSourceVersionNumber).toBe(2);

    // 4a. AI-assisted unmodified draft/in_review
    const aiUnmodified = resolvePlanVisualState({
      status: "draft",
      creationMode: "ai_assisted",
      hasFormateurEdits: false,
      parentVersionId: null,
    });
    expect(aiUnmodified.kind).toBe("ai_draft_unmodified");
    expect(aiUnmodified.isDashedAiDraft).toBe(true);
    expect(aiUnmodified.aiTagText).toBe("[Proposition IA — À valider]");
    expect(aiUnmodified.containerClassName).toContain("border-dashed");
    expect(aiUnmodified.containerClassName).toContain("border-synthesis-purple-border");

    // 4b. AI-assisted Formateur-modified in_review
    const aiModified = resolvePlanVisualState({
      status: "in_review",
      creationMode: "ai_assisted",
      hasFormateurEdits: true,
      parentVersionId: null,
    });
    expect(aiModified.kind).toBe("ai_draft_modified");
    expect(aiModified.isDashedAiDraft).toBe(true);
    expect(aiModified.aiTagText).toBe("[Proposition IA — Modifiée]");
  });

  it("partitions versions with pinned approved first, open DESC, historical DESC, and >= 5 housekeeping hint", () => {
    const versions: SessionTemplateVersionSummary[] = [
      makeVersionSummary({ id: "v1", versionNumber: 1, status: "approved", supersededById: "v3" }),
      makeVersionSummary({ id: "v2", versionNumber: 2, status: "rejected" }),
      makeVersionSummary({
        id: "v3",
        versionNumber: 3,
        status: "approved",
        isCurrentApproved: true,
      }),
      makeVersionSummary({ id: "v4", versionNumber: 4, status: "draft" }),
      makeVersionSummary({ id: "v5", versionNumber: 5, status: "in_review" }),
      makeVersionSummary({ id: "v6", versionNumber: 6, status: "draft" }),
      makeVersionSummary({ id: "v7", versionNumber: 7, status: "draft" }),
      makeVersionSummary({ id: "v8", versionNumber: 8, status: "archived" }),
      makeVersionSummary({ id: "v9", versionNumber: 9, status: "draft" }),
    ];

    const partitioned = partitionPlanVersions(versions);
    expect(partitioned.currentApproved?.id).toBe("v3");
    expect(partitioned.openCandidates.map((v) => v.versionNumber)).toEqual([9, 7, 6, 5, 4]);
    expect(partitioned.historical.map((v) => v.versionNumber)).toEqual([8, 2, 1]);
    expect(partitioned.showHousekeepingHint).toBe(true);
  });

  it("resolves URL ?versionId= and ignores invalid/inaccessible values using S5-D3 fallback order", () => {
    const v1Archived = makeVersionSummary({ id: "v1", versionNumber: 1, status: "archived" });
    const v2Approved = makeVersionSummary({
      id: "v2",
      versionNumber: 2,
      status: "approved",
      isCurrentApproved: true,
    });
    const v3Draft = makeVersionSummary({ id: "v3", versionNumber: 3, status: "draft" });

    // Valid requested ID wins
    expect(resolveSelectedVersionId([v1Archived, v2Approved, v3Draft], "v3")).toBe("v3");
    // Invalid / inaccessible ID falls back to current approved
    expect(resolveSelectedVersionId([v1Archived, v2Approved, v3Draft], "not-in-template")).toBe(
      "v2",
    );
    // Without approved, falls back to latest open candidate
    expect(resolveSelectedVersionId([v1Archived, v3Draft], "unknown")).toBe("v3");
    // Without approved or open, falls back to latest historical version
    expect(resolveSelectedVersionId([v1Archived], null)).toBe("v1");
    // Empty list returns null
    expect(resolveSelectedVersionId([], "v1")).toBeNull();
  });

  it("groups Layer B reviewable warnings dynamically and excludes Layer A NO_MODEL_CITATIONS_PROVIDED", () => {
    const report = makeReport({
      warningCount: 4,
      warnings: [
        {
          code: "SAFETY_INSTRUCTIONS_MISSING",
          severity: "warning",
          fieldPath: "safetyInstructions",
          message: "Consignes de sécurité manquantes.",
          requiresInstructorReview: true,
        },
        {
          code: "NO_MODEL_CITATIONS_PROVIDED",
          severity: "warning",
          fieldPath: "general",
          message: "Never belongs in Layer B checklist.",
          requiresInstructorReview: true,
        },
        {
          code: "RESOURCE_FEASIBILITY_UNVERIFIED",
          severity: "warning",
          fieldPath: "resources",
          message: "Informatif sans révision obligatoire.",
          requiresInstructorReview: false,
        },
      ],
      postEditDrift: [
        {
          code: "POST_EDIT_CITATION_DRIFT",
          severity: "warning",
          scopeKind: "section",
          targetSection: "activities",
          fieldPath: "activities",
          message: "Activités modifiées après génération IA.",
          requiresInstructorReview: true,
        },
        {
          code: "POST_EDIT_CITATION_DRIFT",
          severity: "warning",
          scopeKind: "objective",
          targetSection: "objectives",
          objectiveId: "obj-1",
          fieldPath: "learningObjectives[0]",
          message: "Objectif modifié.",
          requiresInstructorReview: true,
        },
      ],
    });

    const groups = groupRequiredWarningAcknowledgements(report);
    expect(groups.map((g) => g.code)).toEqual([
      "POST_EDIT_CITATION_DRIFT",
      "SAFETY_INSTRUCTIONS_MISSING",
    ]);
    expect(groups[0]?.findings).toHaveLength(2);
    expect(groups[1]?.findings).toHaveLength(1);
  });

  it("computes activity durations and formats French minutes cleanly", () => {
    expect(computeTotalActivityMinutes([{ durationMinutes: 15 }, { durationMinutes: 75 }])).toBe(
      90,
    );
    expect(formatDurationMinutes(45)).toBe("45 min");
    expect(formatDurationMinutes(120)).toBe("2 h");
    expect(formatDurationMinutes(95)).toBe("1 h 35");
  });

  it("H3: maps internal pdm identifiers to Programme d'études without exposing PDM in user-facing labels", () => {
    expect(SOURCE_CATEGORY_LABELS.pdm).toBe("Programme d'études");
    expect(SOURCE_CATEGORY_LABELS.guide_pedagogique).toBe("Guide Pédagogique");
    expect(SOURCE_CATEGORY_LABELS.guide_evaluation).toBe("Guide d'Évaluation");
    expect(OBJECTIVE_CLASSIFICATION_LABELS.officially_derived).toBe(
      "Dérivé du Programme d'études",
    );
    expect(LAYER_B_WARNING_CODE_LABELS.PDM_SOURCE_NOT_PROVIDED).toBe(
      "Programme d'études non fourni lors de la vérification",
    );

    // Internal enum/warning keys remain intact while user-facing display values never expose PDM
    expect(Object.keys(SOURCE_CATEGORY_LABELS)).toContain("pdm");
    expect(Object.keys(LAYER_B_WARNING_CODE_LABELS)).toContain("PDM_SOURCE_NOT_PROVIDED");
    for (const label of [
      ...Object.values(SOURCE_CATEGORY_LABELS),
      ...Object.values(OBJECTIVE_CLASSIFICATION_LABELS),
      ...Object.values(LAYER_B_WARNING_CODE_LABELS),
    ]) {
      expect(label).not.toMatch(/\bPDM\b/);
    }
  });
});

describe("Ticket 08 Slice 5A — plan-client-diff pure comparison", () => {
  it("computes section-by-section diffs across canonical fields without mutating inputs", () => {
    const left = makeVersionDetail({ id: "v1", versionNumber: 1, revisionId: REV_1 });
    const right = makeVersionDetail(
      { id: "v2", versionNumber: 2, revisionId: REV_2 },
      {
        title: "Diagnostic matériel approfondi",
        plannedMinutes: 120,
        prerequisites: ["Sécurité électrique de base", "Lecture de schéma"],
        competencyCodes: ["C1.1", "C1.2"],
        learningObjectives: [
          {
            objectiveId: "obj-1",
            statement: "Identifier et isoler une panne d'alimentation.",
            classification: "instructor_defined",
            competencyCodes: ["C1.1"],
            verifiedSourceRefs: [],
          },
          {
            objectiveId: "obj-2",
            statement: "Documenter un rapport d'intervention technique.",
            classification: "instructor_defined",
            competencyCodes: ["C1.2"],
            verifiedSourceRefs: [],
          },
        ],
        activities: [
          ...makePlanContent().activities,
          {
            order: 3,
            title: "Synthèse et bilan sécurité",
            phase: "synthesis",
            durationMinutes: 30,
            description: "Correction collective des fiches de mesure et rangement.",
            methodId: "m-1",
            instructorRole: "Anime la restitution collective.",
            learnerActivity: "Partage ses résultats et compare les démarches.",
            competencyCodes: ["C1.2"],
            resourceIds: ["r-1"],
          },
        ],
        assessmentApproach: {
          ...makePlanContent().assessmentApproach,
          requiresEvaluationGuideReview: true,
        },
      },
    );

    const leftSnapshot = JSON.stringify(left);
    const rightSnapshot = JSON.stringify(right);

    const diff = computeClientPlanComparison(left, right);

    expect(diff.framing.find((f) => f.field === "title")?.changeKind).toBe("modified");
    expect(diff.framing.find((f) => f.field === "deliveryType")?.changeKind).toBe("unchanged");
    expect(diff.totalActivityMinutes).toEqual({
      left: 90,
      right: 120,
      delta: 30,
      changeKind: "modified",
    });
    expect(diff.prerequisites).toEqual([
      { value: "Sécurité électrique de base", changeKind: "unchanged" },
      { value: "Architecture matérielle", changeKind: "removed" },
      { value: "Lecture de schéma", changeKind: "added" },
    ]);
    expect(diff.learningObjectives.find((o) => o.key === "obj-1")?.changedFields).toEqual([
      "statement",
      "classification",
    ]);
    expect(diff.learningObjectives.find((o) => o.key === "obj-2")?.changeKind).toBe("added");
    expect(diff.activities.find((a) => a.key === "activity-3")?.changeKind).toBe("added");
    expect(diff.assessmentApproach.changeKind).toBe("modified");
    expect(diff.assessmentApproach.changedFields).toEqual(["requiresEvaluationGuideReview"]);
    expect(diff.summary.addedCount).toBeGreaterThan(0);
    expect(diff.summary.removedCount).toBeGreaterThan(0);
    expect(diff.summary.modifiedCount).toBeGreaterThan(0);

    // Pure non-mutation proof
    expect(JSON.stringify(left)).toBe(leftSnapshot);
    expect(JSON.stringify(right)).toBe(rightSnapshot);
  });
});
