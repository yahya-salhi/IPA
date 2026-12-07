import {
  CURRENT_PLAN_VALIDATION_RULE_VERSION,
  LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES,
  PEDAGOGICAL_PLAN_VALIDATION_REPORT_SCHEMA_VERSION,
  acknowledgedWarningsEnvelopeSchema,
  pedagogicalPlanContentSchema,
  pedagogicalPlanValidationReportSchema,
  type AcknowledgedFindingRecord,
  type AcknowledgedWarningsEnvelope,
  type AiRunWarning,
  type CanonicalLearningObjective,
  type LayerBAcknowledgeableWarningCode,
  type PedagogicalPlanContent,
  type PedagogicalPlanValidationReport,
  type PlanCitationTargetSection,
  type PlanRetrievalBucketStatus,
  type PlanValidationIssue,
  type PostEditDriftFinding,
  type SourceCategory,
  type VerifiedObjectiveSourceRef,
} from "@ipa/contracts";
import type { StructuredBaselineEntryForVerification } from "./citation-verifier.js";
import {
  normalizeObjectiveStatement,
  type AuthoritativeBaselineObjectiveEntry,
  type Tier1IntegrityIssue,
} from "./pedagogical-plan-mapper.js";

export { CURRENT_PLAN_VALIDATION_RULE_VERSION };

const ACKNOWLEDGEABLE_WARNING_CODE_SET = new Set<string>(LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES);

const OFFICIAL_PDM_BASELINE_KINDS = new Set<StructuredBaselineEntryForVerification["baselineKind"]>([
  "module",
  "sequence",
  "seance",
  "objective",
  "competency",
]);

/**
 * Deterministic key-order-independent JSON canonicalizer (preserves array order).
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${sortedKeys
    .map((key) => `${JSON.stringify(key)}:${canonicalJsonStringify(record[key])}`)
    .join(",")}}`;
}

// =============================================================================
// 1. Stage 1 PDM Structured Baseline Sufficiency (ADR-03 §3.2)
// =============================================================================

export interface PdmStructuredBaselineSufficiencyInput {
  hasTraceableModuleAndSequenceProvenance: boolean;
  approvedObjectivesCount: number;
  approvedOfficialCompetenciesCount: number;
  plannedMinutes: number;
}

/**
 * Pure deterministic predicate establishing `PDM_STRUCTURED_BASELINE_AVAILABLE` (ADR-03 §3.2).
 */
export function evaluatePdmStructuredBaselineSufficiency(
  input: PdmStructuredBaselineSufficiencyInput,
): boolean {
  return (
    input.hasTraceableModuleAndSequenceProvenance &&
    input.approvedObjectivesCount >= 1 &&
    input.approvedOfficialCompetenciesCount >= 1 &&
    Number.isInteger(input.plannedMinutes) &&
    input.plannedMinutes > 0
  );
}

export interface Stage1EvidenceSufficiencyInput {
  pdmBucketStatus: PlanRetrievalBucketStatus;
  guidePedagogiqueBucketStatus: PlanRetrievalBucketStatus;
  guideEvaluationBucketStatus: PlanRetrievalBucketStatus;
  pdmStructuredBaselineAvailable: boolean;
}

export type Stage1EvidenceSufficiencyResult =
  | {
      ok: true;
      warnings: AiRunWarning[];
    }
  | {
      ok: false;
      errorCode: "SOURCE_NOT_FOUND";
      message: string;
    };

/**
 * Enforces ADR-03 §3.2 fail-closed Stage 1 official grounding check before LLM invocation.
 */
export function evaluateStage1EvidenceSufficiency(
  input: Stage1EvidenceSufficiencyInput,
): Stage1EvidenceSufficiencyResult {
  const warnings: AiRunWarning[] = [];

  if (input.pdmBucketStatus !== "sufficient") {
    if (!input.pdmStructuredBaselineAvailable) {
      return {
        ok: false,
        errorCode: "SOURCE_NOT_FOUND",
        message:
          "Ancrage officiel insuffisant : aucun fragment pertinent du Programme d'études (pdm) et le référentiel structuré approuvé est incomplet pour cette séance.",
      };
    }

    if (input.pdmBucketStatus === "document_not_provided") {
      warnings.push({
        code: "PDM_SOURCE_NOT_PROVIDED",
        message:
          "Aucun document Programme d'études (pdm) n'est rattaché à cette version ; le plan s'appuie uniquement sur le référentiel structuré approuvé.",
        requiresInstructorReview: true,
      });
    } else {
      warnings.push({
        code: "PDM_RETRIEVAL_NOT_FOUND",
        message:
          "Aucun fragment pertinent du Programme d'études (pdm) n'a été retrouvé ; le plan s'appuie sur le référentiel structuré approuvé.",
        requiresInstructorReview: true,
      });
    }
  }

  if (
    input.guidePedagogiqueBucketStatus === "document_not_provided" ||
    input.guidePedagogiqueBucketStatus === "source_not_found"
  ) {
    warnings.push({
      code: "GUIDE_PEDAGOGIQUE_NOT_AVAILABLE",
      message:
        input.guidePedagogiqueBucketStatus === "document_not_provided"
          ? "Aucun Guide Pédagogique n'est fourni sur cette version de curriculum ; les méthodes et activités nécessitent une validation Formateur."
          : "Aucun fragment pertinent du Guide Pédagogique n'a été retrouvé pour cette séance ; les méthodes et activités nécessitent une validation Formateur.",
      requiresInstructorReview: true,
    });
  }

  if (
    input.guideEvaluationBucketStatus === "document_not_provided" ||
    input.guideEvaluationBucketStatus === "source_not_found"
  ) {
    warnings.push({
      code: "GUIDE_EVALUATION_NOT_AVAILABLE",
      message:
        input.guideEvaluationBucketStatus === "document_not_provided"
          ? "Aucun Guide d'Évaluation n'est fourni sur cette version de curriculum ; l'approche d'évaluation nécessite une revue Formateur."
          : "Aucun fragment pertinent du Guide d'Évaluation n'a été retrouvé pour cette séance ; l'approche d'évaluation nécessite une revue Formateur.",
      requiresInstructorReview: true,
    });
  }

  return { ok: true, warnings };
}

// =============================================================================
// 2. Single Shared Pure Canonical Validator (ADR-06 Decisions 3, 5, 6)
// =============================================================================

export interface ValidatePedagogicalPlanInput {
  content: unknown;
  /** Exact approved `origin = 'official'` competency codes for the pinned curriculum version. */
  approvedOfficialCompetencyCodes: ReadonlySet<string>;
  /** Exact approved `origin = 'official'` evaluation criterion codes for the pinned curriculum version. */
  approvedOfficialEvaluationCriteriaCodes: ReadonlySet<string>;
  /**
   * Whether approved official evaluation criteria exist on the pinned curriculum version
   * for the target module/sequence. Defaults to `approvedOfficialEvaluationCriteriaCodes.size > 0`.
   */
  hasApprovedModuleOrSequenceEvaluationCriteria?: boolean;
  /** Authoritative provenance-traceable PDM planned duration (minutes), when established. */
  authoritativePdmPlannedMinutes: number | null;
  /** Extracted official `source_seance.planned_minutes`, when `source_seance_id != null`. */
  sourceSeancePlannedMinutes: number | null;
  /** Official document categories present in `curriculum_version_sources` (ADR-06 §5.4C). */
  availableOfficialCategories: ReadonlySet<SourceCategory>;
  /** Optional AI-run flag when `guide_evaluation` retrieval returned empty (ADR-03 §5). */
  guideEvaluationRetrievalUnavailable?: boolean;
  /** Optional AI-run flag when `guide_pedagogique` retrieval returned empty. */
  guidePedagogiqueRetrievalUnavailable?: boolean;
  /**
   * Current-revision downgraded objective IDs (phantom-free: only IDs present in
   * `content.learningObjectives` emit `OBJECTIVE_CLASSIFICATION_DOWNGRADED`).
   */
  currentDowngradedObjectiveIds?: ReadonlySet<string>;
}

export interface ValidatePedagogicalPlanResult {
  tier1Issues: Tier1IntegrityIssue[];
  canonicalContent: PedagogicalPlanContent | null;
  blockingIssues: PlanValidationIssue[];
  warnings: PlanValidationIssue[];
  requiresEvaluationGuideReview: boolean;
  evaluationReviewReasons: string[];
}

/**
 * Single shared pure deterministic validator for `PedagogicalPlanContent v1.0`
 * (ADR-06 Decision 3 §3.4 & Decision 5 §5.5).
 *
 * Invoked identically by AI Stage 4, manual `POST`, draft `PATCH`, manual clone,
 * explicit revalidation, and approval Gate 4 — zero mode-dependent severity forks,
 * zero silent mutations, zero DB/LLM calls.
 */
export function validatePedagogicalPlanContent(
  input: ValidatePedagogicalPlanInput,
): ValidatePedagogicalPlanResult {
  // ---- Tier 1: Strict Zod canonical contract check ----
  const parsed = pedagogicalPlanContentSchema.safeParse(input.content);
  if (!parsed.success) {
    return {
      tier1Issues: parsed.error.issues.map((issue) => ({
        code: "CANONICAL_ASSEMBLY_FAILED",
        fieldPath: issue.path.length > 0 ? issue.path.join(".") : "root",
        message: issue.message,
      })),
      canonicalContent: null,
      blockingIssues: [],
      warnings: [],
      requiresEvaluationGuideReview: false,
      evaluationReviewReasons: [],
    };
  }

  const plan = parsed.data;
  const tier1Issues: Tier1IntegrityIssue[] = [];

  // Tier 1: Unique local entity IDs (objectiveId, methodId, resourceId)
  const objectiveIds = new Set<string>();
  plan.learningObjectives.forEach((obj, idx) => {
    if (objectiveIds.has(obj.objectiveId)) {
      tier1Issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `learning_objectives[${idx}].objective_id`,
        entityId: obj.objectiveId,
        message: `L'identifiant d'objectif « ${obj.objectiveId} » est dupliqué.`,
      });
    } else {
      objectiveIds.add(obj.objectiveId);
    }
  });

  const methodIds = new Set<string>();
  plan.pedagogicalMethods.forEach((method, idx) => {
    if (methodIds.has(method.methodId)) {
      tier1Issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `pedagogical_methods[${idx}].method_id`,
        entityId: method.methodId,
        message: `L'identifiant de méthode « ${method.methodId} » est dupliqué.`,
      });
    } else {
      methodIds.add(method.methodId);
    }
  });

  const resourceIds = new Set<string>();
  plan.resources.forEach((resource, idx) => {
    if (resourceIds.has(resource.resourceId)) {
      tier1Issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `resources[${idx}].resource_id`,
        entityId: resource.resourceId,
        message: `L'identifiant de ressource « ${resource.resourceId} » est dupliqué.`,
      });
    } else {
      resourceIds.add(resource.resourceId);
    }
  });

  // Tier 1: Activity ordering (exact contiguous 1..N) & local references (methodId, resourceIds)
  const seenOrders = new Set<number>();
  plan.activities.forEach((activity, idx) => {
    const expectedOrder = idx + 1;
    if (seenOrders.has(activity.order) || activity.order !== expectedOrder) {
      tier1Issues.push({
        code: "INVALID_ACTIVITY_ORDERING",
        fieldPath: `activities[${idx}].order`,
        entityId: String(activity.order),
        message: `L'ordre des activités doit former une séquence contiguë stricte 1..${plan.activities.length} (reçu ${activity.order} à la position ${expectedOrder}).`,
      });
    }
    seenOrders.add(activity.order);

    if (!methodIds.has(activity.methodId)) {
      tier1Issues.push({
        code: "BROKEN_LOCAL_REFERENCE",
        fieldPath: `activities[${idx}].method_id`,
        entityId: activity.methodId,
        message: `La méthode « ${activity.methodId} » référencée par l'activité ${activity.order} n'existe pas dans pedagogical_methods.`,
      });
    }

    const seenActivityResources = new Set<string>();
    activity.resourceIds.forEach((resId, resIdx) => {
      if (seenActivityResources.has(resId)) {
        tier1Issues.push({
          code: "BROKEN_LOCAL_REFERENCE",
          fieldPath: `activities[${idx}].resource_ids[${resIdx}]`,
          entityId: resId,
          message: `La ressource « ${resId} » est référencée en double dans l'activité ${activity.order}.`,
        });
      } else {
        seenActivityResources.add(resId);
      }

      if (!resourceIds.has(resId)) {
        tier1Issues.push({
          code: "BROKEN_LOCAL_REFERENCE",
          fieldPath: `activities[${idx}].resource_ids[${resIdx}]`,
          entityId: resId,
          message: `La ressource « ${resId} » référencée par l'activité ${activity.order} n'existe pas dans resources.`,
        });
      }
    });
  });

  if (tier1Issues.length > 0) {
    return {
      tier1Issues,
      canonicalContent: null,
      blockingIssues: [],
      warnings: [],
      requiresEvaluationGuideReview: false,
      evaluationReviewReasons: [],
    };
  }

  // ---- Tier 2: Fixable Blocking Draft Issues ----
  const blockingIssues: PlanValidationIssue[] = [];

  // 2.1 ACTIVITY_DURATION_SUM_MISMATCH (includes transition; never subtracts breaks)
  const totalActivityMinutes = plan.activities.reduce((sum, a) => sum + a.durationMinutes, 0);
  if (totalActivityMinutes !== plan.plannedMinutes) {
    blockingIssues.push({
      code: "ACTIVITY_DURATION_SUM_MISMATCH",
      severity: "blocking",
      fieldPath: "activities",
      message: `La somme des durées des activités (${totalActivityMinutes} min) ne correspond pas à la durée prévue de la séance (${plan.plannedMinutes} min).`,
      requiresInstructorReview: false,
    });
  }

  // 2.2 AUTHORITATIVE_PDM_DURATION_MISMATCH (three-way duration rule #2)
  const hasAuthoritativePdmDurationConflict =
    input.authoritativePdmPlannedMinutes !== null &&
    plan.plannedMinutes !== input.authoritativePdmPlannedMinutes;
  if (hasAuthoritativePdmDurationConflict) {
    blockingIssues.push({
      code: "AUTHORITATIVE_PDM_DURATION_MISMATCH",
      severity: "blocking",
      fieldPath: "planned_minutes",
      message: `La durée prévue (${plan.plannedMinutes} min) est en conflit avec la durée officielle établie dans le Programme d'études (${input.authoritativePdmPlannedMinutes} min).`,
      requiresInstructorReview: false,
    });
  }

  // 2.3 & 2.4 Plan-level competency_codes: UNKNOWN_COMPETENCY_CODE & DUPLICATE_COMPETENCY_CODE
  const planCompetencySet = new Set<string>();
  plan.competencyCodes.forEach((code, idx) => {
    if (planCompetencySet.has(code)) {
      blockingIssues.push({
        code: "DUPLICATE_COMPETENCY_CODE",
        severity: "blocking",
        fieldPath: `competency_codes[${idx}]`,
        entityId: code,
        message: `Le code de compétence « ${code} » est dupliqué dans la liste principale du plan.`,
        requiresInstructorReview: false,
      });
    } else {
      planCompetencySet.add(code);
    }

    if (!input.approvedOfficialCompetencyCodes.has(code)) {
      blockingIssues.push({
        code: "UNKNOWN_COMPETENCY_CODE",
        severity: "blocking",
        fieldPath: `competency_codes[${idx}]`,
        entityId: code,
        message: `Le code de compétence « ${code} » ne correspond à aucune compétence officielle approuvée de cette version de curriculum.`,
        requiresInstructorReview: false,
      });
    }
  });

  // 2.4 & 2.5 Objective-level & Activity-level competency codes + coverage tracking
  const coveredPlanCompetencies = new Set<string>();

  plan.learningObjectives.forEach((obj) => {
    const seenInObj = new Set<string>();
    obj.competencyCodes.forEach((code, codeIdx) => {
      if (seenInObj.has(code)) {
        blockingIssues.push({
          code: "DUPLICATE_COMPETENCY_CODE",
          severity: "blocking",
          fieldPath: `learning_objectives[${obj.objectiveId}].competency_codes[${codeIdx}]`,
          entityId: code,
          message: `Le code de compétence « ${code} » est dupliqué dans l'objectif « ${obj.objectiveId} ».`,
          requiresInstructorReview: false,
        });
      } else {
        seenInObj.add(code);
      }

      if (!planCompetencySet.has(code)) {
        blockingIssues.push({
          code: "ITEM_COMPETENCY_NOT_IN_PLAN",
          severity: "blocking",
          fieldPath: `learning_objectives[${obj.objectiveId}].competency_codes[${codeIdx}]`,
          entityId: code,
          message: `Le code de compétence « ${code} » de l'objectif « ${obj.objectiveId} » ne figure pas dans competency_codes du plan.`,
          requiresInstructorReview: false,
        });
      } else {
        coveredPlanCompetencies.add(code);
      }
    });
  });

  plan.activities.forEach((activity, actIdx) => {
    const seenInAct = new Set<string>();
    activity.competencyCodes.forEach((code, codeIdx) => {
      if (seenInAct.has(code)) {
        blockingIssues.push({
          code: "DUPLICATE_COMPETENCY_CODE",
          severity: "blocking",
          fieldPath: `activities[${actIdx}].competency_codes[${codeIdx}]`,
          entityId: code,
          message: `Le code de compétence « ${code} » est dupliqué dans l'activité ${activity.order}.`,
          requiresInstructorReview: false,
        });
      } else {
        seenInAct.add(code);
      }

      if (!planCompetencySet.has(code)) {
        blockingIssues.push({
          code: "ITEM_COMPETENCY_NOT_IN_PLAN",
          severity: "blocking",
          fieldPath: `activities[${actIdx}].competency_codes[${codeIdx}]`,
          entityId: code,
          message: `Le code de compétence « ${code} » de l'activité ${activity.order} ne figure pas dans competency_codes du plan.`,
          requiresInstructorReview: false,
        });
      } else {
        coveredPlanCompetencies.add(code);
      }
    });
  });

  // 2.6 UNCOVERED_PLAN_COMPETENCY
  for (const code of planCompetencySet) {
    if (!coveredPlanCompetencies.has(code)) {
      blockingIssues.push({
        code: "UNCOVERED_PLAN_COMPETENCY",
        severity: "blocking",
        fieldPath: "competency_codes",
        entityId: code,
        message: `La compétence « ${code} » déclarée sur le plan n'est couverte par aucun objectif ni aucune activité.`,
        requiresInstructorReview: false,
      });
    }
  }

  // 2.7 & 2.8 Evaluation criteria codes: UNKNOWN_EVALUATION_CRITERION_CODE & DUPLICATE_EVALUATION_CRITERION_CODE
  const seenCriteria = new Set<string>();
  plan.assessmentApproach.evaluationCriteriaCodes.forEach((code, idx) => {
    if (seenCriteria.has(code)) {
      blockingIssues.push({
        code: "DUPLICATE_EVALUATION_CRITERION_CODE",
        severity: "blocking",
        fieldPath: `assessment_approach.evaluation_criteria_codes[${idx}]`,
        entityId: code,
        message: `Le critère d'évaluation « ${code} » est dupliqué dans l'approche d'évaluation.`,
        requiresInstructorReview: false,
      });
    } else {
      seenCriteria.add(code);
    }

    if (!input.approvedOfficialEvaluationCriteriaCodes.has(code)) {
      blockingIssues.push({
        code: "UNKNOWN_EVALUATION_CRITERION_CODE",
        severity: "blocking",
        fieldPath: `assessment_approach.evaluation_criteria_codes[${idx}]`,
        entityId: code,
        message: `Le critère d'évaluation « ${code} » ne correspond à aucun critère officiel approuvé de cette version de curriculum.`,
        requiresInstructorReview: false,
      });
    }
  });

  // 2.9 ASSESSMENT_METHOD_NONE_CONFLICT
  const methods = plan.assessmentApproach.methods;
  const includesNone = methods.includes("none");
  if (
    includesNone &&
    (methods.length > 1 || plan.assessmentApproach.evaluationCriteriaCodes.length > 0)
  ) {
    blockingIssues.push({
      code: "ASSESSMENT_METHOD_NONE_CONFLICT",
      severity: "blocking",
      fieldPath: "assessment_approach.methods",
      message:
        "La modalité d'évaluation « none » ne peut pas être combinée avec d'autres modalités ou avec des critères d'évaluation associés.",
      requiresInstructorReview: false,
    });
  }

  // ---- Tier 3: Review Warnings (severity = "warning", requiresInstructorReview = true) ----
  const warnings: PlanValidationIssue[] = [];
  const evaluationReviewReasonsSet = new Set<string>();

  const isAssessmentOnlyNone = methods.length === 1 && methods[0] === "none";
  const hasApprovedCriteria =
    input.hasApprovedModuleOrSequenceEvaluationCriteria ??
    input.approvedOfficialEvaluationCriteriaCodes.size > 0;

  // 3.1 MISSING_EVALUATION_CRITERIA_MAPPING (independently sets requiresEvaluationGuideReview = true)
  if (
    hasApprovedCriteria &&
    !isAssessmentOnlyNone &&
    plan.assessmentApproach.evaluationCriteriaCodes.length === 0
  ) {
    warnings.push({
      code: "MISSING_EVALUATION_CRITERIA_MAPPING",
      severity: "warning",
      fieldPath: "assessment_approach.evaluation_criteria_codes",
      message:
        "Des critères officiels du Guide d'Évaluation existent pour cette unité, mais aucun critère n'est associé à l'approche d'évaluation de la séance.",
      requiresInstructorReview: true,
    });
    evaluationReviewReasonsSet.add("MISSING_EVALUATION_CRITERIA_MAPPING");
  }

  // 3.2 RESOURCE_FEASIBILITY_UNVERIFIED (pre-Ticket 10 equipment inventory)
  if (plan.resources.length > 0) {
    warnings.push({
      code: "RESOURCE_FEASIBILITY_UNVERIFIED",
      severity: "warning",
      fieldPath: "resources",
      message:
        "La disponibilité réelle des ressources déclarées ne peut pas être vérifiée automatiquement avant l'inventaire matériel (Ticket 10). Vérification Formateur requise.",
      requiresInstructorReview: true,
    });
  }

  // 3.3 PRACTICAL_RESOURCES_MISSING & 3.4 SAFETY_INSTRUCTIONS_MISSING
  if (plan.deliveryType === "practical" || plan.deliveryType === "mixed") {
    if (plan.resources.length === 0) {
      warnings.push({
        code: "PRACTICAL_RESOURCES_MISSING",
        severity: "warning",
        fieldPath: "resources",
        message:
          "Cette séance pratique ou mixte ne déclare aucune ressource (équipement, logiciel ou matériel).",
        requiresInstructorReview: true,
      });
    }
    if (plan.safetyInstructions.length === 0) {
      warnings.push({
        code: "SAFETY_INSTRUCTIONS_MISSING",
        severity: "warning",
        fieldPath: "safety_instructions",
        message:
          "Cette séance pratique ou mixte ne comporte aucune consigne de sécurité. Vérification Formateur requise.",
        requiresInstructorReview: true,
      });
    }
  }

  // 3.5 OFFICIAL_DURATION_DEVIATION (three-way duration rule #3: extracted seance alone, no authoritative PDM conflict)
  if (
    input.sourceSeancePlannedMinutes !== null &&
    plan.plannedMinutes !== input.sourceSeancePlannedMinutes &&
    !hasAuthoritativePdmDurationConflict
  ) {
    warnings.push({
      code: "OFFICIAL_DURATION_DEVIATION",
      severity: "warning",
      fieldPath: "planned_minutes",
      message: `La durée prévue (${plan.plannedMinutes} min) diffère de la durée extraite de la séance source (${input.sourceSeancePlannedMinutes} min).`,
      requiresInstructorReview: true,
    });
  }

  // 3.6 Shared Curriculum-Baseline Availability Warnings (ADR-06 §5.4C)
  if (!input.availableOfficialCategories.has("pdm")) {
    warnings.push({
      code: "PDM_SOURCE_NOT_PROVIDED",
      severity: "warning",
      fieldPath: "curriculum_version_sources",
      message:
        "Aucun document Programme d'études (pdm) n'est associé à cette version de curriculum approuvée.",
      requiresInstructorReview: true,
    });
  }

  if (
    !input.availableOfficialCategories.has("guide_pedagogique") ||
    input.guidePedagogiqueRetrievalUnavailable === true
  ) {
    warnings.push({
      code: "GUIDE_PEDAGOGIQUE_NOT_AVAILABLE",
      severity: "warning",
      fieldPath: "pedagogical_methods",
      message: !input.availableOfficialCategories.has("guide_pedagogique")
        ? "Aucun Guide Pédagogique n'est associé à cette version de curriculum approuvée."
        : "Aucun fragment pertinent du Guide Pédagogique n'a été retrouvé pour cette séance.",
      requiresInstructorReview: true,
    });
  }

  if (
    !input.availableOfficialCategories.has("guide_evaluation") ||
    input.guideEvaluationRetrievalUnavailable === true
  ) {
    warnings.push({
      code: "GUIDE_EVALUATION_NOT_AVAILABLE",
      severity: "warning",
      fieldPath: "assessment_approach",
      message: !input.availableOfficialCategories.has("guide_evaluation")
        ? "Aucun Guide d'Évaluation n'est associé à cette version de curriculum approuvée."
        : "Aucun fragment pertinent du Guide d'Évaluation n'a été retrouvé pour cette séance.",
      requiresInstructorReview: true,
    });
    evaluationReviewReasonsSet.add("GUIDE_EVALUATION_NOT_AVAILABLE");
  }

  // 3.7 Phantom-free current-revision OBJECTIVE_CLASSIFICATION_DOWNGRADED
  if (input.currentDowngradedObjectiveIds && input.currentDowngradedObjectiveIds.size > 0) {
    for (const obj of plan.learningObjectives) {
      if (input.currentDowngradedObjectiveIds.has(obj.objectiveId)) {
        warnings.push({
          code: "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
          severity: "warning",
          fieldPath: `learning_objectives[${obj.objectiveId}]`,
          entityId: obj.objectiveId,
          message: `La classification de l'objectif « ${obj.objectiveId} » a été abaissée à « ${obj.classification} » faute d'appui officiel vérifié suffisant.`,
          requiresInstructorReview: true,
        });
      }
    }
  }

  const evaluationReviewReasons = Array.from(evaluationReviewReasonsSet).sort();
  const requiresEvaluationGuideReview = evaluationReviewReasons.length > 0;

  // Return canonical content with server-derived requiresEvaluationGuideReview refreshed cleanly
  const canonicalContent: PedagogicalPlanContent = {
    ...plan,
    assessmentApproach: {
      ...plan.assessmentApproach,
      requiresEvaluationGuideReview,
    },
  };

  return {
    tier1Issues: [],
    canonicalContent,
    blockingIssues,
    warnings,
    requiresEvaluationGuideReview,
    evaluationReviewReasons,
  };
}

// =============================================================================
// 3. Post-Edit Citation Drift Detection (ADR-06 Decision 5 §5.2–§5.3)
// =============================================================================

export interface CitationProvenanceLinkEntry {
  citationId: string;
  targetSection: PlanCitationTargetSection;
  linkedObjectiveIds: readonly string[];
}

export interface DetectPostEditDriftInput {
  baselineContent: PedagogicalPlanContent;
  currentContent: PedagogicalPlanContent;
  /** All verified chunk + baseline citations from immutable `citation_provenance_map`. */
  verifiedCitations: readonly CitationProvenanceLinkEntry[];
}

function extractCanonicalSectionValue(
  plan: PedagogicalPlanContent,
  section: PlanCitationTargetSection,
): unknown {
  switch (section) {
    case "objectives":
      return plan.learningObjectives.map((obj) => ({
        objectiveId: obj.objectiveId,
        statement: normalizeObjectiveStatement(obj.statement),
        competencyCodes: obj.competencyCodes,
      }));
    case "competencies":
      return plan.competencyCodes;
    case "methods":
      return plan.pedagogicalMethods;
    case "activities":
      return plan.activities;
    case "resources":
      return plan.resources;
    case "safety":
      return plan.safetyInstructions;
    case "assessment":
      // Exclude server-derived requiresEvaluationGuideReview so flag refresh never triggers false drift
      return {
        summary: plan.assessmentApproach.summary,
        methods: plan.assessmentApproach.methods,
        evaluationCriteriaCodes: plan.assessmentApproach.evaluationCriteriaCodes,
        observableEvidence: plan.assessmentApproach.observableEvidence,
      };
    case "general":
      return {
        title: plan.title,
        description: plan.description,
        learnerLevel: plan.learnerLevel,
        plannedMinutes: plan.plannedMinutes,
        deliveryType: plan.deliveryType,
        prerequisites: plan.prerequisites,
      };
  }
}

const SECTION_CANONICAL_FIELD_PATH: Record<PlanCitationTargetSection, string> = {
  objectives: "learning_objectives",
  competencies: "competency_codes",
  methods: "pedagogical_methods",
  activities: "activities",
  resources: "resources",
  safety: "safety_instructions",
  assessment: "assessment_approach",
  general: "general",
};

const ALL_TARGET_SECTIONS: readonly PlanCitationTargetSection[] = [
  "objectives",
  "competencies",
  "methods",
  "activities",
  "resources",
  "safety",
  "assessment",
  "general",
];

/**
 * Deterministic, idempotent post-edit citation drift detector (ADR-06 Decision 5 §5.2–§5.3).
 *
 * Compares immutable `canonical_plan_baseline` against `currentContent` and emits scoped
 * Tier 3 `POST_EDIT_CITATION_DRIFT` findings ONLY for sections and/or `objectiveId`s that
 * both changed AND had verified AI citations in the original run.
 * Never invoked for `creation_mode = 'manual'` plans.
 */
export function detectPostEditCitationDrift(
  input: DetectPostEditDriftInput,
): PostEditDriftFinding[] {
  if (input.verifiedCitations.length === 0) {
    return [];
  }

  const citedSections = new Set<PlanCitationTargetSection>();
  const citedObjectiveIds = new Set<string>();
  let hasSectionLevelObjectivesCitation = false;

  for (const cit of input.verifiedCitations) {
    citedSections.add(cit.targetSection);
    for (const objId of cit.linkedObjectiveIds) {
      citedObjectiveIds.add(objId);
    }
    if (cit.targetSection === "objectives" && cit.linkedObjectiveIds.length === 0) {
      hasSectionLevelObjectivesCitation = true;
    }
  }

  const findings: PostEditDriftFinding[] = [];

  // 1. Per-objective drift (for objectives with linked citations or under cited "objectives" section)
  const baselineObjMap = new Map(
    input.baselineContent.learningObjectives.map((obj) => [obj.objectiveId, obj] as const),
  );
  const currentObjMap = new Map(
    input.currentContent.learningObjectives.map((obj) => [obj.objectiveId, obj] as const),
  );

  for (const currentObj of input.currentContent.learningObjectives) {
    const baselineObj = baselineObjMap.get(currentObj.objectiveId);
    if (!baselineObj) {
      continue;
    }
    const statementChanged =
      normalizeObjectiveStatement(currentObj.statement) !==
      normalizeObjectiveStatement(baselineObj.statement);
    const competenciesChanged =
      canonicalJsonStringify(currentObj.competencyCodes) !==
      canonicalJsonStringify(baselineObj.competencyCodes);

    if (!statementChanged && !competenciesChanged) {
      continue;
    }

    const objectiveDirectlyCited = citedObjectiveIds.has(currentObj.objectiveId);
    const competencyChangeUnderCitedCompetencies =
      competenciesChanged && citedSections.has("competencies");

    if (
      objectiveDirectlyCited ||
      hasSectionLevelObjectivesCitation ||
      competencyChangeUnderCitedCompetencies
    ) {
      findings.push({
        code: "POST_EDIT_CITATION_DRIFT",
        severity: "warning",
        scopeKind: "objective",
        targetSection: "objectives",
        objectiveId: currentObj.objectiveId,
        fieldPath: `learning_objectives[${currentObj.objectiveId}]`,
        message: `L'objectif « ${currentObj.objectiveId} » a été modifié après génération IA : les citations IA d'origine s'appliquent au brouillon non modifié, pas nécessairement au contenu actuel.`,
        requiresInstructorReview: true,
      });
    }
  }

  // 2. Section-level drift across all 8 canonical targetSection scopes
  for (const section of ALL_TARGET_SECTIONS) {
    if (!citedSections.has(section)) {
      continue;
    }

    const baselineCanonical = canonicalJsonStringify(
      extractCanonicalSectionValue(input.baselineContent, section),
    );
    const currentCanonical = canonicalJsonStringify(
      extractCanonicalSectionValue(input.currentContent, section),
    );

    if (baselineCanonical === currentCanonical) {
      continue;
    }

    if (section === "objectives") {
      // Emit section-level objectives drift ONLY when an unlinked section-level citation targeted
      // "objectives" as a whole, OR when a specifically cited objective was deleted from the plan.
      const deletedCitedObjective = Array.from(citedObjectiveIds).some(
        (id) => baselineObjMap.has(id) && !currentObjMap.has(id),
      );

      if (hasSectionLevelObjectivesCitation || deletedCitedObjective) {
        findings.push({
          code: "POST_EDIT_CITATION_DRIFT",
          severity: "warning",
          scopeKind: "section",
          targetSection: "objectives",
          fieldPath: SECTION_CANONICAL_FIELD_PATH.objectives,
          message:
            "La section des objectifs d'apprentissage a été modifiée après génération IA : les citations IA d'origine décrivent le brouillon initial, pas nécessairement la version actuelle.",
          requiresInstructorReview: true,
        });
      }
      continue;
    }

    findings.push({
      code: "POST_EDIT_CITATION_DRIFT",
      severity: "warning",
      scopeKind: "section",
      targetSection: section,
      fieldPath: SECTION_CANONICAL_FIELD_PATH[section],
      message: `La section « ${SECTION_CANONICAL_FIELD_PATH[section]} » a été modifiée après génération IA : les citations IA d'origine décrivent le brouillon initial, pas nécessairement la version actuelle.`,
      requiresInstructorReview: true,
    });
  }

  return findings;
}

/**
 * Computes still-unedited AI-downgraded objective IDs (ADR-06 §5.4A).
 * Deleted or re-authored objectives never produce phantom `OBJECTIVE_CLASSIFICATION_DOWNGRADED` warnings.
 */
export function resolveActiveDowngradedObjectiveIds(input: {
  initialDowngradedObjectiveIds: readonly string[];
  baselineContent: PedagogicalPlanContent;
  currentContent: PedagogicalPlanContent;
}): Set<string> {
  if (input.initialDowngradedObjectiveIds.length === 0) {
    return new Set();
  }
  const initialSet = new Set(input.initialDowngradedObjectiveIds);
  const baselineById = new Map(
    input.baselineContent.learningObjectives.map((obj) => [obj.objectiveId, obj] as const),
  );
  const active = new Set<string>();

  for (const currentObj of input.currentContent.learningObjectives) {
    if (!initialSet.has(currentObj.objectiveId)) {
      continue;
    }
    const baselineObj = baselineById.get(currentObj.objectiveId);
    if (!baselineObj) {
      continue;
    }
    if (
      normalizeObjectiveStatement(currentObj.statement) ===
      normalizeObjectiveStatement(baselineObj.statement)
    ) {
      active.add(currentObj.objectiveId);
    }
  }

  return active;
}

// =============================================================================
// 4. Formateur Manual & Draft PATCH Objective Normalization (ADR-06 §4.3 & §5.2A)
// =============================================================================

function resolvePickerOfficialRequirementRef(
  objective: CanonicalLearningObjective,
  baselineObjectives: ReadonlyMap<string, AuthoritativeBaselineObjectiveEntry>,
): VerifiedObjectiveSourceRef | null {
  const hasEnrichmentRef = objective.verifiedSourceRefs.some(
    (ref) => ref.origin === "instructor_defined" || ref.amendmentId !== null,
  );
  if (hasEnrichmentRef) {
    return null;
  }

  const normalizedStatement = normalizeObjectiveStatement(objective.statement);
  for (const ref of objective.verifiedSourceRefs) {
    if (ref.refKind !== "structured_baseline" || !ref.baselineRef) {
      continue;
    }
    const entry = baselineObjectives.get(ref.baselineRef);
    if (!entry || entry.origin !== "official" || !entry.officialText.trim()) {
      continue;
    }
    if (normalizeObjectiveStatement(entry.officialText) === normalizedStatement) {
      return {
        refKind: "structured_baseline",
        chunkId: null,
        baselineRef: entry.baselineRef,
        origin: "official",
        documentCategory: null,
        documentVersionId: null,
        amendmentId: null,
        location: null,
      };
    }
  }
  return null;
}

/**
 * Enforces ADR-06 §4.3 & §5.2A server-owned objective classification on manual `POST` and draft `PATCH`:
 * - Clients can NEVER force `official_requirement` or `officially_derived` arbitrarily.
 * - New manual objectives default to `instructor_defined` (`verifiedSourceRefs = []`), unless
 *   linked via picker to an approved `baseline:objective:*` matching `officialText` verbatim.
 * - On `PATCH`, untouched objectives keep their authoritative previous `classification` and
 *   `verifiedSourceRefs` (including when only `competencyCodes` changed per ADR-06 §5.2B).
 * - On `PATCH`, objectives whose `statement` changed detach all stale AI `verifiedSourceRefs`
 *   and downgrade to `instructor_defined`, unless the new `statement` verbatim-matches a linked
 *   approved `baseline:objective:*` `officialText`.
 */
export function normalizeFormateurObjectives(input: {
  incomingContent: PedagogicalPlanContent;
  previousContent: PedagogicalPlanContent | null;
  baselineObjectives: ReadonlyMap<string, AuthoritativeBaselineObjectiveEntry>;
}): PedagogicalPlanContent {
  const previousById = new Map(
    (input.previousContent?.learningObjectives ?? []).map((obj) => [obj.objectiveId, obj] as const),
  );

  const normalizedObjectives: CanonicalLearningObjective[] =
    input.incomingContent.learningObjectives.map((incomingObj) => {
      const previousObj = previousById.get(incomingObj.objectiveId);

      // Existing objective with unchanged statement (ignoring trivial whitespace normalization):
      // Preserve authoritative server classification & statement-level verifiedSourceRefs
      // (ADR-06 §4.3 & §5.2B: client cannot force classification upward; competencyCodes edit keeps statement refs).
      if (
        previousObj &&
        normalizeObjectiveStatement(incomingObj.statement) ===
          normalizeObjectiveStatement(previousObj.statement)
      ) {
        return {
          ...incomingObj,
          classification: previousObj.classification,
          verifiedSourceRefs: previousObj.verifiedSourceRefs,
        };
      }

      // New objective OR existing objective whose statement changed:
      // Detach all stale AI refs; allow official_requirement ONLY via exact baseline:objective:* match.
      const verifiedOfficialRef = resolvePickerOfficialRequirementRef(
        incomingObj,
        input.baselineObjectives,
      );
      if (verifiedOfficialRef) {
        return {
          ...incomingObj,
          classification: "official_requirement",
          verifiedSourceRefs: [verifiedOfficialRef],
        };
      }

      return {
        ...incomingObj,
        classification: "instructor_defined",
        verifiedSourceRefs: [],
      };
    });

  return {
    ...input.incomingContent,
    learningObjectives: normalizedObjectives,
  };
}

// =============================================================================
// 5. Manual Clone Objective & Reference Normalization (ADR-08 Decision 2 §2.5)
// =============================================================================

export interface NormalizeClonedPlanInput {
  sourceContent: PedagogicalPlanContent;
  curriculumVersionId: string;
  structuredBaseline: ReadonlyMap<string, StructuredBaselineEntryForVerification>;
}

export interface NormalizeClonedPlanResult {
  normalizedContent: PedagogicalPlanContent;
  downgradedObjectiveIds: string[];
}

/**
 * Deterministic objective & reference normalization during `cloneSessionTemplateVersion`
 * (ADR-08 Decision 2 §2.5):
 * 1. Strips all run-scoped AI `retrieved_chunk` references.
 * 2. Independently re-resolves remaining `structured_baseline` refs live against the pinned
 *    approved `curriculum_version` (official PDM kinds only; drops unresolvable/non-official/criterion refs).
 * 3. Never promotes above `sourceObjective.classification`.
 * 4. Preserves `official_requirement` only on verbatim `baseline:objective:*` `officialText` match;
 *    preserves `officially_derived` only when at least one independently re-resolved official PDM
 *    structured baseline ref remains; otherwise downgrades deterministically and records IDs.
 */
export function normalizeClonedPlanObjectives(
  input: NormalizeClonedPlanInput,
): NormalizeClonedPlanResult {
  const downgradedObjectiveIds: string[] = [];

  const normalizedObjectives: CanonicalLearningObjective[] =
    input.sourceContent.learningObjectives.map((sourceObj) => {
      if (sourceObj.classification === "instructor_defined") {
        return {
          ...sourceObj,
          classification: "instructor_defined",
          verifiedSourceRefs: [],
        };
      }

      const reResolvedPdmRefs: VerifiedObjectiveSourceRef[] = [];
      let hasVerbatimOfficialObjective = false;
      const normalizedStatement = normalizeObjectiveStatement(sourceObj.statement);

      for (const ref of sourceObj.verifiedSourceRefs) {
        // Step 1: Strip every retrieved_chunk ref and any non-official/amendment ref
        if (
          ref.refKind !== "structured_baseline" ||
          !ref.baselineRef ||
          ref.origin !== "official"
        ) {
          continue;
        }

        // Step 2: Independently re-resolve against live pinned approved curriculum_version
        const entry = input.structuredBaseline.get(ref.baselineRef);
        if (
          !entry ||
          entry.origin !== "official" ||
          entry.curriculumVersionId !== input.curriculumVersionId ||
          !OFFICIAL_PDM_BASELINE_KINDS.has(entry.baselineKind)
        ) {
          continue;
        }

        reResolvedPdmRefs.push({
          refKind: "structured_baseline",
          chunkId: null,
          baselineRef: entry.baselineRef,
          origin: "official",
          documentCategory: null,
          documentVersionId: null,
          amendmentId: null,
          location: null,
        });

        if (
          entry.baselineKind === "objective" &&
          typeof entry.officialText === "string" &&
          entry.officialText.trim().length > 0 &&
          normalizeObjectiveStatement(entry.officialText) === normalizedStatement
        ) {
          hasVerbatimOfficialObjective = true;
        }
      }

      if (sourceObj.classification === "official_requirement") {
        if (hasVerbatimOfficialObjective) {
          return {
            ...sourceObj,
            classification: "official_requirement",
            verifiedSourceRefs: reResolvedPdmRefs,
          };
        }
        if (reResolvedPdmRefs.length > 0) {
          downgradedObjectiveIds.push(sourceObj.objectiveId);
          return {
            ...sourceObj,
            classification: "officially_derived",
            verifiedSourceRefs: reResolvedPdmRefs,
          };
        }
        downgradedObjectiveIds.push(sourceObj.objectiveId);
        return {
          ...sourceObj,
          classification: "instructor_defined",
          verifiedSourceRefs: [],
        };
      }

      // sourceObj.classification === "officially_derived"
      if (reResolvedPdmRefs.length > 0) {
        return {
          ...sourceObj,
          classification: "officially_derived",
          verifiedSourceRefs: reResolvedPdmRefs,
        };
      }

      downgradedObjectiveIds.push(sourceObj.objectiveId);
      return {
        ...sourceObj,
        classification: "instructor_defined",
        verifiedSourceRefs: [],
      };
    });

  return {
    normalizedContent: {
      ...input.sourceContent,
      learningObjectives: normalizedObjectives,
    },
    downgradedObjectiveIds,
  };
}

// =============================================================================
// 6. Layer B Validation Report Builder & Semantic Fingerprint (ADR-06 D6)
// =============================================================================

export interface BuildValidationReportInput {
  validation: Pick<
    ValidatePedagogicalPlanResult,
    "blockingIssues" | "warnings" | "requiresEvaluationGuideReview" | "evaluationReviewReasons"
  >;
  postEditDrift: readonly PostEditDriftFinding[];
  revisionId: string;
  validatedAt: string;
  ruleVersion?: string;
}

export function buildPedagogicalPlanValidationReport(
  input: BuildValidationReportInput,
): PedagogicalPlanValidationReport {
  const blockingIssues = [...input.validation.blockingIssues];
  const warnings = [...input.validation.warnings];
  const postEditDrift = [...input.postEditDrift];
  const evaluationReviewReasons = Array.from(
    new Set(input.validation.evaluationReviewReasons),
  ).sort();
  const requiresEvaluationGuideReview = evaluationReviewReasons.length > 0;

  return pedagogicalPlanValidationReportSchema.parse({
    reportSchemaVersion: PEDAGOGICAL_PLAN_VALIDATION_REPORT_SCHEMA_VERSION,
    ruleVersion: input.ruleVersion ?? CURRENT_PLAN_VALIDATION_RULE_VERSION,
    revisionId: input.revisionId,
    validatedAt: input.validatedAt,
    canApprove: blockingIssues.length === 0,
    blockingCount: blockingIssues.length,
    warningCount: warnings.length + postEditDrift.length,
    requiresEvaluationGuideReview,
    evaluationReviewReasons,
    blockingIssues,
    warnings,
    postEditDrift,
  });
}

/**
 * Deterministic semantic warning/drift fingerprint for ADR-06 Decision 6 §6.7 Gate 4 comparison.
 * Ignores human-readable `message`, `validatedAt`, JSON property order, and array ordering.
 */
export function computeValidationSemanticFingerprint(
  report: Pick<
    PedagogicalPlanValidationReport,
    "warnings" | "postEditDrift" | "requiresEvaluationGuideReview" | "evaluationReviewReasons"
  >,
): string {
  const warningKeys = report.warnings
    .map((w) =>
      canonicalJsonStringify([
        w.code,
        w.severity,
        w.fieldPath,
        w.entityId ?? null,
        w.requiresInstructorReview,
      ]),
    )
    .sort();

  const driftKeys = report.postEditDrift
    .map((d) =>
      canonicalJsonStringify([
        d.code,
        d.severity,
        d.scopeKind,
        d.targetSection,
        d.objectiveId ?? null,
        d.fieldPath,
        d.requiresInstructorReview,
      ]),
    )
    .sort();

  const evalReasons = Array.from(new Set(report.evaluationReviewReasons)).sort();

  return canonicalJsonStringify({
    warnings: warningKeys,
    postEditDrift: driftKeys,
    requiresEvaluationGuideReview: report.requiresEvaluationGuideReview,
    evaluationReviewReasons: evalReasons,
  });
}

export function areValidationFingerprintsEqual(
  a: Pick<
    PedagogicalPlanValidationReport,
    "warnings" | "postEditDrift" | "requiresEvaluationGuideReview" | "evaluationReviewReasons"
  >,
  b: Pick<
    PedagogicalPlanValidationReport,
    "warnings" | "postEditDrift" | "requiresEvaluationGuideReview" | "evaluationReviewReasons"
  >,
): boolean {
  return computeValidationSemanticFingerprint(a) === computeValidationSemanticFingerprint(b);
}

// =============================================================================
// 7. Approval Tier 3 Warning Acknowledgement Verifier (ADR-07 Decision 1)
// =============================================================================

export type CompactAcknowledgedFindingSummary =
  | {
      code: string;
      fieldPath: string;
      entityId?: string;
    }
  | {
      code: "POST_EDIT_CITATION_DRIFT";
      scopeKind: "section" | "objective";
      targetSection: PlanCitationTargetSection;
      objectiveId?: string;
      fieldPath: string;
    };

export type VerifyApprovalAcknowledgementsResult =
  | {
      ok: true;
      envelope: AcknowledgedWarningsEnvelope;
      compactAuditSummary: CompactAcknowledgedFindingSummary[];
    }
  | {
      ok: false;
      httpStatus: 422 | 409;
      errorCode: "VALIDATION_FAILED" | "CONFLICT";
      rejectionCategory:
        | "invalid_warning_acknowledgements"
        | "missing_warning_acknowledgements"
        | "spurious_warning_acknowledgements";
      message: string;
      missingWarningCodes?: string[];
      spuriousWarningCodes?: string[];
      duplicateWarningCodes?: string[];
      unknownCodesCount?: number;
    };

/**
 * Verifies submitted `acknowledgedWarningCodes` against Gate 4's live Layer B report
 * (ADR-07 Decision 1 Cases A–F, ADR-09 D1 §1.5–§1.6).
 */
export function verifyApprovalWarningAcknowledgements(input: {
  submittedCodes: readonly string[];
  liveReport: PedagogicalPlanValidationReport;
  revisionId: string;
  ruleVersion: string;
  actorId: string;
  acknowledgedAt: string;
}): VerifyApprovalAcknowledgementsResult {
  // Case C: Unknown codes (outside closed 10-code Layer B allowlist — never echoed into audit)
  let unknownCodesCount = 0;
  for (const code of input.submittedCodes) {
    if (!ACKNOWLEDGEABLE_WARNING_CODE_SET.has(code)) {
      unknownCodesCount += 1;
    }
  }
  if (unknownCodesCount > 0) {
    return {
      ok: false,
      httpStatus: 422,
      errorCode: "VALIDATION_FAILED",
      rejectionCategory: "invalid_warning_acknowledgements",
      message:
        "Un ou plusieurs codes d'avertissement soumis ne figurent pas dans la liste autorisée des avertissements de révision.",
      unknownCodesCount,
    };
  }

  // Case D: Duplicate codes (never silently deduplicated)
  const seenSubmitted = new Set<string>();
  const duplicates = new Set<string>();
  for (const code of input.submittedCodes) {
    if (seenSubmitted.has(code)) {
      duplicates.add(code);
    } else {
      seenSubmitted.add(code);
    }
  }
  if (duplicates.size > 0) {
    return {
      ok: false,
      httpStatus: 422,
      errorCode: "VALIDATION_FAILED",
      rejectionCategory: "invalid_warning_acknowledgements",
      message: "La liste des codes d'avertissement reconnus contient des doublons.",
      duplicateWarningCodes: Array.from(duplicates).sort(),
    };
  }

  // Derive required codes strictly from Gate 4's live Layer B findings where requiresInstructorReview === true
  const reviewableWarnings = input.liveReport.warnings.filter((w) => w.requiresInstructorReview);
  const reviewableDrift = input.liveReport.postEditDrift.filter((d) => d.requiresInstructorReview);

  const requiredSet = new Set<string>([
    ...reviewableWarnings.map((w) => w.code),
    ...reviewableDrift.map((d) => d.code),
  ]);

  // Case A: Missing required codes -> 422 VALIDATION_FAILED
  const missingCodes = Array.from(requiredSet)
    .filter((code) => !seenSubmitted.has(code))
    .sort();
  if (missingCodes.length > 0) {
    return {
      ok: false,
      httpStatus: 422,
      errorCode: "VALIDATION_FAILED",
      rejectionCategory: "missing_warning_acknowledgements",
      message:
        "Une revue explicite et la confirmation de tous les avertissements actifs sont requises avant approbation.",
      missingWarningCodes: missingCodes,
    };
  }

  // Case B: Known stale / spurious codes -> 409 CONFLICT
  const spuriousCodes = Array.from(seenSubmitted)
    .filter((code) => !requiredSet.has(code))
    .sort();
  if (spuriousCodes.length > 0) {
    return {
      ok: false,
      httpStatus: 409,
      errorCode: "CONFLICT",
      rejectionCategory: "spurious_warning_acknowledgements",
      message:
        "Des codes d'avertissement obsolètes ou non applicables à la révision courante ont été soumis. Rechargez le rapport de validation avant d'approuver.",
      spuriousWarningCodes: spuriousCodes,
    };
  }

  // Cases E & F: Exact set equality -> snapshot EVERY individual finding instance
  const sortedCodes = Array.from(requiredSet).sort() as LayerBAcknowledgeableWarningCode[];
  const acknowledgedFindings: AcknowledgedFindingRecord[] = [
    ...reviewableWarnings,
    ...reviewableDrift,
  ];

  const envelope = acknowledgedWarningsEnvelopeSchema.parse({
    revisionId: input.revisionId,
    ruleVersion: input.ruleVersion,
    acknowledgedBy: input.actorId,
    acknowledgedAt: input.acknowledgedAt,
    acknowledgedWarningCodes: sortedCodes,
    acknowledgedFindings,
  });

  const compactAuditSummary: CompactAcknowledgedFindingSummary[] = [
    ...reviewableWarnings.map((w) => ({
      code: w.code,
      fieldPath: w.fieldPath,
      ...(w.entityId !== undefined ? { entityId: w.entityId } : {}),
    })),
    ...reviewableDrift.map((d) => ({
      code: d.code,
      scopeKind: d.scopeKind,
      targetSection: d.targetSection,
      ...(d.objectiveId !== undefined ? { objectiveId: d.objectiveId } : {}),
      fieldPath: d.fieldPath,
    })),
  ];

  return {
    ok: true,
    envelope,
    compactAuditSummary,
  };
}
