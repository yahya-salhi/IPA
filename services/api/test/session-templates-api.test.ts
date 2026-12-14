import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import request from "supertest";
import pino from "pino";
import {
  aiRunDetailSchema,
  aiRunListResponseSchema,
  createAiRunResponseSchema,
  curriculumApprovalResponseSchema,
  curriculumVersionHierarchyResponseSchema,
  errorEnvelopeSchema,
  sessionTemplateDetailResponseSchema,
  sessionTemplateListResponseSchema,
  sessionTemplateResponseSchema,
  sessionTemplateVersionHistoryResponseSchema,
  sessionTemplateVersionListResponseSchema,
  sessionTemplateVersionResponseSchema,
  sourceDocumentSchema,
  subjectSchema,
  type CurriculumProposal,
  type EmbeddingIdentity,
  type PedagogicalPlanContent,
  type ProvenanceReference,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import {
  aiRuns,
  auditEvents,
  sourceIndexManifests,
} from "../src/db/schema.js";
import type { SessionClaims } from "../src/http/session.js";
import type { AiEngineClient } from "../src/ports/ai-engine-client.js";
import type { AiRunQueue } from "../src/ports/ai-queue.js";
import {
  activateStagedGeneration,
  claimManifestIndexingLease,
  stageSourceChunksBatch,
} from "../src/repositories/source-index-repository.js";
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

const PDF_V1 = Buffer.from("%PDF-1.4\n% PDM session-templates test v1\n%%EOF\n", "utf8");
const PDF_V2 = Buffer.from("%PDF-1.4\n% PDM session-templates test v2\n%%EOF\n", "utf8");

let dbs: FourRoleTestDbs;
let storageRoot: string;
let app: ReturnType<typeof createApp>;
let formateurA: SessionClaims;
let formateurB: SessionClaims;
let apprenant: SessionClaims;
let cookieA: string;
let cookieB: string;
let learnerCookie: string;

let subjectId: string;
let sourceId: string;
let sourceVersionId: string;
let v1Id: string;
let draftVersionId: string;
let sequence1Id: string;
let sequence2Id: string;
let seance1Id: string;
let seance2Id: string;

let template1Id: string;
let template2Id: string;
let officialObjectiveRef: string;
let officialObjectiveText: string;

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

function buildProposal(input: {
  targetSubjectId: string;
  docId: string;
  docVersionId: string;
  suffix?: string;
}): CurriculumProposal {
  const { targetSubjectId, docId, docVersionId, suffix = "" } = input;
  const t = (value: string, loc = "page 2"): { value: string; references: ProvenanceReference[] } =>
    makeVal(docId, docVersionId, value, loc);
  const n = (value: number, loc = "page 3"): { value: number; references: ProvenanceReference[] } =>
    makeVal(docId, docVersionId, value, loc);

  return {
    subjectId: targetSubjectId,
    modules: [
      {
        moduleNumber: t("01"),
        normalizedModuleNumber: "1",
        code: t("M1"),
        title: t(`Maintenance des systèmes${suffix}`),
        plannedHours: n(60),
        objectives: [t("Maintenir un poste de travail opérationnel")],
        competencyCodes: [t("C01")],
        evaluationCriteriaCodes: [t("CE01")],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: t("SEQ1"),
        moduleCode: t("M1"),
        title: t(`Diagnostic matériel${suffix}`),
        plannedHours: n(40),
        objectives: [t("Diagnostiquer une panne matérielle sur un poste")],
        competencyCodes: [t("C01")],
        seances: [
          { title: t("Séance 1 — Diagnostic carte mère", "page 4"), plannedMinutes: n(90, "page 4") },
        ],
      },
      {
        code: t("SEQ2"),
        moduleCode: t("M1"),
        title: t(`Remédiation logicielle${suffix}`),
        plannedHours: n(20),
        objectives: [t("Réinstaller un système d'exploitation")],
        competencyCodes: [t("C01")],
        seances: [
          { title: t("Séance 2 — Installation OS", "page 5"), plannedMinutes: n(120, "page 5") },
        ],
      },
    ],
    competencies: [
      {
        code: t("C01"),
        description: t("Diagnostiquer et remettre en état un poste informatique"),
        origin: "official",
      },
    ],
    evaluationCriteria: [
      {
        code: t("CE01"),
        description: t("Identification exacte de la panne en moins de 30 minutes"),
      },
    ],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
    approvedTotalsHours: n(60),
  };
}

function buildValidManualPlanContent(overrides?: {
  plannedMinutes?: number;
  activityMinutes?: [number, number];
  deliveryType?: "theoretical" | "practical" | "mixed";
  safetyInstructions?: string[];
  resources?: PedagogicalPlanContent["resources"];
  objectives?: PedagogicalPlanContent["learningObjectives"];
  title?: string;
}): PedagogicalPlanContent {
  const deliveryType = overrides?.deliveryType ?? "theoretical";
  const plannedMinutes = overrides?.plannedMinutes ?? 90;
  const [act1Min, act2Min] = overrides?.activityMinutes ?? [30, 60];
  return {
    schemaVersion: "1.0",
    title: overrides?.title ?? "Plan de séance — Diagnostic matériel",
    description: "Séance structurée autour du diagnostic des pannes de base.",
    deliveryType,
    plannedMinutes,
    learnerLevel: "BTP 1ère année",
    prerequisites: ["Notions de base sur l'architecture PC"],
    competencyCodes: ["C01"],
    learningObjectives: overrides?.objectives ?? [
      {
        objectiveId: "obj-1",
        statement: officialObjectiveText,
        classification: "official_requirement",
        competencyCodes: ["C01"],
        verifiedSourceRefs: [
          {
            refKind: "structured_baseline",
            chunkId: null,
            baselineRef: officialObjectiveRef,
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
        statement: "Appliquer la procédure de sécurité antistatique de l'atelier",
        classification: "instructor_defined",
        competencyCodes: ["C01"],
        verifiedSourceRefs: [],
      },
    ],
    pedagogicalMethods: [
      {
        methodId: "meth-1",
        name: "Exposé interactif",
        rationale: "Présentation guidée des étapes de diagnostic avec questionnement ciblé.",
      },
    ],
    activities: [
      {
        order: 1,
        title: "Mise en situation et rappel théorique",
        phase: "introduction",
        durationMinutes: act1Min,
        description: "Présenter le cas d'un poste qui ne démarre pas et recueillir les hypothèses.",
        methodId: "meth-1",
        instructorRole: "Animer la mise en situation et recenser les hypothèses.",
        learnerActivity: "Formuler des hypothèses de panne à partir des symptômes observés.",
        competencyCodes: ["C01"],
        resourceIds: [],
      },
      {
        order: 2,
        title: "Étude guidée du schéma de diagnostic",
        phase: "guided_practice",
        durationMinutes: act2Min,
        description: "Suivre l'arbre de décision pour isoler alimentation, RAM et carte mère.",
        methodId: "meth-1",
        instructorRole: "Guider la lecture de l'arbre de diagnostic et valider chaque étape.",
        learnerActivity: "Compléter la fiche de diagnostic en appliquant l'arbre de décision.",
        competencyCodes: ["C01"],
        resourceIds: [],
      },
    ],
    resources: overrides?.resources ?? [],
    safetyInstructions: overrides?.safetyInstructions ?? [],
    assessmentApproach: {
      summary: "Vérification formative par fiche d'observation et questions de synthèse.",
      methods: ["oral_questioning", "formative_check"],
      evaluationCriteriaCodes: ["CE01"],
      observableEvidence: ["Fiche de diagnostic complétée avec cause racine identifiée."],
      requiresEvaluationGuideReview: false,
    },
  };
}

function createFakeAiDeps(options?: {
  isMock?: boolean;
}): { aiEngineClient: AiEngineClient; aiQueue: AiRunQueue } {
  const isMock = options?.isMock ?? true;
  const aiEngineClient: AiEngineClient = {
    getHealth: async () => ({
      reachable: true,
      aiEngineEnabled: true,
      providerHealth: {
        status: "healthy",
        provider: isMock ? "mock" : "ollama",
        model: isMock ? "mock-model" : "configured-local-model",
        isMock,
        runtimeVersion: "1.0.0",
        detail: "ok",
      },
    }),
    embedTexts: async () => {
      throw new Error("embedTexts not expected in API route test");
    },
    executeWorkflow: async function* () {
      throw new Error("executeWorkflow not expected in API route test");
    },
    executePlanWorkflow: async function* () {
      throw new Error("executePlanWorkflow not expected in API route test");
    },
  };
  const aiQueue: AiRunQueue = {
    enqueue: async () => undefined,
    close: async () => undefined,
    ping: async () => true,
  };
  return { aiEngineClient, aiQueue };
}

beforeAll(async () => {
  dbs = createFourRoleTestDbs();
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-4b4-templates-"));

  const suffix = randomUUID().slice(0, 8);
  formateurA = await createTestUser(dbs.ownerDb, {
    name: "Formateur A Templates",
    username: `formateur-4b4-a-${suffix}`,
    password: "password-4b4-a",
    role: "formateur",
  });
  formateurB = await createTestUser(dbs.ownerDb, {
    name: "Formateur B Templates",
    username: `formateur-4b4-b-${suffix}`,
    password: "password-4b4-b",
    role: "formateur",
  });
  apprenant = await createTestUser(dbs.ownerDb, {
    name: "Apprenant Templates",
    username: `apprenant-4b4-${suffix}`,
    password: "password-4b4-learner",
    role: "apprenant",
  });

  const fakes = createFakeAiDeps();
  app = createApp({
    env: { ...apiEnv, MAX_UPLOAD_BYTES: 8192, STORAGE_ROOT: storageRoot, AI_ENABLED: true },
    db: dbs.apiDb,
    logger: pino({ level: "silent" }),
    aiEngineClient: fakes.aiEngineClient,
    aiQueue: fakes.aiQueue,
  });

  cookieA = await login(app, formateurA.username, "password-4b4-a");
  cookieB = await login(app, formateurB.username, "password-4b4-b");
  learnerCookie = await login(app, apprenant.username, "password-4b4-learner");

  const subjectRes = await request(app)
    .post("/api/subjects")
    .set("Cookie", cookieA)
    .send({
      code: `T4B4-${suffix.toUpperCase()}`,
      name: "Maintenance informatique 4B.4",
      targetAudience: "Apprenants BTP",
      plannedHours: 60,
    });
  expect(subjectRes.status).toBe(201);
  subjectId = subjectSchema.parse(subjectRes.body).id;

  const uploadRes = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/sources`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: "PDM-4B4.pdf", category: "pdm" })
    .send(PDF_V1);
  expect(uploadRes.status).toBe(201);
  const uploaded = sourceDocumentSchema.parse(uploadRes.body);
  sourceId = uploaded.id;
  sourceVersionId = uploaded.versionId;

  const docsV1 = await listSourceDocuments(dbs.apiDb, subjectId);
  const hashV1 = computeSourceSetHashFromRecords(docsV1);

  const v1Draft = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildProposal({
      targetSubjectId: subjectId,
      docId: sourceId,
      docVersionId: uploaded.versionId,
    }),
    sourceSetHash: hashV1,
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [uploaded.versionId],
  });
  v1Id = v1Draft.id;

  const approveRes = await request(app)
    .post(`/api/curriculum/versions/${v1Id}/approve`)
    .set("Cookie", cookieA)
    .send({ note: "Approbation v1 4B.4" });
  expect(approveRes.status).toBe(200);
  curriculumApprovalResponseSchema.parse(approveRes.body);

  // Also create an unapproved draft curriculum version to verify 409 CURRICULUM_NOT_APPROVED.
  const extraDraft = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildProposal({
      targetSubjectId: subjectId,
      docId: sourceId,
      docVersionId: uploaded.versionId,
      suffix: " (brouillon)",
    }),
    sourceSetHash: hashV1,
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [uploaded.versionId],
  });
  draftVersionId = extraDraft.id;

  // Read persisted UUIDs via C1 hierarchy endpoint!
  const hierarchyRes = await request(app)
    .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
    .set("Cookie", cookieA);
  expect(hierarchyRes.status).toBe(200);
  const hierarchy = curriculumVersionHierarchyResponseSchema.parse(hierarchyRes.body);
  const seq1 = hierarchy.modules[0]?.sequences[0];
  const seq2 = hierarchy.modules[0]?.sequences[1];
  const sea1 = seq1?.seances[0];
  const sea2 = seq2?.seances[0];
  if (!seq1 || !seq2 || !sea1 || !sea2) {
    throw new Error("expected persisted sequences and seances from C1 hierarchy");
  }
  sequence1Id = seq1.id;
  sequence2Id = seq2.id;
  seance1Id = sea1.id;
  seance2Id = sea2.id;
});

afterAll(async () => {
  await dbs.close();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("Slice 4B.4 — 16 /api/session-templates Routes, retryAiRun & IDOR Isolation", () => {
  it("Routes 1–4: template CRUD, ASCII code uniqueness, immutable pinning rejection, C1 planningBaseline, and no-op audit restraint", async () => {
    // Cross-sequence sourceSeanceId denied (403 anti-enumeration).
    const crossSeance = await request(app)
      .post("/api/session-templates")
      .set("Cookie", cookieA)
      .send({
        sequenceId: sequence1Id,
        sourceSeanceId: seance2Id,
        code: "S01-BAD",
        title: "Séance cross-sequence",
        plannedMinutes: 90,
        deliveryType: "theoretical",
      });
    expect(crossSeance.status).toBe(403);
    expect(errorEnvelopeSchema.parse(crossSeance.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    // Draft curriculum version sequence rejected with 409 CURRICULUM_NOT_APPROVED.
    const draftSeqRows = await dbs.ownerDb.execute<{ id: string }>(
      sql`SELECT s.id FROM public.sequences s INNER JOIN public.modules m ON m.id = s.module_id WHERE m.curriculum_version_id = ${draftVersionId} LIMIT 1`,
    );
    const draftSeqId = draftSeqRows[0]?.id;
    if (!draftSeqId) throw new Error("expected sequence on draft version");
    const draftCreate = await request(app)
      .post("/api/session-templates")
      .set("Cookie", cookieA)
      .send({
        sequenceId: draftSeqId,
        code: "S01-DRAFT",
        title: "Séance sur brouillon",
        plannedMinutes: 90,
        deliveryType: "theoretical",
      });
    expect(draftCreate.status).toBe(409);
    expect(errorEnvelopeSchema.parse(draftCreate.body).error.code).toBe("CURRICULUM_NOT_APPROVED");

    // Invalid non-ASCII / internal whitespace code rejected 400.
    const badCode = await request(app)
      .post("/api/session-templates")
      .set("Cookie", cookieA)
      .send({
        sequenceId: sequence1Id,
        code: "S 01",
        title: "Code invalide",
        plannedMinutes: 90,
        deliveryType: "theoretical",
      });
    expect(badCode.status).toBe(400);

    // Create template 1 (with sourceSeanceId) and template 2 (on sequence 2).
    const create1 = await request(app)
      .post("/api/session-templates")
      .set("Cookie", cookieA)
      .send({
        sequenceId: sequence1Id,
        sourceSeanceId: seance1Id,
        code: "S01-DIAG",
        title: "Séance 1 — Diagnostic carte mère",
        description: "Approche méthodique du diagnostic matériel.",
        plannedMinutes: 90,
        deliveryType: "theoretical",
      });
    expect(create1.status).toBe(201);
    const tpl1 = sessionTemplateResponseSchema.parse(create1.body).template;
    template1Id = tpl1.id;
    expect(tpl1.curriculumVersionId).toBe(v1Id);
    expect(tpl1.sequenceId).toBe(sequence1Id);
    expect(tpl1.sourceSeanceId).toBe(seance1Id);

    // Case-insensitive curriculum-version-wide code uniqueness across sequences (409 CONFLICT).
    const dupCode = await request(app)
      .post("/api/session-templates")
      .set("Cookie", cookieA)
      .send({
        sequenceId: sequence2Id,
        code: "s01-diag",
        title: "Doublon code sur autre séquence",
        plannedMinutes: 120,
        deliveryType: "mixed",
      });
    expect(dupCode.status).toBe(409);
    expect(errorEnvelopeSchema.parse(dupCode.body).error.code).toBe("CONFLICT");

    const create2 = await request(app)
      .post("/api/session-templates")
      .set("Cookie", cookieA)
      .send({
        sequenceId: sequence2Id,
        sourceSeanceId: null,
        code: "S02-OS",
        title: "Séance 2 — Installation système",
        plannedMinutes: 120,
        deliveryType: "mixed",
      });
    expect(create2.status).toBe(201);
    template2Id = sessionTemplateResponseSchema.parse(create2.body).template.id;

    // Route 2: GET /api/session-templates with filters and unowned filter 403.
    const listAll = await request(app)
      .get("/api/session-templates")
      .set("Cookie", cookieA)
      .query({ subjectId });
    expect(listAll.status).toBe(200);
    expect(
      sessionTemplateListResponseSchema.parse(listAll.body).templates.map((t) => t.code),
    ).toEqual(["S01-DIAG", "S02-OS"]);

    const listBySeq = await request(app)
      .get("/api/session-templates")
      .set("Cookie", cookieA)
      .query({ sequenceId: sequence1Id });
    expect(listBySeq.status).toBe(200);
    expect(sessionTemplateListResponseSchema.parse(listBySeq.body).templates).toHaveLength(1);

    const listMissingFilter = await request(app)
      .get("/api/session-templates")
      .set("Cookie", cookieA)
      .query({ subjectId: randomUUID() });
    expect(listMissingFilter.status).toBe(403);
    expect(errorEnvelopeSchema.parse(listMissingFilter.body).error.code).toBe(
      "RESOURCE_NOT_ACCESSIBLE",
    );

    // Route 3: GET /api/session-templates/:sessionId embeds C1 official-only planningBaseline.
    const detailRes = await request(app)
      .get(`/api/session-templates/${template1Id}`)
      .set("Cookie", cookieA);
    expect(detailRes.status).toBe(200);
    const detail = sessionTemplateDetailResponseSchema.parse(detailRes.body);
    expect(detail.planningBaseline.origin).toBe("official");
    expect(detail.planningBaseline.curriculumVersionId).toBe(v1Id);
    expect(detail.planningBaseline.sequenceId).toBe(sequence1Id);
    expect(detail.planningBaseline.sourceSeanceId).toBe(seance1Id);
    expect(detail.planningBaseline.sourceSeancePlannedMinutes).toBe(90);
    expect(detail.planningBaseline.officialObjectives.length).toBeGreaterThanOrEqual(1);
    const firstObj = detail.planningBaseline.officialObjectives[0];
    if (!firstObj) throw new Error("expected official objective in planningBaseline");
    expect(firstObj.baselineRef.startsWith("baseline:objective:")).toBe(true);
    expect(firstObj.origin).toBe("official");
    officialObjectiveRef = firstObj.baselineRef;
    officialObjectiveText = firstObj.officialText;

    // Route 4: PATCH rejects immutable pinning fields (400 .strict()), emits no audit on no-op, audits real diff.
    const badPatch = await request(app)
      .patch(`/api/session-templates/${template1Id}`)
      .set("Cookie", cookieA)
      .send({ sequenceId: sequence2Id });
    expect(badPatch.status).toBe(400);

    const noopPatch = await request(app)
      .patch(`/api/session-templates/${template1Id}`)
      .set("Cookie", cookieA)
      .send({ title: "Séance 1 — Diagnostic carte mère" });
    expect(noopPatch.status).toBe(200);

    const auditsAfterNoop = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "session_template_updated"),
          eq(auditEvents.targetId, template1Id),
        ),
      );
    expect(auditsAfterNoop).toHaveLength(0);

    const realPatch = await request(app)
      .patch(`/api/session-templates/${template1Id}`)
      .set("Cookie", cookieA)
      .send({ title: "Séance 1 — Diagnostic matériel complet" });
    expect(realPatch.status).toBe(200);
    expect(sessionTemplateResponseSchema.parse(realPatch.body).template.title).toBe(
      "Séance 1 — Diagnostic matériel complet",
    );

    const auditsAfterEdit = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "session_template_updated"),
          eq(auditEvents.targetId, template1Id),
        ),
      );
    expect(auditsAfterEdit).toHaveLength(1);
    expect(auditsAfterEdit[0]?.metadata).toMatchObject({
      changedFields: ["title"],
    });
  });

  it("Routes 5–14 & 16: manual authoring, edit, clone, submit-review, revalidate, 6-case approve + superseding, reject, archive, and history work with AI Kill Switch OFF", async () => {
    // Turn runtime Kill Switch OFF — all manual operations stay operational!
    const disableRes = await request(app)
      .patch("/api/ai/status")
      .set("Cookie", cookieA)
      .send({ enabled: false, reason: "Test mode manuel hors IA" });
    expect(disableRes.status).toBe(200);

    try {
      // AI generation is blocked 503 AI_DISABLED while Kill Switch is OFF.
      const genBlocked = await request(app)
        .post(`/api/session-templates/${template1Id}/generate-plan`)
        .set("Cookie", cookieA)
        .send({ planInputs: { includeEnrichment: false } });
      expect(genBlocked.status).toBe(503);
      expect(errorEnvelopeSchema.parse(genBlocked.body).error.code).toBe("AI_DISABLED");

      // Route 5: Tier 1 invalid body -> 400 (0 rows created).
      const tier1Res = await request(app)
        .post(`/api/session-templates/${template1Id}/versions`)
        .set("Cookie", cookieA)
        .send({ content: { schemaVersion: "1.0" } });
      expect(tier1Res.status).toBe(400);

      // Route 5: Tier 2 duration mismatch persists editable blocked draft (canApprove = false).
      const blockedCreate = await request(app)
        .post(`/api/session-templates/${template1Id}/versions`)
        .set("Cookie", cookieA)
        .send({
          content: buildValidManualPlanContent({
            plannedMinutes: 90,
            activityMinutes: [20, 30], // sum 50 != 90 -> Tier 2 blocker
          }),
        });
      expect(blockedCreate.status).toBe(201);
      const v1Blocked = sessionTemplateVersionResponseSchema.parse(blockedCreate.body).version;
      expect(v1Blocked.versionNumber).toBe(1);
      expect(v1Blocked.creationMode).toBe("manual");
      expect(v1Blocked.aiRunProvenance).toBeNull();
      expect(v1Blocked.canApprove).toBe(false);
      expect(v1Blocked.blockingCount).toBeGreaterThan(0);

      // Verify server-owned classification: official_requirement preserved ONLY on exact baseline:objective:* match,
      // and spoofed official_requirement without baseline ref is downgraded to instructor_defined.
      const spoofedCreate = await request(app)
        .post(`/api/session-templates/${template1Id}/versions`)
        .set("Cookie", cookieA)
        .send({
          content: buildValidManualPlanContent({
            deliveryType: "mixed",
            safetyInstructions: [], // triggers Tier 3 SAFETY_INSTRUCTIONS_MISSING
            objectives: [
              {
                objectiveId: "obj-spoof",
                statement: "Objectif inventé par client",
                classification: "official_requirement",
                competencyCodes: ["C01"],
                verifiedSourceRefs: [],
              },
              {
                objectiveId: "obj-picker",
                statement: officialObjectiveText,
                classification: "official_requirement",
                competencyCodes: ["C01"],
                verifiedSourceRefs: [
                  {
                    refKind: "structured_baseline",
                    chunkId: null,
                    baselineRef: officialObjectiveRef,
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
      expect(spoofedCreate.status).toBe(201);
      const v2 = sessionTemplateVersionResponseSchema.parse(spoofedCreate.body).version;
      expect(v2.versionNumber).toBe(2);
      expect(v2.content.learningObjectives[0]?.classification).toBe("instructor_defined");
      expect(v2.content.learningObjectives[1]?.classification).toBe("official_requirement");
      expect(v2.canApprove).toBe(true);
      const v2WarningCodes = Array.from(
        new Set(v2.validationReport.warnings.map((w) => w.code)),
      ).sort();
      expect(v2WarningCodes).toContain("SAFETY_INSTRUCTIONS_MISSING");

      // Route 10: submit-review blocks Tier 2 draft (422) and stale revision (409).
      const submitBlocked = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v1Blocked.id}/submit-review`)
        .set("Cookie", cookieA)
        .send({ expectedRevisionId: v1Blocked.revisionId });
      expect(submitBlocked.status).toBe(422);

      // Route 8: PATCH fixes v1Blocked duration, rotates revisionId, sets hasFormateurEdits = true.
      const stalePatch = await request(app)
        .patch(`/api/session-templates/${template1Id}/versions/${v1Blocked.id}`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: randomUUID(),
          content: buildValidManualPlanContent(),
        });
      expect(stalePatch.status).toBe(409);

      const fixPatch = await request(app)
        .patch(`/api/session-templates/${template1Id}/versions/${v1Blocked.id}`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v1Blocked.revisionId,
          content: buildValidManualPlanContent(),
        });
      expect(fixPatch.status).toBe(200);
      const v1Fixed = sessionTemplateVersionResponseSchema.parse(fixPatch.body).version;
      expect(v1Fixed.revisionId).not.toBe(v1Blocked.revisionId);
      expect(v1Fixed.hasFormateurEdits).toBe(true);
      expect(v1Fixed.canApprove).toBe(true);

      // Route 10: submit-review succeeds on v1Fixed (draft -> in_review).
      const submitOk = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v1Fixed.id}/submit-review`)
        .set("Cookie", cookieA)
        .send({ expectedRevisionId: v1Fixed.revisionId });
      expect(submitOk.status).toBe(200);
      const v1InReview = sessionTemplateVersionResponseSchema.parse(submitOk.body).version;
      expect(v1InReview.status).toBe("in_review");

      // PATCH on in_review fails 409 CONFLICT.
      const patchInReview = await request(app)
        .patch(`/api/session-templates/${template1Id}/versions/${v1InReview.id}`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v1InReview.revisionId,
          content: buildValidManualPlanContent({ title: "Tentative edit in_review" }),
        });
      expect(patchInReview.status).toBe(409);

      // Route 11: GUC-fenced revalidate on in_review rotates revisionId while preserving content verbatim.
      const revalRes = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v1InReview.id}/revalidate`)
        .set("Cookie", cookieA)
        .send({ expectedRevisionId: v1InReview.revisionId });
      expect(revalRes.status).toBe(200);
      const v1Reval = sessionTemplateVersionResponseSchema.parse(revalRes.body).version;
      expect(v1Reval.status).toBe("in_review");
      expect(v1Reval.revisionId).not.toBe(v1InReview.revisionId);
      expect(v1Reval.content).toEqual(v1InReview.content);

      // Route 12: 6-case Tier 3 acknowledgement checks + committed plan_approval_rejected audit rows!
      // Case C: unknown code -> 422 (never echoed in audit metadata!)
      const unknownAck = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v2.id}/approve`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v2.revisionId,
          acknowledgedWarningCodes: ["SECRET_UNTRUSTED_CLIENT_STRING"],
        });
      expect(unknownAck.status).toBe(422);

      // Case D: duplicate code -> 422
      const dupAck = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v2.id}/approve`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v2.revisionId,
          acknowledgedWarningCodes: ["SAFETY_INSTRUCTIONS_MISSING", "SAFETY_INSTRUCTIONS_MISSING"],
        });
      expect(dupAck.status).toBe(422);

      // Case B: missing required warning code -> 422
      const missingAck = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v2.id}/approve`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v2.revisionId,
          acknowledgedWarningCodes: [],
        });
      expect(missingAck.status).toBe(422);

      // Case E: spurious known code not active on v1Reval (alongside all active codes) -> 409 CONFLICT
      const v1ActiveCodes = Array.from(
        new Set(v1Reval.validationReport.warnings.map((w) => w.code)),
      );
      const spuriousAck = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v1Reval.id}/approve`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v1Reval.revisionId,
          acknowledgedWarningCodes: [...v1ActiveCodes, "SAFETY_INSTRUCTIONS_MISSING"],
        });
      expect(spuriousAck.status).toBe(409);

      // Verify committed plan_approval_rejected rows exist and never echoed untrusted client string!
      const v2RejectAudits = await dbs.ownerDb
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "plan_approval_rejected"),
            eq(auditEvents.targetId, v2.id),
          ),
        );
      expect(v2RejectAudits).toHaveLength(3);
      expect(JSON.stringify(v2RejectAudits)).not.toContain("SECRET_UNTRUSTED_CLIENT_STRING");

      // Approve v1Reval (with exact active warning codes, e.g. GUIDE_EVALUATION_NOT_AVAILABLE if any).
      const approveV1 = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v1Reval.id}/approve`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v1Reval.revisionId,
          acknowledgedWarningCodes: v1ActiveCodes,
          approvalNote: "Validation v1",
        });
      expect(approveV1.status).toBe(200);
      const v1Approved = sessionTemplateVersionResponseSchema.parse(approveV1.body).version;
      expect(v1Approved.status).toBe("approved");
      expect(v1Approved.isCurrentApproved).toBe(true);
      expect(v1Approved.acknowledgedWarnings?.revisionId).toBe(v1Reval.revisionId);

      // Approve v2 directly (draft -> approved) superseding v1Approved (old-first / new-second)!
      const approveV2 = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v2.id}/approve`)
        .set("Cookie", cookieA)
        .send({
          expectedRevisionId: v2.revisionId,
          acknowledgedWarningCodes: v2WarningCodes,
          approvalNote: "Validation v2 remplaçant v1",
        });
      expect(approveV2.status).toBe(200);
      const v2Approved = sessionTemplateVersionResponseSchema.parse(approveV2.body).version;
      expect(v2Approved.status).toBe("approved");
      expect(v2Approved.isCurrentApproved).toBe(true);

      // Verify v1 is now supersededById = v2.id and isCurrentApproved = false!
      const v1AfterSupersede = await request(app)
        .get(`/api/session-templates/${template1Id}/versions/${v1Approved.id}`)
        .set("Cookie", cookieA);
      expect(v1AfterSupersede.status).toBe(200);
      const v1Sup = sessionTemplateVersionResponseSchema.parse(v1AfterSupersede.body).version;
      expect(v1Sup.supersededById).toBe(v2Approved.id);
      expect(v1Sup.isCurrentApproved).toBe(false);

      // Route 9: Clone from approved (and test reject + archive + clone from rejected & archived).
      const staleClone = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v2Approved.id}/clone`)
        .set("Cookie", cookieA)
        .send({ expectedSourceRevisionId: randomUUID() });
      expect(staleClone.status).toBe(409);

      const cloneFromApproved = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v2Approved.id}/clone`)
        .set("Cookie", cookieA)
        .send({ expectedSourceRevisionId: v2Approved.revisionId });
      expect(cloneFromApproved.status).toBe(201);
      const v3 = sessionTemplateVersionResponseSchema.parse(cloneFromApproved.body).version;
      expect(v3.versionNumber).toBe(3);
      expect(v3.parentVersionId).toBe(v2Approved.id);
      expect(v3.creationMode).toBe("manual");
      expect(v3.hasFormateurEdits).toBe(false);

      // Route 13: Reject v3, then clone from rejected!
      const rejectV3 = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v3.id}/reject`)
        .set("Cookie", cookieA)
        .send({ expectedRevisionId: v3.revisionId, rejectionReason: "Version d'essai écartée." });
      expect(rejectV3.status).toBe(200);
      const v3Rejected = sessionTemplateVersionResponseSchema.parse(rejectV3.body).version;
      expect(v3Rejected.status).toBe("rejected");
      expect(v3Rejected.rejectionReason).toBe("Version d'essai écartée.");

      const cloneFromRejected = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v3Rejected.id}/clone`)
        .set("Cookie", cookieA)
        .send({ expectedSourceRevisionId: v3Rejected.revisionId });
      expect(cloneFromRejected.status).toBe(201);
      const v4 = sessionTemplateVersionResponseSchema.parse(cloneFromRejected.body).version;
      expect(v4.versionNumber).toBe(4);
      expect(v4.parentVersionId).toBe(v3Rejected.id);

      // Route 14: Archive v4, then clone from archived!
      const archiveV4 = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v4.id}/archive`)
        .set("Cookie", cookieA)
        .send({ expectedRevisionId: v4.revisionId, archiveNote: "Archivée proprement." });
      expect(archiveV4.status).toBe(200);
      const v4Archived = sessionTemplateVersionResponseSchema.parse(archiveV4.body).version;
      expect(v4Archived.status).toBe("archived");

      const cloneFromArchived = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v4Archived.id}/clone`)
        .set("Cookie", cookieA)
        .send({ expectedSourceRevisionId: v4Archived.revisionId });
      expect(cloneFromArchived.status).toBe(201);
      const v5 = sessionTemplateVersionResponseSchema.parse(cloneFromArchived.body).version;
      expect(v5.versionNumber).toBe(5);

      // Clone from draft (v5) -> v6, then submit v6 -> in_review and clone from in_review -> v7,
      // proving all 5 source states (draft, in_review, approved, rejected, archived) are cloneable!
      const cloneFromDraft = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v5.id}/clone`)
        .set("Cookie", cookieA)
        .send({ expectedSourceRevisionId: v5.revisionId });
      expect(cloneFromDraft.status).toBe(201);
      const v6 = sessionTemplateVersionResponseSchema.parse(cloneFromDraft.body).version;
      expect(v6.versionNumber).toBe(6);
      expect(v6.parentVersionId).toBe(v5.id);

      const submitV6 = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v6.id}/submit-review`)
        .set("Cookie", cookieA)
        .send({ expectedRevisionId: v6.revisionId });
      expect(submitV6.status).toBe(200);
      const v6InReview = sessionTemplateVersionResponseSchema.parse(submitV6.body).version;
      expect(v6InReview.status).toBe("in_review");

      const cloneFromInReview = await request(app)
        .post(`/api/session-templates/${template1Id}/versions/${v6InReview.id}/clone`)
        .set("Cookie", cookieA)
        .send({ expectedSourceRevisionId: v6InReview.revisionId });
      expect(cloneFromInReview.status).toBe(201);
      const v7 = sessionTemplateVersionResponseSchema.parse(cloneFromInReview.body).version;
      expect(v7.versionNumber).toBe(7);
      expect(v7.parentVersionId).toBe(v6InReview.id);

      // Route 6 & 16: list versions + version history timeline (strictly session_template_version events).
      const listVersionsRes = await request(app)
        .get(`/api/session-templates/${template1Id}/versions`)
        .set("Cookie", cookieA);
      expect(listVersionsRes.status).toBe(200);
      expect(sessionTemplateVersionListResponseSchema.parse(listVersionsRes.body).versions).toHaveLength(7);

      const historyRes = await request(app)
        .get(`/api/session-templates/${template1Id}/versions/${v1Approved.id}/history`)
        .set("Cookie", cookieA);
      expect(historyRes.status).toBe(200);
      const history = sessionTemplateVersionHistoryResponseSchema.parse(historyRes.body);
      expect(history.events.map((e) => e.action)).toEqual([
        "plan_version_created",
        "plan_draft_edited",
        "plan_submitted_for_review",
        "plan_revalidated",
        "plan_approval_rejected",
        "plan_approved",
      ]);
    } finally {
      // Re-enable Kill Switch for subsequent async generation tests.
      await request(app)
        .patch("/api/ai/status")
        .set("Cookie", cookieA)
        .send({ enabled: true, reason: "Fin test mode manuel" });
    }
  });

  it("Route 15 & /api/ai/runs: async 202 generate-plan, index guard, Idempotency-Key, single-active-run, sessionTemplateId filter, and ADR-07 §4.11 retryAiRun preflight", async () => {
    // 1. Before source_index_manifests is indexed -> 409 SOURCE_INDEX_NOT_READY.
    const notReady = await request(app)
      .post(`/api/session-templates/${template1Id}/generate-plan`)
      .set("Cookie", cookieA)
      .send({ planInputs: { includeEnrichment: false } });
    expect(notReady.status).toBe(409);
    expect(errorEnvelopeSchema.parse(notReady.body).error.code).toBe("SOURCE_INDEX_NOT_READY");

    // Activate an indexed source_index_manifest for subjectId via the sanctioned Ticket 07 worker path.
    const embedIdentity: EmbeddingIdentity = {
      provider: "mock",
      model: "mock-embed",
      modelDigest: null,
      dimensions: 128,
      isMock: true,
    };
    const lease = await claimManifestIndexingLease(dbs.workerDb, {
      subjectId,
      leaseOwner: "test-4b4-indexer",
      leaseMs: 60_000,
    });
    if (!lease) throw new Error("expected manifest indexing lease");
    const unitVec = new Array<number>(128).fill(0);
    unitVec[0] = 1;
    await stageSourceChunksBatch(dbs.workerDb, {
      manifestId: lease.manifestId,
      subjectId,
      generation: lease.generation,
      leaseToken: lease.leaseToken,
      fencingToken: lease.fencingToken,
      embeddingIdentity: embedIdentity,
      items: [
        {
          chunk: {
            origin: "official",
            sourceKind: "official_document",
            documentVersionId: sourceVersionId,
            documentCategory: "pdm",
            amendmentId: null,
            amendmentKind: null,
            pinnedCurriculumVersionId: null,
            visibility: "formateur",
            chunkIndex: 0,
            elementKind: "text",
            pageNumber: 2,
            section: "M1 SEQ1",
            location: "page 2",
            content: "Diagnostic matériel sur poste de travail (M1 SEQ1 C01).",
            contentSha256: createHash("sha256").update(`4b4-pdm-${subjectId}`).digest("hex"),
            metadataJson: {},
          },
          embedding: unitVec,
        },
      ],
    });
    await activateStagedGeneration(dbs.workerDb, {
      manifestId: lease.manifestId,
      generation: lease.generation,
      leaseToken: lease.leaseToken,
      fencingToken: lease.fencingToken,
      expectedChunkCount: 1,
      embeddingIdentity: embedIdentity,
    });

    // 2. Cross-template parentVersionId rejected 403 RESOURCE_NOT_ACCESSIBLE.
    const t1VersionsRes = await request(app)
      .get(`/api/session-templates/${template1Id}/versions`)
      .set("Cookie", cookieA);
    const t1VersionId = sessionTemplateVersionListResponseSchema.parse(t1VersionsRes.body).versions[0]?.id;
    if (!t1VersionId) throw new Error("expected version on template1");

    const crossParent = await request(app)
      .post(`/api/session-templates/${template2Id}/generate-plan`)
      .set("Cookie", cookieA)
      .send({
        planInputs: { includeEnrichment: false },
        parentVersionId: t1VersionId,
      });
    expect(crossParent.status).toBe(403);
    expect(errorEnvelopeSchema.parse(crossParent.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    // 3. Valid async 202 enqueue with Idempotency-Key & parentVersionId.
    const idemKey = `plan-idem-${randomUUID()}`;
    const genRes = await request(app)
      .post(`/api/session-templates/${template1Id}/generate-plan`)
      .set("Cookie", cookieA)
      .set("Idempotency-Key", idemKey)
      .send({
        planInputs: { includeEnrichment: true, targetLearnerLevel: "BTP 1ère année" },
        parentVersionId: t1VersionId,
        mockScenario: "valid_cited",
      });
    expect(genRes.status).toBe(202);
    const createdRun = createAiRunResponseSchema.parse(genRes.body);
    expect(createdRun.workflow).toBe("pedagogical_plan_generation");
    expect(createdRun.replayed).toBe(false);

    // Same Idempotency-Key on same template replays identically (202, replayed: true).
    const replayRes = await request(app)
      .post(`/api/session-templates/${template1Id}/generate-plan`)
      .set("Cookie", cookieA)
      .set("Idempotency-Key", idemKey)
      .send({
        planInputs: { includeEnrichment: true },
      });
    expect(replayRes.status).toBe(202);
    const replayedRun = createAiRunResponseSchema.parse(replayRes.body);
    expect(replayedRun.runId).toBe(createdRun.runId);
    expect(replayedRun.replayed).toBe(true);

    // Same Idempotency-Key reused on DIFFERENT template -> 409 CONFLICT.
    const crossIdem = await request(app)
      .post(`/api/session-templates/${template2Id}/generate-plan`)
      .set("Cookie", cookieA)
      .set("Idempotency-Key", idemKey)
      .send({ planInputs: { includeEnrichment: false } });
    expect(crossIdem.status).toBe(409);

    // Single-active-run exclusivity: second distinct request while active -> 409 CONFLICT.
    const secondActive = await request(app)
      .post(`/api/session-templates/${template1Id}/generate-plan`)
      .set("Cookie", cookieA)
      .send({ planInputs: { includeEnrichment: false } });
    expect(secondActive.status).toBe(409);

    // GET /api/ai/runs?sessionTemplateId=... filters & projects sessionTemplateId; unowned -> 403.
    const listRunsRes = await request(app)
      .get("/api/ai/runs")
      .set("Cookie", cookieA)
      .query({ sessionTemplateId: template1Id });
    expect(listRunsRes.status).toBe(200);
    const listedRuns = aiRunListResponseSchema.parse(listRunsRes.body);
    expect(listedRuns.runs).toHaveLength(1);
    expect(listedRuns.runs[0]?.sessionTemplateId).toBe(template1Id);

    const runDetailRes = await request(app)
      .get(`/api/ai/runs/${createdRun.runId}`)
      .set("Cookie", cookieA);
    expect(runDetailRes.status).toBe(200);
    expect(aiRunDetailSchema.parse(runDetailRes.body).sessionTemplateId).toBe(template1Id);

    const listRunsOther = await request(app)
      .get("/api/ai/runs")
      .set("Cookie", cookieB)
      .query({ sessionTemplateId: template1Id });
    expect(listRunsOther.status).toBe(403);

    // Transition run to failed via workerDb to test ADR-07 §4.11 retryAiRun preflights!
    await dbs.workerDb
      .update(aiRuns)
      .set({
        status: "failed",
        errorCode: "AI_PROVIDER_TIMEOUT",
        errorMessage: "Délai dépassé",
        completedAt: sql`now()`,
      })
      .where(eq(aiRuns.id, createdRun.runId));

    // Retry blocked 409 SOURCE_INDEX_NOT_READY if manifest is not indexed.
    await dbs.ownerDb
      .update(sourceIndexManifests)
      .set({ status: "reembed_required" })
      .where(eq(sourceIndexManifests.subjectId, subjectId));

    const retryIndexNotReady = await request(app)
      .post(`/api/ai/runs/${createdRun.runId}/retry`)
      .set("Cookie", cookieA);
    expect(retryIndexNotReady.status).toBe(409);
    expect(errorEnvelopeSchema.parse(retryIndexNotReady.body).error.code).toBe(
      "SOURCE_INDEX_NOT_READY",
    );

    // Restore manifest indexed -> retry succeeds (202, epoch 2, parentVersionId preserved!).
    await dbs.ownerDb
      .update(sourceIndexManifests)
      .set({ status: "indexed" })
      .where(eq(sourceIndexManifests.subjectId, subjectId));

    const retryOk = await request(app)
      .post(`/api/ai/runs/${createdRun.runId}/retry`)
      .set("Cookie", cookieA);
    expect(retryOk.status).toBe(202);
    const retried = createAiRunResponseSchema.parse(retryOk.body);
    expect(retried.retryEpoch).toBe(2);

    // ADR-09 §1.2: manual_retry_queued audit metadata carries curriculumVersionId, sessionTemplateId, parentVersionId.
    const retryAudits = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "ai_run_lifecycle"),
          eq(auditEvents.targetId, createdRun.runId),
        ),
      );
    const manualRetryAudit = retryAudits.find(
      (evt) =>
        typeof evt.metadata === "object" &&
        evt.metadata !== null &&
        "lifecycle" in evt.metadata &&
        evt.metadata.lifecycle === "manual_retry_queued",
    );
    expect(manualRetryAudit?.metadata).toMatchObject({
      lifecycle: "manual_retry_queued",
      workflow: "pedagogical_plan_generation",
      subjectId,
      curriculumVersionId: v1Id,
      sessionTemplateId: template1Id,
      parentVersionId: t1VersionId,
      previousEpoch: 1,
      retryEpoch: 2,
    });

    // ADR-09 §3.6: pre-persistence high-confidence secret scan rejects planInputs with 400
    // before inserting into ai_runs and without echoing the secret.
    const secretSentinel =
      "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";
    const runsCountBeforeSecret = (
      await dbs.ownerDb.select({ id: aiRuns.id }).from(aiRuns).where(eq(aiRuns.sessionTemplateId, template2Id))
    ).length;
    const secretRejected = await request(app)
      .post(`/api/session-templates/${template2Id}/generate-plan`)
      .set("Cookie", cookieA)
      .send({
        planInputs: {
          planningNotes: `Utiliser la clé ${secretSentinel} pour le test`,
          includeEnrichment: false,
        },
      });
    expect(secretRejected.status).toBe(400);
    expect(errorEnvelopeSchema.parse(secretRejected.body).error.code).toBe("VALIDATION_FAILED");
    expect(JSON.stringify(secretRejected.body)).not.toContain(secretSentinel);
    const runsCountAfterSecret = (
      await dbs.ownerDb.select({ id: aiRuns.id }).from(aiRuns).where(eq(aiRuns.sessionTemplateId, template2Id))
    ).length;
    expect(runsCountAfterSecret).toBe(runsCountBeforeSecret);

    // Non-mock / production mockScenario guard: 400 VALIDATION_FAILED.
    const nonMockFakes = createFakeAiDeps({ isMock: false });
    const nonMockApp = createApp({
      env: { ...apiEnv, MAX_UPLOAD_BYTES: 8192, STORAGE_ROOT: storageRoot, AI_ENABLED: true },
      db: dbs.apiDb,
      logger: pino({ level: "silent" }),
      aiEngineClient: nonMockFakes.aiEngineClient,
      aiQueue: nonMockFakes.aiQueue,
    });
    const mockScenarioRejected = await request(nonMockApp)
      .post(`/api/session-templates/${template2Id}/generate-plan`)
      .set("Cookie", cookieA)
      .send({
        planInputs: { includeEnrichment: false },
        mockScenario: "valid_cited",
      });
    expect(mockScenarioRejected.status).toBe(400);
    expect(errorEnvelopeSchema.parse(mockScenarioRejected.body).error.code).toBe(
      "VALIDATION_FAILED",
    );

    const prodFakes = createFakeAiDeps({ isMock: true });
    const prodApp = createApp({
      env: {
        ...apiEnv,
        NODE_ENV: "production",
        MAX_UPLOAD_BYTES: 8192,
        STORAGE_ROOT: storageRoot,
        AI_ENABLED: true,
      },
      db: dbs.apiDb,
      logger: pino({ level: "silent" }),
      aiEngineClient: prodFakes.aiEngineClient,
      aiQueue: prodFakes.aiQueue,
    });
    const prodMockScenarioRejected = await request(prodApp)
      .post(`/api/session-templates/${template2Id}/generate-plan`)
      .set("Cookie", cookieA)
      .send({
        planInputs: { includeEnrichment: false },
        mockScenario: "valid_cited",
      });
    expect(prodMockScenarioRejected.status).toBe(400);
    expect(errorEnvelopeSchema.parse(prodMockScenarioRejected.body).error.code).toBe(
      "VALIDATION_FAILED",
    );

    const retriedDetail = await request(app)
      .get(`/api/ai/runs/${createdRun.runId}`)
      .set("Cookie", cookieA);
    expect(aiRunDetailSchema.parse(retriedDetail.body).inputRefs.parentVersionId).toBe(t1VersionId);

    // Fail the run again so we can test post-supersession retry rejection and retirement rules next.
    await dbs.workerDb
      .update(aiRuns)
      .set({
        status: "failed",
        errorCode: "AI_PROVIDER_TIMEOUT",
        errorMessage: "Échec pour test post-supersession",
        completedAt: sql`now()`,
      })
      .where(eq(aiRuns.id, createdRun.runId));
  });

  it("IDOR & Cross-Tenant Isolation across all 16 routes (zero plan_approval_rejected oracle)", async () => {
    const t1Versions = sessionTemplateVersionListResponseSchema.parse(
      (
        await request(app)
          .get(`/api/session-templates/${template1Id}/versions`)
          .set("Cookie", cookieA)
      ).body,
    ).versions;
    const draftVersion = t1Versions.find((v) => v.status === "draft");
    if (!draftVersion) throw new Error("expected draft version on template1");

    const approveAuditCountBefore = (
      await dbs.ownerDb
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "plan_approval_rejected"),
            eq(auditEvents.targetId, draftVersion.id),
          ),
        )
    ).length;

    const allSixteenChecks: Array<{
      method: "get" | "post" | "patch";
      url: string;
      body?: Record<string, unknown>;
    }> = [
      {
        method: "post",
        url: "/api/session-templates",
        body: {
          sequenceId: sequence1Id,
          code: "IDOR-1",
          title: "Tentative IDOR",
          plannedMinutes: 90,
          deliveryType: "theoretical",
        },
      },
      { method: "get", url: `/api/session-templates?subjectId=${subjectId}` },
      { method: "get", url: `/api/session-templates/${template1Id}` },
      {
        method: "patch",
        url: `/api/session-templates/${template1Id}`,
        body: { title: "Tentative IDOR" },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions`,
        body: { content: buildValidManualPlanContent() },
      },
      { method: "get", url: `/api/session-templates/${template1Id}/versions` },
      { method: "get", url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}` },
      {
        method: "patch",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}`,
        body: {
          expectedRevisionId: draftVersion.revisionId,
          content: buildValidManualPlanContent({ title: "IDOR edit" }),
        },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/clone`,
        body: { expectedSourceRevisionId: draftVersion.revisionId },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/submit-review`,
        body: { expectedRevisionId: draftVersion.revisionId },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/revalidate`,
        body: { expectedRevisionId: draftVersion.revisionId },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/approve`,
        body: { expectedRevisionId: draftVersion.revisionId, acknowledgedWarningCodes: [] },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/reject`,
        body: { expectedRevisionId: draftVersion.revisionId, rejectionReason: "IDOR" },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/archive`,
        body: { expectedRevisionId: draftVersion.revisionId },
      },
      {
        method: "post",
        url: `/api/session-templates/${template1Id}/generate-plan`,
        body: { planInputs: { includeEnrichment: false } },
      },
      {
        method: "get",
        url: `/api/session-templates/${template1Id}/versions/${draftVersion.id}/history`,
      },
    ];

    for (const actorCookie of [cookieB, learnerCookie]) {
      for (const check of allSixteenChecks) {
        const reqBuilder = request(app)[check.method](check.url).set("Cookie", actorCookie);
        const res = check.body ? await reqBuilder.send(check.body) : await reqBuilder;
        expect(res.status, `${check.method.toUpperCase()} ${check.url}`).toBe(403);
        expect(errorEnvelopeSchema.parse(res.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
      }
    }

    // Same-Formateur cross-template tuple mismatch (template2Id + template1's versionId) -> uniform 403!
    const crossTupleRes = await request(app)
      .post(`/api/session-templates/${template2Id}/versions/${draftVersion.id}/approve`)
      .set("Cookie", cookieA)
      .send({ expectedRevisionId: draftVersion.revisionId, acknowledgedWarningCodes: [] });
    expect(crossTupleRes.status).toBe(403);
    expect(errorEnvelopeSchema.parse(crossTupleRes.body).error.code).toBe(
      "RESOURCE_NOT_ACCESSIBLE",
    );

    // Zero plan_approval_rejected oracle rows emitted for unauthorized / cross-template attempts!
    const approveAuditCountAfter = (
      await dbs.ownerDb
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.action, "plan_approval_rejected"),
            eq(auditEvents.targetId, draftVersion.id),
          ),
        )
    ).length;
    expect(approveAuditCountAfter).toBe(approveAuditCountBefore);
  });

  it("Post-curriculum-supersession rules: reads & reject/archive stay allowed while mutations and retryAiRun fail 409 CURRICULUM_NOT_APPROVED", async () => {
    const t1Versions = sessionTemplateVersionListResponseSchema.parse(
      (
        await request(app)
          .get(`/api/session-templates/${template1Id}/versions`)
          .set("Cookie", cookieA)
      ).body,
    ).versions;
    const draftV5 = t1Versions.find((v) => v.status === "draft");
    if (!draftV5) throw new Error("expected open draft v5 for post-supersession test");

    // Supersede v1 by replacing source and approving v2.
    const replaceRes = await request(app)
      .post(`/api/curriculum/sources/${sourceId}/replace`)
      .set("Cookie", cookieA)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM-4B4-v2.pdf", category: "pdm" })
      .send(PDF_V2);
    expect(replaceRes.status).toBe(201);
    const replacedDoc = sourceDocumentSchema.parse(replaceRes.body);
    const docsV2 = await listSourceDocuments(dbs.apiDb, subjectId);
    const v2Draft = await createCurriculumDraft(dbs.apiDb, {
      proposal: buildProposal({
        targetSubjectId: subjectId,
        docId: sourceId,
        docVersionId: replacedDoc.versionId,
        suffix: " v2",
      }),
      sourceSetHash: computeSourceSetHashFromRecords(docsV2),
      actorId: formateurA.sub,
      sourceDocumentVersionIds: [replacedDoc.versionId],
    });
    const approveV2 = await request(app)
      .post(`/api/curriculum/versions/${v2Draft.id}/approve`)
      .set("Cookie", cookieA)
      .send({ note: "Supersession v1 -> v2" });
    expect(approveV2.status).toBe(200);

    // Historical reads remain 200 OK.
    const histDetail = await request(app)
      .get(`/api/session-templates/${template1Id}`)
      .set("Cookie", cookieA);
    expect(histDetail.status).toBe(200);
    expect(sessionTemplateDetailResponseSchema.parse(histDetail.body).template.curriculumVersionStatus).toBe(
      "superseded",
    );

    // Mutations fail 409 CURRICULUM_NOT_APPROVED.
    const patchSup = await request(app)
      .patch(`/api/session-templates/${template1Id}/versions/${draftV5.id}`)
      .set("Cookie", cookieA)
      .send({
        expectedRevisionId: draftV5.revisionId,
        content: buildValidManualPlanContent({ title: "Modif post-supersession" }),
      });
    expect(patchSup.status).toBe(409);
    expect(errorEnvelopeSchema.parse(patchSup.body).error.code).toBe("CURRICULUM_NOT_APPROVED");

    const approveSup = await request(app)
      .post(`/api/session-templates/${template1Id}/versions/${draftV5.id}/approve`)
      .set("Cookie", cookieA)
      .send({ expectedRevisionId: draftV5.revisionId, acknowledgedWarningCodes: [] });
    expect(approveSup.status).toBe(409);
    expect(errorEnvelopeSchema.parse(approveSup.body).error.code).toBe("CURRICULUM_NOT_APPROVED");

    // Failed plan run retry fails 409 CURRICULUM_NOT_APPROVED!
    const failedRunRows = await dbs.ownerDb
      .select({ id: aiRuns.id })
      .from(aiRuns)
      .where(
        and(
          eq(aiRuns.sessionTemplateId, template1Id),
          eq(aiRuns.status, "failed"),
        ),
      )
      .orderBy(asc(aiRuns.createdAt));
    const failedRunId = failedRunRows[0]?.id;
    if (!failedRunId) throw new Error("expected failed plan run for post-supersession retry test");
    const retrySup = await request(app)
      .post(`/api/ai/runs/${failedRunId}/retry`)
      .set("Cookie", cookieA);
    expect(retrySup.status).toBe(409);
    expect(errorEnvelopeSchema.parse(retrySup.body).error.code).toBe("CURRICULUM_NOT_APPROVED");

    // Retirement (archive / reject) remains permitted post-supersession with afterCurriculumSupersession: true!
    const archiveSup = await request(app)
      .post(`/api/session-templates/${template1Id}/versions/${draftV5.id}/archive`)
      .set("Cookie", cookieA)
      .send({ expectedRevisionId: draftV5.revisionId, archiveNote: "Archivage après supersession" });
    expect(archiveSup.status).toBe(200);
    expect(sessionTemplateVersionResponseSchema.parse(archiveSup.body).version.status).toBe(
      "archived",
    );

    const archiveAudit = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "plan_archived"),
          eq(auditEvents.targetId, draftV5.id),
        ),
      );
    expect(archiveAudit).toHaveLength(1);
    expect(archiveAudit[0]?.metadata.afterCurriculumSupersession).toBe(true);
  });
});
