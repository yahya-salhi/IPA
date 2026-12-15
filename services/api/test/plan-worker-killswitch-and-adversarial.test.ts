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
  SourceCategory,
} from "@ipa/contracts";
import type { Db } from "../src/db/client.js";
import {
  aiRunCheckpoints,
  aiRunEvents,
  aiRunOutputs,
  aiRunSources,
  aiRuns,
  aiRuntimeSettings,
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
  publishPendingOutboxBatch,
  reapExpiredLeases,
  type PlanCapableAiWorkerDeps,
  type ProcessJobHooks,
} from "../src/services/ai-worker-service.js";
import { computePlanRetryDelaySeconds } from "../src/services/plan-worker-pipeline.js";
import { apiEnv, createFourRoleTestDbs, createTestUser, type FourRoleTestDbs } from "./fixtures.js";

const silentLogger = pino({ level: "silent" });

const DEFAULT_IDENTITY: EmbeddingIdentity = {
  provider: "mock",
  model: "mock-plan-ks-128-v1",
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

interface OutboxSnapshot {
  totalRows: number;
  pendingRows: number;
  maxDispatchSeq: number;
  jobDispatchSeq: number;
}

function buildValidWirePlan(
  input: EnginePlanWorkflowInput,
  options?: {
    customCitations?: Array<Record<string, unknown>>;
    duplicateChunkCitations?: boolean;
  },
): Record<string, unknown> {
  const tpl = input.template_context;
  const base = input.planning_baseline;
  const chunks = input.retrieved_chunks;
  const pdmChunk = chunks.find((c) => c.origin === "official" && c.document_category === "pdm");
  const pedChunk = chunks.find(
    (c) => c.origin === "official" && c.document_category === "guide_pedagogique",
  );
  const evalChunk = chunks.find(
    (c) => c.origin === "official" && c.document_category === "guide_evaluation",
  );
  const enrichChunk = chunks.find((c) => c.origin === "instructor_defined");

  const compCodes = base.official_competencies.map((c) => c.code).slice(0, 2);
  const critCodes = base.official_evaluation_criteria.map((c) => c.code).slice(0, 2);
  const firstObj = base.official_objectives[0];

  let citations: Array<Record<string, unknown>> = [];
  if (options?.customCitations) {
    citations = options.customCitations;
  } else {
    if (firstObj) {
      citations.push({
        citation_id: "cit-1",
        ref_kind: "structured_baseline",
        chunk_id: null,
        baseline_ref: firstObj.baseline_ref,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Objectif officiel repris du référentiel structuré approuvé.",
      });
    }
    if (pdmChunk) {
      citations.push({
        citation_id: "cit-2",
        ref_kind: "retrieved_chunk",
        chunk_id: pdmChunk.chunk_id,
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "competencies",
        claim: "Compétences officielles confirmées par le fragment PDM.",
      });
      if (options?.duplicateChunkCitations) {
        citations.push({
          citation_id: "cit-2-dup",
          ref_kind: "retrieved_chunk",
          chunk_id: pdmChunk.chunk_id,
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "activities",
          claim: "Compétences officielles confirmées par le fragment PDM.",
        });
      }
    }
    if (pedChunk) {
      citations.push({
        citation_id: "cit-3",
        ref_kind: "retrieved_chunk",
        chunk_id: pedChunk.chunk_id,
        baseline_ref: null,
        claim_type: "pedagogical_guidance",
        target_section: "methods",
        claim: "Orientation méthodologique du guide pédagogique officiel.",
      });
    }
    if (evalChunk) {
      citations.push({
        citation_id: "cit-4",
        ref_kind: "retrieved_chunk",
        chunk_id: evalChunk.chunk_id,
        baseline_ref: null,
        claim_type: "evaluation_guidance",
        target_section: "assessment",
        claim: "Critères issus du guide d'évaluation officiel.",
      });
    }
    if (enrichChunk) {
      citations.push({
        citation_id: "cit-5",
        ref_kind: "retrieved_chunk",
        chunk_id: enrichChunk.chunk_id,
        baseline_ref: null,
        claim_type: "instructor_enrichment",
        target_section: "activities",
        claim: "Adaptation contextuelle de l'enrichissement Formateur approuvé.",
      });
    }
  }

  const total = tpl.planned_minutes;
  const d1 = Math.max(1, Math.floor(total / 3));
  const d2 = total - d1;

  return {
    schema_version: "1.0",
    title: tpl.title,
    description: "Plan pédagogique structuré élaboré pour vérification complète du pipeline.",
    learner_level: "Technicien spécialisé",
    delivery_type: tpl.delivery_type,
    prerequisites: ["Notions de base du module."],
    learning_objectives: [
      {
        objective_id: "obj-1",
        statement:
          firstObj?.official_text ?? "Appliquer les exigences officielles de la séance cible.",
        proposed_classification: firstObj ? "official_requirement" : "officially_derived",
        competency_codes: compCodes.length > 0 ? compCodes : ["C1"],
        supporting_citation_ids: citations[0] ? [String(citations[0].citation_id)] : [],
      },
    ],
    competency_codes: compCodes.length > 0 ? compCodes : ["C1"],
    pedagogical_methods: [
      {
        method_id: "m-1",
        name: "Exposé interactif",
        rationale: "Clarifie les étapes clés avant la mise en pratique.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Introduction et mise en contexte",
        phase: "introduction",
        duration_minutes: d1,
        description: "Présentation des objectifs et rappel des règles de sécurité.",
        method_id: "m-1",
        instructor_role: "Expose les consignes et vérifie les prérequis.",
        learner_activity: "Prend connaissance des objectifs et prépare le poste.",
        competency_codes: compCodes.length > 0 ? compCodes : ["C1"],
        resource_ids: [],
      },
      {
        order: 2,
        title: "Pratique guidée et bilan formatif",
        phase: "guided_practice",
        duration_minutes: d2,
        description: "Application pratique accompagnée avec vérification des critères.",
        method_id: "m-1",
        instructor_role: "Accompagne et évalue les réalisations en continu.",
        learner_activity: "Réalise les manipulations attendues et restitue le bilan.",
        competency_codes: compCodes.length > 0 ? compCodes : ["C1"],
        resource_ids: [],
      },
    ],
    resources: [],
    safety_instructions: ["Respecter les règles de sécurité atelier."],
    assessment_approach: {
      summary: "Vérification formative continue des critères officiels attendus.",
      methods: ["formative_check"],
      evaluation_criteria_codes: critCodes,
      observable_evidence: ["Exécution conforme sans erreur critique."],
    },
    source_references: citations,
    uncertainties_or_gaps: [],
  };
}

function makePlanMeta() {
  return {
    workflow: "pedagogical_plan_generation",
    provider: "mock",
    model: "mock-plan-v1",
    runtime_version: "mock-1.0",
    is_mock: true,
    prompt_version: "pedagogical_plan_generation.v1",
    schema_version: "1.0",
  };
}

async function* streamRepairableFrame(input: EnginePlanWorkflowInput): AsyncIterable<NdjsonStreamFrameV11> {
  yield {
    frame_schema_version: "1.1",
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    seq: 0,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
    emitted_at: new Date().toISOString(),
    frame_type: "result",
    payload: {
      status: "failed",
      data: {
        raw_output: '{"schema_version":"1.0","title":"Incomplet"}',
        validation_error: "Missing required fields",
      },
      sources: [],
      grounded_citations: [],
      warnings: [],
      metadata: makePlanMeta(),
      error_code: "SCHEMA_VALIDATION_REPAIRABLE",
      error_message: "Sortie structurée invalide, réparation requise.",
    },
  };
}

async function* streamFailureResultFrame(
  input: EnginePlanWorkflowInput,
  errorCode: string,
  data: Record<string, unknown> = {},
): AsyncIterable<NdjsonStreamFrameV11> {
  yield {
    frame_schema_version: "1.1",
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    seq: 0,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
    emitted_at: new Date().toISOString(),
    frame_type: "result",
    payload: {
      status: "failed",
      data,
      sources: [],
      grounded_citations: [],
      warnings: [],
      metadata: makePlanMeta(),
      error_code: errorCode,
      error_message: `Failure frame: ${errorCode}`,
    },
  };
}

async function* streamValidPlanFrames(
  input: EnginePlanWorkflowInput,
  options?: {
    customCitations?: Array<Record<string, unknown>>;
    duplicateChunkCitations?: boolean;
  },
): AsyncIterable<NdjsonStreamFrameV11> {
  const planOutput = buildValidWirePlan(input, options);
  const warnings =
    input.mode === "repair"
      ? [
          {
            code: "STRUCTURED_OUTPUT_REPAIRED",
            message: "Réparation bornée appliquée.",
            requires_instructor_review: true,
          },
        ]
      : [];
  const status = input.mode === "repair" ? ("needs_review" as const) : ("success" as const);
  const now = new Date().toISOString();

  yield {
    frame_schema_version: "1.1",
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    seq: 0,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:0:model_validated`,
    emitted_at: now,
    frame_type: "event",
    payload: {
      event: input.mode === "repair" ? "bounded_repair_succeeded" : "model_output_validated",
      details: { mode: input.mode, provider: "mock", model: "mock-plan-v1", is_mock: true },
    },
  };
  yield {
    frame_schema_version: "1.1",
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    seq: 1,
    dedupe_key: `e${input.retry_epoch}:cp:model_output_validated`,
    emitted_at: now,
    frame_type: "checkpoint",
    payload: {
      checkpoint_key: "model_output_validated",
      checkpoint_order: 3,
      state: { planOutput, served_model: "mock-plan-v1", warnings },
    },
  };
  yield {
    frame_schema_version: "1.1",
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    seq: 2,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
    emitted_at: now,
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
      metadata: makePlanMeta(),
    },
  };
}

interface KsFixture {
  subjectId: string;
  otherSubjectId: string;
  cv1Id: string;
  cv2Id: string;
  seqId: string;
  templateId: string;
  pinnedAmendmentId: string;
  compatAmendmentId: string;
  compatId: string;
  excludedAmendmentId: string;
  excludedAmendmentChunkId: string;
  otherSubjectAmendmentId: string;
  docVersionIds: Record<SourceCategory, string>;
}

describe("Ticket 08 — Slice 4A.3 Mandatory Matrices: H1-A (H1-T1..H1-T7 & H1-T3a..H1-T3j), H2-A (H2-T1..H2-T6), and R1 Adversarial (R1-T1..R1-T8) under real ipa_worker", () => {
  let dbs: FourRoleTestDbs;
  let formateurId: string;
  let workerEnv: WorkerConfigEnv;

  beforeAll(async () => {
    dbs = createFourRoleTestDbs();
    const user = await createTestUser(dbs.ownerDb, {
      name: "Formateur KS Adversarial",
      username: `formateur_ks_${randomUUID().slice(0, 8)}`,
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
    await setRuntimeKillSwitch(true);
  });

  afterAll(async () => {
    await dbs.close();
  });

  async function setRuntimeKillSwitch(enabled: boolean): Promise<void> {
    await dbs.ownerDb
      .insert(aiRuntimeSettings)
      .values({ id: 1, aiEnabled: enabled, updatedBy: formateurId, reason: null })
      .onConflictDoUpdate({
        target: aiRuntimeSettings.id,
        set: { aiEnabled: enabled, updatedBy: formateurId, reason: null, updatedAt: sql`now()` },
      });
  }

  async function takeOutboxSnapshot(jobId: string): Promise<OutboxSnapshot> {
    const outboxRows = await dbs.ownerDb
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.backgroundJobId, jobId));
    const [job] = await dbs.ownerDb
      .select({ dispatchSeq: backgroundJobs.dispatchSeq })
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, jobId));
    return {
      totalRows: outboxRows.length,
      pendingRows: outboxRows.filter((r) => r.status === "pending").length,
      maxDispatchSeq: outboxRows.reduce((m, r) => Math.max(m, r.dispatchSeq), 0),
      jobDispatchSeq: job?.dispatchSeq ?? 0,
    };
  }

  async function assertTerminalOutboxUnchanged(
    runId: string,
    jobId: string,
    before: OutboxSnapshot,
    deps: PlanCapableAiWorkerDeps,
    queue: MemoryQueue,
  ): Promise<void> {
    const after = await takeOutboxSnapshot(jobId);
    expect(after.totalRows).toBe(before.totalRows);
    expect(after.pendingRows).toBe(before.pendingRows);
    expect(after.maxDispatchSeq).toBe(before.maxDispatchSeq);
    expect(after.jobDispatchSeq).toBe(before.jobDispatchSeq);

    // Subsequent outbox sweep must enqueue ZERO new BullMQ jobs for this terminal run
    await setRuntimeKillSwitch(true);
    await publishPendingOutboxBatch(deps, { limit: 100 });
    expect(queue.jobs.filter((j) => j.jobId.startsWith(`${runId}:`))).toHaveLength(0);
  }

  async function seedFixture(): Promise<KsFixture> {
    const subjectId = randomUUID();
    const otherSubjectId = randomUUID();
    const cv1Id = randomUUID();
    const cv2Id = randomUUID();
    const otherCvId = randomUUID();
    const mod1Id = randomUUID();
    const modId = randomUUID();
    const seqId = randomUUID();
    const seanceId = randomUUID();
    const templateId = randomUUID();
    const pinnedAmendmentId = randomUUID();
    const compatAmendmentId = randomUUID();
    const compatId = randomUUID();
    const excludedAmendmentId = randomUUID();
    const otherSubjectAmendmentId = randomUUID();

    await dbs.ownerClient`
      INSERT INTO public.subjects (id, code, name, target_audience, planned_hours, created_by)
      VALUES
        (${subjectId}::uuid, ${`KS_${randomUUID().slice(0, 6)}`}, 'Module KS', 'Techniciens', 100, ${formateurId}::uuid),
        (${otherSubjectId}::uuid, ${`OT_${randomUUID().slice(0, 6)}`}, 'Autre Matière', 'Techniciens', 60, ${formateurId}::uuid)
    `;

    // Other subject approved cv + amendment (for R1-T2 cross-subject test)
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${otherCvId}::uuid, ${otherSubjectId}::uuid, 1, 'draft', ${sha256(otherCvId)})
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${otherCvId}::uuid
    `;
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES (
        ${otherSubjectAmendmentId}::uuid, ${otherSubjectId}::uuid, 1, ${otherCvId}::uuid, 'addition', 'formateur',
        'Amendement autre matière', 'Contenu étranger.', 'Autre matière',
        '[{"scopeType":"module","moduleCode":"M01","label":"M01"}]'::jsonb,
        'draft', ${formateurId}::uuid
      )
    `;
    await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${otherSubjectAmendmentId}::uuid`;
    await dbs.ownerClient`
      UPDATE public.instructor_amendments SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
      WHERE id = ${otherSubjectAmendmentId}::uuid
    `;

    // cv1 approved -> compatAmendment -> superseded
    await dbs.ownerClient`
      INSERT INTO public.curriculum_versions (id, subject_id, version_number, status, source_set_hash)
      VALUES (${cv1Id}::uuid, ${subjectId}::uuid, 1, 'draft', ${sha256(cv1Id)})
    `;
    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, code, title, planned_hours, sort_order)
      VALUES (${mod1Id}::uuid, ${cv1Id}::uuid, 'M01', 'Module v1', 100, 0)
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
        'Enrichissement compatible v1', 'Cas terrain compatible M01 SEQ01.', 'Adaptation',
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
          title: { value: "Systèmes électriques", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
          plannedHours: { value: 100, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
          objectives: [
            { value: "Diagnostiquer un circuit de commande industriel en toute sécurité.", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          ],
          competencyCodes: [{ value: "C1", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] }],
          evaluationCriteriaCodes: [{ value: "CE1", confidence: "high", references: [{ documentId: docIds.guide_evaluation, documentVersionId: docVersionIds.guide_evaluation, location: "Page 1" }] }],
        },
      ],
      sequences: [
        {
          moduleCode: { value: "M01", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          code: { value: "SEQ01", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          title: { value: "Câblage de commande", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          plannedHours: { value: 25, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          objectives: [
            { value: "Réaliser un câblage de démarrage moteur conforme au schéma normalisé.", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] },
          ],
          competencyCodes: [{ value: "C1", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] }],
          seances: [
            {
              title: { value: "Démarrage direct", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] },
              plannedMinutes: { value: 60, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 3" }] },
            },
          ],
        },
      ],
      competencies: [
        {
          code: { value: "C1", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          description: { value: "Câbler et contrôler un circuit de commande", confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 2" }] },
          origin: "official",
          moduleNumber: "M01",
        },
      ],
      evaluationCriteria: [
        {
          code: { value: "CE1", confidence: "high", references: [{ documentId: docIds.guide_evaluation, documentVersionId: docVersionIds.guide_evaluation, location: "Page 1" }] },
          description: { value: "Fonctionnement conforme aux tests de continuité", confidence: "high", references: [{ documentId: docIds.guide_evaluation, documentVersionId: docVersionIds.guide_evaluation, location: "Page 1" }] },
          moduleNumber: "M01",
        },
      ],
      approvedTotalsHours: { value: 100, confidence: "high", references: [{ documentId: docIds.pdm, documentVersionId: docVersionIds.pdm, location: "Page 1" }] },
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
      await dbs.ownerClient`
        INSERT INTO public.curriculum_version_sources (curriculum_version_id, source_document_version_id)
        VALUES (${cv2Id}::uuid, ${docVersionIds[cat]}::uuid)
      `;
    }

    await dbs.ownerClient`
      INSERT INTO public.modules (id, curriculum_version_id, module_number, normalized_module_number, code, title, planned_hours, sort_order)
      VALUES (${modId}::uuid, ${cv2Id}::uuid, 'M01', 'M1', 'M01', 'Systèmes électriques', 100, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.sequences (id, module_id, code, title, planned_hours, sort_order)
      VALUES (${seqId}::uuid, ${modId}::uuid, 'SEQ01', 'Câblage de commande', 25, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.seances (id, sequence_id, title, planned_minutes, sort_order)
      VALUES (${seanceId}::uuid, ${seqId}::uuid, 'Démarrage direct', 60, 0)
    `;
    await dbs.ownerClient`
      INSERT INTO public.competencies (curriculum_version_id, subject_id, code, description, origin)
      VALUES (${cv2Id}::uuid, ${subjectId}::uuid, 'C1', 'Câbler et contrôler un circuit de commande', 'official')
    `;
    await dbs.ownerClient`
      INSERT INTO public.evaluation_criteria (curriculum_version_id, code, description)
      VALUES (${cv2Id}::uuid, 'CE1', 'Fonctionnement conforme aux tests de continuité')
    `;
    await dbs.ownerClient`
      INSERT INTO public.curriculum_source_links (curriculum_version_id, field_path, document_version_id, location)
      VALUES
        (${cv2Id}::uuid, 'modules[0].title', ${docVersionIds.pdm}::uuid, 'Page 1'),
        (${cv2Id}::uuid, 'sequences[0].title', ${docVersionIds.pdm}::uuid, 'Page 2'),
        (${cv2Id}::uuid, 'sequences[0].seances[0].plannedMinutes', ${docVersionIds.pdm}::uuid, 'Page 3')
    `;
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'approved', approved_by = ${formateurId}::uuid, approved_at = now()
      WHERE id = ${cv2Id}::uuid
    `;

    // Pinned in-scope amendment, excluded-sequence amendment (R1-T1), and compat binding
    await dbs.ownerClient`
      INSERT INTO public.instructor_amendments (
        id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
        title, content, reason, affected_sessions, lifecycle_status, author_id
      ) VALUES
        (
          ${pinnedAmendmentId}::uuid, ${subjectId}::uuid, 1, ${cv2Id}::uuid, 'addition', 'formateur',
          'Astuce câblage SEQ01', 'Vérifier le repérage des bornes avant mise sous tension.', 'Sécurité atelier',
          '[{"scopeType":"sequence","moduleCode":"M01","sequenceCode":"SEQ01","label":"SEQ01"}]'::jsonb,
          'draft', ${formateurId}::uuid
        ),
        (
          ${excludedAmendmentId}::uuid, ${subjectId}::uuid, 1, ${cv2Id}::uuid, 'addition', 'formateur',
          'Note autre séquence SEQ99', 'Contenu strictement réservé à la séquence SEQ99.', 'Hors séance cible',
          '[{"scopeType":"sequence","moduleCode":"M01","sequenceCode":"SEQ99","label":"SEQ99"}]'::jsonb,
          'draft', ${formateurId}::uuid
        )
    `;
    for (const id of [pinnedAmendmentId, excludedAmendmentId]) {
      await dbs.ownerClient`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${id}::uuid`;
      await dbs.ownerClient`
        UPDATE public.instructor_amendments SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
        WHERE id = ${id}::uuid
      `;
    }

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
        ${`KS_${randomUUID().slice(0, 6)}`}, 'Démarrage direct', 'Séance démarrage direct',
        60, 'mixed', ${formateurId}::uuid
      )
    `;

    const lease = await claimManifestIndexingLease(dbs.workerDb, {
      subjectId,
      leaseOwner: "test-ks-indexer",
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
          content: "Programme d'études M01 SEQ01 C1 : câblage de démarrage moteur conforme.",
          contentSha256: sha256(`ks-pdm-${subjectId}`),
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
          pageNumber: 3,
          section: "Méthodes M01",
          location: "Page 3",
          content: "Guide pédagogique M01 SEQ01 : démonstration pas à pas puis câblage guidé.",
          contentSha256: sha256(`ks-ped-${subjectId}`),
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
          content: "Guide d'évaluation CE1 : contrôle de continuité hors tension puis essai fonctionnel.",
          contentSha256: sha256(`ks-eval-${subjectId}`),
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
          section: "Astuce câblage SEQ01",
          location: "Amendement v1 — Astuce câblage SEQ01",
          content: "Enrichissement Formateur M01 SEQ01 : repérage des bornes avant mise sous tension.",
          contentSha256: sha256(`ks-enr-pin-${subjectId}`),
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
          section: "Enrichissement compatible v1",
          location: "Amendement v1 — Enrichissement compatible v1",
          content: "Enrichissement compatible M01 SEQ01 : exemple coffret pédagogique.",
          contentSha256: sha256(`ks-enr-cmp-${subjectId}`),
          metadataJson: {},
        },
        embedding: makeVector(5),
      },
      {
        chunk: {
          origin: "instructor_defined",
          sourceKind: "instructor_amendment",
          documentVersionId: null,
          documentCategory: null,
          amendmentId: excludedAmendmentId,
          amendmentKind: "addition",
          pinnedCurriculumVersionId: cv2Id,
          visibility: "formateur",
          chunkIndex: 0,
          elementKind: "amendment",
          pageNumber: null,
          section: "Note autre séquence SEQ99",
          location: "Amendement v1 — Note autre séquence SEQ99",
          content: "Enrichissement Formateur SEQ99 hors périmètre de SEQ01.",
          contentSha256: sha256(`ks-enr-exc-${subjectId}`),
          metadataJson: {},
        },
        embedding: makeVector(6),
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

    const [excludedChunkRow] = await dbs.ownerClient<Array<{ id: string }>>`
      SELECT id::text AS id FROM public.source_chunks
      WHERE subject_id = ${subjectId}::uuid AND amendment_id = ${excludedAmendmentId}::uuid
      LIMIT 1
    `;

    return {
      subjectId,
      otherSubjectId,
      cv1Id,
      cv2Id,
      seqId,
      templateId,
      pinnedAmendmentId,
      compatAmendmentId,
      compatId,
      excludedAmendmentId,
      excludedAmendmentChunkId: excludedChunkRow!.id,
      otherSubjectAmendmentId,
      docVersionIds,
    };
  }

  async function enqueueRun(
    fx: KsFixture,
    options?: {
      includeEnrichment?: boolean;
      maxAttempts?: number;
      publishInitialOutbox?: boolean;
    },
  ): Promise<{ runId: string; jobId: string }> {
    const runId = randomUUID();
    const jobId = randomUUID();
    const maxAttempts = options?.maxAttempts ?? 3;
    const inputRefsJson = {
      planInputs: { includeEnrichment: options?.includeEnrichment ?? true },
      parentVersionId: null,
      mockScenario: null,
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

    const publishedAt = options?.publishInitialOutbox ? new Date().toISOString() : null;
    await dbs.apiClient`
      INSERT INTO public.job_outbox (
        background_job_id, run_id, retry_epoch, dispatch_seq, queue_name,
        job_name, bullmq_job_id, payload_json, status, published_at
      ) VALUES (
        ${jobId}::uuid, ${runId}::uuid, 1, 1, 'ai-runs', 'pedagogical_plan_generation',
        ${`${runId}:e1:a1`},
        ${JSON.stringify({ runId, retryEpoch: 1, workflow: "pedagogical_plan_generation" })}::jsonb,
        ${options?.publishInitialOutbox ? "published" : "pending"},
        ${publishedAt}::timestamptz
      )
    `;

    return { runId, jobId };
  }

  function makeClient(handlers?: {
    onHealth?: () => Promise<EngineHealthSnapshot>;
    onPlan?: (input: EnginePlanWorkflowInput) => AsyncIterable<NdjsonStreamFrameV11>;
  }): {
    client: PlanWorkflowEngineClient;
    healthCalls: number[];
    embedCalls: number[];
    planCalls: EnginePlanWorkflowInput[];
  } {
    const healthCalls: number[] = [];
    const embedCalls: number[] = [];
    const planCalls: EnginePlanWorkflowInput[] = [];

    const client: PlanWorkflowEngineClient = {
      async getHealth(): Promise<EngineHealthSnapshot> {
        healthCalls.push(Date.now());
        if (handlers?.onHealth) {
          return handlers.onHealth();
        }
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
        // Unused
      },
      executePlanWorkflow(input: EnginePlanWorkflowInput): AsyncIterable<NdjsonStreamFrameV11> {
        planCalls.push(input);
        if (handlers?.onPlan) {
          return handlers.onPlan(input);
        }
        return streamValidPlanFrames(input);
      },
    };
    return { client, healthCalls, embedCalls, planCalls };
  }

  function makeDeps(
    client: PlanWorkflowEngineClient,
    options?: {
      envOverride?: Partial<WorkerConfigEnv>;
      db?: Db;
      logger?: PlanCapableAiWorkerDeps["logger"];
      queue?: MemoryQueue;
    },
  ): PlanCapableAiWorkerDeps {
    return {
      env: { ...workerEnv, ...(options?.envOverride ?? {}) },
      db: options?.db ?? dbs.workerDb,
      logger: options?.logger ?? silentLogger,
      aiEngineClient: client,
      aiQueue: options?.queue ?? new MemoryQueue(),
    };
  }

  // ===========================================================================
  // H1-A & H1-T3 MANDATORY ACCEPTANCE MATRIX
  // ===========================================================================

  it("H1-T1: Kill Switch OFF before repair claim defers from CP #1 WITHOUT committing schema_repair_claimed or sending repair HTTP; re-enable resumes cleanly", async () => {
    const fx = await seedFixture();
    const { runId, jobId } = await enqueueRun(fx, { publishInitialOutbox: true });
    const { client, embedCalls, planCalls } = makeClient({
      onPlan(input) {
        if (input.mode === "generate") return streamRepairableFrame(input);
        return streamValidPlanFrames(input);
      },
    });

    const hooks: ProcessJobHooks = {
      async beforeRepairClaimCheck() {
        await setRuntimeKillSwitch(false);
      },
    };

    const res1 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1, hooks });
    expect(res1).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });
    expect(planCalls.map((c) => c.mode)).toEqual(["generate"]);

    const cpsAfterDefer = await dbs.ownerDb
      .select()
      .from(aiRunCheckpoints)
      .where(eq(aiRunCheckpoints.runId, runId));
    expect(cpsAfterDefer.map((c) => c.checkpointKey)).toEqual(["context_snapshot_assembled"]);

    const [jobAfterDefer] = await dbs.ownerDb
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, jobId));
    expect(jobAfterDefer?.status).toBe("queued");
    expect(jobAfterDefer?.attempts).toBe(1); // H2-A: never decremented/reset

    // Re-enable Kill Switch -> resumes from CP #1 (0 re-embeds) and completes repair cleanly!
    await setRuntimeKillSwitch(true);
    const res2 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
    expect(res2).toEqual({ outcome: "completed", status: "needs_review" });
    expect(embedCalls).toEqual([4]); // Zero re-embed on resume
    expect(planCalls.map((c) => c.mode)).toEqual(["generate", "generate", "repair"]);
  });

  it("H1-T1b: Python AI_DISABLED in mode = 'generate' before schema_repair_claimed (both ResultFrameV11 & thrown) follows ordinary deferral, preserves CP #1 & attempts, no CP #2, no run_failed", async () => {
    for (const delivery of ["frame", "thrown"] as const) {
      const fx = await seedFixture();
      const { runId, jobId } = await enqueueRun(fx, { publishInitialOutbox: true });
      const { client } = makeClient({
        onPlan(input) {
          if (delivery === "thrown") {
            throw new AiEngineRequestError("AI_DISABLED", "Engine disabled", 503, false);
          }
          return streamFailureResultFrame(input, "AI_DISABLED");
        },
      });

      const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });

      const cps = await dbs.ownerDb
        .select()
        .from(aiRunCheckpoints)
        .where(eq(aiRunCheckpoints.runId, runId));
      expect(cps.map((c) => c.checkpointKey)).toEqual(["context_snapshot_assembled"]);

      const [job] = await dbs.ownerDb.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId));
      expect(job?.status).toBe("queued");
      expect(job?.attempts).toBe(1);

      const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
      expect(events.some((e) => e.event === "execution_deferred_ai_disabled")).toBe(true);
      expect(events.some((e) => e.event === "run_failed")).toBe(false);

      // Harness-aware outbox check: since initial row was published, deferral inserted a new pending row
      const outboxRows = await dbs.ownerDb
        .select()
        .from(jobOutbox)
        .where(eq(jobOutbox.backgroundJobId, jobId));
      expect(outboxRows.some((r) => r.status === "pending" && r.dispatchSeq === 2)).toBe(true);
    }
  });

  it("H1-T2 & H1-T6: Kill Switch ON commits schema_repair_claimed (order 2) durably in PG BEFORE repair executes, then persists CP #3 and plan consistently", async () => {
    const fx = await seedFixture();
    const { runId } = await enqueueRun(fx);
    let cp2ObservedBeforeRepair = false;

    const { client } = makeClient({
      onPlan(input) {
        if (input.mode === "generate") return streamRepairableFrame(input);
        return (async function* () {
          // Separate DB connection observes committed CP #2 BEFORE repair streams a single frame!
          const rows = await dbs.ownerDb
            .select()
            .from(aiRunCheckpoints)
            .where(
              and(
                eq(aiRunCheckpoints.runId, runId),
                eq(aiRunCheckpoints.checkpointKey, "schema_repair_claimed"),
              ),
            );
          cp2ObservedBeforeRepair = rows.length === 1 && rows[0]?.checkpointOrder === 2;
          yield* streamValidPlanFrames(input);
        })();
      },
    });

    const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
    expect(res).toEqual({ outcome: "completed", status: "needs_review" });
    expect(cp2ObservedBeforeRepair).toBe(true);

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
  });

  it("H1-T3a: Node-side OFF at final decision point after schema_repair_claimed commits -> 0 repair call, terminal SCHEMA_VALIDATION_FAILED + disableReasons=['runtime_disabled'], snapshot-relative outbox unchanged", async () => {
    const fx = await seedFixture();
    const { runId, jobId } = await enqueueRun(fx);
    const { client, planCalls } = makeClient({
      onPlan(input) {
        if (input.mode === "generate") return streamRepairableFrame(input);
        return streamValidPlanFrames(input);
      },
    });

    let snapshotBeforeDecision!: OutboxSnapshot;
    const hooks: ProcessJobHooks = {
      async afterRepairClaimCommitted() {
        snapshotBeforeDecision = await takeOutboxSnapshot(jobId);
        await setRuntimeKillSwitch(false);
      },
    };

    const queue = new MemoryQueue();
    const deps = makeDeps(client, { queue });
    const res = await processAiRunJob(deps, { runId, retryEpoch: 1, hooks });
    expect(res).toEqual({ outcome: "failed", status: "failed" });
    expect(planCalls.map((c) => c.mode)).toEqual(["generate"]); // ZERO repair call!

    const cps = await dbs.ownerDb
      .select()
      .from(aiRunCheckpoints)
      .where(eq(aiRunCheckpoints.runId, runId));
    expect(cps.map((c) => c.checkpointKey).sort()).toEqual([
      "context_snapshot_assembled",
      "schema_repair_claimed",
    ]);

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    const [job] = await dbs.ownerDb.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId));
    expect(run?.status).toBe("failed");
    expect(run?.errorCode).toBe("SCHEMA_VALIDATION_FAILED");
    expect(job?.status).toBe("failed");
    expect(job?.lastError).toBe("SCHEMA_VALIDATION_FAILED");

    const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
    expect(events.some((e) => e.event === "execution_deferred_ai_disabled")).toBe(false);
    const failedEvent = events.find((e) => e.event === "run_failed");
    expect(failedEvent?.payload.disableReasons).toEqual(["runtime_disabled"]);

    await assertTerminalOutboxUnchanged(runId, jobId, snapshotBeforeDecision, deps, queue);
  });

  it("H1-T3b, H1-T3c & H1-T3d: Sequential ordering (Health completes BEFORE fresh DB read), static AI_ENABLED=false short-circuit (0 Health calls), transition during Health observed, and ZERO intervening awaited calls", async () => {
    // Part 1 (H1-T3b + H1-T3c + H1-T3d OFF path): Flip Kill Switch OFF inside getHealth() -> observed by subsequent DB read -> immediate terminal TX with zero intervening calls
    {
      const fx = await seedFixture();
      const { runId, jobId } = await enqueueRun(fx);
      let tracking = false;
      const callLog: string[] = [];

      const instrumentedDb = new Proxy(dbs.workerDb, {
        get(target, prop, receiver) {
          if (prop === "select") {
            return (...args: unknown[]) => {
              if (tracking) callLog.push("db:select");
              return (target.select as (...a: unknown[]) => unknown)(...args);
            };
          }
          if (prop === "transaction") {
            return (...args: unknown[]) => {
              if (tracking) callLog.push("db:transaction");
              return (target.transaction as (...a: unknown[]) => unknown)(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      const instrumentedLogger = new Proxy(silentLogger, {
        get(target, prop, receiver) {
          if (prop === "info" || prop === "warn" || prop === "error" || prop === "debug") {
            return (...args: unknown[]) => {
              if (tracking) callLog.push(`log:${String(prop)}`);
              return (target[prop] as (...a: unknown[]) => unknown)(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      const { client, planCalls } = makeClient({
        async onHealth() {
          if (tracking) {
            callLog.push("health:start");
            // H1-T3c: Flip Kill Switch OFF DURING Health check
            await setRuntimeKillSwitch(false);
            callLog.push("health:end");
          }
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
        onPlan(input) {
          if (tracking) callLog.push(`engine:plan:${input.mode}`);
          if (input.mode === "generate") return streamRepairableFrame(input);
          return streamValidPlanFrames(input);
        },
      });

      const hooks: ProcessJobHooks = {
        async afterRepairClaimCommitted() {
          tracking = true;
        },
      };

      const res = await processAiRunJob(
        makeDeps(client, { db: instrumentedDb, logger: instrumentedLogger }),
        { runId, retryEpoch: 1, hooks },
      );
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls.map((c) => c.mode)).toEqual(["generate"]);

      // H1-T3b + H1-T3d exact call sequence: health:start -> health:end -> db:select -> db:transaction (zero intervening calls!)
      expect(callLog).toEqual(["health:start", "health:end", "db:select", "db:transaction"]);

      const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
      const failedEvent = events.find((e) => e.event === "run_failed");
      expect(failedEvent?.payload.disableReasons).toEqual(["runtime_disabled"]);

      const [job] = await dbs.ownerDb.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId));
      expect(job?.status).toBe("failed");
    }

    // Part 2 (H1-T3d ON path): Zero intervening calls between final db:select and engine:plan:repair
    {
      await setRuntimeKillSwitch(true);
      const fx = await seedFixture();
      const { runId } = await enqueueRun(fx);
      let tracking = false;
      const callLog: string[] = [];

      const instrumentedDb = new Proxy(dbs.workerDb, {
        get(target, prop, receiver) {
          if (prop === "select") {
            return (...args: unknown[]) => {
              if (tracking) callLog.push("db:select");
              return (target.select as (...a: unknown[]) => unknown)(...args);
            };
          }
          if (prop === "transaction") {
            return (...args: unknown[]) => {
              if (tracking) callLog.push("db:transaction");
              return (target.transaction as (...a: unknown[]) => unknown)(...args);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });

      const { client } = makeClient({
        async onHealth() {
          if (tracking) {
            callLog.push("health:start");
            callLog.push("health:end");
          }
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
        onPlan(input) {
          if (tracking) callLog.push(`engine:plan:${input.mode}`);
          if (input.mode === "generate") return streamRepairableFrame(input);
          return streamValidPlanFrames(input);
        },
      });

      const hooks: ProcessJobHooks = {
        async afterRepairClaimCommitted() {
          tracking = true;
        },
      };

      const res = await processAiRunJob(makeDeps(client, { db: instrumentedDb }), {
        runId,
        retryEpoch: 1,
        hooks,
      });
      expect(res).toEqual({ outcome: "completed", status: "needs_review" });
      expect(callLog.slice(0, 4)).toEqual([
        "health:start",
        "health:end",
        "db:select",
        "engine:plan:repair",
      ]);
    }

    // Part 3 (H1-T3b static AI_ENABLED = false short-circuit): zero Health call after repair claim
    {
      await setRuntimeKillSwitch(true);
      const fx = await seedFixture();
      const { runId } = await enqueueRun(fx);
      const mutableEnv: WorkerConfigEnv = { ...workerEnv, AI_ENABLED: true };
      let healthCallsAfterClaim = 0;
      let afterClaim = false;

      const { client, planCalls } = makeClient({
        async onHealth() {
          if (afterClaim) healthCallsAfterClaim += 1;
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
        onPlan(input) {
          if (input.mode === "generate") return streamRepairableFrame(input);
          return streamValidPlanFrames(input);
        },
      });

      const hooks: ProcessJobHooks = {
        async afterRepairClaimCommitted() {
          afterClaim = true;
          mutableEnv.AI_ENABLED = false;
        },
      };

      const deps: PlanCapableAiWorkerDeps = {
        env: mutableEnv,
        db: dbs.workerDb,
        logger: silentLogger,
        aiEngineClient: client,
        aiQueue: new MemoryQueue(),
      };
      const res = await processAiRunJob(deps, { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      expect(healthCallsAfterClaim).toBe(0);
      expect(planCalls.map((c) => c.mode)).toEqual(["generate"]);

      const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
      const failedEvent = events.find((e) => e.event === "run_failed");
      expect(failedEvent?.payload.disableReasons).toEqual(["env_api_disabled"]);
    }
  });

  it("H1-T3f & H1-T4: Committed schema_repair_claimed without CP #3 prevents any second automatic repair in the same retry_epoch and terminates immediately as SCHEMA_VALIDATION_FAILED", async () => {
    const fx = await seedFixture();
    const { runId } = await enqueueRun(fx);

    // Pre-commit CP #1 and CP #2 (simulating crash after repair claim commit, before HTTP send)
    await dbs.workerDb.insert(aiRunCheckpoints).values([
      {
        runId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "context_snapshot_assembled",
        checkpointOrder: 1,
        frameSchemaVersion: "1.1",
        stateJson: { subjectId: fx.subjectId },
      },
      {
        runId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "schema_repair_claimed",
        checkpointOrder: 2,
        frameSchemaVersion: "1.1",
        stateJson: { raw_output: "{}", validation_error: "err", claimed_by_attempt: 1 },
      },
    ]);

    const { client, planCalls, embedCalls } = makeClient();
    const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
    expect(res).toEqual({ outcome: "failed", status: "failed" });
    expect(planCalls).toHaveLength(0);
    expect(embedCalls).toHaveLength(0);

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.status).toBe("failed");
    expect(run?.errorCode).toBe("SCHEMA_VALIDATION_FAILED");
  });

  it("H1-T3g: Post-Checkpoint #3 Kill Switch deferral preserves CP #3, skips Stage 3/4/5 while OFF, retains attempts, and resumes with ZERO second LLM call", async () => {
    const fx = await seedFixture();
    const { runId, jobId } = await enqueueRun(fx, { publishInitialOutbox: true });
    const { client, embedCalls, planCalls } = makeClient();

    const hooks: ProcessJobHooks = {
      async afterCheckpointCommitted(key) {
        if (key === "model_output_validated") {
          await setRuntimeKillSwitch(false);
        }
      },
    };

    const res1 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1, hooks });
    expect(res1).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });
    expect(planCalls).toHaveLength(1);
    expect(embedCalls).toEqual([4]);

    // Zero Stage 3/4/5 persistence while OFF
    const versionsWhileOff = await dbs.ownerDb
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
    expect(versionsWhileOff).toHaveLength(0);

    // CP #3 preserved & attempts = 1 (never decremented) + new pending outbox row created
    const [jobWhileOff] = await dbs.ownerDb
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, jobId));
    expect(jobWhileOff?.status).toBe("queued");
    expect(jobWhileOff?.attempts).toBe(1);
    const outboxAfterDefer = await dbs.ownerDb
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.backgroundJobId, jobId));
    expect(outboxAfterDefer.some((r) => r.status === "pending" && r.dispatchSeq === 2)).toBe(true);

    // Re-enable -> resume completes Stage 3/4/5 with ZERO second LLM or embed call, attempts increments to 2
    await setRuntimeKillSwitch(true);
    const res2 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
    expect(res2).toEqual({ outcome: "completed", status: "needs_review" });
    expect(planCalls).toHaveLength(1);
    expect(embedCalls).toEqual([4]);

    const [jobFinal] = await dbs.ownerDb
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, jobId));
    expect(jobFinal?.attempts).toBe(2);
    expect(jobFinal?.status).toBe("completed");
  });

  it("H1-T3h: Python AI_DISABLED in mode = 'repair' after claim (both ResultFrameV11 & thrown) -> terminal SCHEMA_VALIDATION_FAILED + disableReasons=['env_engine_disabled'], zero deferral/requeue", async () => {
    for (const delivery of ["frame", "thrown"] as const) {
      const fx = await seedFixture();
      const { runId, jobId } = await enqueueRun(fx);
      let snap!: OutboxSnapshot;

      const { client } = makeClient({
        onPlan(input) {
          if (input.mode === "generate") return streamRepairableFrame(input);
          if (delivery === "thrown") {
            throw new AiEngineRequestError("AI_DISABLED", "Engine disabled", 503, false);
          }
          return streamFailureResultFrame(input, "AI_DISABLED");
        },
      });

      const hooks: ProcessJobHooks = {
        async afterRepairClaimCommitted() {
          snap = await takeOutboxSnapshot(jobId);
        },
      };

      const queue = new MemoryQueue();
      const deps = makeDeps(client, { queue });
      const res = await processAiRunJob(deps, { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.status).toBe("failed");
      expect(run?.errorCode).toBe("SCHEMA_VALIDATION_FAILED");

      const events = await dbs.ownerDb.select().from(aiRunEvents).where(eq(aiRunEvents.runId, runId));
      expect(events.some((e) => e.event === "execution_deferred_ai_disabled")).toBe(false);
      const failedEvent = events.find((e) => e.event === "run_failed");
      expect(failedEvent?.payload.disableReasons).toEqual(["env_engine_disabled"]);

      await assertTerminalOutboxUnchanged(runId, jobId, snap, deps, queue);
    }
  });

  it("H1-T3i & H1-T5: Transient / ambiguous failures in mode = 'repair' after claim (429, timeout, unreachable, incomplete stream) terminate immediately preserving ADR-05 §4.2 exact error codes with zero requeue", async () => {
    const cases: Array<{
      label: string;
      expectedCode: string;
      failRepair: (input: EnginePlanWorkflowInput) => AsyncIterable<NdjsonStreamFrameV11>;
    }> = [
      {
        label: "429 ResultFrameV11",
        expectedCode: "AI_PROVIDER_RATE_LIMITED",
        failRepair: (input) =>
          streamFailureResultFrame(input, "AI_PROVIDER_RATE_LIMITED", { retry_after_seconds: 5 }),
      },
      {
        label: "thrown timeout",
        expectedCode: "AI_PROVIDER_TIMEOUT",
        failRepair: () => {
          throw new AiEngineRequestError("AI_PROVIDER_TIMEOUT", "Repair timed out", 503, true);
        },
      },
      {
        label: "thrown unreachable",
        expectedCode: "AI_ENGINE_UNREACHABLE",
        failRepair: () => {
          throw new AiEngineRequestError("AI_ENGINE_UNREACHABLE", "Connection reset", 503, true);
        },
      },
      {
        label: "incomplete stream",
        expectedCode: "AI_ENGINE_INCOMPLETE_STREAM",
        failRepair: () =>
          (async function* () {
            // Stream ends with zero result frame
          })(),
      },
    ];

    for (const tc of cases) {
      const fx = await seedFixture();
      const { runId, jobId } = await enqueueRun(fx, { maxAttempts: 3 });
      let snap!: OutboxSnapshot;

      const { client, planCalls } = makeClient({
        onPlan(input) {
          if (input.mode === "generate") return streamRepairableFrame(input);
          return tc.failRepair(input);
        },
      });

      const hooks: ProcessJobHooks = {
        async afterRepairClaimCommitted() {
          snap = await takeOutboxSnapshot(jobId);
        },
      };

      const queue = new MemoryQueue();
      const deps = makeDeps(client, { queue });
      const res = await processAiRunJob(deps, { runId, retryEpoch: 1, hooks });
      expect(res, tc.label).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls.filter((c) => c.mode === "repair"), tc.label).toHaveLength(1);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode, tc.label).toBe(tc.expectedCode);

      await assertTerminalOutboxUnchanged(runId, jobId, snap, deps, queue);
    }
  });

  it("H1-T3j: WORKER_LEASE_EXPIRED redelivery after schema_repair_claimed (attempts < maxAttempts -> redelivered worker terminates under §4.3 without deferral or 2nd repair; attempts == maxAttempts -> WORKER_LEASE_EXPIRED)", async () => {
    // Subcase A: attempts < maxAttempts -> reaper redelivers; even with Kill Switch flipped OFF in afterClaim, redelivered worker terminates as SCHEMA_VALIDATION_FAILED (never deferred!)
    {
      const fx = await seedFixture();
      const { runId, jobId } = await enqueueRun(fx, { maxAttempts: 3 });
      const { client, planCalls } = makeClient({
        onPlan(input) {
          if (input.mode === "generate") return streamRepairableFrame(input);
          return streamValidPlanFrames(input);
        },
      });

      // Crash/lease-expire worker 1 right after schema_repair_claimed commits
      const hooks1: ProcessJobHooks = {
        async afterRepairClaimCommitted() {
          await dbs.ownerClient`
            UPDATE public.background_jobs
            SET lease_expires_at = now() - interval '10 seconds'
            WHERE id = ${jobId}::uuid
          `;
          // Force lease loss on worker 1 by rotating lease_token away before repair dispatch
          await dbs.ownerClient`
            UPDATE public.background_jobs
            SET lease_token = ${randomUUID()}::uuid
            WHERE id = ${jobId}::uuid
          `;
        },
      };

      const deps = makeDeps(client);
      const res1 = await processAiRunJob(deps, { runId, retryEpoch: 1, hooks: hooks1 });
      // Worker 1 failed lease check or lost lease; now reaper redelivers the expired lease!
      expect(["lease_lost", "failed"]).toContain(res1.outcome);

      const reaped = await reapExpiredLeases(deps);
      expect(reaped.requeued).toBe(1);

      // Worker 2 picks up redelivered job; even if Kill Switch flips OFF right after claim,
      // CP #2 without CP #3 MUST terminate under ADR-05 §4.3 (NOT defer!) with 0 repair calls!
      const hooks2: ProcessJobHooks = {
        async afterClaim() {
          await setRuntimeKillSwitch(false);
        },
      };
      const repairCallsBefore = planCalls.filter((c) => c.mode === "repair").length;
      const res2 = await processAiRunJob(deps, { runId, retryEpoch: 1, hooks: hooks2 });
      expect(res2).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls.filter((c) => c.mode === "repair").length).toBe(repairCallsBefore);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.status).toBe("failed");
      expect(run?.errorCode).toBe("SCHEMA_VALIDATION_FAILED");
    }

    await setRuntimeKillSwitch(true);

    // Subcase B: attempts === maxAttempts -> reaper preserves WORKER_LEASE_EXPIRED terminal outcome
    {
      const fx = await seedFixture();
      const { runId, jobId } = await enqueueRun(fx, { maxAttempts: 1 });
      await dbs.ownerClient`
        UPDATE public.background_jobs
        SET status = 'running', attempts = 1, lease_token = ${randomUUID()}::uuid,
            lease_owner = 'crashed-worker', lease_expires_at = now() - interval '10 seconds'
        WHERE id = ${jobId}::uuid
      `;
      await dbs.ownerClient`
        UPDATE public.ai_runs SET status = 'running', attempt_number = 1 WHERE id = ${runId}::uuid
      `;
      await dbs.workerDb.insert(aiRunCheckpoints).values({
        runId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "schema_repair_claimed",
        checkpointOrder: 2,
        frameSchemaVersion: "1.1",
        stateJson: { raw_output: "{}", validation_error: "err", claimed_by_attempt: 1 },
      });

      const { client } = makeClient();
      const reaped = await reapExpiredLeases(makeDeps(client));
      expect(reaped.failed).toBe(1);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.status).toBe("failed");
      expect(run?.errorCode).toBe("WORKER_LEASE_EXPIRED");
    }
  });

  it("H1-T7: Manual recovery (retry_epoch + 1) receives clean checkpoint scope & fresh 1-repair allowance without reusing epoch 1 schema_repair_claimed", async () => {
    const fx = await seedFixture();
    const { runId } = await enqueueRun(fx);
    let epoch = 1;

    const { client, planCalls } = makeClient({
      onPlan(input) {
        if (input.mode === "generate") return streamRepairableFrame(input);
        if (epoch === 1) {
          return streamFailureResultFrame(input, "SCHEMA_VALIDATION_FAILED");
        }
        return streamValidPlanFrames(input);
      },
    });

    const deps = makeDeps(client);
    const r1 = await processAiRunJob(deps, { runId, retryEpoch: 1 });
    expect(r1).toEqual({ outcome: "failed", status: "failed" });

    // Transition failed run to retry_epoch = 2 (mirrors retryAiRun DB state transition)
    epoch = 2;
    await dbs.apiClient`
      UPDATE public.ai_runs
      SET status = 'queued', retry_epoch = 2, attempt_number = 0,
          error_code = NULL, error_message = NULL, completed_at = NULL, rejected_citations_json = '[]'::jsonb
      WHERE id = ${runId}::uuid
    `;
    const job2Id = randomUUID();
    await dbs.apiClient`
      INSERT INTO public.background_jobs (
        id, run_id, retry_epoch, job_type, payload_json, status, attempts, max_attempts, dispatch_seq
      ) VALUES (
        ${job2Id}::uuid, ${runId}::uuid, 2, 'pedagogical_plan_generation',
        ${JSON.stringify({ runId, retryEpoch: 2, workflow: "pedagogical_plan_generation" })}::jsonb,
        'queued', 0, 3, 1
      )
    `;

    const r2 = await processAiRunJob(deps, { runId, retryEpoch: 2 });
    expect(r2).toEqual({ outcome: "completed", status: "needs_review" });
    expect(planCalls.filter((c) => c.retry_epoch === 2).map((c) => c.mode)).toEqual([
      "generate",
      "repair",
    ]);

    const epoch2Cps = await dbs.ownerDb
      .select()
      .from(aiRunCheckpoints)
      .where(and(eq(aiRunCheckpoints.runId, runId), eq(aiRunCheckpoints.retryEpoch, 2)))
      .orderBy(asc(aiRunCheckpoints.checkpointOrder));
    expect(epoch2Cps.map((c) => c.checkpointKey)).toEqual([
      "context_snapshot_assembled",
      "schema_repair_claimed",
      "model_output_validated",
    ]);
  });

  // ===========================================================================
  // H2-A MANDATORY ACCEPTANCE MATRIX (H2-T1 .. H2-T6)
  // ===========================================================================

  it("H2-T1, H2-T2, H2-T3, H2-T4, H2-T5 & H2-T6: Pre-claim 0 attempts, post-claim monotonic attempts, pre-incremented delay formula, dedupe preservation, and zero Migration 0014 / failure_attempts column", async () => {
    // H2-T1: Pre-claim Kill Switch OFF -> 0 attempts consumed
    const fx = await seedFixture();
    const { runId, jobId } = await enqueueRun(fx, { maxAttempts: 5, publishInitialOutbox: true });
    const { client } = makeClient();
    const deps = makeDeps(client);

    await setRuntimeKillSwitch(false);
    const preClaimRes = await processAiRunJob(deps, { runId, retryEpoch: 1 });
    expect(preClaimRes).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });

    const [jobH2T1] = await dbs.ownerDb.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId));
    const [runH2T1] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(jobH2T1?.attempts).toBe(0);
    expect(runH2T1?.attemptNumber).toBe(0);
    expect(jobH2T1?.status).toBe("queued");

    // H2-T2 + H2-T3 + H2-T4 + H2-T5: Post-claim deferral retains attempts (1), next claim increments (2),
    // transient failure uses pre-incremented attempts (2 -> 4s), monotonic attempts never decremented, dedupe keys unique
    await setRuntimeKillSwitch(true);
    const rDefer = await processAiRunJob(deps, {
      runId,
      retryEpoch: 1,
      hooks: {
        async afterCheckpointCommitted(key) {
          if (key === "context_snapshot_assembled") {
            await setRuntimeKillSwitch(false);
          }
        },
      },
    });
    expect(rDefer).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });
    const [jobAfterPostClaimDefer] = await dbs.ownerDb
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, jobId));
    expect(jobAfterPostClaimDefer?.attempts).toBe(1);

    // Re-enable and inject a transient failure on attempt 2 (null Retry-After -> delay = min(30, 2**2) = 4s)
    await setRuntimeKillSwitch(true);
    await dbs.ownerDb
      .update(jobOutbox)
      .set({ status: "published", publishedAt: sql`now()` })
      .where(eq(jobOutbox.backgroundJobId, jobId));

    const { client: flakyClient } = makeClient({
      onPlan() {
        throw new AiEngineRequestError("AI_PROVIDER_TIMEOUT", "Transient timeout", 503, true, null);
      },
    });
    const rRetry = await processAiRunJob(makeDeps(flakyClient), { runId, retryEpoch: 1 });
    expect(rRetry).toEqual({ outcome: "requeued_for_retry", status: "queued" });

    const [jobAfterRetry] = await dbs.ownerDb
      .select()
      .from(backgroundJobs)
      .where(eq(backgroundJobs.id, jobId));
    expect(jobAfterRetry?.attempts).toBe(2); // Monotonic, never reset

    const retryEvents = await dbs.ownerDb
      .select()
      .from(aiRunEvents)
      .where(and(eq(aiRunEvents.runId, runId), eq(aiRunEvents.event, "attempt_failed_retrying")));
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]?.payload.delaySeconds).toBe(computePlanRetryDelaySeconds(null, 2));
    expect(retryEvents[0]?.payload.delaySeconds).toBe(4);

    // Attempt 3 succeeds cleanly without checkpoint or event dedupe collisions (H2-T5)
    const rSuccess = await processAiRunJob(deps, { runId, retryEpoch: 1 });
    expect(rSuccess).toEqual({ outcome: "completed", status: "needs_review" });

    // H2-T6: Verify zero failure_attempts column on background_jobs & schema remains at Migration 0013
    const cols = await dbs.ownerClient<Array<{ column_name: string }>>`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'background_jobs'
        AND column_name = 'failure_attempts'
    `;
    expect(cols).toHaveLength(0);

    const migs = await dbs.ownerClient<Array<{ filename: string }>>`
      SELECT filename FROM public.schema_migrations ORDER BY filename DESC LIMIT 1
    `;
    expect(migs[0]?.filename).toBe("0013_pedagogical_plan_and_role_isolation.sql");
  });

  // ===========================================================================
  // R1 ADVERSARIAL ACCEPTANCE MATRIX (R1-T1 .. R1-T8)
  // ===========================================================================

  it("R1-T1 & R1-T5: Excluded affected_sessions amendment is never retrieved in Stage 1, and citing it or an unscoped enrichment chunk fails closed at Stage 3 (CITATION_VERIFICATION_FAILED) and Stage 5 SQL (IP504)", async () => {
    const fx = await seedFixture();
    const { runId } = await enqueueRun(fx, { includeEnrichment: true });
    let capturedChunks: EnginePlanWorkflowInput["retrieved_chunks"] = [];

    const { client } = makeClient({
      onPlan(input) {
        capturedChunks = input.retrieved_chunks;
        // Adversarial model cites the excluded SEQ99 amendment chunk ID!
        return streamValidPlanFrames(input, {
          customCitations: [
            {
              citation_id: "cit-adv-1",
              ref_kind: "retrieved_chunk",
              chunk_id: fx.excludedAmendmentChunkId,
              baseline_ref: null,
              claim_type: "instructor_enrichment",
              target_section: "activities",
              claim: "Tentative d'utilisation d'un enrichissement hors séance.",
            },
          ],
        });
      },
    });

    const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
    expect(res).toEqual({ outcome: "failed", status: "failed" });
    // Excluded SEQ99 amendment was NEVER retrieved in Stage 1
    expect(capturedChunks.some((c) => c.amendment_id === fx.excludedAmendmentId)).toBe(false);

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.errorCode).toBe("CITATION_VERIFICATION_FAILED");
    expect(run?.rejectedCitationsJson[0]?.reason).toBe("CHUNK_NOT_IN_RETRIEVED_SET");

    // R1-T5 SQL backstop: includeEnrichment=false with cited amendment raises IP504 -> PLAN_INTEGRITY_FAILED
    const { runId: run2Id, jobId: job2Id } = await enqueueRun(fx, { includeEnrichment: false });
    const leaseToken = randomUUID();
    await dbs.ownerClient`
      UPDATE public.ai_runs SET status = 'running' WHERE id = ${run2Id}::uuid
    `;
    await dbs.ownerClient`
      UPDATE public.background_jobs
      SET status = 'running', lease_token = ${leaseToken}::uuid, lease_expires_at = now() + interval '5 minutes'
      WHERE id = ${job2Id}::uuid
    `;
    await dbs.workerDb.insert(aiRunCheckpoints).values({
      runId: run2Id,
      retryEpoch: 1,
      attemptNumber: 1,
      checkpointKey: "context_snapshot_assembled",
      checkpointOrder: 1,
      frameSchemaVersion: "1.1",
      stateJson: {
        subjectId: fx.subjectId,
        curriculumVersionId: fx.cv2Id,
        sessionTemplateId: fx.templateId,
        includeEnrichment: false,
        retrievedChunks: [],
        enrichmentAuthorization: { scopedAmendmentIds: [], compatibilityBindings: [] },
      },
    });
    let sqlErrCode: string | undefined;
    try {
      await dbs.workerClient`
        SELECT ipa_internal.lock_and_verify_plan_stage5_context(
          ${job2Id}::uuid, ${run2Id}::uuid, 1, ${leaseToken}::uuid, ARRAY[${fx.pinnedAmendmentId}::uuid]
        )
      `;
    } catch (e) {
      sqlErrCode = (e as { code?: string }).code;
    }
    expect(sqlErrCode).toBe("IP504");
  });

  it("R1-T2 & R1-T3: Cross-subject/unapproved/superseded amendments and revoked/wrong-version/omitted compatibilityBindings fail closed at Stage 5 with IP506 -> STALE_AUTHORIZATION_CONTEXT", async () => {
    const fx = await seedFixture();

    // Case 1 (R1-T2): Cross-subject amendment injected into CP #1 scopedAmendmentIds -> Stage 5 raises IP506 -> TX 2 STALE_AUTHORIZATION_CONTEXT
    {
      const { runId } = await enqueueRun(fx, { includeEnrichment: true });
      const { client } = makeClient();
      const hooks: ProcessJobHooks = {
        async beforeFinalCommit() {
          // Replace CP #1 via ownerClient (bypassing worker immutability) with cross-subject amendment in scopedAmendmentIds
          const [cp1] = await dbs.ownerDb
            .select()
            .from(aiRunCheckpoints)
            .where(
              and(
                eq(aiRunCheckpoints.runId, runId),
                eq(aiRunCheckpoints.checkpointKey, "context_snapshot_assembled"),
              ),
            );
          const tampered = {
            ...(cp1!.stateJson as Record<string, unknown>),
            enrichmentAuthorization: {
              scopedAmendmentIds: [
                fx.pinnedAmendmentId,
                fx.compatAmendmentId,
                fx.otherSubjectAmendmentId,
              ],
              compatibilityBindings: [{ amendmentId: fx.compatAmendmentId, compatibilityId: fx.compatId }],
            },
          };
          await dbs.ownerClient`
            DELETE FROM public.ai_run_checkpoints WHERE id = ${cp1!.id}::uuid
          `;
          await dbs.ownerClient`
            INSERT INTO public.ai_run_checkpoints (
              run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
            ) VALUES (
              ${runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1', ${JSON.stringify(tampered)}::jsonb
            )
          `;
        },
      };

      const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("STALE_AUTHORIZATION_CONTEXT");
    }

    // Case 2 (R1-T3): Omitted compatibilityBindings for non-pinned amendment -> Stage 5 IP506 -> STALE_AUTHORIZATION_CONTEXT
    {
      const { runId } = await enqueueRun(fx, { includeEnrichment: true });
      const { client } = makeClient();
      const hooks: ProcessJobHooks = {
        async beforeFinalCommit() {
          const [cp1] = await dbs.ownerDb
            .select()
            .from(aiRunCheckpoints)
            .where(
              and(
                eq(aiRunCheckpoints.runId, runId),
                eq(aiRunCheckpoints.checkpointKey, "context_snapshot_assembled"),
              ),
            );
          const tampered = {
            ...(cp1!.stateJson as Record<string, unknown>),
            enrichmentAuthorization: {
              scopedAmendmentIds: [fx.pinnedAmendmentId, fx.compatAmendmentId],
              compatibilityBindings: [], // Omitted binding for non-pinned compatAmendmentId!
            },
          };
          await dbs.ownerClient`DELETE FROM public.ai_run_checkpoints WHERE id = ${cp1!.id}::uuid`;
          await dbs.ownerClient`
            INSERT INTO public.ai_run_checkpoints (
              run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
            ) VALUES (
              ${runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1', ${JSON.stringify(tampered)}::jsonb
            )
          `;
        },
      };

      const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("STALE_AUTHORIZATION_CONTEXT");
    }
  });

  it("R1-T4: ai_run_checkpoints is immutable — UPDATE denied with 42501 under ipa_worker and blocked by ai_run_checkpoints_no_update trigger under owner", async () => {
    const fx = await seedFixture();
    const { runId } = await enqueueRun(fx);
    const { client } = makeClient();
    await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });

    let workerCode: string | undefined;
    try {
      await dbs.workerClient`
        UPDATE public.ai_run_checkpoints SET state_json = '{}'::jsonb WHERE run_id = ${runId}::uuid
      `;
    } catch (e) {
      workerCode = (e as { code?: string }).code;
    }
    expect(workerCode).toBe("42501");

    let ownerErrMsg = "";
    try {
      await dbs.ownerClient`
        UPDATE public.ai_run_checkpoints SET state_json = '{}'::jsonb WHERE run_id = ${runId}::uuid
      `;
    } catch (e) {
      ownerErrMsg = e instanceof Error ? e.message : String(e);
    }
    expect(ownerErrMsg).toMatch(/immutable/i);
  });

  it("R1-T6: Migration 0009 blocks in-place affected_sessions UPDATE once approved, and superseding amendment with v2 causes Stage 5 to fail closed with IP506 -> STALE_AUTHORIZATION_CONTEXT", async () => {
    const fx = await seedFixture();

    // 1. In-place UPDATE of affected_sessions on approved amendment is rejected by Migration 0009 trigger
    let immutabilityError = "";
    try {
      await dbs.ownerClient`
        UPDATE public.instructor_amendments
        SET affected_sessions = '[]'::jsonb
        WHERE id = ${fx.pinnedAmendmentId}::uuid
      `;
    } catch (e) {
      immutabilityError = e instanceof Error ? e.message : String(e);
    }
    expect(immutabilityError.length).toBeGreaterThan(0);

    // 2. Superseding pinnedAmendmentId with v2 before Stage 5 TX 1 causes IP506 -> STALE_AUTHORIZATION_CONTEXT
    const { runId } = await enqueueRun(fx, { includeEnrichment: true });
    const { client } = makeClient();
    const hooks: ProcessJobHooks = {
      async beforeFinalCommit() {
        const v2Id = randomUUID();
        const [orig] = await dbs.ownerClient<Array<{ group_id: string }>>`
          SELECT amendment_group_id::text AS group_id FROM public.instructor_amendments
          WHERE id = ${fx.pinnedAmendmentId}::uuid
        `;
        await dbs.ownerClient.begin(async (tx) => {
          await tx`
            INSERT INTO public.instructor_amendments (
              id, amendment_group_id, subject_id, version_number, pinned_curriculum_version_id, kind, visibility,
              title, content, reason, affected_sessions, lifecycle_status, author_id
            ) VALUES (
              ${v2Id}::uuid, ${orig!.group_id}::uuid, ${fx.subjectId}::uuid, 2, ${fx.cv2Id}::uuid,
              'addition', 'formateur', 'Astuce v2', 'Contenu v2', 'Mise à jour',
              '[{"scopeType":"sequence","moduleCode":"M01","sequenceCode":"SEQ01","label":"SEQ01"}]'::jsonb,
              'draft', ${formateurId}::uuid
            )
          `;
          await tx`UPDATE public.instructor_amendments SET lifecycle_status = 'in_review' WHERE id = ${v2Id}::uuid`;
          await tx`
            UPDATE public.instructor_amendments
            SET superseded_by_id = ${v2Id}::uuid
            WHERE id = ${fx.pinnedAmendmentId}::uuid
          `;
          await tx`
            UPDATE public.instructor_amendments
            SET lifecycle_status = 'approved', reviewed_by = ${formateurId}::uuid, reviewed_at = now()
            WHERE id = ${v2Id}::uuid
          `;
        });
      },
    };

    const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1, hooks });
    expect(res).toEqual({ outcome: "failed", status: "failed" });
    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.errorCode).toBe("STALE_AUTHORIZATION_CONTEXT");
  });

  it("R1-T7: Stale CP #1 & CP #3 replay after curriculum supersession fails closed (CURRICULUM_NOT_APPROVED, zero plan persisted)", async () => {
    const fx = await seedFixture();
    const { runId } = await enqueueRun(fx, { publishInitialOutbox: true });
    const { client, planCalls } = makeClient();

    // Run until CP #3 commits, then defer via Kill Switch
    const res1 = await processAiRunJob(makeDeps(client), {
      runId,
      retryEpoch: 1,
      hooks: {
        async afterCheckpointCommitted(key) {
          if (key === "model_output_validated") {
            await setRuntimeKillSwitch(false);
          }
        },
      },
    });
    expect(res1).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });

    // Supersede cv2 while paused, then re-enable Kill Switch and replay from CP #3
    await dbs.ownerClient`
      UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${fx.cv2Id}::uuid
    `;
    await setRuntimeKillSwitch(true);

    const res2 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
    expect(res2).toEqual({ outcome: "failed", status: "failed" });
    expect(planCalls).toHaveLength(1); // Skipped LLM on CP #3 resume, caught by Stage 5 IP505!

    const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
    expect(run?.errorCode).toBe("CURRICULUM_NOT_APPROVED");
    const versions = await dbs.ownerDb
      .select()
      .from(sessionTemplateVersions)
      .where(eq(sessionTemplateVersions.sessionTemplateId, fx.templateId));
    expect(versions).toHaveLength(0);
  });

  it("ADR-05 §7 CP #3 resume unconditional live auth: fails closed BEFORE Stage 3/4 on revoked compatibility (STALE_AUTHORIZATION_CONTEXT) and superseded curriculum (CURRICULUM_NOT_APPROVED), even when CP #3 has invalid citations", async () => {
    const fabricatedCitation = [
      {
        citation_id: "cit-fab-cp3",
        ref_kind: "retrieved_chunk",
        chunk_id: "00000000-0000-4000-8000-00000000dead",
        baseline_ref: null,
        claim_type: "official_requirement",
        target_section: "objectives",
        claim: "Citation fabriquée pour prouver que l'autorisation live s'exécute avant l'étape 3.",
      },
    ];

    // Subcase A: Revoked compatibility binding before CP #3 resume -> STALE_AUTHORIZATION_CONTEXT (NOT CITATION_VERIFICATION_FAILED!)
    {
      const fx = await seedFixture();
      const { runId } = await enqueueRun(fx, { includeEnrichment: true, publishInitialOutbox: true });
      const { client, planCalls } = makeClient({
        onPlan: (input) => streamValidPlanFrames(input, { customCitations: fabricatedCitation }),
      });

      const res1 = await processAiRunJob(makeDeps(client), {
        runId,
        retryEpoch: 1,
        hooks: {
          async afterCheckpointCommitted(key) {
            if (key === "model_output_validated") {
              await setRuntimeKillSwitch(false);
            }
          },
        },
      });
      expect(res1).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });

      await dbs.ownerClient`
        UPDATE public.amendment_version_compatibilities
        SET revoked_at = now(), revoked_by = ${formateurId}::uuid, revocation_reason = 'Révoquée pendant pause'
        WHERE id = ${fx.compatId}::uuid
      `;
      await setRuntimeKillSwitch(true);

      const res2 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
      expect(res2).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls).toHaveLength(1);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("STALE_AUTHORIZATION_CONTEXT");
    }

    // Subcase B: Superseded curriculum before CP #3 resume -> CURRICULUM_NOT_APPROVED (NOT CITATION_VERIFICATION_FAILED!)
    {
      const fx = await seedFixture();
      const { runId } = await enqueueRun(fx, { includeEnrichment: true, publishInitialOutbox: true });
      const { client, planCalls } = makeClient({
        onPlan: (input) => streamValidPlanFrames(input, { customCitations: fabricatedCitation }),
      });

      const res1 = await processAiRunJob(makeDeps(client), {
        runId,
        retryEpoch: 1,
        hooks: {
          async afterCheckpointCommitted(key) {
            if (key === "model_output_validated") {
              await setRuntimeKillSwitch(false);
            }
          },
        },
      });
      expect(res1).toEqual({ outcome: "deferred_ai_disabled", status: "queued" });

      await dbs.ownerClient`
        UPDATE public.curriculum_versions SET status = 'superseded' WHERE id = ${fx.cv2Id}::uuid
      `;
      await setRuntimeKillSwitch(true);

      const res2 = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
      expect(res2).toEqual({ outcome: "failed", status: "failed" });
      expect(planCalls).toHaveLength(1);

      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("CURRICULUM_NOT_APPROVED");
    }
  });

  it("R1-T8: Deduplicated chunk citations sharing 1 ai_run_sources row succeed cleanly, while tampered provenance / orphan ai_run_sources fail closed with IP504", async () => {
    // 1. Valid duplicate chunk citations sharing one deduplicated ai_run_sources row succeed cleanly under Migration 0013 triggers!
    {
      const fx = await seedFixture();
      const { runId } = await enqueueRun(fx);
      const { client } = makeClient({
        onPlan: (input) => streamValidPlanFrames(input, { duplicateChunkCitations: true }),
      });

      const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1 });
      expect(res).toEqual({ outcome: "completed", status: "needs_review" });

      const outputs = await dbs.ownerDb
        .select()
        .from(aiRunOutputs)
        .where(and(eq(aiRunOutputs.runId, runId), eq(aiRunOutputs.outputKey, "citation_provenance_map")));
      const verifiedChunks = outputs[0]?.payloadJson.verifiedChunkCitations as Array<{
        citationId: string;
        aiRunSourceId: string;
      }>;
      const c2 = verifiedChunks.find((c) => c.citationId === "cit-2");
      const c2Dup = verifiedChunks.find((c) => c.citationId === "cit-2-dup");
      expect(c2).toBeDefined();
      expect(c2Dup).toBeDefined();
      expect(c2!.aiRunSourceId).toBe(c2Dup!.aiRunSourceId);

      // Verify exactly ONE deduplicated ai_run_sources row exists for cit-2 & cit-2-dup
      const persistedSources = await dbs.ownerDb
        .select()
        .from(aiRunSources)
        .where(eq(aiRunSources.runId, runId));
      expect(persistedSources.filter((s) => s.id === c2!.aiRunSourceId)).toHaveLength(1);
      expect(persistedSources.length).toBe(verifiedChunks.length - 1);
    }

    // 2. Tampered CP #1 chunk contentSha256 right before Stage 5 TX 1 -> enforce_plan_run_source_snapshot_membership raises IP504 -> TX 2 PLAN_INTEGRITY_FAILED
    {
      const fx = await seedFixture();
      const { runId } = await enqueueRun(fx);
      const { client } = makeClient();

      const hooks: ProcessJobHooks = {
        async beforeFinalCommit() {
          const [cp1] = await dbs.ownerDb
            .select()
            .from(aiRunCheckpoints)
            .where(
              and(
                eq(aiRunCheckpoints.runId, runId),
                eq(aiRunCheckpoints.checkpointKey, "context_snapshot_assembled"),
              ),
            );
          const state = cp1!.stateJson as { retrievedChunks: Array<Record<string, unknown>> };
          const tampered = {
            ...state,
            retrievedChunks: state.retrievedChunks.map((ch) => ({
              ...ch,
              contentSha256: "f".repeat(64),
            })),
          };
          await dbs.ownerClient`DELETE FROM public.ai_run_checkpoints WHERE id = ${cp1!.id}::uuid`;
          await dbs.ownerClient`
            INSERT INTO public.ai_run_checkpoints (
              run_id, retry_epoch, attempt_number, checkpoint_key, checkpoint_order, frame_schema_version, state_json
            ) VALUES (
              ${runId}::uuid, 1, 1, 'context_snapshot_assembled', 1, '1.1', ${JSON.stringify(tampered)}::jsonb
            )
          `;
        },
      };

      const res = await processAiRunJob(makeDeps(client), { runId, retryEpoch: 1, hooks });
      expect(res).toEqual({ outcome: "failed", status: "failed" });
      const [run] = await dbs.ownerDb.select().from(aiRuns).where(eq(aiRuns.id, runId));
      expect(run?.errorCode).toBe("PLAN_INTEGRITY_FAILED");
    }
  });
});
