import { describe, expect, it } from "vitest";
import {
  CURRENT_PLAN_VALIDATION_RULE_VERSION,
  type PedagogicalPlanContent,
  type SourceCategory,
} from "@ipa/contracts";
import {
  areValidationFingerprintsEqual,
  buildPedagogicalPlanValidationReport,
  detectPostEditCitationDrift,
  evaluatePdmStructuredBaselineSufficiency,
  evaluateStage1EvidenceSufficiency,
  normalizeClonedPlanObjectives,
  normalizeFormateurObjectives,
  resolveActiveDowngradedObjectiveIds,
  validatePedagogicalPlanContent,
  verifyApprovalWarningAcknowledgements,
  type CitationProvenanceLinkEntry,
} from "../src/domain/pedagogical-plan-validation.js";
import {
  classifyAiProposedObjective,
  type AuthoritativeBaselineObjectiveEntry,
} from "../src/domain/pedagogical-plan-mapper.js";
import type {
  ResolvedBaselineCitation,
  ResolvedChunkCitation,
  StructuredBaselineEntryForVerification,
} from "../src/domain/citation-verifier.js";

const CURRICULUM_VERSION_ID = "11111111-1111-4111-8111-111111111111";
const REVISION_ID = "22222222-2222-4222-8222-222222222222";
const ACTOR_ID = "33333333-3333-4333-8333-333333333333";
const CHUNK_PDM_ID = "44444444-4444-4444-8444-444444444444";
const CHUNK_GP_ID = "55555555-5555-4555-8555-555555555555";
const CHUNK_GE_ID = "66666666-6666-4666-8666-666666666666";
const CHUNK_ENR_ID = "77777777-7777-4777-8777-777777777777";
const DOC_VER_ID = "88888888-8888-4888-8888-888888888888";
const AMENDMENT_ID = "99999999-9999-4999-8999-999999999999";
const SHA_A = "a".repeat(64);
const NOW_ISO = "2026-12-07T14:30:00.000Z";

function makeValidPlan(overrides: Partial<PedagogicalPlanContent> = {}): PedagogicalPlanContent {
  return {
    schemaVersion: "1.0",
    title: "Diagnostic matériel d'un poste informatique",
    description: "Séance dédiée au diagnostic méthodique des pannes matérielles courantes sur poste PC.",
    learnerLevel: "Débutant — 1ère année Maintenance Informatique",
    plannedMinutes: 120,
    deliveryType: "theoretical",
    prerequisites: ["Connaissance de base des composants internes d'un PC"],
    learningObjectives: [
      {
        objectiveId: "obj-1",
        statement: "Identifier les composants matériels critiques d'un poste informatique.",
        classification: "official_requirement",
        competencyCodes: ["C1"],
        verifiedSourceRefs: [
          {
            refKind: "structured_baseline",
            chunkId: null,
            baselineRef: "baseline:objective:0",
            origin: "official",
            documentCategory: null,
            documentVersionId: null,
            amendmentId: null,
            location: null,
          },
        ],
      },
    ],
    competencyCodes: ["C1"],
    pedagogicalMethods: [
      {
        methodId: "m-1",
        name: "Exposé interactif",
        rationale: "Permet d'introduire les notions clés avec questionnement direct des apprenants.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Introduction et mise en situation",
        phase: "introduction",
        durationMinutes: 20,
        description: "Présentation des objectifs de la séance et rappel des prérequis matériels.",
        methodId: "m-1",
        instructorRole: "Animer les échanges et cadrer les objectifs.",
        learnerActivity: "Participer au diagnostic initial oral.",
        competencyCodes: ["C1"],
        resourceIds: [],
      },
      {
        order: 2,
        title: "Exposé structuré des sous-ensembles PC",
        phase: "presentation",
        durationMinutes: 85,
        description: "Analyse guidée de l'alimentation, carte mère, processeur et mémoire vive.",
        methodId: "m-1",
        instructorRole: "Présenter les schémas et expliquer les pannes types.",
        learnerActivity: "Prendre des notes et compléter la fiche de repérage.",
        competencyCodes: ["C1"],
        resourceIds: [],
      },
      {
        order: 3,
        title: "Transition et synthèse finale",
        phase: "transition",
        durationMinutes: 15,
        description: "Rangement des supports et récapitulatif des points essentiels de la séance.",
        methodId: "m-1",
        instructorRole: "Vérifier la compréhension globale et annoncer la séance suivante.",
        learnerActivity: "Formuler une question ou un point clé retenu.",
        competencyCodes: [],
        resourceIds: [],
      },
    ],
    resources: [],
    safetyInstructions: [],
    assessmentApproach: {
      summary: "Vérification formative orale et fiche synthétique en fin de séance.",
      methods: ["formative_check"],
      evaluationCriteriaCodes: ["CE1"],
      observableEvidence: ["Identification exacte des composants sur schéma annoté."],
      requiresEvaluationGuideReview: false,
    },
    ...overrides,
  };
}

function makeDefaultValidationContext() {
  return {
    approvedOfficialCompetencyCodes: new Set(["C1", "C2"]),
    approvedOfficialEvaluationCriteriaCodes: new Set(["CE1", "CE2"]),
    authoritativePdmPlannedMinutes: 120,
    sourceSeancePlannedMinutes: 120,
    availableOfficialCategories: new Set<SourceCategory>([
      "pdm",
      "guide_pedagogique",
      "guide_evaluation",
    ]),
  };
}

describe("Stage 1 PDM Structured Baseline Sufficiency (ADR-03 §3.2)", () => {
  it("evaluates PDM structured baseline sufficiency strictly", () => {
    expect(
      evaluatePdmStructuredBaselineSufficiency({
        hasTraceableModuleAndSequenceProvenance: true,
        approvedObjectivesCount: 1,
        approvedOfficialCompetenciesCount: 1,
        plannedMinutes: 120,
      }),
    ).toBe(true);

    expect(
      evaluatePdmStructuredBaselineSufficiency({
        hasTraceableModuleAndSequenceProvenance: false,
        approvedObjectivesCount: 2,
        approvedOfficialCompetenciesCount: 2,
        plannedMinutes: 120,
      }),
    ).toBe(false);

    expect(
      evaluatePdmStructuredBaselineSufficiency({
        hasTraceableModuleAndSequenceProvenance: true,
        approvedObjectivesCount: 0,
        approvedOfficialCompetenciesCount: 1,
        plannedMinutes: 120,
      }),
    ).toBe(false);

    expect(
      evaluatePdmStructuredBaselineSufficiency({
        hasTraceableModuleAndSequenceProvenance: true,
        approvedObjectivesCount: 1,
        approvedOfficialCompetenciesCount: 0,
        plannedMinutes: 120,
      }),
    ).toBe(false);

    expect(
      evaluatePdmStructuredBaselineSufficiency({
        hasTraceableModuleAndSequenceProvenance: true,
        approvedObjectivesCount: 1,
        approvedOfficialCompetenciesCount: 1,
        plannedMinutes: 0,
      }),
    ).toBe(false);
  });

  it("fails closed with SOURCE_NOT_FOUND when PDM retrieval is empty and baseline is insufficient even if GP/GE are sufficient", () => {
    const result = evaluateStage1EvidenceSufficiency({
      pdmBucketStatus: "source_not_found",
      guidePedagogiqueBucketStatus: "sufficient",
      guideEvaluationBucketStatus: "sufficient",
      pdmStructuredBaselineAvailable: false,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe("SOURCE_NOT_FOUND");
    }
  });

  it("proceeds with PDM_RETRIEVAL_NOT_FOUND and missing GP/GE warnings when baseline is sufficient", () => {
    const result = evaluateStage1EvidenceSufficiency({
      pdmBucketStatus: "source_not_found",
      guidePedagogiqueBucketStatus: "document_not_provided",
      guideEvaluationBucketStatus: "source_not_found",
      pdmStructuredBaselineAvailable: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warnings.map((w) => w.code)).toEqual([
        "PDM_RETRIEVAL_NOT_FOUND",
        "GUIDE_PEDAGOGIQUE_NOT_AVAILABLE",
        "GUIDE_EVALUATION_NOT_AVAILABLE",
      ]);
      expect(result.warnings.every((w) => w.requiresInstructorReview)).toBe(true);
    }
  });
});

describe("validatePedagogicalPlanContent — Tier 1, Tier 2, Tier 3 & Three-Way Duration (ADR-06 D3)", () => {
  it("passes cleanly with zero blocking issues and zero warnings for a fully aligned theoretical plan", () => {
    const result = validatePedagogicalPlanContent({
      content: makeValidPlan(),
      ...makeDefaultValidationContext(),
    });
    expect(result.tier1Issues).toEqual([]);
    expect(result.blockingIssues).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.requiresEvaluationGuideReview).toBe(false);
    expect(result.evaluationReviewReasons).toEqual([]);
    expect(result.canonicalContent?.assessmentApproach.requiresEvaluationGuideReview).toBe(false);
  });

  it("enforces Tier 1 integrity checks (schema, duplicate IDs, broken refs, non-contiguous order)", () => {
    const schemaFail = validatePedagogicalPlanContent({
      content: { schemaVersion: "2.0" },
      ...makeDefaultValidationContext(),
    });
    expect(schemaFail.tier1Issues[0]?.code).toBe("CANONICAL_ASSEMBLY_FAILED");
    expect(schemaFail.canonicalContent).toBeNull();

    const dupIds = validatePedagogicalPlanContent({
      content: makeValidPlan({
        pedagogicalMethods: [
          { methodId: "m-1", name: "Méthode A", rationale: "Justification détaillée A." },
          { methodId: "m-1", name: "Méthode B", rationale: "Justification détaillée B." },
        ],
      }),
      ...makeDefaultValidationContext(),
    });
    expect(dupIds.tier1Issues.map((i) => i.code)).toContain("DUPLICATE_LOCAL_ENTITY_ID");

    const brokenRefAndOrder = validatePedagogicalPlanContent({
      content: makeValidPlan({
        resources: [
          {
            resourceId: "r-1",
            name: "Multimètre",
            category: "equipment",
            requirementLevel: "mandatory",
            quantityOrSpec: "1 par binôme",
            constraintNote: null,
          },
        ],
        activities: [
          {
            order: 2,
            title: "Activité hors ordre",
            phase: "presentation",
            durationMinutes: 120,
            description: "Description détaillée d'une activité avec références cassées.",
            methodId: "m-missing",
            instructorRole: "Guider les apprenants.",
            learnerActivity: "Effectuer l'exercice.",
            competencyCodes: ["C1"],
            resourceIds: ["r-1", "r-1", "r-missing"],
          },
        ],
      }),
      ...makeDefaultValidationContext(),
    });
    const codes = brokenRefAndOrder.tier1Issues.map((i) => i.code);
    expect(codes).toContain("INVALID_ACTIVITY_ORDERING");
    expect(codes).toContain("BROKEN_LOCAL_REFERENCE");
  });

  it("enforces all 9 Tier 2 blocking rules with exact matching (zero fuzzy code normalization)", () => {
    const plan = makeValidPlan({
      plannedMinutes: 150, // conflicts with authoritativePdmPlannedMinutes (120) and activity sum (120)
      competencyCodes: ["C1", "C1", "C01", "C2"], // duplicate C1, fuzzy C01 rejected, C2 uncovered
      learningObjectives: [
        {
          objectiveId: "obj-1",
          statement: "Identifier les composants matériels critiques d'un poste informatique.",
          classification: "instructor_defined",
          competencyCodes: ["C1", "C1", "C99"], // duplicate C1, C99 not in plan
          verifiedSourceRefs: [],
        },
      ],
      activities: [
        {
          order: 1,
          title: "Activité principale",
          phase: "presentation",
          durationMinutes: 120,
          description: "Présentation complète des composants matériels du poste informatique.",
          methodId: "m-1",
          instructorRole: "Présenter les concepts.",
          learnerActivity: "Prendre des notes.",
          competencyCodes: ["C1", "C88"], // C88 not in plan
          resourceIds: [],
        },
      ],
      assessmentApproach: {
        summary: "Évaluation formative et critères incohérents pour tester toutes les règles Tier 2.",
        methods: ["none", "formative_check"], // conflict with none
        evaluationCriteriaCodes: ["CE1", "CE1", "CE-01"], // duplicate CE1, fuzzy CE-01 rejected
        observableEvidence: ["Fiche de vérification complétée par l'apprenant."],
        requiresEvaluationGuideReview: false,
      },
    });

    const result = validatePedagogicalPlanContent({
      content: plan,
      ...makeDefaultValidationContext(),
    });

    expect(result.tier1Issues).toEqual([]);
    const blockingCodes = new Set(result.blockingIssues.map((i) => i.code));
    expect(blockingCodes).toEqual(
      new Set([
        "ACTIVITY_DURATION_SUM_MISMATCH",
        "AUTHORITATIVE_PDM_DURATION_MISMATCH",
        "UNKNOWN_COMPETENCY_CODE",
        "DUPLICATE_COMPETENCY_CODE",
        "ITEM_COMPETENCY_NOT_IN_PLAN",
        "UNCOVERED_PLAN_COMPETENCY",
        "UNKNOWN_EVALUATION_CRITERION_CODE",
        "DUPLICATE_EVALUATION_CRITERION_CODE",
        "ASSESSMENT_METHOD_NONE_CONFLICT",
      ]),
    );
    expect(result.blockingIssues.every((i) => i.requiresInstructorReview === false)).toBe(true);
    // Because authoritativePdmPlannedMinutes conflict is active, OFFICIAL_DURATION_DEVIATION must NOT fire
    expect(result.warnings.map((w) => w.code)).not.toContain("OFFICIAL_DURATION_DEVIATION");
  });

  it("enforces three-way duration rule: extracted source_seance deviation alone is Tier 3 OFFICIAL_DURATION_DEVIATION", () => {
    const result = validatePedagogicalPlanContent({
      content: makeValidPlan({ plannedMinutes: 120 }),
      ...makeDefaultValidationContext(),
      authoritativePdmPlannedMinutes: null,
      sourceSeancePlannedMinutes: 90,
    });
    expect(result.blockingIssues).toEqual([]);
    expect(result.warnings.map((w) => w.code)).toEqual(["OFFICIAL_DURATION_DEVIATION"]);
  });

  it("emits practical/mixed resource & safety warnings and RESOURCE_FEASIBILITY_UNVERIFIED", () => {
    const practicalNoRes = validatePedagogicalPlanContent({
      content: makeValidPlan({
        deliveryType: "practical",
        resources: [],
        safetyInstructions: [],
      }),
      ...makeDefaultValidationContext(),
    });
    expect(practicalNoRes.warnings.map((w) => w.code)).toEqual([
      "PRACTICAL_RESOURCES_MISSING",
      "SAFETY_INSTRUCTIONS_MISSING",
    ]);

    const practicalWithRes = validatePedagogicalPlanContent({
      content: makeValidPlan({
        deliveryType: "mixed",
        resources: [
          {
            resourceId: "r-1",
            name: "Bracelet antistatique ESD",
            category: "equipment",
            requirementLevel: "mandatory",
            quantityOrSpec: "1 par poste",
            constraintNote: null,
          },
        ],
        safetyInstructions: ["Débrancher le poste du secteur avant toute ouverture du boîtier."],
      }),
      ...makeDefaultValidationContext(),
    });
    expect(practicalWithRes.warnings.map((w) => w.code)).toEqual([
      "RESOURCE_FEASIBILITY_UNVERIFIED",
    ]);
  });

  it("recomputes requiresEvaluationGuideReview fresh and clears stale true after fixing evaluation criteria", () => {
    const missingCriteria = validatePedagogicalPlanContent({
      content: makeValidPlan({
        assessmentApproach: {
          summary: "Observation pratique en atelier sans critère rattaché pour le moment.",
          methods: ["practical_observation"],
          evaluationCriteriaCodes: [],
          observableEvidence: ["Vérification des branchements par l'apprenant."],
          requiresEvaluationGuideReview: false,
        },
      }),
      ...makeDefaultValidationContext(),
    });
    expect(missingCriteria.requiresEvaluationGuideReview).toBe(true);
    expect(missingCriteria.evaluationReviewReasons).toEqual([
      "MISSING_EVALUATION_CRITERIA_MAPPING",
    ]);
    expect(missingCriteria.canonicalContent?.assessmentApproach.requiresEvaluationGuideReview).toBe(
      true,
    );

    // Once criterion is mapped and guide_evaluation is present, stale true resets cleanly to false
    const fixed = validatePedagogicalPlanContent({
      content: makeValidPlan({
        assessmentApproach: {
          summary: "Observation pratique en atelier alignée sur le critère CE1.",
          methods: ["practical_observation"],
          evaluationCriteriaCodes: ["CE1"],
          observableEvidence: ["Vérification des branchements par l'apprenant."],
          requiresEvaluationGuideReview: true, // stale incoming true
        },
      }),
      ...makeDefaultValidationContext(),
    });
    expect(fixed.requiresEvaluationGuideReview).toBe(false);
    expect(fixed.evaluationReviewReasons).toEqual([]);
    expect(fixed.canonicalContent?.assessmentApproach.requiresEvaluationGuideReview).toBe(false);
  });

  it("emits shared curriculum-baseline availability warnings and phantom-free OBJECTIVE_CLASSIFICATION_DOWNGRADED", () => {
    const result = validatePedagogicalPlanContent({
      content: makeValidPlan(),
      ...makeDefaultValidationContext(),
      availableOfficialCategories: new Set<SourceCategory>([]),
      currentDowngradedObjectiveIds: new Set(["obj-1", "obj-deleted-phantom"]),
    });
    expect(result.warnings.map((w) => w.code)).toEqual([
      "PDM_SOURCE_NOT_PROVIDED",
      "GUIDE_PEDAGOGIQUE_NOT_AVAILABLE",
      "GUIDE_EVALUATION_NOT_AVAILABLE",
      "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
    ]);
    expect(result.requiresEvaluationGuideReview).toBe(true);
    expect(result.evaluationReviewReasons).toEqual(["GUIDE_EVALUATION_NOT_AVAILABLE"]);
    // Phantom ID must not appear
    const downgradeWarnings = result.warnings.filter(
      (w) => w.code === "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
    );
    expect(downgradeWarnings).toHaveLength(1);
    expect(downgradeWarnings[0]?.entityId).toBe("obj-1");
  });
});

describe("Objective Classification & Formateur / Clone Normalization (ADR-06 D4, ADR-08 D2)", () => {
  const baselineObjectives = new Map<string, AuthoritativeBaselineObjectiveEntry>([
    [
      "baseline:objective:0",
      {
        baselineRef: "baseline:objective:0",
        baselineKind: "objective",
        origin: "official",
        officialText: "Identifier les composants matériels critiques d'un poste informatique.",
      },
    ],
  ]);

  const pdmChunkCit: ResolvedChunkCitation = {
    citationId: "cit-pdm",
    refKind: "retrieved_chunk",
    sourceDedupeKey: `${CHUNK_PDM_ID}|p1|h1`,
    chunkId: CHUNK_PDM_ID,
    origin: "official",
    documentCategory: "pdm",
    documentVersionId: DOC_VER_ID,
    amendmentId: null,
    location: "Page 1",
    pageNumber: 1,
    section: "Objectifs",
    chunkContentSha256: SHA_A,
    claimType: "official_requirement",
    targetSection: "objectives",
    claim: "Objectif officiel du module",
  };

  const gpChunkCit: ResolvedChunkCitation = {
    ...pdmChunkCit,
    citationId: "cit-gp",
    chunkId: CHUNK_GP_ID,
    documentCategory: "guide_pedagogique",
    claimType: "pedagogical_guidance",
  };

  const geChunkCit: ResolvedChunkCitation = {
    ...pdmChunkCit,
    citationId: "cit-ge",
    chunkId: CHUNK_GE_ID,
    documentCategory: "guide_evaluation",
    claimType: "evaluation_guidance",
  };

  const enrichmentChunkCit: ResolvedChunkCitation = {
    citationId: "cit-enr",
    refKind: "retrieved_chunk",
    sourceDedupeKey: `${CHUNK_ENR_ID}|enr|h2`,
    chunkId: CHUNK_ENR_ID,
    origin: "instructor_defined",
    documentCategory: null,
    documentVersionId: null,
    amendmentId: AMENDMENT_ID,
    location: "Amendement Formateur",
    pageNumber: null,
    section: null,
    chunkContentSha256: SHA_A,
    claimType: "instructor_enrichment",
    targetSection: "objectives",
    claim: "Adaptation atelier locale",
  };

  const baselineObjCit: ResolvedBaselineCitation = {
    citationId: "cit-base-obj",
    refKind: "structured_baseline",
    baselineRef: "baseline:objective:0",
    baselineKind: "objective",
    origin: "official",
    curriculumVersionId: CURRICULUM_VERSION_ID,
    entityId: "obj-0",
    sourceReferences: [],
    claimType: "official_requirement",
    targetSection: "objectives",
    claim: "Objectif officiel exact",
  };

  const baselineCritCit: ResolvedBaselineCitation = {
    citationId: "cit-base-crit",
    refKind: "structured_baseline",
    baselineRef: "baseline:criterion:CE1",
    baselineKind: "criterion",
    origin: "official",
    curriculumVersionId: CURRICULUM_VERSION_ID,
    entityId: "ce-1",
    sourceReferences: [],
    claimType: "evaluation_guidance",
    targetSection: "assessment",
    claim: "Critère officiel CE1",
  };

  it("grants official_requirement ONLY on verbatim baseline:objective:* match and enforces all downgrade rules", () => {
    // 1. Exact verbatim match (with extra whitespace normalized) -> official_requirement
    const verbatim = classifyAiProposedObjective({
      objectiveId: "obj-1",
      statement: "  Identifier   les composants matériels critiques d'un poste informatique. ",
      proposedClassification: "official_requirement",
      resolvedCitations: [baselineObjCit],
      baselineObjectives,
    });
    expect(verbatim.classification).toBe("official_requirement");
    expect(verbatim.downgraded).toBeNull();

    // 2. PDM chunk alone NEVER establishes official_requirement -> downgraded to officially_derived
    const pdmChunkOnly = classifyAiProposedObjective({
      objectiveId: "obj-1",
      statement: "Identifier les composants matériels critiques d'un poste informatique.",
      proposedClassification: "official_requirement",
      resolvedCitations: [pdmChunkCit],
      baselineObjectives,
    });
    expect(pdmChunkOnly.classification).toBe("officially_derived");
    expect(pdmChunkOnly.downgraded?.assignedClassification).toBe("officially_derived");

    // 3. Mixed official baseline + instructor_enrichment -> always instructor_defined (mixed-origin precedence)
    const mixed = classifyAiProposedObjective({
      objectiveId: "obj-1",
      statement: "Identifier les composants matériels critiques d'un poste informatique.",
      proposedClassification: "official_requirement",
      resolvedCitations: [baselineObjCit, enrichmentChunkCit],
      baselineObjectives,
    });
    expect(mixed.classification).toBe("instructor_defined");
    expect(mixed.verifiedSourceRefs).toHaveLength(2); // provenance preserved without granting official status
    expect(mixed.downgraded?.assignedClassification).toBe("instructor_defined");

    // 4. GP / GE / baseline:criterion:* alone NEVER qualify for officially_derived -> instructor_defined
    const nonPdmOnly = classifyAiProposedObjective({
      objectiveId: "obj-1",
      statement: "Appliquer une grille de contrôle de fin de séance.",
      proposedClassification: "officially_derived",
      resolvedCitations: [gpChunkCit, geChunkCit, baselineCritCit],
      baselineObjectives,
    });
    expect(nonPdmOnly.classification).toBe("instructor_defined");
    expect(nonPdmOnly.downgraded?.assignedClassification).toBe("instructor_defined");

    // 5. Never auto-promotes instructor_defined upward even when exact baseline ref is attached
    const noPromotion = classifyAiProposedObjective({
      objectiveId: "obj-1",
      statement: "Identifier les composants matériels critiques d'un poste informatique.",
      proposedClassification: "instructor_defined",
      resolvedCitations: [baselineObjCit],
      baselineObjectives,
    });
    expect(noPromotion.classification).toBe("instructor_defined");
    expect(noPromotion.downgraded).toBeNull();
  });

  it("enforces ADR-06 §4.3 & §5.2A on Formateur manual creation and draft PATCH", () => {
    const previous = makeValidPlan({
      learningObjectives: [
        {
          objectiveId: "obj-1",
          statement: "Identifier les composants matériels critiques d'un poste informatique.",
          classification: "official_requirement",
          competencyCodes: ["C1"],
          verifiedSourceRefs: [
            {
              refKind: "structured_baseline",
              chunkId: null,
              baselineRef: "baseline:objective:0",
              origin: "official",
              documentCategory: null,
              documentVersionId: null,
              amendmentId: null,
              location: null,
            },
          ],
        },
        {
          objectiveId: "obj-2",
          statement: "Expliquer le rôle de la carte mère.",
          classification: "officially_derived",
          competencyCodes: ["C1"],
          verifiedSourceRefs: [
            {
              refKind: "retrieved_chunk",
              chunkId: CHUNK_PDM_ID,
              baselineRef: null,
              origin: "official",
              documentCategory: "pdm",
              documentVersionId: DOC_VER_ID,
              amendmentId: null,
              location: "Page 1",
            },
          ],
        },
      ],
    });

    const patched = normalizeFormateurObjectives({
      previousContent: previous,
      baselineObjectives,
      incomingContent: makeValidPlan({
        learningObjectives: [
          // obj-1: only competencyCodes edited -> preserves classification & refs
          {
            ...previous.learningObjectives[0]!,
            competencyCodes: ["C1", "C2"],
          },
          // obj-2: statement rewritten -> detaches stale AI refs & downgrades to instructor_defined
          {
            ...previous.learningObjectives[1]!,
            statement: "Expliquer le rôle de la carte mère et des bus de données récents.",
            classification: "official_requirement", // forged client attempt ignored
          },
          // obj-3: new manual objective claiming official_requirement without verbatim baseline match
          {
            objectiveId: "obj-3",
            statement: "Objectif libre ajouté par le Formateur.",
            classification: "official_requirement",
            competencyCodes: ["C1"],
            verifiedSourceRefs: [],
          },
        ],
      }),
    });

    expect(patched.learningObjectives[0]?.classification).toBe("official_requirement");
    expect(patched.learningObjectives[0]?.verifiedSourceRefs).toHaveLength(1);

    expect(patched.learningObjectives[1]?.classification).toBe("instructor_defined");
    expect(patched.learningObjectives[1]?.verifiedSourceRefs).toEqual([]);

    expect(patched.learningObjectives[2]?.classification).toBe("instructor_defined");
    expect(patched.learningObjectives[2]?.verifiedSourceRefs).toEqual([]);

    // Manual POST (previousContent: null): picker-linked verbatim official objective -> official_requirement;
    // picker-linked modified wording -> instructor_defined with refs cleared
    const manualPost = normalizeFormateurObjectives({
      previousContent: null,
      baselineObjectives,
      incomingContent: makeValidPlan({
        learningObjectives: [
          {
            objectiveId: "obj-picker-exact",
            statement: "  Identifier   les composants matériels critiques d'un poste informatique. ",
            classification: "instructor_defined",
            competencyCodes: ["C1"],
            verifiedSourceRefs: [
              {
                refKind: "structured_baseline",
                chunkId: null,
                baselineRef: "baseline:objective:0",
                origin: "official",
                documentCategory: null,
                documentVersionId: null,
                amendmentId: null,
                location: null,
              },
            ],
          },
          {
            objectiveId: "obj-picker-altered",
            statement: "Identifier les composants matériels critiques (version adaptée).",
            classification: "official_requirement",
            competencyCodes: ["C1"],
            verifiedSourceRefs: [
              {
                refKind: "structured_baseline",
                chunkId: null,
                baselineRef: "baseline:objective:0",
                origin: "official",
                documentCategory: null,
                documentVersionId: null,
                amendmentId: null,
                location: null,
              },
            ],
          },
        ],
      }),
    });
    expect(manualPost.learningObjectives[0]?.classification).toBe("official_requirement");
    expect(manualPost.learningObjectives[0]?.verifiedSourceRefs).toHaveLength(1);
    expect(manualPost.learningObjectives[1]?.classification).toBe("instructor_defined");
    expect(manualPost.learningObjectives[1]?.verifiedSourceRefs).toEqual([]);
  });

  it("normalizes cloned manual plans per ADR-08 D2 §2.5 (strips retrieved chunks, re-resolves official PDM baseline)", () => {
    const structuredBaseline = new Map<string, StructuredBaselineEntryForVerification>([
      [
        "baseline:objective:0",
        {
          baselineRef: "baseline:objective:0",
          baselineKind: "objective",
          origin: "official",
          curriculumVersionId: CURRICULUM_VERSION_ID,
          entityId: "obj-0",
          officialText: "Identifier les composants matériels critiques d'un poste informatique.",
        },
      ],
      [
        "baseline:sequence:SEQ1",
        {
          baselineRef: "baseline:sequence:SEQ1",
          baselineKind: "sequence",
          origin: "official",
          curriculumVersionId: CURRICULUM_VERSION_ID,
          entityId: "seq-1",
        },
      ],
    ]);

    const source = makeValidPlan({
      learningObjectives: [
        // 1. official_requirement backed by baseline:objective:0 + retrieved_chunk -> keeps official_requirement, strips chunk
        {
          objectiveId: "obj-keep-official",
          statement: "Identifier les composants matériels critiques d'un poste informatique.",
          classification: "official_requirement",
          competencyCodes: ["C1"],
          verifiedSourceRefs: [
            {
              refKind: "structured_baseline",
              chunkId: null,
              baselineRef: "baseline:objective:0",
              origin: "official",
              documentCategory: null,
              documentVersionId: null,
              amendmentId: null,
              location: null,
            },
            {
              refKind: "retrieved_chunk",
              chunkId: CHUNK_PDM_ID,
              baselineRef: null,
              origin: "official",
              documentCategory: "pdm",
              documentVersionId: DOC_VER_ID,
              amendmentId: null,
              location: "Page 1",
            },
          ],
        },
        // 2. officially_derived backed by official PDM baseline:sequence:SEQ1 -> stays officially_derived
        {
          objectiveId: "obj-keep-derived",
          statement: "Synthétiser l'architecture d'un poste de travail.",
          classification: "officially_derived",
          competencyCodes: ["C1"],
          verifiedSourceRefs: [
            {
              refKind: "structured_baseline",
              chunkId: null,
              baselineRef: "baseline:sequence:SEQ1",
              origin: "official",
              documentCategory: null,
              documentVersionId: null,
              amendmentId: null,
              location: null,
            },
          ],
        },
        // 3. officially_derived backed ONLY by retrieved_chunk -> stripped & downgraded to instructor_defined
        {
          objectiveId: "obj-downgrade-chunk-only",
          statement: "Comparer deux types d'alimentations ATX.",
          classification: "officially_derived",
          competencyCodes: ["C1"],
          verifiedSourceRefs: [
            {
              refKind: "retrieved_chunk",
              chunkId: CHUNK_PDM_ID,
              baselineRef: null,
              origin: "official",
              documentCategory: "pdm",
              documentVersionId: DOC_VER_ID,
              amendmentId: null,
              location: "Page 2",
            },
          ],
        },
      ],
    });

    const cloned = normalizeClonedPlanObjectives({
      sourceContent: source,
      curriculumVersionId: CURRICULUM_VERSION_ID,
      structuredBaseline,
    });

    expect(cloned.downgradedObjectiveIds).toEqual(["obj-downgrade-chunk-only"]);
    expect(cloned.normalizedContent.learningObjectives[0]?.classification).toBe(
      "official_requirement",
    );
    expect(cloned.normalizedContent.learningObjectives[0]?.verifiedSourceRefs).toHaveLength(1);
    expect(cloned.normalizedContent.learningObjectives[0]?.verifiedSourceRefs[0]?.refKind).toBe(
      "structured_baseline",
    );

    expect(cloned.normalizedContent.learningObjectives[1]?.classification).toBe(
      "officially_derived",
    );
    expect(cloned.normalizedContent.learningObjectives[1]?.verifiedSourceRefs).toHaveLength(1);

    expect(cloned.normalizedContent.learningObjectives[2]?.classification).toBe(
      "instructor_defined",
    );
    expect(cloned.normalizedContent.learningObjectives[2]?.verifiedSourceRefs).toEqual([]);
  });
});

describe("Post-Edit Citation Drift, Semantic Fingerprint & Approval Acknowledgements (ADR-06 D5–D6, ADR-07 D1)", () => {
  it("emits scoped POST_EDIT_CITATION_DRIFT only for changed cited sections/objectives and ignores untouched ones", () => {
    const baseline = makeValidPlan();
    const citations: CitationProvenanceLinkEntry[] = [
      { citationId: "cit-1", targetSection: "objectives", linkedObjectiveIds: ["obj-1"] },
      { citationId: "cit-2", targetSection: "activities", linkedObjectiveIds: [] },
      { citationId: "cit-3", targetSection: "assessment", linkedObjectiveIds: [] },
    ];

    // Identical content (even with toggled server-derived requiresEvaluationGuideReview) -> zero drift
    const noDrift = detectPostEditCitationDrift({
      baselineContent: baseline,
      currentContent: {
        ...baseline,
        assessmentApproach: {
          ...baseline.assessmentApproach,
          requiresEvaluationGuideReview: true,
        },
      },
      verifiedCitations: citations,
    });
    expect(noDrift).toEqual([]);

    // Edit ONLY activities duration -> drift scoped strictly to "activities", zero drift on objectives/assessment
    const activityEdited = detectPostEditCitationDrift({
      baselineContent: baseline,
      currentContent: {
        ...baseline,
        activities: [
          { ...baseline.activities[0]!, durationMinutes: 25 },
          { ...baseline.activities[1]!, durationMinutes: 80 },
          baseline.activities[2]!,
        ],
      },
      verifiedCitations: citations,
    });
    expect(activityEdited).toHaveLength(1);
    expect(activityEdited[0]?.scopeKind).toBe("section");
    expect(activityEdited[0]?.targetSection).toBe("activities");

    // Edit obj-1 competencyCodes -> objective-level drift on obj-1
    const objEdited = detectPostEditCitationDrift({
      baselineContent: baseline,
      currentContent: {
        ...baseline,
        learningObjectives: [
          { ...baseline.learningObjectives[0]!, competencyCodes: ["C1", "C2"] },
        ],
      },
      verifiedCitations: citations,
    });
    expect(objEdited.some((d) => d.scopeKind === "objective" && d.objectiveId === "obj-1")).toBe(
      true,
    );

    // Deleting/re-authoring an initially downgraded objective clears phantom active downgrade IDs
    const activeDowngraded = resolveActiveDowngradedObjectiveIds({
      initialDowngradedObjectiveIds: ["obj-1"],
      baselineContent: baseline,
      currentContent: {
        ...baseline,
        learningObjectives: [
          { ...baseline.learningObjectives[0]!, statement: "Énoncé entièrement réécrit par le Formateur." },
        ],
      },
    });
    expect(activeDowngraded.size).toBe(0);

    // Exhaustive check of remaining 5 targetSection scopes: general, competencies, methods, resources, safety
    const allEightCitations: CitationProvenanceLinkEntry[] = [
      { citationId: "c-gen", targetSection: "general", linkedObjectiveIds: [] },
      { citationId: "c-comp", targetSection: "competencies", linkedObjectiveIds: [] },
      { citationId: "c-meth", targetSection: "methods", linkedObjectiveIds: [] },
      { citationId: "c-res", targetSection: "resources", linkedObjectiveIds: [] },
      { citationId: "c-safe", targetSection: "safety", linkedObjectiveIds: [] },
    ];
    const fiveSectionsEdited = detectPostEditCitationDrift({
      baselineContent: baseline,
      currentContent: {
        ...baseline,
        title: "Titre général modifié par le Formateur",
        competencyCodes: ["C1", "C2"],
        pedagogicalMethods: [
          { ...baseline.pedagogicalMethods[0]!, name: "Exposé participatif révisé" },
        ],
        resources: [
          {
            resourceId: "r-new",
            name: "Poste PC atelier",
            category: "equipment",
            requirementLevel: "mandatory",
            quantityOrSpec: "1 par binôme",
            constraintNote: null,
          },
        ],
        safetyInstructions: ["Couper l'alimentation avant intervention."],
      },
      verifiedCitations: allEightCitations,
    });
    expect(fiveSectionsEdited.map((d) => d.targetSection).sort()).toEqual([
      "competencies",
      "general",
      "methods",
      "resources",
      "safety",
    ]);

    // Editing an UNCITED sibling objective (obj-2) while cited obj-1 stays untouched must emit ZERO drift
    const twoObjBaseline = makeValidPlan({
      learningObjectives: [
        baseline.learningObjectives[0]!,
        {
          objectiveId: "obj-2",
          statement: "Objectif secondaire sans citation IA.",
          classification: "instructor_defined",
          competencyCodes: ["C1"],
          verifiedSourceRefs: [],
        },
      ],
    });
    const uncitedSiblingEdited = detectPostEditCitationDrift({
      baselineContent: twoObjBaseline,
      currentContent: {
        ...twoObjBaseline,
        learningObjectives: [
          twoObjBaseline.learningObjectives[0]!,
          {
            ...twoObjBaseline.learningObjectives[1]!,
            statement: "Objectif secondaire réécrit par le Formateur sans toucher obj-1.",
          },
        ],
      },
      verifiedCitations: [
        { citationId: "cit-only-obj1", targetSection: "objectives", linkedObjectiveIds: ["obj-1"] },
      ],
    });
    expect(uncitedSiblingEdited).toEqual([]);
  });

  it("compares validation semantic fingerprints independent of message wording, timestamps, and array order", () => {
    const reportA = buildPedagogicalPlanValidationReport({
      validation: {
        blockingIssues: [],
        warnings: [
          {
            code: "SAFETY_INSTRUCTIONS_MISSING",
            severity: "warning",
            fieldPath: "safety_instructions",
            message: "Message A1",
            requiresInstructorReview: true,
          },
          {
            code: "PRACTICAL_RESOURCES_MISSING",
            severity: "warning",
            fieldPath: "resources",
            message: "Message A2",
            requiresInstructorReview: true,
          },
        ],
        requiresEvaluationGuideReview: true,
        evaluationReviewReasons: ["GUIDE_EVALUATION_NOT_AVAILABLE"],
      },
      postEditDrift: [],
      revisionId: REVISION_ID,
      validatedAt: NOW_ISO,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
    });

    const reportB = buildPedagogicalPlanValidationReport({
      validation: {
        blockingIssues: [],
        warnings: [
          {
            code: "PRACTICAL_RESOURCES_MISSING",
            severity: "warning",
            fieldPath: "resources",
            message: "Texte différent B2",
            requiresInstructorReview: true,
          },
          {
            code: "SAFETY_INSTRUCTIONS_MISSING",
            severity: "warning",
            fieldPath: "safety_instructions",
            message: "Texte différent B1",
            requiresInstructorReview: true,
          },
        ],
        requiresEvaluationGuideReview: true,
        evaluationReviewReasons: ["GUIDE_EVALUATION_NOT_AVAILABLE"],
      },
      postEditDrift: [],
      revisionId: REVISION_ID,
      validatedAt: "2026-12-07T15:00:00.000Z",
    });

    expect(areValidationFingerprintsEqual(reportA, reportB)).toBe(true);

    const reportChanged = buildPedagogicalPlanValidationReport({
      validation: {
        blockingIssues: [],
        warnings: [reportA.warnings[0]!],
        requiresEvaluationGuideReview: false,
        evaluationReviewReasons: [],
      },
      postEditDrift: [],
      revisionId: REVISION_ID,
      validatedAt: NOW_ISO,
    });
    expect(areValidationFingerprintsEqual(reportA, reportChanged)).toBe(false);
  });

  it("enforces ADR-07 Decision 1 acknowledgement Cases A–F and snapshots every finding instance", () => {
    const liveReport = buildPedagogicalPlanValidationReport({
      validation: {
        blockingIssues: [],
        warnings: [
          {
            code: "RESOURCE_FEASIBILITY_UNVERIFIED",
            severity: "warning",
            fieldPath: "resources",
            message: "Ressources non vérifiées.",
            requiresInstructorReview: true,
          },
        ],
        requiresEvaluationGuideReview: false,
        evaluationReviewReasons: [],
      },
      postEditDrift: [
        {
          code: "POST_EDIT_CITATION_DRIFT",
          severity: "warning",
          scopeKind: "section",
          targetSection: "activities",
          fieldPath: "activities",
          message: "Dérive sur activities.",
          requiresInstructorReview: true,
        },
        {
          code: "POST_EDIT_CITATION_DRIFT",
          severity: "warning",
          scopeKind: "objective",
          targetSection: "objectives",
          objectiveId: "obj-1",
          fieldPath: "learning_objectives[obj-1]",
          message: "Dérive sur obj-1.",
          requiresInstructorReview: true,
        },
      ],
      revisionId: REVISION_ID,
      validatedAt: NOW_ISO,
    });

    // Case C: Unknown / Layer-A-only code (NO_MODEL_CITATIONS_PROVIDED) -> 422 without echoing untrusted string
    const caseC = verifyApprovalWarningAcknowledgements({
      submittedCodes: ["NO_MODEL_CITATIONS_PROVIDED"],
      liveReport,
      revisionId: REVISION_ID,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
      actorId: ACTOR_ID,
      acknowledgedAt: NOW_ISO,
    });
    expect(caseC.ok).toBe(false);
    if (!caseC.ok) {
      expect(caseC.httpStatus).toBe(422);
      expect(caseC.rejectionCategory).toBe("invalid_warning_acknowledgements");
      expect(caseC.unknownCodesCount).toBe(1);
    }

    // Case D: Duplicate codes -> 422
    const caseD = verifyApprovalWarningAcknowledgements({
      submittedCodes: ["POST_EDIT_CITATION_DRIFT", "POST_EDIT_CITATION_DRIFT"],
      liveReport,
      revisionId: REVISION_ID,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
      actorId: ACTOR_ID,
      acknowledgedAt: NOW_ISO,
    });
    expect(caseD.ok).toBe(false);
    if (!caseD.ok) {
      expect(caseD.httpStatus).toBe(422);
      expect(caseD.duplicateWarningCodes).toEqual(["POST_EDIT_CITATION_DRIFT"]);
    }

    // Case A: Missing required code -> 422
    const caseA = verifyApprovalWarningAcknowledgements({
      submittedCodes: ["RESOURCE_FEASIBILITY_UNVERIFIED"],
      liveReport,
      revisionId: REVISION_ID,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
      actorId: ACTOR_ID,
      acknowledgedAt: NOW_ISO,
    });
    expect(caseA.ok).toBe(false);
    if (!caseA.ok) {
      expect(caseA.httpStatus).toBe(422);
      expect(caseA.rejectionCategory).toBe("missing_warning_acknowledgements");
      expect(caseA.missingWarningCodes).toEqual(["POST_EDIT_CITATION_DRIFT"]);
    }

    // Case B: Known stale/spurious code -> 409 CONFLICT
    const caseB = verifyApprovalWarningAcknowledgements({
      submittedCodes: [
        "POST_EDIT_CITATION_DRIFT",
        "RESOURCE_FEASIBILITY_UNVERIFIED",
        "SAFETY_INSTRUCTIONS_MISSING",
      ],
      liveReport,
      revisionId: REVISION_ID,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
      actorId: ACTOR_ID,
      acknowledgedAt: NOW_ISO,
    });
    expect(caseB.ok).toBe(false);
    if (!caseB.ok) {
      expect(caseB.httpStatus).toBe(409);
      expect(caseB.errorCode).toBe("CONFLICT");
      expect(caseB.spuriousWarningCodes).toEqual(["SAFETY_INSTRUCTIONS_MISSING"]);
    }

    // Case E: Exact set (order-independent) -> succeeds and snapshots ALL 3 individual findings (1 warning + 2 drift)
    const caseE = verifyApprovalWarningAcknowledgements({
      submittedCodes: ["RESOURCE_FEASIBILITY_UNVERIFIED", "POST_EDIT_CITATION_DRIFT"],
      liveReport,
      revisionId: REVISION_ID,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
      actorId: ACTOR_ID,
      acknowledgedAt: NOW_ISO,
    });
    expect(caseE.ok).toBe(true);
    if (caseE.ok) {
      expect(caseE.envelope.acknowledgedWarningCodes).toEqual([
        "POST_EDIT_CITATION_DRIFT",
        "RESOURCE_FEASIBILITY_UNVERIFIED",
      ]);
      expect(caseE.envelope.acknowledgedFindings).toHaveLength(3);
      expect(caseE.compactAuditSummary).toHaveLength(3);
    }

    // Case F: Zero required warnings + empty submitted list -> succeeds cleanly
    const cleanReport = buildPedagogicalPlanValidationReport({
      validation: {
        blockingIssues: [],
        warnings: [],
        requiresEvaluationGuideReview: false,
        evaluationReviewReasons: [],
      },
      postEditDrift: [],
      revisionId: REVISION_ID,
      validatedAt: NOW_ISO,
    });
    const caseF = verifyApprovalWarningAcknowledgements({
      submittedCodes: [],
      liveReport: cleanReport,
      revisionId: REVISION_ID,
      ruleVersion: CURRENT_PLAN_VALIDATION_RULE_VERSION,
      actorId: ACTOR_ID,
      acknowledgedAt: NOW_ISO,
    });
    expect(caseF.ok).toBe(true);
    if (caseF.ok) {
      expect(caseF.envelope.acknowledgedWarningCodes).toEqual([]);
      expect(caseF.envelope.acknowledgedFindings).toEqual([]);
    }
  });
});
