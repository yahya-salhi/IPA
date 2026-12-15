import { z } from "zod";
import { aiRunStatusSchema, aiRunWarningSchema } from "./ai-runs.js";
import {
  curriculumVersionStatusSchema,
  provenanceReferenceSchema,
  sourceCategorySchema,
} from "./curriculum.js";
import { chunkOriginSchema } from "./retrieval.js";

/**
 * Ticket 08 — Pedagogical Plan & Session Template shared contracts (ADR-04, ADR-06,
 * ADR-07, ADR-08, ADR-09, ADR-10 Decisions 1 & 4).
 *
 * REST DTOs use strict camelCase and French validation copy.
 * Python AI Engine & NDJSON v1.1 wire contracts use snake_case via an explicit mapper.
 */

export const PEDAGOGICAL_PLAN_SCHEMA_VERSION = "1.0" as const;
export const PEDAGOGICAL_PLAN_VALIDATION_REPORT_SCHEMA_VERSION = "1.0" as const;
export const CURRENT_PLAN_VALIDATION_RULE_VERSION = "plan-validation.v1" as const;

export const SESSION_DELIVERY_TYPES = ["theoretical", "practical", "mixed"] as const;
export const sessionDeliveryTypeSchema = z.enum(SESSION_DELIVERY_TYPES);
export type SessionDeliveryType = z.infer<typeof sessionDeliveryTypeSchema>;

export const SESSION_TEMPLATE_VERSION_STATUSES = [
  "draft",
  "in_review",
  "approved",
  "rejected",
  "archived",
] as const;
export const sessionTemplateVersionStatusSchema = z.enum(SESSION_TEMPLATE_VERSION_STATUSES);
export type SessionTemplateVersionStatus = z.infer<typeof sessionTemplateVersionStatusSchema>;

export const PLAN_CREATION_MODES = ["ai_assisted", "manual"] as const;
export const planCreationModeSchema = z.enum(PLAN_CREATION_MODES);
export type PlanCreationMode = z.infer<typeof planCreationModeSchema>;

export const PLAN_OBJECTIVE_CLASSIFICATIONS = [
  "official_requirement",
  "officially_derived",
  "instructor_defined",
] as const;
export const planObjectiveClassificationSchema = z.enum(PLAN_OBJECTIVE_CLASSIFICATIONS);
export type PlanObjectiveClassification = z.infer<typeof planObjectiveClassificationSchema>;

export const PLAN_ACTIVITY_PHASES = [
  "introduction",
  "presentation",
  "demonstration",
  "guided_practice",
  "independent_practice",
  "assessment",
  "synthesis",
  "transition",
] as const;
export const planActivityPhaseSchema = z.enum(PLAN_ACTIVITY_PHASES);
export type PlanActivityPhase = z.infer<typeof planActivityPhaseSchema>;

export const PLAN_RESOURCE_CATEGORIES = [
  "equipment",
  "software",
  "material",
  "documentation",
  "other",
] as const;
export const planResourceCategorySchema = z.enum(PLAN_RESOURCE_CATEGORIES);
export type PlanResourceCategory = z.infer<typeof planResourceCategorySchema>;

export const PLAN_RESOURCE_REQUIREMENT_LEVELS = ["mandatory", "optional", "alternative"] as const;
export const planResourceRequirementLevelSchema = z.enum(PLAN_RESOURCE_REQUIREMENT_LEVELS);
export type PlanResourceRequirementLevel = z.infer<typeof planResourceRequirementLevelSchema>;

export const PLAN_ASSESSMENT_METHODS = [
  "diagnostic_questioning",
  "formative_check",
  "practical_observation",
  "tp_checklist",
  "written_exercise",
  "oral_questioning",
  "none",
] as const;
export const planAssessmentMethodSchema = z.enum(PLAN_ASSESSMENT_METHODS);
export type PlanAssessmentMethod = z.infer<typeof planAssessmentMethodSchema>;

export const PLAN_CITATION_REF_KINDS = ["retrieved_chunk", "structured_baseline"] as const;
export const planCitationRefKindSchema = z.enum(PLAN_CITATION_REF_KINDS);
export type PlanCitationRefKind = z.infer<typeof planCitationRefKindSchema>;

export const PLAN_CITATION_CLAIM_TYPES = [
  "official_requirement",
  "pedagogical_guidance",
  "evaluation_guidance",
  "instructor_enrichment",
] as const;
export const planCitationClaimTypeSchema = z.enum(PLAN_CITATION_CLAIM_TYPES);
export type PlanCitationClaimType = z.infer<typeof planCitationClaimTypeSchema>;

export const PLAN_CITATION_TARGET_SECTIONS = [
  "objectives",
  "competencies",
  "methods",
  "activities",
  "resources",
  "safety",
  "assessment",
  "general",
] as const;
export const planCitationTargetSectionSchema = z.enum(PLAN_CITATION_TARGET_SECTIONS);
export type PlanCitationTargetSection = z.infer<typeof planCitationTargetSectionSchema>;

export const PLAN_RETRIEVAL_BUCKET_STATUSES = [
  "sufficient",
  "source_not_found",
  "document_not_provided",
  "no_scoped_enrichment",
  "excluded_by_request",
] as const;
export const planRetrievalBucketStatusSchema = z.enum(PLAN_RETRIEVAL_BUCKET_STATUSES);
export type PlanRetrievalBucketStatus = z.infer<typeof planRetrievalBucketStatusSchema>;

export const PLAN_MOCK_SCENARIOS = [
  "valid_cited",
  "empty_citations",
  "repairable_then_valid",
  "repairable_then_invalid",
  "role_mismatch",
  "fabricated_chunk",
  "enrichment_as_official",
  "duration_mismatch",
  "secret_leak",
] as const;
export const planMockScenarioSchema = z.enum(PLAN_MOCK_SCENARIOS);
export type PlanMockScenario = z.infer<typeof planMockScenarioSchema>;

/** Authoritative 10-code Layer B warning allowlist for Formateur approval acknowledgement (ADR-07 D1). */
export const LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES = [
  "MISSING_EVALUATION_CRITERIA_MAPPING",
  "RESOURCE_FEASIBILITY_UNVERIFIED",
  "PRACTICAL_RESOURCES_MISSING",
  "SAFETY_INSTRUCTIONS_MISSING",
  "OFFICIAL_DURATION_DEVIATION",
  "PDM_SOURCE_NOT_PROVIDED",
  "GUIDE_EVALUATION_NOT_AVAILABLE",
  "GUIDE_PEDAGOGIQUE_NOT_AVAILABLE",
  "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
  "POST_EDIT_CITATION_DRIFT",
] as const;
export const layerBAcknowledgeableWarningCodeSchema = z.enum(LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES);
export type LayerBAcknowledgeableWarningCode = z.infer<
  typeof layerBAcknowledgeableWarningCodeSchema
>;

/**
 * Restricted-ASCII session template code (ADR-10 Decision 1 §1.1):
 * trims leading/trailing ASCII 0x20 spaces ONLY; rejects non-ASCII, control chars,
 * and internal whitespace; matches ^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$.
 */
export const SESSION_TEMPLATE_CODE_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;
export const sessionTemplateCodeSchema = z
  .string("Le code de la séance est obligatoire.")
  .transform((value) => value.replace(/^ +| +$/g, ""))
  .refine((value) => value.length >= 1 && value.length <= 40, {
    message: "Le code de la séance doit contenir entre 1 et 40 caractères.",
  })
  .refine((value) => SESSION_TEMPLATE_CODE_REGEX.test(value), {
    message:
      "Le code de la séance doit commencer par une lettre ou un chiffre ASCII et ne contenir que des lettres ASCII, chiffres, tirets (-) ou tirets bas (_).",
  });

const nullableTrimmedString = (minLen: number, maxLen: number, label: string) =>
  z
    .string()
    .trim()
    .min(minLen, `${label} doit contenir au moins ${minLen} caractère(s).`)
    .max(maxLen, `${label} ne peut pas dépasser ${maxLen} caractères.`)
    .nullable()
    .optional()
    .transform((value) => value ?? null);

/**
 * Validated Formateur per-run planning context (ADR-03 §3.3, ADR-04).
 * Treated strictly as untrusted planning context — never official curriculum evidence.
 */
export const planGenerationInputsSchema = z
  .strictObject({
    targetLearnerLevel: z
      .string()
      .trim()
      .min(2, "Le niveau cible des apprenants doit contenir au moins 2 caractères.")
      .max(200, "Le niveau cible des apprenants ne peut pas dépasser 200 caractères.")
      .optional(),
    localConstraints: z
      .string()
      .trim()
      .min(2, "Les contraintes locales doivent contenir au moins 2 caractères.")
      .max(1000, "Les contraintes locales ne peuvent pas dépasser 1 000 caractères.")
      .optional(),
    planningNotes: z
      .string()
      .trim()
      .min(2, "Les notes de planification doivent contenir au moins 2 caractères.")
      .max(1500, "Les notes de planification ne peuvent pas dépasser 1 500 caractères.")
      .optional(),
    includeEnrichment: z.boolean().default(true),
  })
  .strict();
export type PlanGenerationInputs = z.infer<typeof planGenerationInputsSchema>;

/**
 * Shallow provider-safe citation reference (ADR-04).
 * Exactly one of chunkId (for retrieved_chunk) or baselineRef (for structured_baseline) must be non-null.
 */
export const planSourceCitationSchema = z
  .strictObject({
    citationId: z.string().trim().min(1).max(40),
    refKind: planCitationRefKindSchema,
    chunkId: z
      .uuid("L'identifiant de segment source est invalide.")
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    baselineRef: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    claimType: planCitationClaimTypeSchema,
    targetSection: planCitationTargetSectionSchema,
    claim: z
      .string()
      .trim()
      .min(5, "L'affirmation citée doit contenir au moins 5 caractères.")
      .max(400, "L'affirmation citée ne peut pas dépasser 400 caractères."),
  })
  .superRefine((value, ctx) => {
    if (value.refKind === "retrieved_chunk") {
      if (value.chunkId === null) {
        ctx.addIssue({
          code: "custom",
          path: ["chunkId"],
          message: "chunkId est obligatoire lorsque refKind = 'retrieved_chunk'.",
        });
      }
      if (value.baselineRef !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["baselineRef"],
          message: "baselineRef doit être null lorsque refKind = 'retrieved_chunk'.",
        });
      }
    } else {
      if (value.baselineRef === null) {
        ctx.addIssue({
          code: "custom",
          path: ["baselineRef"],
          message: "baselineRef est obligatoire lorsque refKind = 'structured_baseline'.",
        });
      }
      if (value.chunkId !== null) {
        ctx.addIssue({
          code: "custom",
          path: ["chunkId"],
          message: "chunkId doit être null lorsque refKind = 'structured_baseline'.",
        });
      }
    }
  });
export type PlanSourceCitation = z.infer<typeof planSourceCitationSchema>;

/** Server-verified reference attached to a canonical learning objective (ADR-04, ADR-06 D4/D5). */
export const verifiedObjectiveSourceRefSchema = z
  .strictObject({
    refKind: planCitationRefKindSchema,
    chunkId: z
      .uuid()
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    baselineRef: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .nullable()
      .optional()
      .transform((value) => value ?? null),
    origin: chunkOriginSchema,
    documentCategory: sourceCategorySchema.nullable().optional().transform((v) => v ?? null),
    documentVersionId: z.uuid().nullable().optional().transform((v) => v ?? null),
    amendmentId: z.uuid().nullable().optional().transform((v) => v ?? null),
    location: z.string().trim().min(1).max(300).nullable().optional().transform((v) => v ?? null),
  })
  .superRefine((value, ctx) => {
    if (value.refKind === "retrieved_chunk" && value.chunkId === null) {
      ctx.addIssue({
        code: "custom",
        path: ["chunkId"],
        message: "chunkId est requis pour une référence de type retrieved_chunk.",
      });
    }
    if (value.refKind === "retrieved_chunk" && value.baselineRef !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["baselineRef"],
        message: "baselineRef doit être null pour une référence de type retrieved_chunk.",
      });
    }
    if (value.refKind === "structured_baseline" && value.baselineRef === null) {
      ctx.addIssue({
        code: "custom",
        path: ["baselineRef"],
        message: "baselineRef est requis pour une référence de type structured_baseline.",
      });
    }
    if (value.refKind === "structured_baseline" && value.chunkId !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["chunkId"],
        message: "chunkId doit être null pour une référence de type structured_baseline.",
      });
    }
  });
export type VerifiedObjectiveSourceRef = z.infer<typeof verifiedObjectiveSourceRefSchema>;

export const canonicalLearningObjectiveSchema = z.strictObject({
  objectiveId: z
    .string()
    .trim()
    .min(1, "L'identifiant d'objectif est obligatoire.")
    .max(40, "L'identifiant d'objectif ne peut pas dépasser 40 caractères."),
  statement: z
    .string()
    .trim()
    .min(5, "L'énoncé de l'objectif doit contenir au moins 5 caractères.")
    .max(500, "L'énoncé de l'objectif ne peut pas dépasser 500 caractères."),
  classification: planObjectiveClassificationSchema,
  competencyCodes: z
    .array(z.string().trim().min(1).max(60))
    .max(10, "Maximum 10 codes de compétence par objectif.")
    .default([]),
  verifiedSourceRefs: z.array(verifiedObjectiveSourceRefSchema).max(20).default([]),
});
export type CanonicalLearningObjective = z.infer<typeof canonicalLearningObjectiveSchema>;

export const pedagogicalMethodSchema = z.strictObject({
  methodId: z
    .string()
    .trim()
    .min(1, "L'identifiant de méthode est obligatoire.")
    .max(40, "L'identifiant de méthode ne peut pas dépasser 40 caractères."),
  name: z
    .string()
    .trim()
    .min(2, "Le nom de la méthode doit contenir au moins 2 caractères.")
    .max(120, "Le nom de la méthode ne peut pas dépasser 120 caractères."),
  rationale: z
    .string()
    .trim()
    .min(5, "La justification pédagogique doit contenir au moins 5 caractères.")
    .max(500, "La justification pédagogique ne peut pas dépasser 500 caractères."),
});
export type PedagogicalMethod = z.infer<typeof pedagogicalMethodSchema>;

export const plannedActivitySchema = z.strictObject({
  order: z.number().int().min(1, "L'ordre d'activité doit être supérieur ou égal à 1."),
  title: z
    .string()
    .trim()
    .min(3, "Le titre de l'activité doit contenir au moins 3 caractères.")
    .max(200, "Le titre de l'activité ne peut pas dépasser 200 caractères."),
  phase: planActivityPhaseSchema,
  durationMinutes: z
    .number()
    .int("La durée de l'activité doit être un entier.")
    .min(1, "La durée d'une activité doit être d'au moins 1 minute.")
    .max(600, "La durée d'une activité ne peut pas dépasser 600 minutes."),
  description: z
    .string()
    .trim()
    .min(10, "La description de l'activité doit contenir au moins 10 caractères.")
    .max(1000, "La description de l'activité ne peut pas dépasser 1 000 caractères."),
  methodId: z.string().trim().min(1).max(40),
  instructorRole: z
    .string()
    .trim()
    .min(3, "Le rôle du Formateur doit contenir au moins 3 caractères.")
    .max(400, "Le rôle du Formateur ne peut pas dépasser 400 caractères."),
  learnerActivity: z
    .string()
    .trim()
    .min(3, "L'activité de l'Apprenant doit contenir au moins 3 caractères.")
    .max(400, "L'activité de l'Apprenant ne peut pas dépasser 400 caractères."),
  competencyCodes: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  resourceIds: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
});
export type PlannedActivity = z.infer<typeof plannedActivitySchema>;

export const planResourceSchema = z.strictObject({
  resourceId: z.string().trim().min(1).max(40),
  name: z
    .string()
    .trim()
    .min(2, "Le nom de la ressource doit contenir au moins 2 caractères.")
    .max(150, "Le nom de la ressource ne peut pas dépasser 150 caractères."),
  category: planResourceCategorySchema,
  requirementLevel: planResourceRequirementLevelSchema,
  quantityOrSpec: nullableTrimmedString(1, 200, "La quantité ou spécification"),
  constraintNote: nullableTrimmedString(1, 300, "La note de contrainte"),
});
export type PlanResource = z.infer<typeof planResourceSchema>;

export const planAssessmentApproachSchema = z.strictObject({
  summary: z
    .string()
    .trim()
    .min(10, "Le résumé de l'évaluation doit contenir au moins 10 caractères.")
    .max(1000, "Le résumé de l'évaluation ne peut pas dépasser 1 000 caractères."),
  methods: z
    .array(planAssessmentMethodSchema)
    .min(1, "Sélectionnez au moins une modalité d'évaluation.")
    .max(6, "Maximum 6 modalités d'évaluation."),
  evaluationCriteriaCodes: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  observableEvidence: z
    .array(
      z
        .string()
        .trim()
        .min(5, "Chaque preuve observable doit contenir au moins 5 caractères.")
        .max(300, "Chaque preuve observable ne peut pas dépasser 300 caractères."),
    )
    .min(1, "Indiquez au moins une preuve observable.")
    .max(10, "Maximum 10 preuves observables."),
  requiresEvaluationGuideReview: z.boolean().default(false),
});
export type PlanAssessmentApproach = z.infer<typeof planAssessmentApproachSchema>;

/**
 * Canonical editable pedagogical plan core — PedagogicalPlanContent v1.0 (ADR-04).
 */
export const pedagogicalPlanContentSchema = z.strictObject({
  schemaVersion: z.literal(PEDAGOGICAL_PLAN_SCHEMA_VERSION),
  title: z
    .string()
    .trim()
    .min(3, "Le titre du plan doit contenir au moins 3 caractères.")
    .max(200, "Le titre du plan ne peut pas dépasser 200 caractères."),
  description: z
    .string()
    .trim()
    .min(10, "La description du plan doit contenir au moins 10 caractères.")
    .max(1500, "La description du plan ne peut pas dépasser 1 500 caractères."),
  learnerLevel: z
    .string()
    .trim()
    .min(2, "Le niveau des apprenants doit contenir au moins 2 caractères.")
    .max(200, "Le niveau des apprenants ne peut pas dépasser 200 caractères."),
  plannedMinutes: z
    .number()
    .int("La durée prévue doit être un nombre entier de minutes.")
    .min(1, "La durée prévue doit être d'au moins 1 minute.")
    .max(600, "La durée prévue ne peut pas dépasser 600 minutes."),
  deliveryType: sessionDeliveryTypeSchema,
  prerequisites: z
    .array(z.string().trim().min(2).max(300))
    .max(15, "Maximum 15 prérequis.")
    .default([]),
  learningObjectives: z
    .array(canonicalLearningObjectiveSchema)
    .min(1, "Définissez au moins un objectif d'apprentissage.")
    .max(12, "Maximum 12 objectifs d'apprentissage."),
  competencyCodes: z
    .array(z.string().trim().min(1).max(60))
    .min(1, "Associez au moins un code de compétence officiel.")
    .max(20, "Maximum 20 codes de compétence."),
  pedagogicalMethods: z
    .array(pedagogicalMethodSchema)
    .min(1, "Indiquez au moins une méthode pédagogique.")
    .max(8, "Maximum 8 méthodes pédagogiques."),
  activities: z
    .array(plannedActivitySchema)
    .min(1, "Définissez au moins une activité chronométrée.")
    .max(20, "Maximum 20 activités."),
  resources: z.array(planResourceSchema).max(25, "Maximum 25 ressources.").default([]),
  safetyInstructions: z
    .array(z.string().trim().min(3).max(400))
    .max(15, "Maximum 15 consignes de sécurité.")
    .default([]),
  assessmentApproach: planAssessmentApproachSchema,
});
export type PedagogicalPlanContent = z.infer<typeof pedagogicalPlanContentSchema>;

/**
 * Layer B — PedagogicalPlanValidationReport v1.0 (ADR-06 Decision 6).
 */
export const planValidationIssueSchema = z.strictObject({
  code: z.string().min(1),
  severity: z.enum(["blocking", "warning"]),
  fieldPath: z.string().min(1),
  entityId: z.string().min(1).optional(),
  message: z.string().min(1),
  requiresInstructorReview: z.boolean(),
});
export type PlanValidationIssue = z.infer<typeof planValidationIssueSchema>;

export const postEditDriftFindingSchema = z.strictObject({
  code: z.literal("POST_EDIT_CITATION_DRIFT"),
  severity: z.literal("warning"),
  scopeKind: z.enum(["section", "objective"]),
  targetSection: planCitationTargetSectionSchema,
  objectiveId: z.string().min(1).optional(),
  fieldPath: z.string().min(1),
  message: z.string().min(1),
  requiresInstructorReview: z.literal(true),
});
export type PostEditDriftFinding = z.infer<typeof postEditDriftFindingSchema>;

export const pedagogicalPlanValidationReportSchema = z.strictObject({
  reportSchemaVersion: z.literal(PEDAGOGICAL_PLAN_VALIDATION_REPORT_SCHEMA_VERSION),
  ruleVersion: z.string().min(1),
  revisionId: z.uuid(),
  validatedAt: z.iso.datetime(),
  canApprove: z.boolean(),
  blockingCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  requiresEvaluationGuideReview: z.boolean(),
  evaluationReviewReasons: z.array(z.string().min(1)),
  blockingIssues: z.array(planValidationIssueSchema),
  warnings: z.array(planValidationIssueSchema),
  postEditDrift: z.array(postEditDriftFindingSchema),
});
export type PedagogicalPlanValidationReport = z.infer<typeof pedagogicalPlanValidationReportSchema>;

export const acknowledgedFindingRecordSchema = z.union([
  planValidationIssueSchema,
  postEditDriftFindingSchema,
]);
export type AcknowledgedFindingRecord = z.infer<typeof acknowledgedFindingRecordSchema>;

export const acknowledgedWarningsEnvelopeSchema = z.strictObject({
  revisionId: z.uuid(),
  ruleVersion: z.string().min(1),
  acknowledgedBy: z.uuid(),
  acknowledgedAt: z.iso.datetime(),
  acknowledgedWarningCodes: z.array(layerBAcknowledgeableWarningCodeSchema),
  acknowledgedFindings: z.array(acknowledgedFindingRecordSchema),
});
export type AcknowledgedWarningsEnvelope = z.infer<typeof acknowledgedWarningsEnvelopeSchema>;

/**
 * Layer A — Read-only immutable sibling projection for ai_assisted plan versions (ADR-09 D2).
 */
export const verifiedChunkCitationProjectionSchema = z.strictObject({
  citationId: z.string().min(1),
  aiRunSourceId: z.uuid(),
  chunkId: z.uuid(),
  origin: chunkOriginSchema,
  documentCategory: sourceCategorySchema.nullable(),
  documentVersionId: z.uuid().nullable(),
  amendmentId: z.uuid().nullable(),
  location: z.string().nullable(),
  claimType: planCitationClaimTypeSchema,
  targetSection: planCitationTargetSectionSchema,
  claim: z.string().min(1),
});
export type VerifiedChunkCitationProjection = z.infer<typeof verifiedChunkCitationProjectionSchema>;

export const verifiedBaselineCitationProjectionSchema = z.strictObject({
  citationId: z.string().min(1),
  baselineRef: z.string().min(1),
  baselineKind: z.enum(["module", "sequence", "seance", "objective", "competency", "criterion"]),
  origin: z.literal("official"),
  claimType: planCitationClaimTypeSchema,
  targetSection: planCitationTargetSectionSchema,
  claim: z.string().min(1),
});
export type VerifiedBaselineCitationProjection = z.infer<
  typeof verifiedBaselineCitationProjectionSchema
>;

export const retrievalBucketStatusesSchema = z.strictObject({
  pdm: planRetrievalBucketStatusSchema,
  guide_pedagogique: planRetrievalBucketStatusSchema,
  guide_evaluation: planRetrievalBucketStatusSchema,
  instructor_enrichment: planRetrievalBucketStatusSchema,
});
export type RetrievalBucketStatuses = z.infer<typeof retrievalBucketStatusesSchema>;

export const aiRunProvenanceSummarySchema = z.strictObject({
  aiRunId: z.uuid(),
  retryEpoch: z.number().int().positive(),
  workflow: z.literal("pedagogical_plan_generation"),
  status: aiRunStatusSchema,
  provider: z.string().nullable(),
  model: z.string().nullable(),
  runtimeVersion: z.string().nullable(),
  isMock: z.boolean(),
  promptVersion: z.string().nullable(),
  schemaVersion: z.string().nullable(),
  completedAt: z.iso.datetime().nullable(),
  citationCoverage: z.enum(["cited", "none"]),
  retrievalBucketStatuses: retrievalBucketStatusesSchema,
  verifiedChunkCitations: z.array(verifiedChunkCitationProjectionSchema),
  verifiedBaselineCitations: z.array(verifiedBaselineCitationProjectionSchema),
  initialDowngradedObjectiveIds: z.array(z.string().min(1)),
  historicalWarnings: z.array(aiRunWarningSchema),
  uncertaintiesOrGaps: z.array(z.string().min(1)),
});
export type AiRunProvenanceSummary = z.infer<typeof aiRunProvenanceSummarySchema>;

/**
 * C1 — Persisted Curriculum Version Hierarchy (GET /api/curriculum/versions/:versionId/hierarchy).
 */
export const hierarchySeanceItemSchema = z.strictObject({
  id: z.uuid(),
  sequenceId: z.uuid(),
  title: z.string().min(1),
  plannedMinutes: z.number().int().nonnegative(),
  sortOrder: z.number().int().nonnegative(),
});
export type HierarchySeanceItem = z.infer<typeof hierarchySeanceItemSchema>;

export const hierarchySequenceItemSchema = z.strictObject({
  id: z.uuid(),
  moduleId: z.uuid(),
  code: z.string().min(1),
  title: z.string().min(1),
  plannedHours: z.number().nonnegative().nullable(),
  sortOrder: z.number().int().nonnegative(),
  seances: z.array(hierarchySeanceItemSchema),
});
export type HierarchySequenceItem = z.infer<typeof hierarchySequenceItemSchema>;

export const hierarchyModuleItemSchema = z.strictObject({
  id: z.uuid(),
  curriculumVersionId: z.uuid(),
  moduleNumber: z.string().min(1).nullable(),
  normalizedModuleNumber: z.string().min(1).nullable(),
  code: z.string().min(1),
  title: z.string().min(1),
  plannedHours: z.number().nonnegative().nullable(),
  sortOrder: z.number().int().nonnegative(),
  sequences: z.array(hierarchySequenceItemSchema),
});
export type HierarchyModuleItem = z.infer<typeof hierarchyModuleItemSchema>;

export const curriculumVersionHierarchyResponseSchema = z.strictObject({
  curriculumVersionId: z.uuid(),
  subjectId: z.uuid(),
  versionNumber: z.number().int().positive(),
  status: curriculumVersionStatusSchema,
  modules: z.array(hierarchyModuleItemSchema),
});
export type CurriculumVersionHierarchyResponse = z.infer<
  typeof curriculumVersionHierarchyResponseSchema
>;

/**
 * C1 — Template-Scoped Official Planning Baseline embedded on GET /api/session-templates/:sessionId.
 */
export const baselineOfficialObjectiveSchema = z.strictObject({
  baselineRef: z.string().min(1),
  baselineKind: z.literal("objective"),
  origin: z.literal("official"),
  scope: z.enum(["sequence", "module"]),
  officialText: z.string().min(1),
  sourceReferences: z.array(provenanceReferenceSchema),
});
export type BaselineOfficialObjective = z.infer<typeof baselineOfficialObjectiveSchema>;

export const baselineOfficialCompetencySchema = z.strictObject({
  baselineRef: z.string().min(1),
  baselineKind: z.literal("competency"),
  origin: z.literal("official"),
  code: z.string().min(1),
  description: z.string().min(1),
});
export type BaselineOfficialCompetency = z.infer<typeof baselineOfficialCompetencySchema>;

export const baselineOfficialCriterionSchema = z.strictObject({
  baselineRef: z.string().min(1),
  baselineKind: z.literal("criterion"),
  origin: z.literal("official"),
  code: z.string().min(1),
  description: z.string().min(1),
});
export type BaselineOfficialCriterion = z.infer<typeof baselineOfficialCriterionSchema>;

export const templatePlanningBaselineSchema = z.strictObject({
  origin: z.literal("official"),
  curriculumVersionId: z.uuid(),
  curriculumVersionNumber: z.number().int().positive(),
  curriculumVersionStatus: curriculumVersionStatusSchema,
  moduleId: z.uuid(),
  moduleCode: z.string().min(1),
  moduleTitle: z.string().min(1),
  modulePlannedHours: z.number().nonnegative().nullable(),
  sequenceId: z.uuid(),
  sequenceCode: z.string().min(1),
  sequenceTitle: z.string().min(1),
  sequencePlannedHours: z.number().nonnegative().nullable(),
  sourceSeanceId: z.uuid().nullable(),
  sourceSeanceTitle: z.string().min(1).nullable(),
  sourceSeancePlannedMinutes: z.number().int().nonnegative().nullable(),
  approvedTotalsHours: z.number().positive().nullable(),
  availableOfficialCategories: z.array(sourceCategorySchema),
  officialObjectives: z.array(baselineOfficialObjectiveSchema),
  officialCompetencies: z.array(baselineOfficialCompetencySchema),
  officialEvaluationCriteria: z.array(baselineOfficialCriterionSchema),
});
export type TemplatePlanningBaseline = z.infer<typeof templatePlanningBaselineSchema>;

/**
 * REST Request & Response Schemas — /api/session-templates (ADR-10 Decision 1).
 */
export const createSessionTemplateRequestSchema = z.strictObject({
  sequenceId: z.uuid("L'identifiant de la séquence est obligatoire."),
  sourceSeanceId: z.uuid("L'identifiant de la séance source est invalide.").nullable().optional(),
  code: sessionTemplateCodeSchema,
  title: z
    .string()
    .trim()
    .min(3, "Le titre de la séance doit contenir au moins 3 caractères.")
    .max(200, "Le titre de la séance ne peut pas dépasser 200 caractères."),
  description: z
    .string()
    .trim()
    .max(1500, "La description ne peut pas dépasser 1 500 caractères.")
    .nullable()
    .optional()
    .transform((value) => (value === "" ? null : (value ?? null))),
  plannedMinutes: z
    .number()
    .int("La durée prévue doit être un entier.")
    .min(1, "La durée prévue doit être d'au moins 1 minute.")
    .max(600, "La durée prévue ne peut pas dépasser 600 minutes."),
  deliveryType: sessionDeliveryTypeSchema,
});
export type CreateSessionTemplateRequest = z.infer<typeof createSessionTemplateRequestSchema>;

export const updateSessionTemplateRequestSchema = z
  .strictObject({
    code: sessionTemplateCodeSchema.optional(),
    title: z
      .string()
      .trim()
      .min(3, "Le titre de la séance doit contenir au moins 3 caractères.")
      .max(200, "Le titre de la séance ne peut pas dépasser 200 caractères.")
      .optional(),
    description: z
      .string()
      .trim()
      .max(1500, "La description ne peut pas dépasser 1 500 caractères.")
      .nullable()
      .optional(),
    plannedMinutes: z
      .number()
      .int("La durée prévue doit être un entier.")
      .min(1, "La durée prévue doit être d'au moins 1 minute.")
      .max(600, "La durée prévue ne peut pas dépasser 600 minutes.")
      .optional(),
    deliveryType: sessionDeliveryTypeSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Aucun champ à modifier n'a été fourni.",
  });
export type UpdateSessionTemplateRequest = z.infer<typeof updateSessionTemplateRequestSchema>;

export const sessionTemplateListQuerySchema = z.strictObject({
  subjectId: z.uuid().optional(),
  curriculumVersionId: z.uuid().optional(),
  sequenceId: z.uuid().optional(),
});
export type SessionTemplateListQuery = z.infer<typeof sessionTemplateListQuerySchema>;

export const createManualPlanVersionRequestSchema = z.strictObject({
  content: pedagogicalPlanContentSchema,
});
export type CreateManualPlanVersionRequest = z.infer<typeof createManualPlanVersionRequestSchema>;

export const updatePlanVersionDraftRequestSchema = z.strictObject({
  expectedRevisionId: z.uuid("expectedRevisionId est obligatoire."),
  content: pedagogicalPlanContentSchema,
});
export type UpdatePlanVersionDraftRequest = z.infer<typeof updatePlanVersionDraftRequestSchema>;

export const clonePlanVersionRequestSchema = z.strictObject({
  expectedSourceRevisionId: z.uuid("expectedSourceRevisionId est obligatoire."),
});
export type ClonePlanVersionRequest = z.infer<typeof clonePlanVersionRequestSchema>;

export const submitPlanVersionReviewRequestSchema = z.strictObject({
  expectedRevisionId: z.uuid("expectedRevisionId est obligatoire."),
});
export type SubmitPlanVersionReviewRequest = z.infer<typeof submitPlanVersionReviewRequestSchema>;

export const revalidatePlanVersionRequestSchema = z.strictObject({
  expectedRevisionId: z.uuid("expectedRevisionId est obligatoire."),
});
export type RevalidatePlanVersionRequest = z.infer<typeof revalidatePlanVersionRequestSchema>;

export const approvePlanVersionRequestSchema = z.strictObject({
  expectedRevisionId: z.uuid("expectedRevisionId est obligatoire."),
  acknowledgedWarningCodes: z.array(z.string().trim().min(1)).default([]),
  approvalNote: z
    .string()
    .trim()
    .max(2000, "La note d'approbation ne peut pas dépasser 2 000 caractères.")
    .optional(),
});
export type ApprovePlanVersionRequest = z.infer<typeof approvePlanVersionRequestSchema>;

export const rejectPlanVersionRequestSchema = z.strictObject({
  expectedRevisionId: z.uuid("expectedRevisionId est obligatoire."),
  rejectionReason: z
    .string()
    .trim()
    .min(1, "Un motif de rejet est obligatoire.")
    .max(2000, "Le motif de rejet ne peut pas dépasser 2 000 caractères."),
});
export type RejectPlanVersionRequest = z.infer<typeof rejectPlanVersionRequestSchema>;

export const archivePlanVersionRequestSchema = z.strictObject({
  expectedRevisionId: z.uuid("expectedRevisionId est obligatoire."),
  archiveNote: z
    .string()
    .trim()
    .max(2000, "La note d'archivage ne peut pas dépasser 2 000 caractères.")
    .optional(),
});
export type ArchivePlanVersionRequest = z.infer<typeof archivePlanVersionRequestSchema>;

export const generatePlanRequestSchema = z.strictObject({
  planInputs: planGenerationInputsSchema.default({ includeEnrichment: true }),
  parentVersionId: z.uuid("L'identifiant de version parente est invalide.").optional(),
  mockScenario: planMockScenarioSchema.optional(),
});
export type GeneratePlanRequest = z.infer<typeof generatePlanRequestSchema>;

export const sessionTemplateVersionSummarySchema = z.strictObject({
  id: z.uuid(),
  sessionTemplateId: z.uuid(),
  versionNumber: z.number().int().positive(),
  status: sessionTemplateVersionStatusSchema,
  creationMode: planCreationModeSchema,
  parentVersionId: z.uuid().nullable(),
  supersededById: z.uuid().nullable(),
  isCurrentApproved: z.boolean(),
  revisionId: z.uuid(),
  validatedRevisionId: z.uuid().nullable(),
  hasFormateurEdits: z.boolean(),
  canApprove: z.boolean(),
  blockingCount: z.number().int().nonnegative(),
  warningCount: z.number().int().nonnegative(),
  requiresEvaluationGuideReview: z.boolean(),
  aiRunId: z.uuid().nullable(),
  aiRunRetryEpoch: z.number().int().positive().nullable(),
  createdBy: z.uuid(),
  approvedBy: z.uuid().nullable(),
  approvedAt: z.iso.datetime().nullable(),
  rejectedBy: z.uuid().nullable(),
  rejectedAt: z.iso.datetime().nullable(),
  archivedBy: z.uuid().nullable(),
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SessionTemplateVersionSummary = z.infer<typeof sessionTemplateVersionSummarySchema>;

export const sessionTemplateVersionDetailSchema = sessionTemplateVersionSummarySchema.extend({
  content: pedagogicalPlanContentSchema,
  validationReport: pedagogicalPlanValidationReportSchema,
  aiRunProvenance: aiRunProvenanceSummarySchema.nullable(),
  acknowledgedWarnings: acknowledgedWarningsEnvelopeSchema.nullable(),
  approvalNote: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  archiveNote: z.string().nullable(),
});
export type SessionTemplateVersionDetail = z.infer<typeof sessionTemplateVersionDetailSchema>;

export const activePlanRunSummarySchema = z.strictObject({
  runId: z.uuid(),
  status: aiRunStatusSchema,
  retryEpoch: z.number().int().positive(),
  attemptNumber: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
});
export type ActivePlanRunSummary = z.infer<typeof activePlanRunSummarySchema>;

export const sessionTemplateSummarySchema = z.strictObject({
  id: z.uuid(),
  subjectId: z.uuid(),
  curriculumVersionId: z.uuid(),
  curriculumVersionNumber: z.number().int().positive(),
  curriculumVersionStatus: curriculumVersionStatusSchema,
  sequenceId: z.uuid(),
  sequenceCode: z.string().min(1),
  sequenceTitle: z.string().min(1),
  sourceSeanceId: z.uuid().nullable(),
  code: z.string().min(1),
  title: z.string().min(1),
  description: z.string().nullable(),
  plannedMinutes: z.number().int().min(1).max(600),
  deliveryType: sessionDeliveryTypeSchema,
  currentApprovedVersionId: z.uuid().nullable(),
  currentApprovedVersionNumber: z.number().int().positive().nullable(),
  openDraftsCount: z.number().int().nonnegative(),
  versionsCount: z.number().int().nonnegative(),
  activeRun: activePlanRunSummarySchema.nullable(),
  createdBy: z.uuid(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type SessionTemplateSummary = z.infer<typeof sessionTemplateSummarySchema>;

export const sessionTemplateDetailResponseSchema = z.strictObject({
  template: sessionTemplateSummarySchema,
  currentApprovedVersion: sessionTemplateVersionSummarySchema.nullable(),
  versions: z.array(sessionTemplateVersionSummarySchema),
  planningBaseline: templatePlanningBaselineSchema,
});
export type SessionTemplateDetailResponse = z.infer<typeof sessionTemplateDetailResponseSchema>;

export const sessionTemplateListResponseSchema = z.strictObject({
  templates: z.array(sessionTemplateSummarySchema),
});
export type SessionTemplateListResponse = z.infer<typeof sessionTemplateListResponseSchema>;

export const sessionTemplateResponseSchema = z.strictObject({
  template: sessionTemplateSummarySchema,
});
export type SessionTemplateResponse = z.infer<typeof sessionTemplateResponseSchema>;

export const sessionTemplateVersionListResponseSchema = z.strictObject({
  versions: z.array(sessionTemplateVersionSummarySchema),
});
export type SessionTemplateVersionListResponse = z.infer<
  typeof sessionTemplateVersionListResponseSchema
>;

export const sessionTemplateVersionResponseSchema = z.strictObject({
  version: sessionTemplateVersionDetailSchema,
});
export type SessionTemplateVersionResponse = z.infer<typeof sessionTemplateVersionResponseSchema>;

export const planAuditEventSchema = z.strictObject({
  id: z.uuid(),
  actorId: z.uuid().nullable(),
  action: z.enum([
    "plan_version_created",
    "plan_draft_edited",
    "plan_submitted_for_review",
    "plan_revalidated",
    "plan_approved",
    "plan_approval_rejected",
    "plan_rejected",
    "plan_archived",
  ]),
  targetType: z.literal("session_template_version"),
  targetId: z.uuid(),
  occurredAt: z.iso.datetime(),
  metadata: z.record(z.string(), z.unknown()),
});
export type PlanAuditEvent = z.infer<typeof planAuditEventSchema>;

export const sessionTemplateVersionHistoryResponseSchema = z.strictObject({
  versionId: z.uuid(),
  events: z.array(planAuditEventSchema),
});
export type SessionTemplateVersionHistoryResponse = z.infer<
  typeof sessionTemplateVersionHistoryResponseSchema
>;
