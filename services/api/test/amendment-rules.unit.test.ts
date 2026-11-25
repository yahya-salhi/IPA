import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { AffectedSessionRef, CurriculumProposal } from "@ipa/contracts";
import {
  canConfirmCompatibility,
  canCreateAmendmentOnVersionStatus,
  canTransitionAmendmentToApproved,
  evaluateAmendmentEligibility,
  findDirectlyImpactedStructuralKeys,
  validateAffectedSessionsAgainstProposal,
} from "../src/domain/amendment-rules.js";
import { diffCurriculumProposals } from "../src/domain/curriculum-diff.js";

const V1_ID = randomUUID();
const V2_ID = randomUUID();
const SUBJECT_ID = randomUUID();
const DOC_ID = randomUUID();
const DOC_VER_ID = randomUUID();

function makeProposal(): CurriculumProposal {
  const r = [{ documentId: DOC_ID, documentVersionId: DOC_VER_ID, location: "p. 1" }];
  return {
    subjectId: SUBJECT_ID,
    modules: [
      {
        moduleNumber: { value: "01", references: r },
        normalizedModuleNumber: "1",
        code: { value: "M01", references: r },
        title: { value: "Maintenance matérielle", references: r },
        plannedHours: { value: 20, references: r },
        objectives: [],
        competencyCodes: [],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: { value: "S01", references: r },
        moduleCode: { value: "M01", references: r },
        title: { value: "Diagnostic", references: r },
        plannedHours: { value: 20, references: r },
        objectives: [],
        competencyCodes: [],
        seances: [
          {
            title: { value: "Séance 1 — BIOS", references: r },
            plannedMinutes: { value: 120, references: r },
          },
        ],
      },
    ],
    competencies: [],
    evaluationCriteria: [],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
  };
}

describe("amendment-rules (pure domain rules)", () => {
  it("distinguishes draft creation eligibility from approval eligibility", () => {
    expect(canCreateAmendmentOnVersionStatus("draft")).toBe(true);
    expect(canCreateAmendmentOnVersionStatus("approved")).toBe(true);
    expect(canCreateAmendmentOnVersionStatus("superseded")).toBe(false);

    expect(canTransitionAmendmentToApproved("in_review", "draft").ok).toBe(false);
    expect(canTransitionAmendmentToApproved("in_review", "superseded").ok).toBe(false);
    expect(canTransitionAmendmentToApproved("draft", "approved").ok).toBe(false);
    expect(canTransitionAmendmentToApproved("in_review", "approved").ok).toBe(true);
  });

  it("evaluates usability across pinned, later-unconfirmed, later-confirmed, and superseded states", () => {
    // Approved amendment on currently approved pinned version -> usable
    expect(
      evaluateAmendmentEligibility(
        {
          lifecycleStatus: "approved",
          supersededById: null,
          pinnedCurriculumVersionId: V1_ID,
          targetCurriculumVersionId: V1_ID,
          targetCurriculumVersionStatus: "approved",
          targetCurriculumVersionNumber: 1,
          pinnedCurriculumVersionNumber: 1,
          hasActiveCompatibilityForTarget: false,
        },
        "approved",
      ),
    ).toMatchObject({
      eligibility: "usable",
      enrichmentCompatibilityConfirmed: false,
      isCurrentApproved: true,
      canApprove: false,
    });

    // Later approved official version without confirmation -> confirmation_required
    expect(
      evaluateAmendmentEligibility(
        {
          lifecycleStatus: "approved",
          supersededById: null,
          pinnedCurriculumVersionId: V1_ID,
          targetCurriculumVersionId: V2_ID,
          targetCurriculumVersionStatus: "approved",
          targetCurriculumVersionNumber: 2,
          pinnedCurriculumVersionNumber: 1,
          hasActiveCompatibilityForTarget: false,
        },
        "superseded",
      ),
    ).toMatchObject({
      eligibility: "confirmation_required",
      enrichmentCompatibilityConfirmed: false,
    });

    // Later approved official version WITH active confirmation -> usable
    expect(
      evaluateAmendmentEligibility(
        {
          lifecycleStatus: "approved",
          supersededById: null,
          pinnedCurriculumVersionId: V1_ID,
          targetCurriculumVersionId: V2_ID,
          targetCurriculumVersionStatus: "approved",
          targetCurriculumVersionNumber: 2,
          pinnedCurriculumVersionNumber: 1,
          hasActiveCompatibilityForTarget: true,
        },
        "superseded",
      ),
    ).toMatchObject({
      eligibility: "usable",
      enrichmentCompatibilityConfirmed: true,
    });

    // Superseded amendment is never eligible even if approved
    expect(
      evaluateAmendmentEligibility(
        {
          lifecycleStatus: "approved",
          supersededById: randomUUID(),
          pinnedCurriculumVersionId: V1_ID,
          targetCurriculumVersionId: V2_ID,
          targetCurriculumVersionStatus: "approved",
          targetCurriculumVersionNumber: 2,
          pinnedCurriculumVersionNumber: 1,
          hasActiveCompatibilityForTarget: true,
        },
        "superseded",
      ),
    ).toMatchObject({
      eligibility: "not_eligible",
      isCurrentApproved: false,
    });

    // in_review on draft pinned version -> canApprove is false
    expect(
      evaluateAmendmentEligibility(
        {
          lifecycleStatus: "in_review",
          supersededById: null,
          pinnedCurriculumVersionId: V1_ID,
          targetCurriculumVersionId: null,
          targetCurriculumVersionStatus: null,
          targetCurriculumVersionNumber: null,
          pinnedCurriculumVersionNumber: 1,
          hasActiveCompatibilityForTarget: false,
        },
        "draft",
      ),
    ).toMatchObject({
      eligibility: "not_eligible",
      canApprove: false,
    });
  });

  it("enforces compatibility confirmation prerequisites", () => {
    expect(
      canConfirmCompatibility({
        amendmentStatus: "approved",
        supersededById: null,
        pinnedVersionNumber: 1,
        targetVersionStatus: "approved",
        targetVersionNumber: 2,
      }).ok,
    ).toBe(true);

    expect(
      canConfirmCompatibility({
        amendmentStatus: "approved",
        supersededById: randomUUID(),
        pinnedVersionNumber: 1,
        targetVersionStatus: "approved",
        targetVersionNumber: 2,
      }).ok,
    ).toBe(false);

    expect(
      canConfirmCompatibility({
        amendmentStatus: "approved",
        supersededById: null,
        pinnedVersionNumber: 2,
        targetVersionStatus: "approved",
        targetVersionNumber: 2,
      }).ok,
    ).toBe(false);

    expect(
      canConfirmCompatibility({
        amendmentStatus: "approved",
        supersededById: null,
        pinnedVersionNumber: 1,
        targetVersionStatus: "draft",
        targetVersionNumber: 2,
      }).ok,
    ).toBe(false);
  });

  it("validates canonical affected_sessions against pinned curriculum snapshot and detects direct impacts", () => {
    const v1 = makeProposal();
    const validRefs: AffectedSessionRef[] = [
      {
        scopeType: "seance",
        moduleCode: "M01",
        normalizedModuleNumber: "1",
        sequenceCode: "S01",
        seanceSortOrder: 0,
        seanceTitle: "Séance 1 — BIOS",
        label: "M01 · S01 · Séance 1 — BIOS",
      },
    ];
    expect(validateAffectedSessionsAgainstProposal(validRefs, v1)).toEqual([]);

    const invalidRefs: AffectedSessionRef[] = [
      {
        scopeType: "seance",
        moduleCode: "M01",
        sequenceCode: "S01",
        seanceTitle: "Séance inexistante",
        label: "M01 · S01 · Séance inexistante",
      },
      {
        scopeType: "module",
        moduleCode: "M99",
        label: "M99",
      },
    ];
    expect(validateAffectedSessionsAgainstProposal(invalidRefs, v1)).toHaveLength(2);

    const v2 = structuredClone(v1);
    v2.sequences[0]!.seances[0]!.plannedMinutes.value = 180;
    const diff = diffCurriculumProposals(v1, v2);
    expect(findDirectlyImpactedStructuralKeys(validRefs, diff)).toEqual([
      "module:1|sequence:S01|seance:SÉANCE 1 — BIOS",
    ]);
  });
});
