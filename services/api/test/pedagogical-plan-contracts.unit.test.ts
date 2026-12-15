import { describe, expect, it } from "vitest";
import {
  AI_RUN_WORKFLOWS,
  CITATION_REJECTION_REASONS,
  LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES,
  RE_REVIEW_RESOLUTION_TRIGGERS,
  RE_REVIEW_TARGET_TYPES,
  createSessionTemplateRequestSchema,
  ndjsonStreamFrameSchema,
  pedagogicalPlanContentSchema,
  planGenerationInputsSchema,
  planSourceCitationSchema,
  sessionTemplateCodeSchema,
  updateSessionTemplateRequestSchema,
} from "@ipa/contracts";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";

function makeValidPlanContent() {
  return {
    schemaVersion: "1.0" as const,
    title: "Diagnostic matériel d'un poste informatique",
    description: "Séance dédiée au diagnostic méthodique des pannes matérielles courantes.",
    learnerLevel: "Technicien débutant (1ère année)",
    plannedMinutes: 120,
    deliveryType: "mixed" as const,
    learningObjectives: [
      {
        objectiveId: "OBJ-1",
        statement: "Identifier les composants défectueux d'une unité centrale selon la procédure.",
        classification: "official_requirement" as const,
        competencyCodes: ["C1"],
      },
    ],
    competencyCodes: ["C1"],
    pedagogicalMethods: [
      {
        methodId: "M1",
        name: "Démonstration guidée",
        rationale: "Permet d'illustrer les gestes de sécurité ESD avant la pratique.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Mise en situation et diagnostic guidé",
        phase: "demonstration" as const,
        durationMinutes: 120,
        description: "Observation des symptômes au démarrage et contrôle des alimentations.",
        methodId: "M1",
        instructorRole: "Démontre la séquence de diagnostic et commente les mesures.",
        learnerActivity: "Observe, note les étapes et identifie la cause probable.",
      },
    ],
    assessmentApproach: {
      summary: "Observation pratique et questionnement diagnostique sur poste témoin.",
      methods: ["practical_observation" as const],
      observableEvidence: ["L'apprenant isole correctement le composant défaillant."],
    },
  };
}

describe("Ticket 08 — @ipa/contracts pedagogical plan schemas (Slice 0)", () => {
  it("exposes additive Ticket 08 enum members without breaking existing values", () => {
    expect(AI_RUN_WORKFLOWS).toContain("pedagogical_plan_generation");
    expect(CITATION_REJECTION_REASONS).toContain("BASELINE_REF_NOT_FOUND");
    expect(CITATION_REJECTION_REASONS).toContain("DOCUMENT_CATEGORY_ROLE_MISMATCH");
    expect(RE_REVIEW_TARGET_TYPES).toContain("session_template");
    expect(RE_REVIEW_RESOLUTION_TRIGGERS).toContain("template_re_review_acknowledged");
    expect(LAYER_B_ACKNOWLEDGEABLE_WARNING_CODES).toHaveLength(10);
  });

  it("enforces ADR-10 restricted-ASCII sessionTemplateCodeSchema grammar", () => {
    expect(sessionTemplateCodeSchema.parse("  S01_INTRO-1  ")).toBe("S01_INTRO-1");
    expect(sessionTemplateCodeSchema.safeParse("\tS01").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("S01\n").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("\u00a0S01").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("S 01").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("Séance-1").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("-S01").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("_S01").success).toBe(false);
    expect(sessionTemplateCodeSchema.safeParse("A".repeat(41)).success).toBe(false);
  });

  it("validates PedagogicalPlanContent v1.0 defaults and rejects unexpected fields or null arrays", () => {
    const parsed = pedagogicalPlanContentSchema.parse(makeValidPlanContent());
    expect(parsed.prerequisites).toEqual([]);
    expect(parsed.resources).toEqual([]);
    expect(parsed.safetyInstructions).toEqual([]);
    expect(parsed.assessmentApproach.evaluationCriteriaCodes).toEqual([]);
    expect(parsed.assessmentApproach.requiresEvaluationGuideReview).toBe(false);

    const withExtra = { ...makeValidPlanContent(), status: "approved" };
    expect(pedagogicalPlanContentSchema.safeParse(withExtra).success).toBe(false);

    const withNullArray = { ...makeValidPlanContent(), prerequisites: null };
    expect(pedagogicalPlanContentSchema.safeParse(withNullArray).success).toBe(false);
  });

  it("enforces PlanSourceCitation XOR between retrieved_chunk and structured_baseline", () => {
    const chunkOk = planSourceCitationSchema.parse({
      citationId: "cit-1",
      refKind: "retrieved_chunk",
      chunkId: VALID_UUID_1,
      claimType: "official_requirement",
      targetSection: "objectives",
      claim: "Exigence issue du Programme d'études.",
    });
    expect(chunkOk.chunkId).toBe(VALID_UUID_1);
    expect(chunkOk.baselineRef).toBeNull();

    const baselineOk = planSourceCitationSchema.parse({
      citationId: "cit-2",
      refKind: "structured_baseline",
      baselineRef: "baseline:objective:0",
      claimType: "official_requirement",
      targetSection: "objectives",
      claim: "Objectif officiel approuvé.",
    });
    expect(baselineOk.chunkId).toBeNull();
    expect(baselineOk.baselineRef).toBe("baseline:objective:0");

    // Both present -> rejected
    expect(
      planSourceCitationSchema.safeParse({
        citationId: "cit-3",
        refKind: "retrieved_chunk",
        chunkId: VALID_UUID_1,
        baselineRef: "baseline:objective:0",
        claimType: "official_requirement",
        targetSection: "objectives",
        claim: "Double référence invalide.",
      }).success,
    ).toBe(false);

    // Neither present -> rejected
    expect(
      planSourceCitationSchema.safeParse({
        citationId: "cit-4",
        refKind: "structured_baseline",
        claimType: "official_requirement",
        targetSection: "objectives",
        claim: "Référence manquante.",
      }).success,
    ).toBe(false);
  });

  it("rejects raw empty strings in PlanGenerationInputs and defaults includeEnrichment to true", () => {
    expect(planGenerationInputsSchema.parse({}).includeEnrichment).toBe(true);
    expect(planGenerationInputsSchema.safeParse({ targetLearnerLevel: "" }).success).toBe(false);
    expect(planGenerationInputsSchema.safeParse({ localConstraints: "   " }).success).toBe(false);
    expect(
      planGenerationInputsSchema.safeParse({ includeEnrichment: "true" }).success,
    ).toBe(false);
  });

  it("rejects pinning fields on updateSessionTemplateRequestSchema and validates create", () => {
    const created = createSessionTemplateRequestSchema.parse({
      sequenceId: VALID_UUID_1,
      code: "S01",
      title: "Introduction au diagnostic",
      plannedMinutes: 90,
      deliveryType: "theoretical",
    });
    expect(created.description).toBeNull();

    expect(
      updateSessionTemplateRequestSchema.safeParse({ curriculumVersionId: VALID_UUID_2 }).success,
    ).toBe(false);
    expect(updateSessionTemplateRequestSchema.safeParse({}).success).toBe(false);
  });

  it("parses both NDJSON v1.0 (Ticket 06) and NDJSON v1.1 (Ticket 08) stream frames", () => {
    const v10 = ndjsonStreamFrameSchema.parse({
      frame_schema_version: "1.0",
      frame_type: "result",
      run_id: VALID_UUID_1,
      retry_epoch: 1,
      attempt_number: 1,
      seq: 3,
      dedupe_key: "result:1",
      emitted_at: "2026-12-04T12:00:00.000Z",
      payload: {
        status: "success",
        data: {},
        sources: [],
        warnings: [],
        metadata: {
          workflow: "source_grounding_check",
          provider: "mock",
          model: "mock-v1",
          is_mock: true,
          prompt_version: "v1",
          schema_version: "1.0",
        },
      },
    });
    expect(v10.frame_schema_version).toBe("1.0");

    const v11 = ndjsonStreamFrameSchema.parse({
      frame_schema_version: "1.1",
      frame_type: "result",
      run_id: VALID_UUID_1,
      retry_epoch: 1,
      attempt_number: 1,
      seq: 4,
      dedupe_key: "result:1",
      emitted_at: "2026-12-04T12:00:00.000Z",
      payload: {
        status: "success",
        data: { schema_version: "1.0" },
        sources: [],
        grounded_citations: [
          {
            citation_id: "c1",
            ref_kind: "structured_baseline",
            baseline_ref: "baseline:objective:0",
            claim_type: "official_requirement",
            target_section: "objectives",
            claim: "Objectif officiel issu du programme.",
          },
        ],
        warnings: [],
        metadata: {
          workflow: "pedagogical_plan_generation",
          provider: "mock",
          model: "mock-v1",
          is_mock: true,
          prompt_version: "plan.v1",
          schema_version: "1.0",
        },
      },
    });
    expect(v11.frame_schema_version).toBe("1.1");
    if (v11.frame_schema_version === "1.1" && v11.frame_type === "result") {
      expect(v11.payload.grounded_citations).toHaveLength(1);
    }
  });
});
