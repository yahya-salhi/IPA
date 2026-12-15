import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  aiRunDetailSchema,
  createAiRunResponseSchema,
  curriculumApprovalResponseSchema,
  curriculumVersionHierarchyResponseSchema,
  errorEnvelopeSchema,
  sessionTemplateResponseSchema,
  sessionTemplateVersionListResponseSchema,
  sessionTemplateVersionResponseSchema,
  sourceDocumentSchema,
  subjectSchema,
  type CurriculumProposal,
  type EmbeddingIdentity,
  type EngineEmbedResponse,
  type NdjsonStreamFrameV11,
  type ProvenanceReference,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import {
  aiRunCheckpoints,
  aiRunOutputs,
  aiRuns,
  auditEvents,
  jobOutbox,
  sessionTemplateVersions,
} from "../src/db/schema.js";
import type { DraftSourceChunk } from "../src/domain/chunker.js";
import type { WorkerConfigEnv } from "../src/env.js";
import { createAppLogger } from "../src/http/logger.js";
import type { SessionClaims } from "../src/http/session.js";
import type {
  EnginePlanWorkflowInput,
  PlanWorkflowEngineClient,
} from "../src/ports/ai-engine-client.js";
import type { AiRunQueue, EnqueueAiJobInput } from "../src/ports/ai-queue.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
import { processAiRunJob, type AiWorkerDeps } from "../src/services/ai-worker-service.js";
import {
  computeSourceSetHashFromRecords,
  createCurriculumDraft,
  listSourceDocuments,
} from "../src/services/curriculum-service.js";
import {
  apiEnv,
  createFourRoleTestDbs,
  createTestUser,
  login,
  type FourRoleTestDbs,
} from "./fixtures.js";

const PDF_PDM = Buffer.from("%PDF-1.4\n% PDM E2E 4B.4\n%%EOF\n", "utf8");
const PDF_PED = Buffer.from("%PDF-1.4\n% Guide pedagogique E2E 4B.4\n%%EOF\n", "utf8");
const PDF_EVAL = Buffer.from("%PDF-1.4\n% Guide evaluation E2E 4B.4\n%%EOF\n", "utf8");

const EMBED_IDENTITY: EmbeddingIdentity = {
  provider: "mock",
  model: "mock-e2e-4b4-128-v1",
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

function makeRef(docId: string, docVersionId: string, location: string): ProvenanceReference {
  return { documentId: docId, documentVersionId: docVersionId, location };
}

function makeVal<T>(
  docId: string,
  docVersionId: string,
  value: T,
  location: string,
): { value: T; references: ProvenanceReference[] } {
  return { value, references: [makeRef(docId, docVersionId, location)] };
}

function buildE2eProposal(input: {
  subjectId: string;
  pdmDocId: string;
  pdmVersionId: string;
  evalDocId: string;
  evalVersionId: string;
}): CurriculumProposal {
  const p = <T>(v: T, loc = "page 2"): { value: T; references: ProvenanceReference[] } =>
    makeVal(input.pdmDocId, input.pdmVersionId, v, loc);
  const e = <T>(v: T, loc = "page 1"): { value: T; references: ProvenanceReference[] } =>
    makeVal(input.evalDocId, input.evalVersionId, v, loc);

  return {
    subjectId: input.subjectId,
    modules: [
      {
        moduleNumber: p("01"),
        normalizedModuleNumber: "1",
        code: p("M01"),
        title: p("Réseaux locaux et commutation"),
        plannedHours: p(80),
        objectives: [p("Configurer un commutateur administrable selon le cahier des charges")],
        competencyCodes: [p("C01")],
        evaluationCriteriaCodes: [e("CE01")],
        sourceCoverage: ["pdm", "guide_evaluation"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: p("SEQ01"),
        moduleCode: p("M01"),
        title: p("Segmentation VLAN"),
        plannedHours: p(80),
        objectives: [p("Segmenter un réseau local en VLAN conformes au plan d'adressage")],
        competencyCodes: [p("C01")],
        seances: [
          {
            title: p("Séance 1 — Configuration des VLAN", "page 3"),
            plannedMinutes: p(90, "page 3"),
          },
        ],
      },
    ],
    competencies: [
      {
        code: p("C01"),
        description: p("Mettre en œuvre et sécuriser la commutation de niveau 2"),
        origin: "official",
      },
    ],
    evaluationCriteria: [
      {
        code: e("CE01"),
        description: p("Vérification de l'isolation inter-VLAN et des ports trunk"),
      },
    ],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
    approvedTotalsHours: p(80),
  };
}

/**
 * Deterministic offline AI engine client emitting valid NDJSON v1.1 frames with citations
 * anchored to the real retrieved chunks and structured baseline — zero external network calls.
 */
function createOfflineE2eAiEngineClient(options?: {
  planTitleSuffix?: () => string;
}): PlanWorkflowEngineClient {
  return {
    getHealth: async () => ({
      reachable: true,
      aiEngineEnabled: true,
      providerHealth: {
        status: "healthy",
        provider: "mock",
        model: "mock-e2e-plan-v1",
        isMock: true,
        runtimeVersion: "1.0.0",
        detail: "ok",
      },
    }),
    embedTexts: async (texts): Promise<EngineEmbedResponse> => ({
      provider: EMBED_IDENTITY.provider,
      model: EMBED_IDENTITY.model,
      model_digest: EMBED_IDENTITY.modelDigest,
      dimensions: EMBED_IDENTITY.dimensions,
      is_mock: EMBED_IDENTITY.isMock,
      vectors: texts.map((_t, idx) => makeVector(idx + 1, EMBED_IDENTITY.dimensions)),
    }),
    executeWorkflow: async function* () {
      throw new Error("executeWorkflow not expected in pedagogical plan E2E test");
    },
    executePlanWorkflow: async function* (
      input: EnginePlanWorkflowInput,
    ): AsyncGenerator<NdjsonStreamFrameV11> {
      const tpl = input.template_context;
      const base = input.planning_baseline;
      const chunks = input.retrieved_chunks;

      const firstObj = base.official_objectives[0];
      const pdmChunk = chunks.find((c) => c.origin === "official" && c.document_category === "pdm");
      const pedChunk = chunks.find(
        (c) => c.origin === "official" && c.document_category === "guide_pedagogique",
      );
      const evalChunk = chunks.find(
        (c) => c.origin === "official" && c.document_category === "guide_evaluation",
      );

      type GroundedCitation = Extract<
        NdjsonStreamFrameV11,
        { frame_type: "result" }
      >["payload"]["grounded_citations"][number];
      const citations: GroundedCitation[] = [];
      const objCitIds: string[] = [];
      const derivedObjCitIds: string[] = [];

      if (firstObj) {
        citations.push({
          citation_id: "cit-1",
          ref_kind: "structured_baseline",
          chunk_id: null,
          baseline_ref: firstObj.baseline_ref,
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Objectif officiel issu du référentiel structuré approuvé.",
        });
        objCitIds.push("cit-1");
      }
      if (pdmChunk) {
        citations.push({
          citation_id: "cit-2",
          ref_kind: "retrieved_chunk",
          chunk_id: pdmChunk.chunk_id,
          baseline_ref: null,
          claim_type: "official_requirement",
          target_section: "competencies",
          claim: "Compétence C01 confirmée par le programme d'études officiel.",
        });
        derivedObjCitIds.push("cit-2");
      }
      if (pedChunk) {
        citations.push({
          citation_id: "cit-3",
          ref_kind: "retrieved_chunk",
          chunk_id: pedChunk.chunk_id,
          baseline_ref: null,
          claim_type: "pedagogical_guidance",
          target_section: "methods",
          claim: "Démarche active recommandée par le guide pédagogique officiel.",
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
          claim: "Grille d'observation formative conforme au guide d'évaluation officiel.",
        });
      }

      const suffix = options?.planTitleSuffix ? options.planTitleSuffix() : "";
      const planOutput: Record<string, unknown> = {
        schema_version: "1.0",
        title: `${tpl.title}${suffix}`,
        description:
          "Plan pédagogique complet élaboré à partir du programme officiel, du guide pédagogique et du guide d'évaluation.",
        learner_level: input.plan_inputs.target_learner_level ?? "Techniciens réseau BTP",
        delivery_type: tpl.delivery_type,
        prerequisites: ["Notions d'adressage IPv4 et de commutation Ethernet"],
        competency_codes: ["C01"],
        learning_objectives: [
          {
            objective_id: "obj-1",
            statement:
              firstObj?.official_text ??
              "Segmenter un réseau local en VLAN conformes au plan d'adressage",
            proposed_classification: "official_requirement",
            competency_codes: ["C01"],
            supporting_citation_ids: objCitIds,
          },
          ...(derivedObjCitIds.length > 0
            ? [
                {
                  objective_id: "obj-2",
                  statement:
                    "Vérifier la propagation des VLAN sur les liens trunk conformément au programme",
                  proposed_classification: "officially_derived",
                  competency_codes: ["C01"],
                  supporting_citation_ids: derivedObjCitIds,
                },
              ]
            : []),
        ],
        pedagogical_methods: [
          {
            method_id: "m-1",
            name: "Démonstration guidée puis mise en pratique",
            rationale:
              "Approche progressive préconisée par le guide pédagogique pour les configurations réseau.",
          },
        ],
        activities: [
          {
            order: 1,
            title: "Mise en situation et rappel de topologie VLAN",
            phase: "introduction",
            duration_minutes: 20,
            description:
              "Présenter la topologie cible et analyser les besoins de segmentation des services.",
            method_id: "m-1",
            instructor_role: "Présenter le schéma réseau et guider l'analyse des besoins.",
            learner_activity: "Identifier les VLAN nécessaires et le plan d'adressage associé.",
            competency_codes: ["C01"],
            resource_ids: ["r-1"],
          },
          {
            order: 2,
            title: "Configuration des VLAN et ports trunk",
            phase: "guided_practice",
            duration_minutes: 50,
            description:
              "Créer les VLAN sur le commutateur, affecter les ports d'accès et configurer le lien trunk.",
            method_id: "m-1",
            instructor_role: "Superviser les commandes CLI et accompagner le dépannage.",
            learner_activity: "Configurer les VLAN et tester la connectivité sur maquette.",
            competency_codes: ["C01"],
            resource_ids: ["r-1"],
          },
          {
            order: 3,
            title: "Vérification formative et synthèse",
            phase: "assessment",
            duration_minutes: 20,
            description:
              "Contrôler l'isolation entre VLAN et valider la table CAM conformément au guide d'évaluation.",
            method_id: "m-1",
            instructor_role: "Observer les tests de connectivité et renseigner la grille CE01.",
            learner_activity: "Exécuter les vérifications ping/show vlan et synthétiser les résultats.",
            competency_codes: ["C01"],
            resource_ids: ["r-1"],
          },
        ],
        resources: [
          {
            resource_id: "r-1",
            name: "Commutateur administrable niveau 2 et postes de test",
            category: "equipment",
            requirement_level: "mandatory",
            quantity_or_spec: "1 commutateur pour 2 apprenants",
            constraint_note: null,
          },
        ],
        safety_instructions: [
          "Respecter la mise hors tension avant toute intervention sur le câblage d'alimentation.",
        ],
        assessment_approach: {
          summary: "Observation pratique continue et vérification de la connectivité inter-VLAN.",
          methods: ["practical_observation", "formative_check"],
          evaluation_criteria_codes: ["CE01"],
          observable_evidence: [
            "Les ports d'accès sont affectés aux bons VLAN et l'isolation inter-VLAN est démontrée.",
          ],
        },
        source_references: citations,
        uncertainties_or_gaps: [],
      };

      const baseFrame = {
        frame_schema_version: "1.1" as const,
        run_id: input.run_id,
        retry_epoch: input.retry_epoch,
        attempt_number: input.attempt_number,
        emitted_at: "2026-12-14T10:00:00.000Z",
      };
      const metadata = {
        workflow: "pedagogical_plan_generation",
        provider: "mock",
        model: "mock-e2e-plan-v1",
        runtime_version: "mock-1.0",
        is_mock: true,
        prompt_version: "pedagogical_plan_generation.v1",
        schema_version: "1.0",
      };

      yield {
        ...baseFrame,
        seq: 1,
        dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:1:model_output_validated`,
        frame_type: "event",
        payload: {
          event: "model_output_validated",
          details: { mode: input.mode, provider: "mock", model: "mock-e2e-plan-v1", is_mock: true },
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
            served_model: "mock-e2e-plan-v1",
            warnings: [],
          },
        },
      };
      yield {
        ...baseFrame,
        seq: 3,
        dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
        frame_type: "result",
        payload: {
          status: "success",
          data: planOutput,
          sources: [],
          grounded_citations: citations,
          warnings: [],
          metadata,
        },
      };
    },
  };
}

let dbs: FourRoleTestDbs;
let storageRoot: string;
let formateurA: SessionClaims;
let formateurB: SessionClaims;
let cookieA: string;
let cookieB: string;

let subjectId: string;
let v1CurriculumId: string;
let templateId: string;
let v1PlanId: string;
let v2PlanId: string;

const workerLogLines: string[] = [];
const capturedPinoLines: string[] = [];
let app: ReturnType<typeof createApp>;
let workerDeps: AiWorkerDeps;
let runCounter = 0;

beforeAll(async () => {
  dbs = createFourRoleTestDbs();
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-4b4-e2e-"));

  const suffix = randomUUID().slice(0, 8);
  formateurA = await createTestUser(dbs.ownerDb, {
    name: "Formateur E2E A",
    username: `formateur-e2e-a-${suffix}`,
    password: "SuperSecretPassword-E2E-A-99!",
    role: "formateur",
  });
  formateurB = await createTestUser(dbs.ownerDb, {
    name: "Formateur E2E B",
    username: `formateur-e2e-b-${suffix}`,
    password: "SuperSecretPassword-E2E-B-99!",
    role: "formateur",
  });

  // Real Pino capture stream using createAppLogger (NOT silent!) to prove ADR-09 §3.7 redaction!
  const captureStream = new Writable({
    write(chunk, _encoding, callback) {
      capturedPinoLines.push(chunk.toString("utf8"));
      callback();
    },
  });
  const realLogger = createAppLogger("info", captureStream);

  const aiQueue = new MemoryQueue();
  const aiEngineClient = createOfflineE2eAiEngineClient({
    planTitleSuffix: () => (runCounter > 1 ? ` (Régénération #${runCounter})` : ""),
  });

  const env: WorkerConfigEnv = {
    ...apiEnv,
    MAX_UPLOAD_BYTES: 8192,
    STORAGE_ROOT: storageRoot,
    AI_ENABLED: true,
    AI_WORKER_LEASE_MS: 30_000,
    AI_WORKER_HEARTBEAT_MS: 10_000,
  };

  app = createApp({
    env,
    db: dbs.apiDb,
    logger: realLogger,
    aiEngineClient,
    aiQueue,
  });

  const workerStream = new Writable({
    write(chunk, _encoding, callback) {
      workerLogLines.push(chunk.toString("utf8"));
      callback();
    },
  });
  workerDeps = {
    env,
    db: dbs.workerDb,
    logger: createAppLogger("warn", workerStream),
    aiEngineClient,
    aiQueue,
  };

  cookieA = await login(app, formateurA.username, "SuperSecretPassword-E2E-A-99!");
  cookieB = await login(app, formateurB.username, "SuperSecretPassword-E2E-B-99!");

  // 1. Seed Subject + PDM / Guide Pédagogique / Guide Évaluation + Approved Curriculum v1
  const subjectRes = await request(app)
    .post("/api/subjects")
    .set("Cookie", cookieA)
    .send({
      code: `E2E4B4-${suffix.toUpperCase()}`,
      name: "Réseaux Locaux E2E 4B.4",
      targetAudience: "Techniciens BTP",
      plannedHours: 80,
    });
  expect(subjectRes.status).toBe(201);
  subjectId = subjectSchema.parse(subjectRes.body).id;

  const uploadPdm = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/sources`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: "PDM-E2E.pdf", category: "pdm" })
    .send(PDF_PDM);
  expect(uploadPdm.status).toBe(201);
  const pdmDoc = sourceDocumentSchema.parse(uploadPdm.body);

  const uploadPed = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/sources`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: "GuidePed-E2E.pdf", category: "guide_pedagogique" })
    .send(PDF_PED);
  expect(uploadPed.status).toBe(201);
  const pedDoc = sourceDocumentSchema.parse(uploadPed.body);

  const uploadEval = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/sources`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: "GuideEval-E2E.pdf", category: "guide_evaluation" })
    .send(PDF_EVAL);
  expect(uploadEval.status).toBe(201);
  const evalDoc = sourceDocumentSchema.parse(uploadEval.body);

  const docs = await listSourceDocuments(dbs.apiDb, subjectId);
  const hash = computeSourceSetHashFromRecords(docs);
  const draft = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildE2eProposal({
      subjectId,
      pdmDocId: pdmDoc.id,
      pdmVersionId: pdmDoc.versionId,
      evalDocId: evalDoc.id,
      evalVersionId: evalDoc.versionId,
    }),
    sourceSetHash: hash,
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [pdmDoc.versionId, pedDoc.versionId, evalDoc.versionId],
  });
  v1CurriculumId = draft.id;

  const approveCurriculum = await request(app)
    .post(`/api/curriculum/versions/${v1CurriculumId}/approve`)
    .set("Cookie", cookieA)
    .send({ expectedRevisionId: draft.revisionId });
  expect(approveCurriculum.status).toBe(200);
  curriculumApprovalResponseSchema.parse(approveCurriculum.body);

  // 2. Index official chunks via sanctioned Ticket 07 worker path (under ipa_worker).
  const lease = await claimManifestIndexingLease(dbs.workerDb, {
    subjectId,
    leaseOwner: "e2e-4b4-indexer",
    leaseMs: 60_000,
  });
  if (!lease) throw new Error("expected manifest lease for E2E test");

  const draftItems: Array<{ chunk: DraftSourceChunk; embedding: readonly number[] }> = [
    {
      chunk: {
        origin: "official",
        sourceKind: "official_document",
        documentVersionId: pdmDoc.versionId,
        documentCategory: "pdm",
        amendmentId: null,
        amendmentKind: null,
        pinnedCurriculumVersionId: null,
        visibility: "formateur",
        chunkIndex: 0,
        elementKind: "text",
        pageNumber: 2,
        section: "M01 SEQ01",
        location: "page 2",
        content:
          "Programme d'études M01 SEQ01 C01 : Segmenter un réseau local en VLAN conformes au plan d'adressage.",
        contentSha256: sha256(`e2e-pdm-${subjectId}`),
        metadataJson: {},
      },
      embedding: makeVector(1),
    },
    {
      chunk: {
        origin: "official",
        sourceKind: "official_document",
        documentVersionId: pedDoc.versionId,
        documentCategory: "guide_pedagogique",
        amendmentId: null,
        amendmentKind: null,
        pinnedCurriculumVersionId: null,
        visibility: "formateur",
        chunkIndex: 0,
        elementKind: "text",
        pageNumber: 4,
        section: "Approche pédagogique M01",
        location: "page 4",
        content:
          "Guide pédagogique : privilégier la démonstration guidée suivie d'une mise en pratique sur commutateur.",
        contentSha256: sha256(`e2e-ped-${subjectId}`),
        metadataJson: {},
      },
      embedding: makeVector(2),
    },
    {
      chunk: {
        origin: "official",
        sourceKind: "official_document",
        documentVersionId: evalDoc.versionId,
        documentCategory: "guide_evaluation",
        amendmentId: null,
        amendmentKind: null,
        pinnedCurriculumVersionId: null,
        visibility: "formateur",
        chunkIndex: 0,
        elementKind: "text",
        pageNumber: 1,
        section: "Critères CE01",
        location: "page 1",
        content:
          "Guide d'évaluation CE01 : observation pratique continue et vérification de l'isolation inter-VLAN.",
        contentSha256: sha256(`e2e-eval-${subjectId}`),
        metadataJson: {},
      },
      embedding: makeVector(3),
    },
  ];

  await stageSourceChunksBatch(dbs.workerDb, {
    manifestId: lease.manifestId,
    subjectId,
    generation: lease.generation,
    leaseToken: lease.leaseToken,
    fencingToken: lease.fencingToken,
    embeddingIdentity: EMBED_IDENTITY,
    items: draftItems,
  });
  await activateStagedGeneration(dbs.workerDb, {
    manifestId: lease.manifestId,
    generation: lease.generation,
    leaseToken: lease.leaseToken,
    fencingToken: lease.fencingToken,
    expectedChunkCount: draftItems.length,
    embeddingIdentity: EMBED_IDENTITY,
  });

  // 3. Create Session Template via C1 hierarchy + POST /api/session-templates
  const hierRes = await request(app)
    .get(`/api/curriculum/versions/${v1CurriculumId}/hierarchy`)
    .set("Cookie", cookieA);
  expect(hierRes.status).toBe(200);
  const hier = curriculumVersionHierarchyResponseSchema.parse(hierRes.body);
  const seq = hier.modules[0]!.sequences[0]!;
  const seance = seq.seances[0]!;

  const tplRes = await request(app)
    .post("/api/session-templates")
    .set("Cookie", cookieA)
    .send({
      sequenceId: seq.id,
      sourceSeanceId: seance.id,
      code: "S01-VLAN",
      title: "Séance 1 — Configuration des VLAN",
      description: "Séance pratique de commutation et segmentation VLAN.",
      plannedMinutes: 90,
      deliveryType: "mixed",
    });
  expect(tplRes.status).toBe(201);
  templateId = sessionTemplateResponseSchema.parse(tplRes.body).template.id;
});

afterAll(async () => {
  await dbs.close();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("Slice 4B.4 — Full E2E Plan Generation, Layer A/B Immutability, Regeneration & Real Pino Redaction", () => {
  it("E2E AC1–AC5: POST generate-plan -> outbox -> ipa_worker Stage 5 -> GET Layer A/B -> PATCH drift (Layer A immutable) -> approve -> regenerate preserving approved v1", async () => {
    // 1. Trigger async AI generation via API (ipa_api -> 202 + outbox).
    runCounter = 1;
    const gen1Res = await request(app)
      .post(`/api/session-templates/${templateId}/generate-plan`)
      .set("Cookie", cookieA)
      .send({
        planInputs: {
          targetLearnerLevel: "Techniciens réseau BTP 1ère année",
          includeEnrichment: false,
        },
      });
    expect(gen1Res.status).toBe(202);
    const run1 = createAiRunResponseSchema.parse(gen1Res.body);
    expect(run1.status).toBe("queued");
    expect(run1.retryEpoch).toBe(1);

    // Outbox entry created cleanly by API transaction.
    const outboxRows1 = await dbs.ownerDb
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.runId, run1.runId));
    expect(outboxRows1).toHaveLength(1);

    // 2. Execute worker pipeline under real ipa_worker DB role (Stages 1 -> 5).
    const workerOutcome1 = await processAiRunJob(workerDeps, {
      runId: run1.runId,
      retryEpoch: 1,
      workerId: "e2e-worker-1",
    });

    // Verify run detail via API shows succeeded + sessionTemplateId.
    const run1DetailRes = await request(app)
      .get(`/api/ai/runs/${run1.runId}`)
      .set("Cookie", cookieA);
    expect(run1DetailRes.status).toBe(200);
    const run1Detail = aiRunDetailSchema.parse(run1DetailRes.body);
    expect(workerLogLines).toEqual([]);
    expect(workerOutcome1.outcome).toBe("completed");
    // Plan declares equipment resources -> Tier 3 RESOURCE_FEASIBILITY_UNVERIFIED -> needs_review
    expect(run1Detail.status).toBe("needs_review");
    expect(run1Detail.sessionTemplateId).toBe(templateId);

    // 3. Fetch persisted v1 draft via API (ipa_api) and inspect Layer A + Layer B.
    const listRes1 = await request(app)
      .get(`/api/session-templates/${templateId}/versions`)
      .set("Cookie", cookieA);
    expect(listRes1.status).toBe(200);
    const versions1 = sessionTemplateVersionListResponseSchema.parse(listRes1.body).versions;
    expect(versions1).toHaveLength(1);
    v1PlanId = versions1[0]!.id;

    const getV1Res = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${v1PlanId}`)
      .set("Cookie", cookieA);
    expect(getV1Res.status).toBe(200);
    const v1Initial = sessionTemplateVersionResponseSchema.parse(getV1Res.body).version;
    expect(v1Initial.versionNumber).toBe(1);
    expect(v1Initial.status).toBe("draft");
    expect(v1Initial.creationMode).toBe("ai_assisted");
    expect(v1Initial.aiRunId).toBe(run1.runId);
    expect(v1Initial.aiRunRetryEpoch).toBe(1);
    expect(v1Initial.hasFormateurEdits).toBe(false);

    // Layer A provenance is populated and verified.
    expect(v1Initial.aiRunProvenance).not.toBeNull();
    const layerASnapshot = structuredClone(v1Initial.aiRunProvenance);
    expect(v1Initial.aiRunProvenance!.aiRunId).toBe(run1.runId);
    expect(v1Initial.aiRunProvenance!.verifiedChunkCitations.length).toBeGreaterThanOrEqual(3);
    expect(v1Initial.aiRunProvenance!.verifiedBaselineCitations.length).toBeGreaterThanOrEqual(1);
    expect(v1Initial.aiRunProvenance!.citationCoverage).toBe("cited");
    expect(v1Initial.aiRunProvenance!.model).toBe("mock-e2e-plan-v1");

    // Layer B validation report is clean (zero drift on unedited AI draft).
    expect(v1Initial.validationReport.canApprove).toBe(true);
    expect(v1Initial.validationReport.postEditDrift).toHaveLength(0);

    // 4. PATCH an AI-cited section (pedagogicalMethods) -> triggers POST_EDIT_CITATION_DRIFT
    //    while Layer A aiRunProvenance stays 100% immutable!
    const editedContent = structuredClone(v1Initial.content);
    editedContent.pedagogicalMethods = [
      {
        methodId: "m-1",
        name: "Atelier autonome inversé modifié par le Formateur",
        rationale:
          "Adaptation locale du Formateur : les apprenants explorent d'abord la topologie en binôme.",
      },
    ];

    const patchV1Res = await request(app)
      .patch(`/api/session-templates/${templateId}/versions/${v1PlanId}`)
      .set("Cookie", cookieA)
      .send({
        expectedRevisionId: v1Initial.revisionId,
        content: editedContent,
      });
    expect(patchV1Res.status).toBe(200);
    const v1Edited = sessionTemplateVersionResponseSchema.parse(patchV1Res.body).version;
    expect(v1Edited.hasFormateurEdits).toBe(true);
    expect(v1Edited.revisionId).not.toBe(v1Initial.revisionId);

    // Layer B now reports POST_EDIT_CITATION_DRIFT for the edited cited section "methods".
    expect(v1Edited.validationReport.postEditDrift.length).toBeGreaterThanOrEqual(1);
    expect(
      v1Edited.validationReport.postEditDrift.some(
        (d) => d.code === "POST_EDIT_CITATION_DRIFT" && d.targetSection === "methods",
      ),
    ).toBe(true);
    // Layer A provenance is 100% unchanged!
    expect(v1Edited.aiRunProvenance).toEqual(layerASnapshot);

    // 5. Approval without acknowledging POST_EDIT_CITATION_DRIFT fails 422 + commits audit row.
    const activeWarningCodes = Array.from(
      new Set([
        ...v1Edited.validationReport.warnings
          .filter((w) => w.requiresInstructorReview)
          .map((w) => w.code),
        ...v1Edited.validationReport.postEditDrift
          .filter((d) => d.requiresInstructorReview)
          .map((d) => d.code),
      ]),
    );
    expect(activeWarningCodes).toContain("POST_EDIT_CITATION_DRIFT");

    const approveMissingDrift = await request(app)
      .post(`/api/session-templates/${templateId}/versions/${v1PlanId}/approve`)
      .set("Cookie", cookieA)
      .send({
        expectedRevisionId: v1Edited.revisionId,
        acknowledgedWarningCodes: activeWarningCodes.filter(
          (code) => code !== "POST_EDIT_CITATION_DRIFT",
        ),
      });
    expect(approveMissingDrift.status).toBe(422);

    const rejectedAudits = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "plan_approval_rejected"),
          eq(auditEvents.targetId, v1PlanId),
        ),
      );
    expect(rejectedAudits).toHaveLength(1);

    // 6. Approve v1 with full acknowledgement including POST_EDIT_CITATION_DRIFT -> 200 approved.
    const approveV1 = await request(app)
      .post(`/api/session-templates/${templateId}/versions/${v1PlanId}/approve`)
      .set("Cookie", cookieA)
      .send({
        expectedRevisionId: v1Edited.revisionId,
        acknowledgedWarningCodes: activeWarningCodes,
        approvalNote: "Méthode adaptée validée et dérive de citation vérifiée.",
      });
    expect(approveV1.status).toBe(200);
    const v1Approved = sessionTemplateVersionResponseSchema.parse(approveV1.body).version;
    expect(v1Approved.status).toBe("approved");
    expect(v1Approved.isCurrentApproved).toBe(true);
    expect(v1Approved.acknowledgedWarnings?.acknowledgedWarningCodes).toContain(
      "POST_EDIT_CITATION_DRIFT",
    );

    // 7. AC5 Regeneration with parentVersionId = v1.id -> produces new v2 draft while approved v1 stays UNTOUCHED!
    runCounter = 2;
    const gen2Res = await request(app)
      .post(`/api/session-templates/${templateId}/generate-plan`)
      .set("Cookie", cookieA)
      .send({
        parentVersionId: v1Approved.id,
        planInputs: { includeEnrichment: false },
      });
    expect(gen2Res.status).toBe(202);
    const run2 = createAiRunResponseSchema.parse(gen2Res.body);

    const workerOutcome2 = await processAiRunJob(workerDeps, {
      runId: run2.runId,
      retryEpoch: 1,
      workerId: "e2e-worker-2",
    });
    expect(workerOutcome2.outcome).toBe("completed");

    const listRes2 = await request(app)
      .get(`/api/session-templates/${templateId}/versions`)
      .set("Cookie", cookieA);
    expect(listRes2.status).toBe(200);
    const versions2 = sessionTemplateVersionListResponseSchema.parse(listRes2.body).versions;
    expect(versions2).toHaveLength(2);

    const v2Summary = versions2.find((v) => v.versionNumber === 2);
    expect(v2Summary).toBeDefined();
    v2PlanId = v2Summary!.id;
    expect(v2Summary!.status).toBe("draft");
    expect(v2Summary!.parentVersionId).toBe(v1Approved.id);
    expect(v2Summary!.aiRunId).toBe(run2.runId);
    expect(v2Summary!.isCurrentApproved).toBe(false);

    // Approved v1 is 100% preserved and still current approved!
    const v1AfterRegenRes = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${v1Approved.id}`)
      .set("Cookie", cookieA);
    expect(v1AfterRegenRes.status).toBe(200);
    const v1AfterRegen = sessionTemplateVersionResponseSchema.parse(v1AfterRegenRes.body).version;
    expect(v1AfterRegen.status).toBe("approved");
    expect(v1AfterRegen.isCurrentApproved).toBe(true);
    expect(v1AfterRegen.supersededById).toBeNull();
    expect(v1AfterRegen.revisionId).toBe(v1Approved.revisionId);
    expect(v1AfterRegen.content).toEqual(v1Approved.content);

    // 8. ADR-08 §2.5/§2.6: Cloning an AI draft with chunk-only officially_derived objective (obj-2)
    //    strips retrieved_chunk refs, downgrades obj-2 to instructor_defined, records
    //    OBJECTIVE_CLASSIFICATION_DOWNGRADED in Layer B validationReport, survives revalidate,
    //    requires explicit acknowledgement to approve, and supersedes v1 cleanly!
    const v2DetailRes = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${v2PlanId}`)
      .set("Cookie", cookieA);
    expect(v2DetailRes.status).toBe(200);
    const v2Detail = sessionTemplateVersionResponseSchema.parse(v2DetailRes.body).version;
    expect(
      v2Detail.content.learningObjectives.find((o) => o.objectiveId === "obj-2")?.classification,
    ).toBe("officially_derived");

    const cloneV2Res = await request(app)
      .post(`/api/session-templates/${templateId}/versions/${v2PlanId}/clone`)
      .set("Cookie", cookieA)
      .send({ expectedSourceRevisionId: v2Detail.revisionId });
    expect(cloneV2Res.status).toBe(201);
    const v3Clone = sessionTemplateVersionResponseSchema.parse(cloneV2Res.body).version;
    expect(v3Clone.creationMode).toBe("manual");
    expect(v3Clone.aiRunProvenance).toBeNull();
    expect(
      v3Clone.content.learningObjectives.find((o) => o.objectiveId === "obj-2")?.classification,
    ).toBe("instructor_defined");
    expect(
      v3Clone.validationReport.warnings.some(
        (w) => w.code === "OBJECTIVE_CLASSIFICATION_DOWNGRADED" && w.entityId === "obj-2",
      ),
    ).toBe(true);

    // Revalidate preserves OBJECTIVE_CLASSIFICATION_DOWNGRADED on unedited clone.
    const revalV3Res = await request(app)
      .post(`/api/session-templates/${templateId}/versions/${v3Clone.id}/revalidate`)
      .set("Cookie", cookieA)
      .send({ expectedRevisionId: v3Clone.revisionId });
    expect(revalV3Res.status).toBe(200);
    const v3Reval = sessionTemplateVersionResponseSchema.parse(revalV3Res.body).version;
    expect(
      v3Reval.validationReport.warnings.some(
        (w) => w.code === "OBJECTIVE_CLASSIFICATION_DOWNGRADED" && w.entityId === "obj-2",
      ),
    ).toBe(true);

    // Approving clone without acknowledging OBJECTIVE_CLASSIFICATION_DOWNGRADED fails 422.
    const v3ActiveCodes = Array.from(
      new Set(
        v3Reval.validationReport.warnings
          .filter((w) => w.requiresInstructorReview)
          .map((w) => w.code),
      ),
    );
    expect(v3ActiveCodes).toContain("OBJECTIVE_CLASSIFICATION_DOWNGRADED");

    const approveV3Missing = await request(app)
      .post(`/api/session-templates/${templateId}/versions/${v3Reval.id}/approve`)
      .set("Cookie", cookieA)
      .send({
        expectedRevisionId: v3Reval.revisionId,
        acknowledgedWarningCodes: v3ActiveCodes.filter(
          (code) => code !== "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
        ),
      });
    expect(approveV3Missing.status).toBe(422);

    // Approving clone WITH OBJECTIVE_CLASSIFICATION_DOWNGRADED succeeds (proving Gate 4 parity).
    const approveV3Ok = await request(app)
      .post(`/api/session-templates/${templateId}/versions/${v3Reval.id}/approve`)
      .set("Cookie", cookieA)
      .send({
        expectedRevisionId: v3Reval.revisionId,
        acknowledgedWarningCodes: v3ActiveCodes,
      });
    expect(approveV3Ok.status).toBe(200);
    const v3Approved = sessionTemplateVersionResponseSchema.parse(approveV3Ok.body).version;
    expect(v3Approved.status).toBe("approved");
    expect(v3Approved.isCurrentApproved).toBe(true);
    expect(v3Approved.acknowledgedWarnings?.acknowledgedWarningCodes).toContain(
      "OBJECTIVE_CLASSIFICATION_DOWNGRADED",
    );
  });

  it("Layer A fail-closed integrity: corrupted or missing ai_run_outputs on ai_assisted version returns 500 INTERNAL_ERROR (never null provenance)", async () => {
    // Load valid content & validationReport from v2 so the synthetic ai_assisted rows satisfy all DB CHECK constraints.
    const v2GetRes = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${v2PlanId}`)
      .set("Cookie", cookieA);
    expect(v2GetRes.status).toBe(200);
    const v2Valid = sessionTemplateVersionResponseSchema.parse(v2GetRes.body).version;

    // Case 1: Dedicated ai_assisted version whose ai_run_outputs is MISSING citation_provenance_map.
    const missingRunId = randomUUID();
    const missingVersionId = randomUUID();
    const missingRevId = randomUUID();
    await dbs.ownerDb.insert(aiRuns).values({
      id: missingRunId,
      workflow: "pedagogical_plan_generation",
      subjectId,
      curriculumVersionId: v1CurriculumId,
      sessionTemplateId: templateId,
      requestedBy: formateurA.sub,
      status: "succeeded",
      retryEpoch: 1,
      attemptNumber: 1,
      maxAttempts: 3,
      provider: "mock",
      model: "mock-e2e-plan-v1",
      isMock: true,
      promptVersion: "pedagogical_plan_generation.v1",
      schemaVersion: "1.0",
    });
    await dbs.ownerDb.insert(aiRunOutputs).values([
      {
        runId: missingRunId,
        retryEpoch: 1,
        outputKey: "raw_plan_output",
        outputType: "pedagogical_plan_output",
        schemaVersion: "1.0",
        payloadJson: { uncertainties_or_gaps: [] },
      },
      {
        runId: missingRunId,
        retryEpoch: 1,
        outputKey: "canonical_plan_baseline",
        outputType: "pedagogical_plan_content",
        schemaVersion: "1.0",
        payloadJson: v2Valid.content,
      },
    ]);
    await dbs.ownerDb.insert(sessionTemplateVersions).values({
      id: missingVersionId,
      sessionTemplateId: templateId,
      versionNumber: 90,
      status: "draft",
      creationMode: "ai_assisted",
      aiRunId: missingRunId,
      aiRunRetryEpoch: 1,
      revisionId: missingRevId,
      validatedRevisionId: missingRevId,
      contentJson: v2Valid.content,
      validationReportJson: { ...v2Valid.validationReport, revisionId: missingRevId },
      hasFormateurEdits: false,
      createdBy: formateurA.sub,
    });

    const missingRes = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${missingVersionId}`)
      .set("Cookie", cookieA);
    expect(missingRes.status).toBe(500);
    expect(errorEnvelopeSchema.parse(missingRes.body).error.code).toBe("INTERNAL_ERROR");

    // Case 2: Dedicated ai_assisted version whose citation_provenance_map is CORRUPTED.
    const corruptedRunId = randomUUID();
    const corruptedVersionId = randomUUID();
    const corruptedRevId = randomUUID();
    await dbs.ownerDb.insert(aiRuns).values({
      id: corruptedRunId,
      workflow: "pedagogical_plan_generation",
      subjectId,
      curriculumVersionId: v1CurriculumId,
      sessionTemplateId: templateId,
      requestedBy: formateurA.sub,
      status: "succeeded",
      retryEpoch: 1,
      attemptNumber: 1,
      maxAttempts: 3,
      provider: "mock",
      model: "mock-e2e-plan-v1",
      isMock: true,
      promptVersion: "pedagogical_plan_generation.v1",
      schemaVersion: "1.0",
    });
    await dbs.ownerDb.insert(aiRunCheckpoints).values([
      {
        runId: corruptedRunId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "context_snapshot_assembled",
        checkpointOrder: 1,
        frameSchemaVersion: "1.1",
        stateJson: { retrievedChunks: [] },
      },
      {
        runId: corruptedRunId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "model_output_validated",
        checkpointOrder: 3,
        frameSchemaVersion: "1.1",
        stateJson: { planOutput: {} },
      },
    ]);
    await dbs.ownerDb.insert(aiRunOutputs).values([
      {
        runId: corruptedRunId,
        retryEpoch: 1,
        outputKey: "raw_plan_output",
        outputType: "pedagogical_plan_output",
        schemaVersion: "1.0",
        payloadJson: { uncertainties_or_gaps: [] },
      },
      {
        runId: corruptedRunId,
        retryEpoch: 1,
        outputKey: "canonical_plan_baseline",
        outputType: "pedagogical_plan_content",
        schemaVersion: "1.0",
        payloadJson: v2Valid.content,
      },
      {
        runId: corruptedRunId,
        retryEpoch: 1,
        outputKey: "citation_provenance_map",
        outputType: "pedagogical_plan_citation_map",
        schemaVersion: "1.0",
        payloadJson: { corrupted: true, missingRequiredFields: "yes" },
      },
    ]);
    await dbs.ownerDb.insert(sessionTemplateVersions).values({
      id: corruptedVersionId,
      sessionTemplateId: templateId,
      versionNumber: 91,
      status: "draft",
      creationMode: "ai_assisted",
      aiRunId: corruptedRunId,
      aiRunRetryEpoch: 1,
      revisionId: corruptedRevId,
      validatedRevisionId: corruptedRevId,
      contentJson: v2Valid.content,
      validationReportJson: { ...v2Valid.validationReport, revisionId: corruptedRevId },
      hasFormateurEdits: false,
      createdBy: formateurA.sub,
    });

    const corruptedRes = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${corruptedVersionId}`)
      .set("Cookie", cookieA);
    expect(corruptedRes.status).toBe(500);
    expect(errorEnvelopeSchema.parse(corruptedRes.body).error.code).toBe("INTERNAL_ERROR");

    // Case 3 (ADR-09 D2 §2.5): Valid JSON payloads but mismatched outputType / schemaVersion -> 500 INTERNAL_ERROR.
    const badMetaRunId = randomUUID();
    const badMetaVersionId = randomUUID();
    const badMetaRevId = randomUUID();
    await dbs.ownerDb.insert(aiRuns).values({
      id: badMetaRunId,
      workflow: "pedagogical_plan_generation",
      subjectId,
      curriculumVersionId: v1CurriculumId,
      sessionTemplateId: templateId,
      requestedBy: formateurA.sub,
      status: "succeeded",
      retryEpoch: 1,
      attemptNumber: 1,
      maxAttempts: 3,
      provider: "mock",
      model: "mock-e2e-plan-v1",
      isMock: true,
      promptVersion: "pedagogical_plan_generation.v1",
      schemaVersion: "1.0",
    });
    await dbs.ownerDb.insert(aiRunCheckpoints).values([
      {
        runId: badMetaRunId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "context_snapshot_assembled",
        checkpointOrder: 1,
        frameSchemaVersion: "1.1",
        stateJson: { retrievedChunks: [] },
      },
      {
        runId: badMetaRunId,
        retryEpoch: 1,
        attemptNumber: 1,
        checkpointKey: "model_output_validated",
        checkpointOrder: 3,
        frameSchemaVersion: "1.1",
        stateJson: { planOutput: {} },
      },
    ]);
    await dbs.ownerDb.insert(aiRunOutputs).values([
      {
        runId: badMetaRunId,
        retryEpoch: 1,
        outputKey: "raw_plan_output",
        outputType: "pedagogical_plan_output",
        schemaVersion: "2.0",
        payloadJson: { uncertainties_or_gaps: [] },
      },
      {
        runId: badMetaRunId,
        retryEpoch: 1,
        outputKey: "canonical_plan_baseline",
        outputType: "pedagogical_plan_content",
        schemaVersion: "1.0",
        payloadJson: v2Valid.content,
      },
      {
        runId: badMetaRunId,
        retryEpoch: 1,
        outputKey: "citation_provenance_map",
        outputType: "pedagogical_plan_citation_map",
        schemaVersion: "1.0",
        payloadJson: {
          citationCoverage: "none",
          retrievalBucketStatuses: {
            pdm: "sufficient",
            guide_pedagogique: "sufficient",
            guide_evaluation: "sufficient",
            instructor_enrichment: "excluded_by_request",
          },
          verifiedChunkCitations: [],
          verifiedBaselineCitations: [],
          initialDowngradedObjectiveIds: [],
        },
      },
    ]);
    await dbs.ownerDb.insert(sessionTemplateVersions).values({
      id: badMetaVersionId,
      sessionTemplateId: templateId,
      versionNumber: 92,
      status: "draft",
      creationMode: "ai_assisted",
      aiRunId: badMetaRunId,
      aiRunRetryEpoch: 1,
      revisionId: badMetaRevId,
      validatedRevisionId: badMetaRevId,
      contentJson: v2Valid.content,
      validationReportJson: { ...v2Valid.validationReport, revisionId: badMetaRevId },
      hasFormateurEdits: false,
      createdBy: formateurA.sub,
    });

    const badMetaRes = await request(app)
      .get(`/api/session-templates/${templateId}/versions/${badMetaVersionId}`)
      .set("Cookie", cookieA);
    expect(badMetaRes.status).toBe(500);
    expect(errorEnvelopeSchema.parse(badMetaRes.body).error.code).toBe("INTERNAL_ERROR");
  });

  it("Real Pino log capture & redaction (ADR-09 §3.7): zero cookies, tokens, passwords, DB URLs, API keys, or plan content_json leak in structured logs", async () => {
    const fakeApiKey = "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";
    const fakeBearer = "Bearer eyJhbGciOiJIUzI1NiJ9.superSecretJwtPayload.signatureXYZ123";
    const fakeDbUrl = "postgresql://ipa_owner:TopSecretDbPass987@pg-internal:5432/ipa_prod";
    const fakeSessionSecret = "session-secret-ultra-sensitive-value-4b4";
    const contentSentinel = "CONTENT_JSON_SENTINEL_MUST_NEVER_APPEAR_IN_PINO_LOGS";

    // Issue real HTTP requests with cookies, Authorization headers, IDOR 403, and plan content body.
    const unauthRes = await request(app)
      .get(`/api/session-templates/${templateId}`)
      .set("Authorization", fakeBearer);
    expect(unauthRes.status).toBe(401);

    const idorRes = await request(app)
      .get(`/api/session-templates/${templateId}`)
      .set("Cookie", cookieB);
    expect(idorRes.status).toBe(403);

    const createManualSentinelRes = await request(app)
      .post(`/api/session-templates/${templateId}/versions`)
      .set("Cookie", cookieA)
      .send({
        content: {
          schemaVersion: "1.0",
          title: contentSentinel,
          description: "Test de non-fuite de contenu pédagogique dans les journaux structurés.",
          learnerLevel: "BTP",
          plannedMinutes: 90,
          deliveryType: "theoretical",
          prerequisites: [],
          competencyCodes: ["C01"],
          learningObjectives: [
            {
              objectiveId: "obj-sentinel",
              statement: "Objectif de test de non-fuite de contenu dans les journaux.",
              classification: "instructor_defined",
              competencyCodes: ["C01"],
              verifiedSourceRefs: [],
            },
          ],
          pedagogicalMethods: [
            {
              methodId: "m-s",
              name: "Exposé",
              rationale: "Exposé court pour test de journalisation.",
            },
          ],
          activities: [
            {
              order: 1,
              title: "Activité unique",
              phase: "introduction",
              durationMinutes: 90,
              description: "Activité de test couvrant la durée prévue de 90 minutes.",
              methodId: "m-s",
              instructorRole: "Présenter le sujet",
              learnerActivity: "Prendre des notes",
              competencyCodes: ["C01"],
              resourceIds: [],
            },
          ],
          resources: [],
          safetyInstructions: [],
          assessmentApproach: {
            summary: "Questions orales de vérification rapide.",
            methods: ["oral_questioning"],
            evaluationCriteriaCodes: ["CE01"],
            observableEvidence: ["Réponses orales cohérentes."],
            requiresEvaluationGuideReview: false,
          },
        },
      });
    expect(createManualSentinelRes.status).toBe(201);

    // Also test direct Pino error serialization & path redaction with nested Error.cause containing secrets.
    const directLines: string[] = [];
    const directStream = new Writable({
      write(chunk, _encoding, callback) {
        directLines.push(chunk.toString("utf8"));
        callback();
      },
    });
    const directLogger = createAppLogger("info", directStream);

    const fakeMigrationUrl =
      "postgresql://ipa_owner:TopSecretMigrationPass111@pg-internal:5432/ipa_prod";
    const fakeApiDbUrl = "postgresql://ipa_api:TopSecretApiDbPass222@pg-internal:5432/ipa_prod";
    const fakeWorkerDbUrl =
      "postgresql://ipa_worker:TopSecretWorkerDbPass333@pg-internal:5432/ipa_prod";
    const fakePgApiPass = "TopSecretPgApiRolePass444!";
    const fakePgWorkerPass = "TopSecretPgWorkerRolePass555!";
    const fakeRedisUrl = "redis://:TopSecretRedisPass666@redis-internal:6379";
    const fakeSetCookie = "ipa_session=TopSecretSetCookieToken777; HttpOnly; Path=/";

    const innerCause = Object.assign(
      new Error(
        `Upstream failed using key ${fakeApiKey}, db ${fakeDbUrl}, POSTGRES_WORKER_PASSWORD=${fakePgWorkerPass}, and ${fakeBearer}`,
      ),
      {
        rawHeaders: {
          authorization: fakeBearer,
          cookie: cookieA,
        },
      },
    );
    const outerErr = Object.assign(
      new Error(
        `Plan error carrying ${fakeApiKey}, MIGRATION_DATABASE_URL=${fakeMigrationUrl}, and POSTGRES_API_PASSWORD=${fakePgApiPass}`,
        { cause: innerCause },
      ),
      {
        logContext: {
          secretPayload: "SECRET_LOG_CONTEXT_MUST_NOT_BE_SERIALIZED",
        },
      },
    );

    directLogger.error(
      {
        err: outerErr,
        diagnosticCode: "E2E_PINO_DIAG_OK",
        authorization: fakeBearer,
        cookie: cookieA,
        apiKey: fakeApiKey,
        DATABASE_URL: fakeDbUrl,
        MIGRATION_DATABASE_URL: fakeMigrationUrl,
        API_DATABASE_URL: fakeApiDbUrl,
        WORKER_DATABASE_URL: fakeWorkerDbUrl,
        POSTGRES_API_PASSWORD: fakePgApiPass,
        POSTGRES_WORKER_PASSWORD: fakePgWorkerPass,
        REDIS_URL: fakeRedisUrl,
        OPENROUTER_API_KEY: fakeApiKey,
        SESSION_SECRET: fakeSessionSecret,
        nestedEnv: {
          MIGRATION_DATABASE_URL: fakeMigrationUrl,
          POSTGRES_API_PASSWORD: fakePgApiPass,
          deep: {
            POSTGRES_WORKER_PASSWORD: fakePgWorkerPass,
            REDIS_URL: fakeRedisUrl,
            visibleKey: "nested-diag-visible",
          },
        },
        req: {
          headers: {
            cookie: cookieA,
            authorization: fakeBearer,
          },
        },
        res: {
          statusCode: 500,
          headers: {
            "set-cookie": [fakeSetCookie],
            "content-type": "application/json",
          },
        },
      },
      "Synthetic secret-redaction check",
    );

    expect(capturedPinoLines.length).toBeGreaterThan(0);
    expect(directLines.length).toBe(1);

    // Verify all captured HTTP logs are valid JSON and contain ZERO leaked secrets or content_json.
    const allHttpLogText = capturedPinoLines.join("\n");
    for (const line of capturedPinoLines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      expect(() => JSON.parse(trimmed)).not.toThrow();
    }

    const cookieTokenA = cookieA.split("=")[1]?.split(";")[0] ?? cookieA;
    const cookieTokenB = cookieB.split("=")[1]?.split(";")[0] ?? cookieB;

    expect(allHttpLogText).not.toContain("SuperSecretPassword-E2E-A-99!");
    expect(allHttpLogText).not.toContain("SuperSecretPassword-E2E-B-99!");
    expect(allHttpLogText).not.toContain(cookieTokenA);
    expect(allHttpLogText).not.toContain(cookieTokenB);
    expect(allHttpLogText).not.toContain(fakeBearer);
    expect(allHttpLogText).not.toContain(contentSentinel);

    // Verify direct Pino structured error line redacted all paths AND scrubbed Error/cause strings.
    const directLine = directLines[0]!;
    const directLogLineSchema = z.object({
      diagnosticCode: z.string(),
      authorization: z.string(),
      cookie: z.string(),
      apiKey: z.string(),
      DATABASE_URL: z.string(),
      MIGRATION_DATABASE_URL: z.string(),
      API_DATABASE_URL: z.string(),
      WORKER_DATABASE_URL: z.string(),
      POSTGRES_API_PASSWORD: z.string(),
      POSTGRES_WORKER_PASSWORD: z.string(),
      REDIS_URL: z.string(),
      OPENROUTER_API_KEY: z.string(),
      SESSION_SECRET: z.string(),
      nestedEnv: z.object({
        MIGRATION_DATABASE_URL: z.string(),
        POSTGRES_API_PASSWORD: z.string(),
        deep: z.object({
          POSTGRES_WORKER_PASSWORD: z.string(),
          REDIS_URL: z.string(),
          visibleKey: z.string(),
        }),
      }),
      req: z.object({
        headers: z.object({
          cookie: z.string(),
          authorization: z.string(),
        }),
      }),
      res: z.object({
        statusCode: z.number(),
        headers: z.object({
          "set-cookie": z.string(),
          "content-type": z.string(),
        }),
      }),
    });
    const parsedDirect = directLogLineSchema.parse(JSON.parse(directLine));
    expect(parsedDirect.authorization).toBe("[REDACTED]");
    expect(parsedDirect.cookie).toBe("[REDACTED]");
    expect(parsedDirect.apiKey).toBe("[REDACTED]");
    expect(parsedDirect.DATABASE_URL).toBe("[REDACTED]");
    expect(parsedDirect.MIGRATION_DATABASE_URL).toBe("[REDACTED]");
    expect(parsedDirect.API_DATABASE_URL).toBe("[REDACTED]");
    expect(parsedDirect.WORKER_DATABASE_URL).toBe("[REDACTED]");
    expect(parsedDirect.POSTGRES_API_PASSWORD).toBe("[REDACTED]");
    expect(parsedDirect.POSTGRES_WORKER_PASSWORD).toBe("[REDACTED]");
    expect(parsedDirect.REDIS_URL).toBe("[REDACTED]");
    expect(parsedDirect.OPENROUTER_API_KEY).toBe("[REDACTED]");
    expect(parsedDirect.SESSION_SECRET).toBe("[REDACTED]");
    expect(parsedDirect.nestedEnv.MIGRATION_DATABASE_URL).toBe("[REDACTED]");
    expect(parsedDirect.nestedEnv.POSTGRES_API_PASSWORD).toBe("[REDACTED]");
    expect(parsedDirect.nestedEnv.deep.POSTGRES_WORKER_PASSWORD).toBe("[REDACTED]");
    expect(parsedDirect.nestedEnv.deep.REDIS_URL).toBe("[REDACTED]");
    expect(parsedDirect.req.headers.cookie).toBe("[REDACTED]");
    expect(parsedDirect.req.headers.authorization).toBe("[REDACTED]");
    expect(parsedDirect.res.headers["set-cookie"]).toBe("[REDACTED]");

    // Negative assertions: non-secret diagnostic values remain visible
    expect(parsedDirect.diagnosticCode).toBe("E2E_PINO_DIAG_OK");
    expect(parsedDirect.nestedEnv.deep.visibleKey).toBe("nested-diag-visible");
    expect(parsedDirect.res.statusCode).toBe(500);
    expect(parsedDirect.res.headers["content-type"]).toBe("application/json");

    expect(directLine).not.toContain(fakeApiKey);
    expect(directLine).not.toContain("TopSecretDbPass987");
    expect(directLine).not.toContain("TopSecretMigrationPass111");
    expect(directLine).not.toContain("TopSecretApiDbPass222");
    expect(directLine).not.toContain("TopSecretWorkerDbPass333");
    expect(directLine).not.toContain(fakePgApiPass);
    expect(directLine).not.toContain(fakePgWorkerPass);
    expect(directLine).not.toContain("TopSecretRedisPass666");
    expect(directLine).not.toContain("TopSecretSetCookieToken777");
    expect(directLine).not.toContain(fakeSessionSecret);
    expect(directLine).not.toContain(cookieTokenA);
    expect(directLine).not.toContain("superSecretJwtPayload");
    expect(directLine).not.toContain("SECRET_LOG_CONTEXT_MUST_NOT_BE_SERIALIZED");
    expect(directLine).not.toContain("rawHeaders");
  });
});
