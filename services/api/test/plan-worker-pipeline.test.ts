import { createHash, randomUUID } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  CurriculumProposal,
  EmbeddingIdentity,
  EngineEmbedResponse,
  NdjsonStreamFrame,
  NdjsonStreamFrameV11,
  PlanMockScenario,
  SourceCategory,
} from "@ipa/contracts";
import {
  aiRunCheckpoints,
  aiRunEvents,
  aiRunOutputs,
  aiRunSources,
  aiRuns,
  aiRuntimeSettings,
  auditEvents,
  backgroundJobs,
  jobOutbox,
  sessionTemplateVersions,
} from "../src/db/schema.js";
import type { DraftSourceChunk } from "../src/domain/chunker.js";
import type { WorkerConfigEnv } from "../src/env.js";
import {
  AiEngineRequestError,
  type EngineExecuteWorkflowInput,
  type EngineHealthSnapshot,
  type EnginePlanWorkflowInput,
  type PlanWorkflowEngineClient,
} from "../src/ports/ai-engine-client.js";
import type { AiRunQueue, EnqueueAiJobInput } from "../src/ports/ai-queue.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
import {
  processAiRunJob,
  type PlanCapableAiWorkerDeps,
  type ProcessJobHooks,
} from "../src/services/ai-worker-service.js";
import {
  PLAN_TRANSIENT_ERROR_CODES,
  computePlanRetryDelaySeconds,
} from "../src/services/plan-worker-pipeline.js";
import { apiEnv, createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";

const logger = pino({ level: "silent" });

const DEFAULT_IDENTITY: EmbeddingIdentity = {
  provider: "mock",
  model: "mock-plan-worker-128-v1",
  modelDigest: null,
  dimensions: 128,
  isMock: true,
};

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function makeVector(seed: number, dims = 128): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[0] = 0.9;
  vec[(seed % (dims - 1)) + 1] = 0.1;
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => Math.round((v / norm) * 1_000_000) / 1_000_000);
}

class MemoryQueue implements AiRunQueue {
  jobs: EnqueueAiJobInput[] = [];
  async enqueue(input: EnqueueAiJobInput): Promise<void> {
    if (!this.jobs.some((j) => j.jobId === input.jobId)) {
      this.jobs.push(input);
    }
  }
  async ping(): Promise<boolean> {
    return true;
  }
  async close(): Promise<void> {
    // no-op
  }
}

/**
 * Deterministic offline mirror of Python Slice 3 `MockProvider._build_pedagogical_plan_payload`
 * for all 9 `PLAN_MOCK_SCENARIOS` + custom overrides (zero external LLM calls).
 */
function buildMockWirePlanOutput(
  input: EnginePlanWorkflowInput,
  options?: {
    scenarioOverride?: PlanMockScenario;
    zeroResourcesTheoretical?: boolean;
    brokenMethodId?: boolean;
  },
): Record<string, unknown> {
  const scenario = options?.scenarioOverride ?? input.mock_scenario ?? "valid_cited";
  const tpl = input.template_context;
  const base = input.planning_baseline;
  const chunks = input.retrieved_chunks;

  const competencyCodes =
    base.official_competencies.map((c) => c.code).slice(0, 3).length > 0
      ? base.official_competencies.map((c) => c.code).slice(0, 3)
      : ["C1"];
  const criteriaCodes = base.official_evaluation_criteria.map((c) => c.code).slice(0, 3);

  const pdmChunk = chunks.find((c) => c.origin === "official" && c.document_category === "pdm");
  const pedChunk = chunks.find(
    (c) => c.origin === "official" && c.document_category === "guide_pedagogique",
  );
  const evalChunk = chunks.find(
    (c) => c.origin === "official" && c.document_category === "guide_evaluation",
  );
  const enrichChunk = chunks.find((c) => c.origin === "instructor_defined");

  const firstObj = base.official_objectives[0];
  const validCitations: Array<Record<string, unknown>> = [];
  const objCitationIds: string[] = [];
  const objStatement =
    firstObj?.official_text ?? "Appliquer les procédures officielles du module de formation.";
  let objClassification: "official_requirement" | "officially_derived" = "officially_derived";

  if (firstObj) {
    validCitations.push({
      citation_id: "cit-1",
      ref_kind: "structured_baseline",
      chunk_id: null,
      baseline_ref: firstObj.baseline_ref,
      claim_type: "official_requirement",
      target_section: "objectives",
      claim: "Objectif officiel repris du référentiel structuré approuvé.",
    });
    objCitationIds.push("cit-1");
    objClassification = "official_requirement";
  } else if (pdmChunk) {
    validCitations.push({
      citation_id: "cit-1",
      ref_kind: "retrieved_chunk",
      chunk_id: pdmChunk.chunk_id,
      baseline_ref: null,
      claim_type: "official_requirement",
      target_section: "objectives",
      claim: "Exigence officielle ancrée dans le Programme d'études (PDM).",
    });
    objCitationIds.push("cit-1");
  }

  if (pdmChunk && firstObj) {
    validCitations.push({
      citation_id: "cit-2",
      ref_kind: "retrieved_chunk",
      chunk_id: pdmChunk.chunk_id,
      baseline_ref: null,
      claim_type: "official_requirement",
      target_section: "competencies",
      claim: "Compétences officielles confirmées par le fragment PDM récupéré.",
    });
  }
  if (pedChunk) {
    validCitations.push({
      citation_id: `cit-${validCitations.length + 1}`,
      ref_kind: "retrieved_chunk",
      chunk_id: pedChunk.chunk_id,
      baseline_ref: null,
      claim_type: "pedagogical_guidance",
      target_section: "methods",
      claim: "Orientation méthodologique issue du guide pédagogique officiel.",
    });
  }
  if (evalChunk) {
    validCitations.push({
      citation_id: `cit-${validCitations.length + 1}`,
      ref_kind: "retrieved_chunk",
      chunk_id: evalChunk.chunk_id,
      baseline_ref: null,
      claim_type: "evaluation_guidance",
      target_section: "assessment",
      claim: "Modalité d'évaluation appuyée sur le guide d'évaluation officiel.",
    });
  }
  if (enrichChunk && scenario === "valid_cited") {
    validCitations.push({
      citation_id: `cit-${validCitations.length + 1}`,
      ref_kind: "retrieved_chunk",
      chunk_id: enrichChunk.chunk_id,
      baseline_ref: null,
      claim_type: "instructor_enrichment",
      target_section: "activities",
      claim: "Exemple contextuel issu de l'enrichissement Formateur approuvé.",
    });
  }

  let totalMinutes = tpl.planned_minutes;
  if (scenario === "duration_mismatch") {
    totalMinutes = tpl.planned_minutes + 15;
  }
  const intro = Math.max(1, Math.min(15, Math.floor(totalMinutes / 4)));
  const rem = totalMinutes - intro;
  const practice = Math.max(1, Math.floor((rem * 2) / 3));
  const assess = Math.max(1, rem - practice);

  const useZeroResources = options?.zeroResourcesTheoretical === true;
  const resources = useZeroResources
    ? []
    : [
        {
          resource_id: "r-1",
          name: "Support technique de séance",
          category: "documentation",
          requirement_level: "mandatory",
          quantity_or_spec: "1 exemplaire par apprenant",
          constraint_note: null,
        },
      ];

  let description =
    "Plan pédagogique structuré élaboré de manière déterministe à partir du contexte officiel approuvé.";
  let sourceReferences = [...validCitations];
  const learningObjectives: Array<Record<string, unknown>> = [
    {
      objective_id: "obj-1",
      statement: objStatement,
      proposed_classification: objClassification,
      competency_codes: competencyCodes,
      supporting_citation_ids: [...objCitationIds],
    },
  ];

  if (scenario === "empty_citations") {
    sourceReferences = [];
    learningObjectives[0]!["supporting_citation_ids"] = [];
  } else if (scenario === "fabricated_chunk") {
    sourceReferences = [
      {
        citation_id: "cit-fab-1",
        ref_kind: "retrieved_chunk",
        chunk_id: "00000000-0000-4000-8000-00000000dead",
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Citation fabriquée vers un segment inexistant hors instantané autorisé.",
      },
    ];
    learningObjectives[0]!["supporting_citation_ids"] = ["cit-fab-1"];
  } else if (scenario === "role_mismatch") {
    const mismatchChunkId = pedChunk?.chunk_id ?? evalChunk?.chunk_id ?? pdmChunk?.chunk_id;
    sourceReferences = [
      {
        citation_id: "cit-mismatch-1",
        ref_kind: "retrieved_chunk",
        chunk_id: mismatchChunkId ?? "00000000-0000-4000-8000-00000000cafe",
        baseline_ref: null,
        claim_type: pedChunk || evalChunk ? "official_requirement" : "pedagogical_guidance",
        target_section: "objectives",
        claim: "Source officielle citée avec un rôle documentaire incompatible.",
      },
    ];
    learningObjectives[0]!["supporting_citation_ids"] = ["cit-mismatch-1"];
  } else if (scenario === "enrichment_as_official") {
    sourceReferences = [
      {
        citation_id: "cit-enrich-official-1",
        ref_kind: "retrieved_chunk",
        chunk_id: enrichChunk?.chunk_id ?? "00000000-0000-4000-8000-00000000e001",
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Enrichissement Formateur présenté indûment comme exigence officielle.",
      },
    ];
    learningObjectives[0]!["proposed_classification"] = "official_requirement";
    learningObjectives[0]!["supporting_citation_ids"] = ["cit-enrich-official-1"];
  } else if (scenario === "secret_leak") {
    description =
      "Plan pédagogique contenant un jeton synthétique de test de sécurité sk_test_mockSyntheticLeakToken000001 pour vérifier la détection sans écho.";
  }

  return {
    schema_version: "1.0",
    title: tpl.title,
    description,
    learner_level: input.plan_inputs.target_learner_level ?? "Technicien spécialisé — Niveau 1",
    delivery_type: useZeroResources ? "theoretical" : tpl.delivery_type,
    prerequisites: ["Connaissances de base du module."],
    learning_objectives: learningObjectives,
    competency_codes: competencyCodes,
    pedagogical_methods: [
      {
        method_id: "m-1",
        name: "Exposé interactif",
        rationale: "Structure les notions clés et clarifie les critères attendus.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Mise en situation et rappel",
        phase: "introduction",
        duration_minutes: intro,
        description: "Présentation des objectifs de la séance et du contexte technique.",
        method_id: options?.brokenMethodId ? "m-missing" : "m-1",
        instructor_role: "Présente les objectifs et vérifie les acquis.",
        learner_activity: "Identifie les exigences de la tâche.",
        competency_codes: competencyCodes.slice(0, 1),
        resource_ids: useZeroResources ? [] : ["r-1"],
      },
      {
        order: 2,
        title: "Application guidée en atelier",
        phase: "guided_practice",
        duration_minutes: practice,
        description: "Mise en application progressive avec rétroaction formative du formateur.",
        method_id: "m-1",
        instructor_role: "Accompagne chaque apprenant et corrige les écarts.",
        learner_activity: "Exécute les étapes techniques demandées.",
        competency_codes: competencyCodes,
        resource_ids: useZeroResources ? [] : ["r-1"],
      },
      {
        order: 3,
        title: "Synthèse et vérification formative",
        phase: "assessment",
        duration_minutes: assess,
        description: "Contrôle des preuves observables et synthèse structurée de la séance.",
        method_id: "m-1",
        instructor_role: "Observe et consigne les résultats formatifs.",
        learner_activity: "Présente son résultat et participe au bilan.",
        competency_codes: competencyCodes.slice(0, 1),
        resource_ids: useZeroResources ? [] : ["r-1"],
      },
    ],
    resources,
    safety_instructions: useZeroResources
      ? []
      : ["Porter les équipements de protection individuelle requis."],
    assessment_approach: {
      summary: "Observation formative continue complétée par vérification orale des critères clés.",
      methods: ["formative_check"],
      evaluation_criteria_codes: criteriaCodes,
      observable_evidence: ["Exécution conforme de la procédure sans erreur critique."],
    },
    source_references: sourceReferences,
    uncertainties_or_gaps: [],
  };
}

async function* streamMockPlanFrames(
  input: EnginePlanWorkflowInput,
  options?: {
    zeroResourcesTheoretical?: boolean;
    brokenMethodId?: boolean;
  },
): AsyncIterable<NdjsonStreamFrameV11> {
  const now = new Date().toISOString();
  const baseFrame = {
    frame_schema_version: "1.1" as const,
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    emitted_at: now,
  };
  const metadata = {
    workflow: "pedagogical_plan_generation",
    provider: "mock",
    model: "mock-plan-v1",
    runtime_version: "mock-1.0",
    is_mock: true,
    prompt_version: "pedagogical_plan_generation.v1",
    schema_version: "1.0",
  };

  yield {
    ...baseFrame,
    seq: 0,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:0:prompt_context_built`,
    frame_type: "event",
    payload: { event: "prompt_context_built", details: { mode: input.mode } },
  };

  const scenario = input.mock_scenario ?? "valid_cited";
  if (
    (scenario === "repairable_then_valid" || scenario === "repairable_then_invalid") &&
    input.mode === "generate"
  ) {
    yield {
      ...baseFrame,
      seq: 1,
      dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:1:structured_output_invalid`,
      frame_type: "event",
      payload: {
        event: "structured_output_invalid",
        details: { mode: "generate", repairable: true, error_code: "SCHEMA_VALIDATION_REPAIRABLE" },
      },
    };
    yield {
      ...baseFrame,
      seq: 2,
      dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
      frame_type: "result",
      payload: {
        status: "failed",
        data: {
          raw_output: '{"schema_version":"1.0","title":"Incomplet"}',
          validation_error: "Missing required PedagogicalPlanOutput fields",
        },
        sources: [],
        grounded_citations: [],
        warnings: [],
        metadata,
        error_code: "SCHEMA_VALIDATION_REPAIRABLE",
        error_message: "Sortie structurée invalide, réparation bornée requise.",
      },
    };
    return;
  }

  if (scenario === "repairable_then_invalid" && input.mode === "repair") {
    yield {
      ...baseFrame,
      seq: 1,
      dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:1:bounded_repair_failed`,
      frame_type: "event",
      payload: {
        event: "bounded_repair_failed",
        details: { error_code: "SCHEMA_VALIDATION_FAILED" },
      },
    };
    yield {
      ...baseFrame,
      seq: 2,
      dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
      frame_type: "result",
      payload: {
        status: "failed",
        data: { validation_error: "Persistent schema mismatch after bounded repair" },
        sources: [],
        grounded_citations: [],
        warnings: [],
        metadata,
        error_code: "SCHEMA_VALIDATION_FAILED",
        error_message: "La sortie structurée reste invalide après réparation.",
      },
    };
    return;
  }

  const planOutput = buildMockWirePlanOutput(input, options);
  const warnings =
    input.mode === "repair"
      ? [
          {
            code: "STRUCTURED_OUTPUT_REPAIRED",
            message: "La sortie JSON a nécessité 1 tentative bornée de réparation de schéma.",
            requires_instructor_review: true,
          },
        ]
      : [];
  const status = input.mode === "repair" ? ("needs_review" as const) : ("success" as const);

  yield {
    ...baseFrame,
    seq: 1,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:1:${input.mode === "repair" ? "bounded_repair_succeeded" : "model_output_validated"}`,
    frame_type: "event",
    payload: {
      event: input.mode === "repair" ? "bounded_repair_succeeded" : "model_output_validated",
      details: { mode: input.mode, provider: "mock", model: "mock-plan-v1", is_mock: true },
    },
  };
  yield {
    ...baseFrame,
    seq: 2,
    dedupe_key: `e${input.retry_epoch}:cp:model_output_validated`,
    frame_type: "checkpoint",
    payload: {
      checkpoint_key: "model_output_validated",
      checkpoint_order: 3,
      state: {
        planOutput,
        served_model: "mock-plan-v1",
        warnings,
      },
    },
  };
  yield {
    ...baseFrame,
    seq: 3,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
    frame_type: "result",
    payload: {
      status,
      data: planOutput,
      sources: [],
      grounded_citations: (planOutput.source_references as unknown[]) as Extract<
        NdjsonStreamFrameV11,
        { frame_type: "result" }
      >["payload"]["grounded_citations"],
      warnings,
      metadata,
    },
  };
}

interface SeededWorkerFixture {
  subjectId: string;
  cv1Id: string;
  cv2Id: string;
  modId: string;
  seqId: string;
  seanceId: string;
  templateId: string;
  pinnedAmendmentId: string;
  compatAmendmentId: string;
  compatId: string;
  docVersionIds: Record<SourceCategory, string>;
}

describe("Ticket 08 — Slice 4A.3: Pedagogical Plan Worker Pipeline (9 Mock Scenarios, D2 Retry/Clamp, Stage 3/4, Stage 5 Two-TX Fencing under real ipa_worker)", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;
  let workerEnv: WorkerConfigEnv;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const user = await createTestUser(dbs.ownerDb, {
      name: "Formateur Plan Worker",
      username: `formateur_pw_${randomUUID().slice(0, 8)}`,
      password: "Password123456!",
      role: "formateur",
    });
    formateurId = user.sub;
    workerEnv = {
      ...apiEnv,
      AI_ENABLED: true,
      AI_RUN_MAX_ATTEMPTS: 3,
      AI_RUN_TIMEOUT_MS: 30_000,
      AI_WORKER_LEASE_MS: 60_000,
    };
  });

  beforeEach(async () => {
    await dbs.ownerDb
      .insert(aiRuntimeSettings)
      .values({ id: 1, aiEnabled: true, updatedBy: null, reason: null })
      .onConflictDoUpdate({
        target: aiRuntimeSettings.id,
        set: { aiEnabled: true, updatedBy: null, reason: null, updatedAt: sql`now()` },
      });
  });

  afterAll(async () => {
    await dbs.close();
  });

  async function seedIndexedSubjectFixture(options?: {
    deliveryType?: "theoretical" | "practical" | "mixed";
    plannedMinutes?: number;
    skipIndexing?: boolean;
    omitPdmAndSourceLinks?: boolean;
  }): Promise<SeededWorkerFixture> {
    const subjectId = randomUUID();
    const cv1Id = randomUUID();
    const cv2Id = randomUUID();
    const mod1Id = randomUUID();
    const modId = randomUUID();
    const seqId = randomUUID();
    const seanceId = randomUUID();
    const templateId = randomUUID();
    const pinnedAmendmentId = randomUUID();
    const compatAmendmentId = randomUUID();
    const compatId = randomUUID();
    const plannedMinutes = options?.plannedMinutes ?? 90;
    const deliveryType = options?.deliveryType ?? "mixed";

    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES (${subjectId}::uuid, ${`PW_${randomUUID().slice(0, 6)}`}, 'Plan Worker Module', 'Techniciens', 120, ${formateurId}::uuid)
    `;

    // cv1 approved -> compatAmendment pinned to cv1 -> supersede cv1
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv1Id}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha256(cv1Id)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod1Id}::uuid, ${cv1Id}::uuid, 'M01', 'Module v1', 120, 0)
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv1Id}::uuid
    `;

    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${compatAmendmentId}::uuid, ${subjectId}::uuid, 1, ${cv1Id}::uuid, 'example', 'formateur',
        'Exemple compatible v1', 'Cas atelier compatible sur M01 SEQ01.', 'Adaptation locale',
        '[{"scopeType":"sequence","moduleCode":"M01","sequenceCode":"SEQ01","label":"SEQ01"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${compatAmendmentId}::uuid`;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
      WHERE id = ${compatAmendmentId}::uuid
    `;
    await dbs.ownerClient`UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${cv1Id}::uuid`;

    // Official docs for cv2
    const docIds: Record<SourceCategory, string> = {
      pdm: randomUUID(),
      guide_pedagogique: randomUUID(),
      guide_evaluation: randomUUID(),
    };
    const docVersionIds: Record<SourceCategory, string> = {
      pdm: randomUUID(),
      guide_pedagogique: randomUUID(),
      guide_evaluation: randomUUID(),
    };

    const proposal: CurriculumProposal = {
      modules: [
        {
          code: { value: "M01", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
          moduleNumber: { value: "M01", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
          title: { value: "Réseaux locaux industriels", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
          plannedHours: { value: 120, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
          objectives: [
            { value: "Configurer un commutateur administrable en respectant le plan d'adressage.", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          ],
          competencyCodes: [{ value: "C1", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] }],
          evaluationCriteriaCodes: [{ value: "CE1", confidence: "high", references: [{ documentId: docIds.guide_evaluation, documentVersionId: docVersionIds.guide_evaluation, location: "Page 1" }] }],
        },
      ],
      sequences: [
        {
          moduleCode: { value: "M01", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          code: { value: "SEQ01", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          title: { value: "Commutation et VLAN", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          plannedHours: { value: 30, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          objectives: [
            { value: "Segmenter un réseau local en VLAN conformes au cahier des charges.", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] },
          ],
          competencyCodes: [{ value: "C1", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] }],
          seances: [
            {
              title: { value: "Mise en place des VLAN", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] },
              plannedMinutes: { value: plannedMinutes, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] },
            },
          ],
        },
      ],
      competencies: [
        {
          code: { value: "C1", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          description: { value: "Administrer l'infrastructure réseau locale", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          origin: "official",
          moduleNumber: "M01",
        },
      ],
      evaluationCriteria: [
        {
          code: { value: "CE1", confidence: "high", references: [{ documentId: docIds.guide_evaluation, documentVersionId: docVersionIds.guide_evaluation, location: "Page 1" }] },
          description: { value: "Validation de la connectivité inter-VLAN sans fuite", confidence: "high", references: [{ documentId: docIds.guide_evaluation, documentVersionId: docVersionIds.guide_evaluation, location: "Page 1" }] },
          moduleNumber: "M01",
        },
      ],
      approvedTotalsHours: { value: 120, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
      issues: [],
    };

    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash, proposal_json)
      VALUES (${cv2Id}::uuid, ${subjectId}::uuid, 2, 'draft', ${sha256(cv2Id)}, ${JSON.stringify(proposal)}::jsonb)
    `;

    for (const cat of ["pdm", "guide_pedagogique", "guide_evaluation"] as const) {
      const hash = sha256(`${subjectId}:${cat}`);
      await dbs.ownerClient`
        INSERT INTO public.source_documents (
          id, subject_id, category, title, original_filename, mime_type, size_bytes, sha256,
          visibility, uploaded_by, current_version_id
        ) VALUES (
          ${docIds[cat]}::uuid, ${subjectId}::uuid, ${cat}, ${`Doc ${cat}`},
          ${`${cat}.pdf`}, 'application/pdf', 2048, ${hash}, 'formateur', ${formateurId}::uuid, NULL
        )
      `;
      await dbs.ownerClient`
        INSERT INTO public.source_document_versions (
          id, document_id, version_number, storage_key, original_filename, mime_type,
          size_bytes, sha256, uploaded_by, parser_version, page_count, extraction_status, extracted_at
        ) VALUES (
          ${docVersionIds[cat]}::uuid, ${docIds[cat]}::uuid, 1, ${`storage/${docVersionIds[cat]}.pdf`},
          ${`${cat}.pdf`}, 'application/pdf', 2048, ${hash}, ${formateurId}::uuid,
          'pdfplumber-1.0', 5, 'extracted', now()
        )
      `;
      await dbs.ownerClient`
        UPDATE public.source_documents SET current_version_id = ${docVersionIds[cat]}::uuid WHERE id = ${docIds[cat]}::uuid
      `;
      if (!(options?.omitPdmAndSourceLinks && cat === "pdm")) {
        await dbs.ownerClient`
          INSERT INTO public.curriculum_version_sources (curriculum_version_id, source_document_version_id)
          VALUES (${cv2Id}::uuid, ${docVersionIds[cat]}::uuid)
        `;
      }
    }

    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, module_number, normalized_module_number, code, title, planned_hours, sort_order)
      VALUES (${modId}::uuid, ${cv2Id}::uuid, 'M01', 'M1', 'M01', 'Réseaux locaux industriels', 120, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seqId}::uuid, ${modId}::uuid, 'SEQ01', 'Commutation et VLAN', 30, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seanceId}::uuid, ${seqId}::uuid, 'Mise en place des VLAN', ${plannedMinutes}, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.competencies (curriculum_version_id, subject_id, code, description, origin)
      VALUES (${cv2Id}::uuid, ${subjectId}::uuid, 'C1', 'Administrer l''infrastructure réseau locale', 'official')
    `;
    await dbs.ownerClient`
      INSERT INTO public.evaluation_criteria (curriculum_version_id, code, description)
      VALUES (${cv2Id}::uuid, 'CE1', 'Validation de la connectivité inter-VLAN sans fuite')
    `;
    if (!options?.omitPdmAndSourceLinks) {
      await dbs.ownerClient`
        INSERT INTO public.curriculum_source_links (curriculum_version_id, field_path, document_version_id, location)
        VALUES
          (${cv2Id}::uuid, 'modules[0].title', ${docVersionIds.pdm}::uuid, 'Page 1'),
          (${cv2Id}::uuid, 'sequences[0].title', ${docVersionIds.pdm}::uuid, 'Page 2'),
          (${cv2Id}::uuid, 'sequences[0].seances[0].plannedMinutes', ${docVersionIds.pdm}::uuid, 'Page 3')
      `;
    }
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv2Id}::uuid
    `;

    // Pinned amendment on cv2 + compat binding for compatAmendmentId
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${pinnedAmendmentId}::uuid, ${subjectId}::uuid, 1, ${cv2Id}::uuid, 'addition', 'formateur',
        'Exemple local VLAN', 'Utiliser deux commutateurs Cisco atelier B pour la démonstration.', 'Matériel centre',
        '[{"scopeType":"sequence","moduleCode":"M01","sequenceCode":"SEQ01","label":"SEQ01"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${pinnedAmendmentId}::uuid`;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
      WHERE id = ${pinnedAmendmentId}::uuid
    `;
    await dbs.ownerClient`
      INSERT INTO public.amendment_version_compatibilities (
        id, subject_id, amendment_id, curriculum_version_id, confirmed_by, confirmed_at
      ) VALUES (
        ${compatId}::uuid, ${subjectId}::uuid, ${compatAmendmentId}::uuid, ${cv2Id}::uuid, ${formateurId}::uuid, now()
      )
    `;

    await dbs.apiClient`
      INSERT INTO public.session_templates (
        id, subject_id, curriculum_version_id, sequence_id, source_seance_id,
        code, title, description, planned_minutes, delivery_type, created_by
      ) VALUES (
        ${templateId}::uuid, ${subjectId}::uuid, ${cv2Id}::uuid, ${seqId}::uuid, ${seanceId}::uuid,
        ${`S_${randomUUID().slice(0, 6)}`}, 'Mise en place des VLAN', 'Séance pratique VLAN',
        ${plannedMinutes}, ${deliveryType}, ${formateurId}::uuid
      )
    `;

    if (!options?.skipIndexing) {
      const lease = await claimManifestIndexingLease(dbs.workerDb, {
        subjectId,
        leaseOwner: "test-pw-indexer",
        leaseMs: 60_000,
      });
      if (!lease) throw new Error("Failed to claim manifest lease");

      const draftItems: Array<{ chunk: DraftSourceChunk; embedding: readonly number[] }> = [
        {
          chunk: {
            origin: "official",
            sourceKind: "official_document",
            documentVersionId: docVersionIds.pdm,
            documentCategory: "pdm",
            amendmentId: null,
            amendmentKind: null,
            pinnedCurriculumVersionId: null,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "text",
            pageNumber: 2,
            section: "M01 SEQ01",
            location: "Page 2",
            content:
              "Programme d'études M01 SEQ01 C1 : Segmenter un réseau local en VLAN conformes au cahier des charges.",
            contentSha256: sha256(`pdm-${subjectId}`),
            metadataJson: {},
          },
          embedding: makeVector(1),
        },
        {
          chunk: {
            origin: "official",
            sourceKind: "official_document",
            documentVersionId: docVersionIds.guide_pedagogique,
            documentCategory: "guide_pedagogique",
            amendmentId: null,
            amendmentKind: null,
            pinnedCurriculumVersionId: null,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "text",
            pageNumber: 4,
            section: "Méthodes M01",
            location: "Page 4",
            content:
              "Guide pédagogique M01 SEQ01 : alterner exposé interactif et démonstration guidée sur commutateur.",
            contentSha256: sha256(`ped-${subjectId}`),
            metadataJson: {},
          },
          embedding: makeVector(2),
        },
        {
          chunk: {
            origin: "official",
            sourceKind: "official_document",
            documentVersionId: docVersionIds.guide_evaluation,
            documentCategory: "guide_evaluation",
            amendmentId: null,
            amendmentKind: null,
            pinnedCurriculumVersionId: null,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "text",
            pageNumber: 1,
            section: "Critères CE1",
            location: "Page 1",
            content:
              "Guide d'évaluation CE1 : observation formative continue et vérification de la connectivité inter-VLAN.",
            contentSha256: sha256(`eval-${subjectId}`),
            metadataJson: {},
          },
          embedding: makeVector(3),
        },
        {
          chunk: {
            origin: "instructor_defined",
            sourceKind: "instructor_amendment",
            documentVersionId: null,
            documentCategory: null,
            amendmentId: pinnedAmendmentId,
            amendmentKind: "addition",
            pinnedCurriculumVersionId: cv2Id,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "amendment",
            pageNumber: null,
            section: "Exemple local VLAN",
            location: "Amendement v1 — Exemple local VLAN",
            content:
              "Enrichissement Formateur M01 SEQ01 : utiliser deux commutateurs Cisco atelier B pour la démonstration VLAN.",
            contentSha256: sha256(`enr-pin-${subjectId}`),
            metadataJson: {},
          },
          embedding: makeVector(4),
        },
        {
          chunk: {
            origin: "instructor_defined",
            sourceKind: "instructor_amendment",
            documentVersionId: null,
            documentCategory: null,
            amendmentId: compatAmendmentId,
            amendmentKind: "example",
            pinnedCurriculumVersionId: cv1Id,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "amendment",
            pageNumber: null,
            section: "Exemple compatible v1",
            location: "Amendement v1 — Exemple compatible v1",
            content:
              "Enrichissement Formateur compatible M01 SEQ01 : étude de cas réseau industriel atelier A.",
            contentSha256: sha256(`enr-cmp-${subjectId}`),
            metadataJson: {},
          },
          embedding: makeVector(5),
        },
      ];

      await stageSourceChunksBatch(dbs.workerDb, {
        manifestId: lease.manifestId,
        subjectId,
        generation: lease.generation,
        leaseToken: lease.leaseToken,
        fencingToken: lease.fencingToken,
        embeddingIdentity: DEFAULT_IDENTITY,
        items: draftItems,
      });
      await activateStagedGeneration(dbs.workerDb, {
        manifestId: lease.manifestId,
        generation: lease.generation,
        leaseToken: lease.leaseToken,
        fencingToken: lease.fencingToken,
        expectedChunkCount: draftItems.length,
        embeddingIdentity: DEFAULT_IDENTITY,
      });
    }

    return {
      subjectId,
      cv1Id,
      cv2Id,
      modId,
      seqId,
      seanceId,
      templateId,
      pinnedAmendmentId,
      compatAmendmentId,
      compatId,
      docVersionIds,
    };
  }

  async function enqueuePlanRunInDb(
    fx: SeededWorkerFixture,
    options?: {
      mockScenario?: PlanMockScenario | null;
      includeEnrichment?: boolean;
      maxAttempts?: number;
      parentVersionId?: string | null;
      planInputsExtra?: Record<string, unknown>;
    },
  ): Promise<{ runId: string; jobId: string }> {
    const runId = randomUUID();
    const jobId = randomUUID();
    const maxAttempts = options?.maxAttempts ?? 3;
    const inputRefsJson = {
      planInputs: {
        includeEnrichment: options?.includeEnrichment ?? true,
        ...(options?.planInputsExtra ?? {}),
      },
      parentVersionId: options?.parentVersionId ?? null,
      mockScenario: options?.mockScenario ?? null,
    };

    await dbs.apiClient`
      INSERT INTO public.ai_runs (
        id, workflow, subject_id, curriculum_version_id, session_template_id,
        requested_by, status, retry_epoch, max_attempts, input_refs_json
      ) VALUES (
        ${runId}::uuid, 'pedagogical_plan_generation', ${fx.subjectId}::uuid,
        ${fx.cv2Id}::uuid, ${fx.templateId}::uuid, ${formateurId}::uuid,
        'queued', 1, ${maxAttempts}, ${JSON.stringify(inputRefsJson)}::jsonb
      )
    `;

    await dbs.apiClient`
      INSERT INTO public.background_jobs (
        id, run_id, retry_epoch, job_type, payload_json, status, attempts, max_attempts, dispatch_seq
      ) VALUES (
        ${jobId}::uuid, ${runId}::uuid, 1, 'pedagogical_plan_generation',
        ${JSON.stringify({ runId, retryEpoch: 1, workflow: "pedagogical_plan_generation" })}::jsonb,
        'queued', 0, ${maxAttempts}, 1
      )
    `;

    await dbs.apiClient`
      INSERT INTO public.job_outbox (
        background_job_id, run_id, retry_epoch, dispatch_seq, queue_name,
        job_name, bullmq_job_id, payload_json, status
      ) VALUES (
        ${jobId}::uuid, ${runId}::uuid, 1, 1, 'ai-runs', 'pedagogical_plan_generation',
        ${`${runId}:e1:a1`},
        ${JSON.stringify({ runId, retryEpoch: 1, workflow: "pedagogical_plan_generation" })}::jsonb,
        'pending'
      )
    `;

    return { runId, jobId };
  }

  function makeWorkerDeps(
    aiEngineClient: PlanWorkflowEngineClient,
    envOverride?: Partial<WorkerConfigEnv>,
  ): PlanCapableAiWorkerDeps {
    return {
      env: { ...workerEnv, ...envOverride },
      db: dbs.workerDb,
      logger,
      aiEngineClient,
      aiQueue: new MemoryQueue(),
    };
  }

  function makeDefaultMockClient(options?: {
    onEmbed?: (texts: readonly string[]) => Promise<EngineEmbedResponse>;
    onPlan?: (input: EnginePlanWorkflowInput) => AsyncIterable<NdjsonStreamFrameV11>;
    zeroResourcesTheoretical?: boolean;
    brokenMethodId?: boolean;
  }): {
    client: PlanWorkflowEngineClient;
    embedCalls: number[];
    planCalls: EnginePlanWorkflowInput[];
  } {
    const embedCalls: number[] = [];
    const planCalls: EnginePlanWorkflowInput[] = [];

    const client: PlanWorkflowEngineClient = {
      async getHealth(): Promise<EngineHealthSnapshot> {
        return {
          reachable: true,
          aiEngineEnabled: true,
          providerHealth: {
            status: "healthy",
            provider: "mock",
            model: "mock-plan-v1",
            isMock: true,
            runtimeVersion: "mock-1.0",
            detail: "OK",
          },
        };
      },
      async embedTexts(texts: readonly string[]): Promise<EngineEmbedResponse> {
        embedCalls.push(texts.length);
        if (options?.onEmbed) {
          return options.onEmbed(texts);
        }
        return {
          provider: DEFAULT_IDENTITY.provider,
          model: DEFAULT_IDENTITY.model,
          model_digest: DEFAULT_IDENTITY.modelDigest,
          dimensions: DEFAULT_IDENTITY.dimensions,
          is_mock: DEFAULT_IDENTITY.isMock,
          vectors: texts.map((_, idx) => makeVector(idx + 1)),
        };
      },
      async *executeWorkflow(_input: EngineExecuteWorkflowInput): AsyncIterable<NdjsonStreamFrame> {
        // Unused in plan pipeline tests.
      },
      executePlanWorkflow(input: EnginePlanWorkflowInput): AsyncIterable<NdjsonStreamFrameV11> {
        planCalls.push(input);
        if (options?.onPlan) {
          return options.onPlan(input);
        }
        return streamMockPlanFrames(input, {
          zeroResourcesTheoretical: options?.zeroResourcesTheoretical,
          brokenMethodId: options?.brokenMethodId,
        });
      },
    };

    return { client, embedCalls, planCalls };
  }

  it("verifies workerDb executes strictly under the least-privilege ipa_worker role", async () => {
    const [id] = await dbs.workerClient<Array<{ cu: string; su: string }>>`
      SELECT current_user::text AS cu, session_user::text AS su
    `;
    expect(id).toEqual({ cu: "ipa_worker", su: "ipa_worker" });
  });

  it("D2 pure delay formula enforces [1, 60] clamp (0->1, 1->1, 15->15, 60->60, 120->60) and min(30, 2 ** attempts) fallback", () => {
    expect(computePlanRetryDelaySeconds(0, 1)).toBe(1);
    expect(computePlanRetryDelaySeconds(1, 1)).toBe(1);
    expect(computePlanRetryDelaySeconds(15, 1)).toBe(15);
    expect(computePlanRetryDelaySeconds(60, 1)).toBe(60);
    expect(computePlanRetryDelaySeconds(120, 1)).toBe(60);

    expect(computePlanRetryDelaySeconds(null, 1)).toBe(2);
    expect(computePlanRetryDelaySeconds(null, 2)).toBe(4);
    expect(computePlanRetryDelaySeconds(null, 3)).toBe(8);
    expect(computePlanRetryDelaySeconds(null, 4)).toBe(16);
    expect(computePlanRetryDelaySeconds(null, 5)).toBe(30);
    expect(computePlanRetryDelaySeconds(null, 8)).toBe(30);

    expect(PLAN_TRANSIENT_ERROR_CODES.has("AI_PROVIDER_RATE_LIMITED")).toBe(true);
    expect(PLAN_TRANSIENT_ERROR_CODES.has("CITATION_VERIFICATION_FAILED")).toBe(false);
    expect(PLAN_TRANSIENT_ERROR_CODES.has("SCHEMA_VALIDATION_FAILED")).toBe(false);
  });

  it("executes valid_cited end-to-end (Stage 1->5 under ipa_worker), persisting v1 draft, ai_run_sources, all 3 ai_run_outputs, and audit events", async () => {
    const fx = await seedIndexedSubjectFixture();
    const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
    const { client, embedCalls, planCalls } = makeDefaultMockClient();

    const outcome = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(outcome).toEqual({ outcome: "completed", status: "needs_review" });
    expect(embedCalls).toEqual([4]);
    expect(planCalls).toHaveLength(1);
    expect(planCalls[0]?.mode).toBe("generate");

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.status).toBe("needs_review");
    expect(run?.rejectedCitationsJson).toEqual([]);

    const versions = await dbs.ownerDb
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
    expect(versions).toHaveLength(1);
    expect(versions[0]?.versionNumber).toBe(1);
    expect(versions[0]?.status).toBe("draft");
    expect(versions[0]?.creationMode).toBe("ai_assisted");
    expect(versions[0]?.aiRunId).toBe(runId);
    expect(versions[0]?.aiRunRetryEpoch).toBe(1);
    expect(versions[0]?.hasFormateurEdits).toBe(false);
    expect(versions[0]?.validatedRevisionId).toBe(versions[0]?.revisionId);
    expect(versions[0]?.contentJson.plannedMinutes).toBe(90);
    expect(versions[0]?.validationReportJson.canApprove).toBe(true);

    const outputs = await dbs.ownerDb
      .select()
      .from(aiRunOutputs)
      .where(and(eq(aiRunOutputs.runId, runId), eq(aiRunOutputs.retryEpoch, 1)));
    expect(outputs.map((o) => o.outputKey).sort()).toEqual([
      "canonical_plan_baseline",
      "citation_provenance_map",
      "raw_plan_output",
    ]);

    const sources = await dbs.ownerDb
      .select()
      .from(aiRunSources)
      .where(and(eq(aiRunSources.runId, runId), eq(aiRunSources.retryEpoch, 1)));
    expect(sources.length).toBeGreaterThanOrEqual(3);
    expect(sources.every((s) => s.verificationScope === "retrieved_chunk_membership")).toBe(true);

    const audits = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.actorId, formateurId));
    expect(audits.some((a) => a.action === "plan_version_created" && a.targetId === versions[0]?.id)).toBe(true);
    expect(audits.some((a) => a.action === "ai_run_lifecycle" && a.targetId === runId)).toBe(true);

    // Duplicate replay on completed job is cleanly skipped and creates zero extra versions
    const replay = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(replay).toEqual({ outcome: "skipped_duplicate" });

    // Second generation on the same template allocates version_number = 2 preserving v1 untouched
    const { runId: run2Id } = await enqueuePlanRunInDb(fx, {
      mockScenario: "valid_cited",
      parentVersionId: versions[0]!.id,
    });
    const outcome2 = await processAiRunJob(makeWorkerDeps(client), { runId: run2Id, retryEpoch: 1 });
    expect(outcome2.outcome).toBe("completed");

    const allVersions = await dbs.ownerDb
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId))
      .orderBy(asc(sessionTemplateVersions.versionNumber));
    expect(allVersions.map((v) => v.versionNumber)).toEqual([1, 2]);
    expect(allVersions[1]?.parentVersionId).toBe(versions[0]!.id);
  });

  it("persists clean zero-warning theoretical plan with ai_runs.status = 'succeeded'", async () => {
    const fx = await seedIndexedSubjectFixture({ deliveryType: "theoretical" });
    const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
    const { client } = makeDefaultMockClient({ zeroResourcesTheoretical: true });

    const outcome = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(outcome).toEqual({ outcome: "completed", status: "succeeded" });

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.status).toBe("succeeded");
  });

  it("executes all remaining 8 PLAN_MOCK_SCENARIOS deterministically offline (empty_citations, repairable_then_valid, repairable_then_invalid, role_mismatch, fabricated_chunk, enrichment_as_official, duration_mismatch, secret_leak)", async () => {
    // 1. empty_citations -> ADR-06 D1: needs_review, citationCoverage='none', 0 ai_run_sources, 3 ai_run_outputs
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "empty_citations" });
      const { client } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "completed", status: "needs_review" });

      const sources = await dbs.ownerDb.select().from(aiRunSources).where(eq(aiRunSources.runId, runId));
      expect(sources).toHaveLength(0);
      const outputs = await dbs.ownerDb.select().from(aiRunOutputs).where(eq(aiRunOutputs.runId, runId));
      expect(outputs).toHaveLength(3);
      const provMap = outputs.find((o) => o.outputKey === "citation_provenance_map");
      expect(provMap?.payloadJson.citationCoverage).toBe("none");
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.warningsJson.some((w) => w.code === "NO_MODEL_CITATIONS_PROVIDED")).toBe(true);
      expect(run?.rejectedCitationsJson).toEqual([]);
    }

    // 2. repairable_then_valid -> CP #2 schema_repair_claimed + 1 repair call + CP #3 + needs_review draft
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "repairable_then_valid" });
      const { client, planCalls } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "completed", status: "needs_review" });
      expect(planCalls.map((c) => c.mode)).toEqual(["generate", "repair"]);

      const cps = await dbs.ownerDb
        .select()
        .from(aiRunCheckpoints)
        .where(eq(aiRunCheckpoints.runId, runId))
        .orderBy(asc(aiRunCheckpoints.checkpointOrder));
      expect(cps.map((c) => c.checkpointKey)).toEqual([
        "context_snapshot_assembled",
        "schema_repair_claimed",
        "model_output_validated",
      ]);
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.warningsJson.some((w) => w.code === "STRUCTURED_OUTPUT_REPAIRED")).toBe(true);
    }

    // 3. repairable_then_invalid -> terminal SCHEMA_VALIDATION_FAILED, 0 plan/sources/outputs
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "repairable_then_invalid" });
      const { client, planCalls } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls.map((c) => c.mode)).toEqual(["generate", "repair"]);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("SCHEMA_VALIDATION_FAILED");
      const versions = await dbs.ownerDb
        .select()
        .from(sessionTemplateVersions)
        .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
      expect(versions).toHaveLength(0);
    }

    // 4, 5, 6: Stage 3 citation rejections (role_mismatch, fabricated_chunk, enrichment_as_official)
    const stage3Cases: Array<{ scenario: PlanMockScenario; expectedReason: string }> = [
      { scenario: "role_mismatch", expectedReason: "DOCUMENT_CATEGORY_ROLE_MISMATCH" },
      { scenario: "fabricated_chunk", expectedReason: "CHUNK_NOT_IN_RETRIEVED_SET" },
      { scenario: "enrichment_as_official", expectedReason: "OFFICIAL_CLAIM_REQUIRES_OFFICIAL_ORIGIN" },
    ];
    for (const tc of stage3Cases) {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: tc.scenario });
      const { client, planCalls } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls).toHaveLength(1); // ZERO repair on Stage 3 rejection

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("CITATION_VERIFICATION_FAILED");
      expect(run?.rejectedCitationsJson.length).toBeGreaterThan(0);
      expect(run?.rejectedCitationsJson[0]?.reason).toBe(tc.expectedReason);

      const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
      expect(events.some((e) => e.event === "citation_rejected")).toBe(true);
      expect(events.some((e) => e.event === "run_failed")).toBe(true);

      const versions = await dbs.ownerDb
        .select()
        .from(sessionTemplateVersions)
        .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
      const sources = await dbs.ownerDb.select().from(aiRunSources).where(eq(aiRunSources.runId, runId));
      const outputs = await dbs.ownerDb.select().from(aiRunOutputs).where(eq(aiRunOutputs.runId, runId));
      expect(versions).toHaveLength(0);
      expect(sources).toHaveLength(0);
      expect(outputs).toHaveLength(0);
    }

    // 7. duration_mismatch -> Stage 4 fixable Tier 2 blocker persists draft + needs_review + canApprove=false
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "duration_mismatch" });
      const { client } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "completed", status: "needs_review" });

      const versions = await dbs.ownerDb
        .select()
        .from(sessionTemplateVersions)
        .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
      expect(versions).toHaveLength(1);
      expect(versions[0]?.validationReportJson.canApprove).toBe(false);
      expect(
        versions[0]?.validationReportJson.blockingIssues.some(
          (i) => i.code === "ACTIVITY_DURATION_SUM_MISMATCH",
        ),
      ).toBe(true);
      const outputs = await dbs.ownerDb.select().from(aiRunOutputs).where(eq(aiRunOutputs.runId, runId));
      expect(outputs).toHaveLength(3);
    }

    // 8. secret_leak -> Stage 2/4 rejects fail-closed BEFORE committing CP #3 with PLAN_INTEGRITY_FAILED and ZERO echoed secret token in ANY table!
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "secret_leak" });
      const { client } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "failed", status: "failed" });

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("PLAN_INTEGRITY_FAILED");
      expect(run?.errorMessage ?? "").not.toContain("sk_test_mockSyntheticLeakToken000001");

      const checkpoints = await dbs.ownerDb
        .select()
        .from(aiRunCheckpoints)
        .where(eq(aiRunCheckpoints.runId, runId));
      expect(checkpoints.some((c) => c.checkpointKey === "model_output_validated")).toBe(false);
      expect(JSON.stringify(checkpoints)).not.toContain("sk_test_mockSyntheticLeakToken000001");

      const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
      expect(JSON.stringify(events)).not.toContain("sk_test_mockSyntheticLeakToken000001");

      const versions = await dbs.ownerDb
        .select()
        .from(sessionTemplateVersions)
        .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
      const outputs = await dbs.ownerDb.select().from(aiRunOutputs).where(eq(aiRunOutputs.runId, runId));
      const sources = await dbs.ownerDb.select().from(aiRunSources).where(eq(aiRunSources.runId, runId));
      expect(versions).toHaveLength(0);
      expect(outputs).toHaveLength(0);
      expect(sources).toHaveLength(0);
    }
  });

  it("rejects Stage 4 Tier 1 non-fixable integrity errors (PLAN_INTEGRITY_FAILED, 0 plan/sources/outputs)", async () => {
    const fx = await seedIndexedSubjectFixture();
    const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
    const { client } = makeDefaultMockClient({ brokenMethodId: true });

    const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(res).toEqual({ outcome: "failed", status: "failed" });

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.errorCode).toBe("PLAN_INTEGRITY_FAILED");
    const versions = await dbs.ownerDb
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
    expect(versions).toHaveLength(0);
  });

  it("D2 requeues transient errors (thrown 429 with Retry-After 0->1s / 120->60s, ResultFrameV11 429, timeout) via job_outbox and resumes from CP #1 without re-embedding", async () => {
    const fx = await seedIndexedSubjectFixture();
    const { runId, jobId } = await enqueuePlanRunInDb(fx, {
      mockScenario: "valid_cited",
      maxAttempts: 4,
    });
    // Mark initial pending outbox published so new pending retry rows are inserted cleanly
    await dbs.ownerDb
      .update(jobOutbox)
      .set({ status: "published", publishedAt: sql`now()` })
      .where(eq(jobOutbox.backgroundJobId, jobId));

    let planAttempt = 0;
    const { client, embedCalls } = makeDefaultMockClient({
      onPlan(input) {
        planAttempt += 1;
        if (planAttempt === 1) {
          // Thrown HTTP 429 with explicit Retry-After: 0 -> clamped to 1s (distinguished from null!)
          throw new AiEngineRequestError("AI_PROVIDER_RATE_LIMITED", "Rate limited", 429, true, 0);
        }
        if (planAttempt === 2) {
          // ResultFrameV11 mid-stream 429 with retry_after_seconds: 120 -> clamped to 60s
          return (async function* () {
            yield {
              frame_schema_version: "1.1" as const,
              run_id: input.run_id,
              retry_epoch: input.retry_epoch,
              attempt_number: input.attempt_number,
              seq: 0,
              dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
              emitted_at: new Date().toISOString(),
              frame_type: "result" as const,
              payload: {
                status: "failed" as const,
                data: { retry_after_seconds: 120 },
                sources: [],
                grounded_citations: [],
                warnings: [],
                metadata: {
                  workflow: "pedagogical_plan_generation",
                  provider: "mock",
                  model: "mock-plan-v1",
                  runtime_version: "mock-1.0",
                  is_mock: true,
                  prompt_version: "pedagogical_plan_generation.v1",
                  schema_version: "1.0",
                },
                error_code: "AI_PROVIDER_RATE_LIMITED",
                error_message: "429 mid-stream",
              },
            };
          })();
        }
        if (planAttempt === 3) {
          // Mid-stream timeout with null retryAfter -> fallback min(30, 2 ** 3) = 8s
          throw new AiEngineRequestError("AI_PROVIDER_TIMEOUT", "Timeout", 503, true, null);
        }
        return streamMockPlanFrames(input);
      },
    });

    // Attempt 1: runs Stage 1 (embedCalls = [4]), commits CP #1, throws 429(0) -> requeue delaySeconds = 1
    const r1 = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(r1).toEqual({ outcome: "requeued_for_retry", status: "queued" });
    expect(embedCalls).toEqual([4]);

    await dbs.ownerDb
      .update(jobOutbox)
      .set({ status: "published", publishedAt: sql`now()` })
      .where(eq(jobOutbox.backgroundJobId, jobId));

    // Attempt 2: resumes from CP #1 (ZERO extra embedTexts calls!), gets ResultFrameV11 429(120) -> delaySeconds = 60
    const r2 = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(r2).toEqual({ outcome: "requeued_for_retry", status: "queued" });
    expect(embedCalls).toEqual([4]);

    await dbs.ownerDb
      .update(jobOutbox)
      .set({ status: "published", publishedAt: sql`now()` })
      .where(eq(jobOutbox.backgroundJobId, jobId));

    // Attempt 3: resumes from CP #1 (still ZERO extra embeds), throws timeout -> delaySeconds = min(30, 2**3) = 8
    const r3 = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(r3).toEqual({ outcome: "requeued_for_retry", status: "queued" });
    expect(embedCalls).toEqual([4]);

    const retryEvents = await dbs.ownerDb
      .select()
      .from(aiRunEvents)
      .where(and(eq(aiRunEvents.runId, runId), eq(aiRunEvents.event, "attempt_failed_retrying")))
      .orderBy(asc(aiRunEvents.attemptNumber));
    expect(retryEvents.map((e) => e.payload.delaySeconds)).toEqual([1, 60, 8]);

    // Attempt 4: succeeds cleanly from CP #1 without re-embedding!
    const r4 = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
    expect(r4).toEqual({ outcome: "completed", status: "needs_review" });
    expect(embedCalls).toEqual([4]);
  });

  it("terminates immediately with zero auto-retry on non-allowlisted deterministic errors (AI_PROVIDER_AUTH_FAILED, SOURCE_INDEX_NOT_READY)", async () => {
    // Non-allowlisted engine error
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { maxAttempts: 3 });
      const { client } = makeDefaultMockClient({
        onPlan() {
          throw new AiEngineRequestError("AI_PROVIDER_AUTH_FAILED", "Invalid API key", 401, false);
        },
      });
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [job] = await dbs.ownerDb.select().from(backgroundJobs).where(eq(backgroundJobs.runId, runId));
      expect(job?.status).toBe("failed");
      expect(job?.attempts).toBe(1);
      expect(job?.lastError).toBe("AI_PROVIDER_AUTH_FAILED");
    }

    // Stage 1 preflight SOURCE_INDEX_NOT_READY
    {
      const fx = await seedIndexedSubjectFixture({ skipIndexing: true });
      const { runId } = await enqueuePlanRunInDb(fx, { maxAttempts: 3 });
      const { client } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("SOURCE_INDEX_NOT_READY");
    }

    // Stage 1 SOURCE_NOT_FOUND populates ai_runs.warnings_json while keeping rejected_citations_json empty (ADR-05 §3.2)
    {
      const fx = await seedIndexedSubjectFixture({ omitPdmAndSourceLinks: true });
      const { runId } = await enqueuePlanRunInDb(fx, { maxAttempts: 3 });
      const { client, planCalls } = makeDefaultMockClient();
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls).toHaveLength(0);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("SOURCE_NOT_FOUND");
      expect(run?.rejectedCitationsJson).toEqual([]);
      expect(run?.warningsJson.length).toBeGreaterThan(0);
      expect(run?.warningsJson.some((w) => w.code === "SOURCE_NOT_FOUND")).toBe(true);
      expect(run?.warningsJson.some((w) => w.code === "PDM_SOURCE_NOT_PROVIDED")).toBe(true);
    }
  });

  it("Stage 5 Category A (IP502 / LeaseLost): TX 1 rolls back and returns lease_lost WITHOUT opening TX 2", async () => {
    const fx = await seedIndexedSubjectFixture();
    const { runId, jobId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
    const { client } = makeDefaultMockClient();
    const replacementLeaseToken = randomUUID();

    const hooks: ProcessJobHooks = {
      async beforeFinalCommit() {
        // Simulate another worker taking ownership of the lease right before Stage 5 TX 1
        await dbs.ownerClient`
          UPDATE public.background_jobs
          SET lease_token = ${replacementLeaseToken}::uuid,
              lease_owner = 'worker-replacement',
              lease_expires_at = now() + interval '5 minutes'
          WHERE id = ${jobId}::uuid
        `;
      },
    };

    const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1, hooks });
    expect(res).toEqual({ outcome: "lease_lost" });

    // Replacement worker's running state MUST be 100% untouched (TX 2 was NOT opened!)
    const [job] = await dbs.ownerDb.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId));
    expect(job?.status).toBe("running");
    expect(job?.leaseToken).toBe(replacementLeaseToken);
    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.status).toBe("running");

    const versions = await dbs.ownerDb
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
    expect(versions).toHaveLength(0);
  });

  it("Stage 5 Category B (IP505 -> CURRICULUM_NOT_APPROVED, IP506 -> STALE_AUTHORIZATION_CONTEXT, IP504 -> PLAN_INTEGRITY_FAILED): TX 1 rolls back cleanly and fenced TX 2 records terminal failure", async () => {
    // IP505 -> CURRICULUM_NOT_APPROVED
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
      const { client } = makeDefaultMockClient();
      const hooks: ProcessJobHooks = {
        async beforeFinalCommit() {
          await dbs.ownerClient`
            UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${fx.cv2Id}::uuid
          `;
        },
      };
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("CURRICULUM_NOT_APPROVED");
      const versions = await dbs.ownerDb
        .select()
        .from(sessionTemplateVersions)
        .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
      const outputs = await dbs.ownerDb.select().from(aiRunOutputs).where(eq(aiRunOutputs.runId, runId));
      const sources = await dbs.ownerDb.select().from(aiRunSources).where(eq(aiRunSources.runId, runId));
      expect(versions).toHaveLength(0);
      expect(outputs).toHaveLength(0);
      expect(sources).toHaveLength(0);
    }

    // IP506 -> STALE_AUTHORIZATION_CONTEXT (revoked compatibility binding right before Stage 5 TX 1)
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
      const { client } = makeDefaultMockClient();
      const hooks: ProcessJobHooks = {
        async beforeFinalCommit() {
          await dbs.ownerClient`
            UPDATE public.amendment_version_compatibilities
            SET revoked_at = now(), revoked_by = ${formateurId}::uuid, revocation_reason = 'Revue invalidée'
            WHERE id = ${fx.compatId}::uuid
          `;
        },
      };
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("STALE_AUTHORIZATION_CONTEXT");
      const versions = await dbs.ownerDb
        .select()
        .from(sessionTemplateVersions)
        .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
      expect(versions).toHaveLength(0);
    }

    // IP504 -> PLAN_INTEGRITY_FAILED (CP #1 deleted/missing right before Stage 5 TX 1 via ownerClient)
    {
      const fx = await seedIndexedSubjectFixture();
      const { runId } = await enqueuePlanRunInDb(fx, { mockScenario: "valid_cited" });
      const { client } = makeDefaultMockClient();
      const hooks: ProcessJobHooks = {
        async beforeFinalCommit() {
          await dbs.ownerClient`
            DELETE FROM public.ai_run_checkpoints
            WHERE run_id = ${runId}::uuid AND checkpoint_key = 'context_snapshot_assembled'
          `;
        },
      };
      const res = await processAiRunJob(makeWorkerDeps(client), { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("PLAN_INTEGRITY_FAILED");
    }
  });
});
