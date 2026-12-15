import { z } from "zod";
import {
  CURRENT_PLAN_VALIDATION_RULE_VERSION,
  PEDAGOGICAL_PLAN_SCHEMA_VERSION,
  PLAN_ACTIVITY_PHASES,
  PLAN_ASSESSMENT_METHODS,
  PLAN_OBJECTIVE_CLASSIFICATIONS,
  PLAN_RESOURCE_CATEGORIES,
  PLAN_RESOURCE_REQUIREMENT_LEVELS,
  SESSION_DELIVERY_TYPES,
  ndjsonPlanSourceCitationSchema,
  pedagogicalPlanContentSchema,
  type CanonicalLearningObjective,
  type NdjsonPlanSourceCitation,
  type PedagogicalPlanContent,
  type PlanObjectiveClassification,
  type VerifiedObjectiveSourceRef,
} from "@ipa/contracts";
import type {
  ResolvedBaselineCitation,
  ResolvedChunkCitation,
  Stage3PlanCitationVerificationResult,
} from "./citation-verifier.js";

/**
 * Python AI Engine wire contract — PedagogicalPlanOutput v1.0 (ADR-04 §7.2).
 *
 * Strictly snake_case with `extra: forbid` (`z.strictObject`), exact bounds matching
 * Pydantic v2, and server-owned fields (`planned_minutes`, `requires_evaluation_guide_review`,
 * lifecycle/status/revision fields) explicitly omitted/forbidden.
 */
const nullableTrimmedWireString = (minLen: number, maxLen: number) =>
  z
    .string()
    .trim()
    .min(minLen)
    .max(maxLen)
    .nullable()
    .optional()
    .transform((value) => value ?? null);

export const wireProposedLearningObjectiveSchema = z.strictObject({
  objective_id: z.string().trim().min(1).max(40),
  statement: z.string().trim().min(5).max(500),
  proposed_classification: z.enum(PLAN_OBJECTIVE_CLASSIFICATIONS),
  competency_codes: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  supporting_citation_ids: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});
export type WireProposedLearningObjective = z.infer<typeof wireProposedLearningObjectiveSchema>;

export const wirePedagogicalMethodSchema = z.strictObject({
  method_id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(2).max(120),
  rationale: z.string().trim().min(5).max(500),
});
export type WirePedagogicalMethod = z.infer<typeof wirePedagogicalMethodSchema>;

export const wirePlannedActivitySchema = z.strictObject({
  order: z.number().int().min(1),
  title: z.string().trim().min(3).max(200),
  phase: z.enum(PLAN_ACTIVITY_PHASES),
  duration_minutes: z.number().int().min(1).max(600),
  description: z.string().trim().min(10).max(1000),
  method_id: z.string().trim().min(1).max(40),
  instructor_role: z.string().trim().min(3).max(400),
  learner_activity: z.string().trim().min(3).max(400),
  competency_codes: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  resource_ids: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
});
export type WirePlannedActivity = z.infer<typeof wirePlannedActivitySchema>;

export const wirePlanResourceSchema = z.strictObject({
  resource_id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(2).max(150),
  category: z.enum(PLAN_RESOURCE_CATEGORIES),
  requirement_level: z.enum(PLAN_RESOURCE_REQUIREMENT_LEVELS),
  quantity_or_spec: nullableTrimmedWireString(1, 200),
  constraint_note: nullableTrimmedWireString(1, 300),
});
export type WirePlanResource = z.infer<typeof wirePlanResourceSchema>;

export const wirePlanAssessmentApproachSchema = z.strictObject({
  summary: z.string().trim().min(10).max(1000),
  methods: z.array(z.enum(PLAN_ASSESSMENT_METHODS)).min(1).max(6),
  evaluation_criteria_codes: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  observable_evidence: z.array(z.string().trim().min(5).max(300)).min(1).max(10),
});
export type WirePlanAssessmentApproach = z.infer<typeof wirePlanAssessmentApproachSchema>;

export const wirePedagogicalPlanOutputSchema = z.strictObject({
  schema_version: z.literal(PEDAGOGICAL_PLAN_SCHEMA_VERSION),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(10).max(1500),
  learner_level: z.string().trim().min(2).max(200),
  delivery_type: z.enum(SESSION_DELIVERY_TYPES),
  prerequisites: z.array(z.string().trim().min(2).max(300)).max(15).default([]),
  learning_objectives: z.array(wireProposedLearningObjectiveSchema).min(1).max(12),
  competency_codes: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  pedagogical_methods: z.array(wirePedagogicalMethodSchema).min(1).max(8),
  activities: z.array(wirePlannedActivitySchema).min(1).max(20),
  resources: z.array(wirePlanResourceSchema).max(25).default([]),
  safety_instructions: z.array(z.string().trim().min(3).max(400)).max(15).default([]),
  assessment_approach: wirePlanAssessmentApproachSchema,
  source_references: z.array(ndjsonPlanSourceCitationSchema).max(40).default([]),
  uncertainties_or_gaps: z.array(z.string().trim().min(5).max(400)).max(10).default([]),
});
export type WirePedagogicalPlanOutput = z.infer<typeof wirePedagogicalPlanOutputSchema>;

export type Tier1IntegrityCode =
  | "DANGLING_SUPPORTING_CITATION_ID"
  | "DUPLICATE_LOCAL_ENTITY_ID"
  | "BROKEN_LOCAL_REFERENCE"
  | "INVALID_ACTIVITY_ORDERING"
  | "CANONICAL_ASSEMBLY_FAILED";

export interface Tier1IntegrityIssue {
  code: Tier1IntegrityCode;
  fieldPath: string;
  entityId?: string;
  message: string;
}

export interface AuthoritativeBaselineObjectiveEntry {
  baselineRef: string;
  baselineKind: "objective";
  origin: "official";
  officialText: string;
}

export interface DowngradedObjectiveRecord {
  objectiveId: string;
  proposedClassification: PlanObjectiveClassification;
  assignedClassification: PlanObjectiveClassification;
  reason: string;
}

export interface AssembleCanonicalPlanInput {
  wireOutput: unknown;
  authoritativePlannedMinutes: number;
  stage3Result: Stage3PlanCitationVerificationResult;
  baselineObjectives: ReadonlyMap<string, AuthoritativeBaselineObjectiveEntry>;
}

export type AssembleCanonicalPlanResult =
  | {
      ok: true;
      wireOutput: WirePedagogicalPlanOutput;
      content: PedagogicalPlanContent;
      downgradedObjectives: DowngradedObjectiveRecord[];
      citationLinkedObjectives: Map<string, string[]>;
    }
  | {
      ok: false;
      tier1Issues: Tier1IntegrityIssue[];
    };

const CLASSIFICATION_RANK: Record<PlanObjectiveClassification, number> = {
  instructor_defined: 0,
  officially_derived: 1,
  official_requirement: 2,
};

/** Trimming and single-space normalization ONLY (ADR-06 Decision 4 §4.1(A)). */
export function normalizeObjectiveStatement(statement: string): string {
  return statement.trim().replace(/\s+/g, " ");
}

/**
 * Checks AI wire pre-assembly Tier 1 integrity rules (ADR-06 Decision 3 §3.1):
 * - Duplicate citation_id, objective_id, method_id, resource_id
 * - Dangling or duplicate supporting_citation_ids on learning_objectives
 * - Broken activities[].method_id or activities[].resource_ids[] (and duplicate resource_id within activity)
 * - Non-contiguous or duplicate activities[].order (must be exact 1..N)
 */
export function checkWireOutputTier1Integrity(
  output: WirePedagogicalPlanOutput,
): Tier1IntegrityIssue[] {
  const issues: Tier1IntegrityIssue[] = [];

  // 1. Unique citation_id
  const citationIds = new Set<string>();
  output.source_references.forEach((cit: NdjsonPlanSourceCitation, index: number) => {
    if (citationIds.has(cit.citation_id)) {
      issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `source_references[${index}].citation_id`,
        entityId: cit.citation_id,
        message: `L'identifiant de citation « ${cit.citation_id} » est dupliqué dans la sortie du modèle.`,
      });
    } else {
      citationIds.add(cit.citation_id);
    }
  });

  // 2. Unique objective_id + supporting_citation_ids existence & uniqueness per objective
  const objectiveIds = new Set<string>();
  output.learning_objectives.forEach((obj, index) => {
    if (objectiveIds.has(obj.objective_id)) {
      issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `learning_objectives[${index}].objective_id`,
        entityId: obj.objective_id,
        message: `L'identifiant d'objectif « ${obj.objective_id} » est dupliqué.`,
      });
    } else {
      objectiveIds.add(obj.objective_id);
    }

    const seenInObjective = new Set<string>();
    obj.supporting_citation_ids.forEach((citId, citIdx) => {
      if (seenInObjective.has(citId)) {
        issues.push({
          code: "DANGLING_SUPPORTING_CITATION_ID",
          fieldPath: `learning_objectives[${index}].supporting_citation_ids[${citIdx}]`,
          entityId: citId,
          message: `L'identifiant de citation « ${citId} » est référencé en double sur l'objectif « ${obj.objective_id} ».`,
        });
      } else {
        seenInObjective.add(citId);
      }

      if (!citationIds.has(citId)) {
        issues.push({
          code: "DANGLING_SUPPORTING_CITATION_ID",
          fieldPath: `learning_objectives[${index}].supporting_citation_ids[${citIdx}]`,
          entityId: citId,
          message: `La citation « ${citId} » référencée par l'objectif « ${obj.objective_id} » est absente de source_references.`,
        });
      }
    });
  });

  // 3. Unique method_id
  const methodIds = new Set<string>();
  output.pedagogical_methods.forEach((method, index) => {
    if (methodIds.has(method.method_id)) {
      issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `pedagogical_methods[${index}].method_id`,
        entityId: method.method_id,
        message: `L'identifiant de méthode « ${method.method_id} » est dupliqué.`,
      });
    } else {
      methodIds.add(method.method_id);
    }
  });

  // 4. Unique resource_id
  const resourceIds = new Set<string>();
  output.resources.forEach((resource, index) => {
    if (resourceIds.has(resource.resource_id)) {
      issues.push({
        code: "DUPLICATE_LOCAL_ENTITY_ID",
        fieldPath: `resources[${index}].resource_id`,
        entityId: resource.resource_id,
        message: `L'identifiant de ressource « ${resource.resource_id} » est dupliqué.`,
      });
    } else {
      resourceIds.add(resource.resource_id);
    }
  });

  // 5. Activity ordering 1..N + method_id & resource_ids local references
  const seenOrders = new Set<number>();
  output.activities.forEach((activity, index) => {
    const expectedOrder = index + 1;
    if (seenOrders.has(activity.order) || activity.order !== expectedOrder) {
      issues.push({
        code: "INVALID_ACTIVITY_ORDERING",
        fieldPath: `activities[${index}].order`,
        entityId: String(activity.order),
        message: `L'ordre des activités doit former une séquence contiguë stricte 1..${output.activities.length} (reçu ${activity.order} à la position ${expectedOrder}).`,
      });
    }
    seenOrders.add(activity.order);

    if (!methodIds.has(activity.method_id)) {
      issues.push({
        code: "BROKEN_LOCAL_REFERENCE",
        fieldPath: `activities[${index}].method_id`,
        entityId: activity.method_id,
        message: `La méthode « ${activity.method_id} » référencée par l'activité ${activity.order} n'existe pas dans pedagogical_methods.`,
      });
    }

    const seenResInActivity = new Set<string>();
    activity.resource_ids.forEach((resId, resIdx) => {
      if (seenResInActivity.has(resId)) {
        issues.push({
          code: "BROKEN_LOCAL_REFERENCE",
          fieldPath: `activities[${index}].resource_ids[${resIdx}]`,
          entityId: resId,
          message: `La ressource « ${resId} » est référencée en double dans l'activité ${activity.order}.`,
        });
      } else {
        seenResInActivity.add(resId);
      }

      if (!resourceIds.has(resId)) {
        issues.push({
          code: "BROKEN_LOCAL_REFERENCE",
          fieldPath: `activities[${index}].resource_ids[${resIdx}]`,
          entityId: resId,
          message: `La ressource « ${resId} » référencée par l'activité ${activity.order} n'existe pas dans resources.`,
        });
      }
    });
  });

  return issues;
}

const OFFICIAL_PDM_BASELINE_KINDS = new Set<ResolvedBaselineCitation["baselineKind"]>([
  "module",
  "sequence",
  "seance",
  "objective",
  "competency",
]);

function toVerifiedObjectiveSourceRef(
  resolved: ResolvedChunkCitation | ResolvedBaselineCitation,
): VerifiedObjectiveSourceRef {
  if (resolved.refKind === "retrieved_chunk") {
    return {
      refKind: "retrieved_chunk",
      chunkId: resolved.chunkId,
      baselineRef: null,
      origin: resolved.origin,
      documentCategory: resolved.documentCategory,
      documentVersionId: resolved.documentVersionId,
      amendmentId: resolved.amendmentId,
      location: resolved.location,
    };
  }
  return {
    refKind: "structured_baseline",
    chunkId: null,
    baselineRef: resolved.baselineRef,
    origin: resolved.origin,
    documentCategory: null,
    documentVersionId: null,
    amendmentId: null,
    location: null,
  };
}

/**
 * Authoritative deterministic objective classification during AI assembly (ADR-06 Decision 4).
 *
 * - Never auto-promotes above `proposedClassification`.
 * - Any attached `instructor_enrichment` citation forces `instructor_defined` (mixed-origin precedence).
 * - `official_requirement` requires verbatim trim+single-space equality against a verified
 *   `baseline:objective:*` (`origin = 'official'`) entry's `officialText`.
 * - `officially_derived` requires at least one verified official PDM chunk (`document_category = 'pdm'`)
 *   OR official PDM structured baseline ref (`module | sequence | seance | objective | competency`).
 * - `guide_pedagogique`, `guide_evaluation`, `baseline:criterion:*`, and uncited `competency_codes`
 *   never qualify an objective for `official_requirement` or `officially_derived`.
 */
export function classifyAiProposedObjective(input: {
  objectiveId: string;
  statement: string;
  proposedClassification: PlanObjectiveClassification;
  resolvedCitations: readonly (ResolvedChunkCitation | ResolvedBaselineCitation)[];
  baselineObjectives: ReadonlyMap<string, AuthoritativeBaselineObjectiveEntry>;
}): {
  classification: PlanObjectiveClassification;
  verifiedSourceRefs: VerifiedObjectiveSourceRef[];
  downgraded: DowngradedObjectiveRecord | null;
} {
  const verifiedSourceRefs = input.resolvedCitations.map(toVerifiedObjectiveSourceRef);

  const hasEnrichmentCitation = input.resolvedCitations.some(
    (c) => c.claimType === "instructor_enrichment" || c.origin === "instructor_defined",
  );

  let assigned: PlanObjectiveClassification;
  let downgradeReason = "";

  if (input.proposedClassification === "instructor_defined") {
    assigned = "instructor_defined";
  } else if (hasEnrichmentCitation) {
    assigned = "instructor_defined";
    downgradeReason =
      "Un objectif associé à un enrichissement Formateur est toujours classé instructor_defined.";
  } else {
    const normalizedStatement = normalizeObjectiveStatement(input.statement);

    const hasExactOfficialBaselineObjective = input.resolvedCitations.some((c) => {
      if (
        c.refKind !== "structured_baseline" ||
        c.baselineKind !== "objective" ||
        c.origin !== "official"
      ) {
        return false;
      }
      const baselineObj = input.baselineObjectives.get(c.baselineRef);
      if (!baselineObj || baselineObj.origin !== "official" || !baselineObj.officialText.trim()) {
        return false;
      }
      return normalizeObjectiveStatement(baselineObj.officialText) === normalizedStatement;
    });

    const hasOfficialPdmEvidence = input.resolvedCitations.some((c) => {
      if (c.refKind === "retrieved_chunk") {
        return c.origin === "official" && c.documentCategory === "pdm";
      }
      return c.origin === "official" && OFFICIAL_PDM_BASELINE_KINDS.has(c.baselineKind);
    });

    if (
      input.proposedClassification === "official_requirement" &&
      hasExactOfficialBaselineObjective
    ) {
      assigned = "official_requirement";
    } else if (hasOfficialPdmEvidence) {
      assigned = "officially_derived";
      if (input.proposedClassification === "official_requirement") {
        downgradeReason =
          "L'énoncé ne correspond pas mot pour mot à un objectif officiel approuvé (baseline:objective:*) ; reclassé en officially_derived.";
      }
    } else {
      assigned = "instructor_defined";
      downgradeReason =
        "Aucune preuve officielle Programme d'études (pdm) vérifiée ne soutient cet objectif ; reclassé en instructor_defined.";
    }
  }

  const isDowngraded =
    CLASSIFICATION_RANK[assigned] < CLASSIFICATION_RANK[input.proposedClassification];

  return {
    classification: assigned,
    verifiedSourceRefs,
    downgraded: isDowngraded
      ? {
          objectiveId: input.objectiveId,
          proposedClassification: input.proposedClassification,
          assignedClassification: assigned,
          reason: downgradeReason,
        }
      : null,
  };
}

/**
 * Maps a Stage 2 Pydantic-validated `PedagogicalPlanOutput v1.0` + Stage 3 verified citations
 * into canonical `PedagogicalPlanContent v1.0` (camelCase), injecting server-owned fields
 * (`plannedMinutes`, initial `requiresEvaluationGuideReview = false` to be derived by Stage 4)
 * and running all pre-assembly Tier 1 structural checks.
 */
export function assembleCanonicalPlanFromAiOutput(
  input: AssembleCanonicalPlanInput,
): AssembleCanonicalPlanResult {
  const parsedWire = wirePedagogicalPlanOutputSchema.safeParse(input.wireOutput);
  if (!parsedWire.success) {
    return {
      ok: false,
      tier1Issues: parsedWire.error.issues.map((issue) => ({
        code: "CANONICAL_ASSEMBLY_FAILED",
        fieldPath: issue.path.length > 0 ? issue.path.join(".") : "root",
        message: issue.message,
      })),
    };
  }

  const wire = parsedWire.data;

  // Stage 3 must have passed cleanly before assembly; fail closed if any citation was rejected.
  if (input.stage3Result.rejected.length > 0) {
    return {
      ok: false,
      tier1Issues: [
        {
          code: "CANONICAL_ASSEMBLY_FAILED",
          fieldPath: "source_references",
          message:
            "L'assemblage canonique est interdit tant que des citations ont été rejetées à l'étape 3.",
        },
      ],
    };
  }

  const preAssemblyIssues = checkWireOutputTier1Integrity(wire);
  if (preAssemblyIssues.length > 0) {
    return { ok: false, tier1Issues: preAssemblyIssues };
  }

  const resolvedByCitationId = new Map<string, ResolvedChunkCitation | ResolvedBaselineCitation>();
  for (const chunkCit of input.stage3Result.verifiedChunkCitations) {
    resolvedByCitationId.set(chunkCit.citationId, chunkCit);
  }
  for (const baseCit of input.stage3Result.verifiedBaselineCitations) {
    resolvedByCitationId.set(baseCit.citationId, baseCit);
  }

  // Every supporting_citation_id must resolve to a verified Stage 3 citation
  const missingVerifiedIssues: Tier1IntegrityIssue[] = [];
  const citationLinkedObjectives = new Map<string, string[]>();
  const downgradedObjectives: DowngradedObjectiveRecord[] = [];
  const canonicalObjectives: CanonicalLearningObjective[] = [];

  for (let i = 0; i < wire.learning_objectives.length; i++) {
    const obj = wire.learning_objectives[i]!;
    const resolvedForObjective: (ResolvedChunkCitation | ResolvedBaselineCitation)[] = [];

    for (let j = 0; j < obj.supporting_citation_ids.length; j++) {
      const citId = obj.supporting_citation_ids[j]!;
      const resolved = resolvedByCitationId.get(citId);
      if (!resolved) {
        missingVerifiedIssues.push({
          code: "DANGLING_SUPPORTING_CITATION_ID",
          fieldPath: `learning_objectives[${i}].supporting_citation_ids[${j}]`,
          entityId: citId,
          message: `La citation « ${citId} » n'est pas présente dans les citations vérifiées de l'étape 3.`,
        });
        continue;
      }
      resolvedForObjective.push(resolved);
      const existingLinked = citationLinkedObjectives.get(citId) ?? [];
      existingLinked.push(obj.objective_id);
      citationLinkedObjectives.set(citId, existingLinked);
    }

    const classified = classifyAiProposedObjective({
      objectiveId: obj.objective_id,
      statement: obj.statement,
      proposedClassification: obj.proposed_classification,
      resolvedCitations: resolvedForObjective,
      baselineObjectives: input.baselineObjectives,
    });

    if (classified.downgraded) {
      downgradedObjectives.push(classified.downgraded);
    }

    canonicalObjectives.push({
      objectiveId: obj.objective_id,
      statement: obj.statement,
      classification: classified.classification,
      competencyCodes: [...obj.competency_codes],
      verifiedSourceRefs: classified.verifiedSourceRefs,
    });
  }

  if (missingVerifiedIssues.length > 0) {
    return { ok: false, tier1Issues: missingVerifiedIssues };
  }

  const candidateCanonical: unknown = {
    schemaVersion: PEDAGOGICAL_PLAN_SCHEMA_VERSION,
    title: wire.title,
    description: wire.description,
    learnerLevel: wire.learner_level,
    plannedMinutes: input.authoritativePlannedMinutes,
    deliveryType: wire.delivery_type,
    prerequisites: [...wire.prerequisites],
    learningObjectives: canonicalObjectives,
    competencyCodes: [...wire.competency_codes],
    pedagogicalMethods: wire.pedagogical_methods.map((m) => ({
      methodId: m.method_id,
      name: m.name,
      rationale: m.rationale,
    })),
    activities: wire.activities.map((a) => ({
      order: a.order,
      title: a.title,
      phase: a.phase,
      durationMinutes: a.duration_minutes,
      description: a.description,
      methodId: a.method_id,
      instructorRole: a.instructor_role,
      learnerActivity: a.learner_activity,
      competencyCodes: [...a.competency_codes],
      resourceIds: [...a.resource_ids],
    })),
    resources: wire.resources.map((r) => ({
      resourceId: r.resource_id,
      name: r.name,
      category: r.category,
      requirementLevel: r.requirement_level,
      quantityOrSpec: r.quantity_or_spec,
      constraintNote: r.constraint_note,
    })),
    safetyInstructions: [...wire.safety_instructions],
    assessmentApproach: {
      summary: wire.assessment_approach.summary,
      methods: [...wire.assessment_approach.methods],
      evaluationCriteriaCodes: [...wire.assessment_approach.evaluation_criteria_codes],
      observableEvidence: [...wire.assessment_approach.observable_evidence],
      requiresEvaluationGuideReview: false,
    },
  };

  const parsedCanonical = pedagogicalPlanContentSchema.safeParse(candidateCanonical);
  if (!parsedCanonical.success) {
    return {
      ok: false,
      tier1Issues: parsedCanonical.error.issues.map((issue) => ({
        code: "CANONICAL_ASSEMBLY_FAILED",
        fieldPath: issue.path.length > 0 ? issue.path.join(".") : "root",
        message: issue.message,
      })),
    };
  }

  return {
    ok: true,
    wireOutput: wire,
    content: parsedCanonical.data,
    downgradedObjectives,
    citationLinkedObjectives,
  };
}

export { CURRENT_PLAN_VALIDATION_RULE_VERSION };
