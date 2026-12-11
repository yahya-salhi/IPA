import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { Express } from "express";
import pino from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { NdjsonStreamFrame, NdjsonStreamFrameV11, ParsedDocument } from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import {
  aiRunCheckpoints,
  aiRunOutputs,
  aiRunSources,
  aiRuns,
  aiRuntimeSettings,
  auditEvents,
  backgroundJobs,
  jobOutbox,
  sourceDocumentVersions,
} from "../src/db/schema.js";
import type { ApiEnv } from "../src/env.js";
import {
  AiEngineRequestError,
  type AiEngineClient,
  type EngineExecuteWorkflowInput,
  type EngineHealthSnapshot,
  type EnginePlanWorkflowInput,
} from "../src/ports/ai-engine-client.js";
import type { AiRunQueue, EnqueueAiJobInput } from "../src/ports/ai-queue.js";
import type { SourceParser } from "../src/ports/source-parser.js";
import { createAiRun, getAiRunDetail } from "../src/services/ai-runs-service.js";
import { updateAiRuntimeToggle } from "../src/services/ai-status-service.js";
import {
  processAiRunJob,
  publishPendingOutboxBatch,
  reapExpiredLeases,
} from "../src/services/ai-worker-service.js";
import { createSourceDocument } from "../src/services/curriculum-service.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const logger = pino({ level: "silent" });

class MemoryQueue implements AiRunQueue {
  jobs: EnqueueAiJobInput[] = [];
  available = true;

  async enqueue(input: EnqueueAiJobInput): Promise<void> {
    if (!this.available) {
      throw new Error("Redis connection refused");
    }
    if (!this.jobs.some((j) => j.jobId === input.jobId)) {
      this.jobs.push(input);
    }
  }

  async ping(): Promise<boolean> {
    return this.available;
  }

  async close(): Promise<void> {
    // no-op
  }
}

function makeFakeEngineClient(options?: {
  aiEngineEnabled?: () => boolean;
  providerHealthy?: () => boolean;
  onExecute?: (
    input: EngineExecuteWorkflowInput,
    signal?: AbortSignal,
  ) => AsyncIterable<NdjsonStreamFrame>;
}): AiEngineClient {
  const isEnabled = options?.aiEngineEnabled ?? (() => true);
  const isHealthy = options?.providerHealthy ?? (() => true);

  return {
    async getHealth(): Promise<EngineHealthSnapshot> {
      const enabled = isEnabled();
      const healthy = isHealthy();
      if (!enabled) {
        return {
          reachable: true,
          aiEngineEnabled: false,
          providerHealth: {
            status: "disabled",
            provider: null,
            model: null,
            isMock: false,
            runtimeVersion: null,
            detail: "Moteur IA désactivé.",
          },
        };
      }
      return {
        reachable: true,
        aiEngineEnabled: true,
        providerHealth: {
          status: healthy ? "healthy" : "unhealthy",
          provider: "mock",
          model: "mock-deterministic-v1",
          isMock: true,
          runtimeVersion: "mock-1.0",
          detail: healthy ? "OK" : "Unavailable",
        },
      };
    },

    async embedTexts(texts: readonly string[]) {
      return {
        provider: "mock",
        model: "mock-feature-hash-128-v1",
        model_digest: null,
        dimensions: 4,
        is_mock: true,
        vectors: texts.map(() => [0.5, 0.5, 0.5, 0.5]),
      };
    },

    executeWorkflow(
      input: EngineExecuteWorkflowInput,
      execOptions?: { signal?: AbortSignal; timeoutMs?: number },
    ): AsyncIterable<NdjsonStreamFrame> {
      if (options?.onExecute) {
        return options.onExecute(input, execOptions?.signal);
      }
      return defaultStream(input);
    },

    async *executePlanWorkflow(
      _input: EnginePlanWorkflowInput,
    ): AsyncIterable<NdjsonStreamFrameV11> {
      // Unused in Ticket 06 source_grounding_check tests.
    },
  };
}

async function* defaultStream(
  input: EngineExecuteWorkflowInput,
  overrides?: {
    citations?: Array<{
      document_version_id: string;
      page_number?: number | null;
      section?: string | null;
      claim: string;
    }>;
    resultStatus?: "success" | "needs_review" | "failed";
    warnings?: Array<{ code: string; message: string; requires_instructor_review: boolean }>;
    errorCode?: string | null;
    errorMessage?: string | null;
  },
): AsyncIterable<NdjsonStreamFrame> {
  const now = new Date().toISOString();
  const base = {
    frame_schema_version: "1.0" as const,
    run_id: input.run_id,
    retry_epoch: input.retry_epoch,
    attempt_number: input.attempt_number,
    emitted_at: now,
  };

  if (!input.resume_checkpoint || input.resume_checkpoint.checkpoint_order < 1) {
    yield {
      ...base,
      seq: 0,
      dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:0:context_validated`,
      frame_type: "event",
      payload: { event: "context_validated", details: { subjectId: input.subject_id } },
    };
    yield {
      ...base,
      seq: 1,
      dedupe_key: `e${input.retry_epoch}:cp:context_validated`,
      frame_type: "checkpoint",
      payload: {
        checkpoint_key: "context_validated",
        checkpoint_order: 1,
        state: { subject_id: input.subject_id },
      },
    };
  }

  const firstSource = input.authorized_sources[0];
  const citations = overrides?.citations ?? [
    {
      document_version_id: firstSource?.document_version_id ?? randomUUID(),
      page_number: firstSource?.mime_type === "application/pdf" ? 1 : null,
      section: firstSource?.mime_type === "application/pdf" ? null : "Section 1",
      claim: "Observation diagnostique sur la source autorisée.",
    },
  ];

  if (!input.resume_checkpoint || input.resume_checkpoint.checkpoint_order < 2) {
    yield {
      ...base,
      seq: 2,
      dedupe_key: `e${input.retry_epoch}:cp:model_output_validated`,
      frame_type: "checkpoint",
      payload: {
        checkpoint_key: "model_output_validated",
        checkpoint_order: 2,
        state: { validated_output: { schema_version: "1.0", citations } },
      },
    };
  } else {
    yield {
      ...base,
      seq: 2,
      dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:ev:2:resumed_from_checkpoint`,
      frame_type: "event",
      payload: {
        event: "resumed_from_checkpoint",
        details: { checkpoint_key: input.resume_checkpoint.checkpoint_key },
      },
    };
  }

  yield {
    ...base,
    seq: 3,
    dedupe_key: `e${input.retry_epoch}:cp:result_assembled`,
    frame_type: "checkpoint",
    payload: {
      checkpoint_key: "result_assembled",
      checkpoint_order: 3,
      state: { status: overrides?.resultStatus ?? "success" },
    },
  };

  yield {
    ...base,
    seq: 4,
    dedupe_key: `e${input.retry_epoch}:a${input.attempt_number}:result`,
    frame_type: "result",
    payload: {
      status: overrides?.resultStatus ?? "success",
      data: {
        schema_version: "1.0",
        summary: "Diagnostic terminé via fournisseur simulé.",
        checked_source_count: input.authorized_sources.length,
        findings: ["Vérification terminée."],
      },
      sources: citations,
      warnings: overrides?.warnings ?? [],
      metadata: {
        workflow: input.workflow,
        provider: "mock",
        model: "mock-deterministic-v1",
        runtime_version: "mock-1.0",
        is_mock: true,
        prompt_version: "source_grounding_check.v1",
        schema_version: "1.0",
      },
      error_code: overrides?.errorCode ?? null,
      error_message: overrides?.errorMessage ?? null,
    },
  };
}

let db: Db;
let closeDb: () => Promise<void>;
let storageRoot: string;
let formateurAId: string;
let formateurACookie: string;
let formateurBCookie: string;
let apprenantCookie: string;
let subjectAId: string;
let subjectBId: string;
let pdfSourceVersionAId: string;
let docxSourceVersionAId: string;
let pdfSourceVersionBId: string;
let queue: MemoryQueue;
let engineEnabledFlag = true;
let envApiEnabledFlag = true;
let customStreamHandler:
  | ((input: EngineExecuteWorkflowInput, signal?: AbortSignal) => AsyncIterable<NdjsonStreamFrame>)
  | undefined;
let app: Express;
let env: ApiEnv;

const stubParser: SourceParser = {
  async parse({ filename }): Promise<ParsedDocument> {
    if (filename.toLowerCase().endsWith(".pdf")) {
      return {
        kind: "pdf",
        parser_version: "1.0.0",
        page_count: 2,
        elements: [
          {
            kind: "text",
            text: "Module 17 : Maintenance préventive — 30 heures",
            location: "page 1",
            heading_path: [],
          },
        ],
        warnings: [],
      };
    }
    return {
      kind: "docx",
      parser_version: "1.0.0",
      page_count: 0,
      elements: [
        {
          kind: "text",
          text: "Séquence 1",
          location: "Section 1",
          heading_path: ["Section 1"],
        },
      ],
      warnings: [],
    };
  },
};

function makeDeps() {
  return {
    env: { ...env, AI_ENABLED: envApiEnabledFlag },
    db,
    logger,
    aiEngineClient: makeFakeEngineClient({
      aiEngineEnabled: () => engineEnabledFlag,
      onExecute: (input, signal) =>
        customStreamHandler ? customStreamHandler(input, signal) : defaultStream(input),
    }),
    aiQueue: queue,
  };
}

beforeAll(async () => {
  const testDb = createTestDb();
  db = testDb.db;
  closeDb = testDb.close;
  storageRoot = mkdtempSync(path.join(os.tmpdir(), "ipa-ticket06-"));
  env = { ...apiEnv, STORAGE_ROOT: storageRoot, AI_WORKER_LEASE_MS: 2_000, AI_RUN_MAX_ATTEMPTS: 3 };
  queue = new MemoryQueue();

  const fA = await createTestUser(db, {
    name: "Formateur AI A",
    username: `formateur-ai-a-${randomUUID().slice(0, 6)}`,
    password: "password-ai-formateur-a",
    role: "formateur",
  });
  formateurAId = fA.sub;
  const fB = await createTestUser(db, {
    name: "Formateur AI B",
    username: `formateur-ai-b-${randomUUID().slice(0, 6)}`,
    password: "password-ai-formateur-b",
    role: "formateur",
  });
  const appr = await createTestUser(db, {
    name: "Apprenant AI",
    username: `apprenant-ai-${randomUUID().slice(0, 6)}`,
    password: "password-ai-apprenant",
    role: "apprenant",
  });

  app = createApp({
    env,
    db,
    logger,
    parser: stubParser,
    aiQueue: queue,
    aiEngineClient: makeFakeEngineClient({
      aiEngineEnabled: () => engineEnabledFlag,
      onExecute: (input, signal) =>
        customStreamHandler ? customStreamHandler(input, signal) : defaultStream(input),
    }),
  });

  formateurACookie = await login(app, fA.username, "password-ai-formateur-a");
  formateurBCookie = await login(app, fB.username, "password-ai-formateur-b");
  apprenantCookie = await login(app, appr.username, "password-ai-apprenant");

  const subARes = await request(app)
    .post("/api/subjects")
    .set("Cookie", formateurACookie)
    .send({
      code: `AI-A-${randomUUID().slice(0, 4).toUpperCase()}`,
      name: "Maintenance informatique AI A",
      targetAudience: "Stagiaires",
      plannedHours: 60,
    });
  subjectAId = (subARes.body as { id: string }).id;

  const subBRes = await request(app)
    .post("/api/subjects")
    .set("Cookie", formateurBCookie)
    .send({
      code: `AI-B-${randomUUID().slice(0, 4).toUpperCase()}`,
      name: "Réseaux AI B",
      targetAudience: "Stagiaires",
      plannedHours: 40,
    });
  subjectBId = (subBRes.body as { id: string }).id;

  // Create real PDF & DOCX source documents on subject A + PDF on subject B.
  const pdfA = await createSourceDocument(db, {
    subjectId: subjectAId,
    category: "pdm",
    title: "PDM A",
    originalFilename: "pdm-a.pdf",
    mimeType: "application/pdf",
    sizeBytes: 128,
    sha256: createHash("sha256").update("pdf-a").digest("hex"),
    storageKey: `pdf-a-${randomUUID()}.pdf`,
    uploadedBy: fA.sub,
  });
  pdfSourceVersionAId = pdfA.versionId;
  await db
    .update(sourceDocumentVersions)
    .set({ pageCount: 2, parserVersion: "1.0.0", extractionStatus: "extracted" })
    .where(eq(sourceDocumentVersions.id, pdfSourceVersionAId));

  const docxA = await createSourceDocument(db, {
    subjectId: subjectAId,
    category: "guide_pedagogique",
    title: "Guide A",
    originalFilename: "guide-a.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sizeBytes: 256,
    sha256: createHash("sha256").update("docx-a").digest("hex"),
    storageKey: `docx-a-${randomUUID()}.docx`,
    uploadedBy: fA.sub,
  });
  docxSourceVersionAId = docxA.versionId;

  const pdfB = await createSourceDocument(db, {
    subjectId: subjectBId,
    category: "pdm",
    title: "PDM B",
    originalFilename: "pdm-b.pdf",
    mimeType: "application/pdf",
    sizeBytes: 128,
    sha256: createHash("sha256").update("pdf-b").digest("hex"),
    storageKey: `pdf-b-${randomUUID()}.pdf`,
    uploadedBy: fB.sub,
  });
  pdfSourceVersionBId = pdfB.versionId;
});

beforeEach(async () => {
  queue.jobs = [];
  queue.available = true;
  engineEnabledFlag = true;
  envApiEnabledFlag = true;
  customStreamHandler = undefined;
  await db
    .update(aiRuntimeSettings)
    .set({ aiEnabled: true, reason: null, updatedAt: sql`now()` })
    .where(eq(aiRuntimeSettings.id, 1));
});

afterAll(async () => {
  await closeDb();
  rmSync(storageRoot, { recursive: true, force: true });
});

describe("Ticket 06 — AI Run Infrastructure, Outbox, Idempotency, Citations & Kill Switch", () => {
  it("enforces PostgreSQL 0011 constraints: PDF-only page_count, source immutability, and terminal ai_runs lock", async () => {
    // Non-PDF page_count must fail CHECK constraint
    await expect(
      db
        .update(sourceDocumentVersions)
        .set({ pageCount: 3 })
        .where(eq(sourceDocumentVersions.id, docxSourceVersionAId)),
    ).rejects.toThrow();

    // Identity column mutation on source_document_versions remains blocked
    let sourceErr: unknown;
    try {
      await db
        .update(sourceDocumentVersions)
        .set({ originalFilename: "tampered.pdf" })
        .where(eq(sourceDocumentVersions.id, pdfSourceVersionAId));
    } catch (err) {
      sourceErr = err;
    }
    const sourceCause = (sourceErr as { cause?: { message?: string }; message?: string })?.cause?.message ??
      (sourceErr as { message?: string })?.message ?? "";
    expect(sourceCause).toMatch(/immutable/i);

    // Create & complete a run, then verify succeeded terminal immutability trigger
    const created = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });
    const res = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(res.outcome).toBe("completed");
    expect(res.status).toBe("succeeded");

    let runErr: unknown;
    try {
      await db.update(aiRuns).set({ status: "queued" }).where(eq(aiRuns.id, created.runId));
    } catch (err) {
      runErr = err;
    }
    const runCause = (runErr as { cause?: { message?: string }; message?: string })?.cause?.message ??
      (runErr as { message?: string })?.message ?? "";
    expect(runCause).toMatch(/terminal state/i);
  });

  it("rolls back cleanly on PostgreSQL pre-commit failure without enqueuing anything to Redis", async () => {
    const beforeRuns = await db.select({ id: aiRuns.id }).from(aiRuns);
    await expect(
      createAiRun(makeDeps(), {
        actorId: formateurAId,
        body: {
          workflow: "source_grounding_check",
          subjectId: subjectAId,
          sourceDocumentVersionIds: [pdfSourceVersionAId],
        },
        hooks: {
          beforeCommit: async () => {
            throw new Error("Simulated PostgreSQL failure before commit");
          },
        },
      }),
    ).rejects.toThrow(/Simulated PostgreSQL failure/);

    const afterRuns = await db.select({ id: aiRuns.id }).from(aiRuns);
    expect(afterRuns.length).toBe(beforeRuns.length);
    expect(queue.jobs).toHaveLength(0);
  });

  it("handles Redis unavailability during enqueue and recovers via transactional outbox + crash-after-enqueue idempotency", async () => {
    queue.available = false;

    const res = await request(app)
      .post("/api/ai/runs")
      .set("Cookie", formateurACookie)
      .set("Idempotency-Key", `redis-outage-${randomUUID()}`)
      .send({
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      });
    expect(res.status).toBe(202);
    const runId = (res.body as { runId: string }).runId;

    // Outbox row remains pending because Redis was unavailable
    const pendingBefore = await db
      .select()
      .from(jobOutbox)
      .where(and(eq(jobOutbox.runId, runId), eq(jobOutbox.status, "pending")));
    expect(pendingBefore).toHaveLength(1);
    expect(queue.jobs).toHaveLength(0);

    // Recover Redis, but simulate crash AFTER Redis enqueue and BEFORE DB marks outbox published
    queue.available = true;
    await db
      .update(jobOutbox)
      .set({ nextAttemptAt: sql`now() - interval '1 second'` })
      .where(eq(jobOutbox.runId, runId));

    await expect(
      publishPendingOutboxBatch(makeDeps(), {
        hooks: {
          afterEnqueueBeforeMarkPublished: async () => {
            throw new Error("Publisher crashed after Redis add");
          },
        },
      }),
    ).rejects.toThrow(/Publisher crashed/);

    // Job is in Redis while outbox row rolled back to pending
    expect(queue.jobs).toHaveLength(1);
    const stillPending = await db
      .select()
      .from(jobOutbox)
      .where(and(eq(jobOutbox.runId, runId), eq(jobOutbox.status, "pending")));
    expect(stillPending).toHaveLength(1);

    // Worker executes the already-enqueued job
    const proc = await processAiRunJob(makeDeps(), { runId, retryEpoch: 1 });
    expect(proc.status).toBe("succeeded");

    // Outbox recovery sweep runs again: sees parent job already completed -> marks published without duplicate enqueue
    const recovered = await publishPendingOutboxBatch(makeDeps());
    expect(recovered.skippedAlreadyActive).toBeGreaterThanOrEqual(1);

    // Duplicate delivery after completion is an idempotent no-op with zero duplicate outputs/sources
    const dup = await processAiRunJob(makeDeps(), { runId, retryEpoch: 1 });
    expect(dup.outcome).toBe("skipped_duplicate");

    const outputs = await db.select().from(aiRunOutputs).where(eq(aiRunOutputs.runId, runId));
    expect(outputs).toHaveLength(1);
  });

  it("enforces submission Idempotency-Key deduplication and cross-Formateur / non-Formateur authorization", async () => {
    // Apprenant rejected on all AI endpoints
    expect((await request(app).get("/api/ai/status").set("Cookie", apprenantCookie)).status).toBe(403);
    expect(
      (
        await request(app)
          .patch("/api/ai/status")
          .set("Cookie", apprenantCookie)
          .send({ enabled: false })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post("/api/ai/runs")
          .set("Cookie", apprenantCookie)
          .send({
            workflow: "source_grounding_check",
            subjectId: subjectAId,
            sourceDocumentVersionIds: [pdfSourceVersionAId],
          })
      ).status,
    ).toBe(403);

    // Formateur A cannot include Formateur B's source version
    const crossSource = await request(app)
      .post("/api/ai/runs")
      .set("Cookie", formateurACookie)
      .send({
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionBId],
      });
    expect(crossSource.status).toBe(403);

    // Submission idempotency returns same runId
    const key = `idem-${randomUUID()}`;
    const first = await request(app)
      .post("/api/ai/runs")
      .set("Cookie", formateurACookie)
      .set("Idempotency-Key", key)
      .send({
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      });
    const second = await request(app)
      .post("/api/ai/runs")
      .set("Cookie", formateurACookie)
      .set("Idempotency-Key", key)
      .send({
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      });
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect((second.body as { runId: string; replayed: boolean }).runId).toBe(
      (first.body as { runId: string }).runId,
    );
    expect((second.body as { replayed: boolean }).replayed).toBe(true);

    // Formateur B cannot inspect or retry Formateur A's run
    const runId = (first.body as { runId: string }).runId;
    expect(
      (await request(app).get(`/api/ai/runs/${runId}`).set("Cookie", formateurBCookie)).status,
    ).toBe(403);
    expect(
      (await request(app).post(`/api/ai/runs/${runId}/retry`).set("Cookie", formateurBCookie)).status,
    ).toBe(403);
  });

  it("verifies citations server-side: valid, cross-subject, nonexistent, invalid-page, mixed, and duplicate citations", async () => {
    // Mixed: 1 valid + 1 duplicate valid + 1 cross-subject + 1 nonexistent + 1 out-of-bounds PDF page
    customStreamHandler = (input) =>
      defaultStream(input, {
        citations: [
          { document_version_id: pdfSourceVersionAId, page_number: 2, claim: "Fait vérifié" },
          { document_version_id: pdfSourceVersionAId, page_number: 2, claim: "  Fait   vérifié " },
          { document_version_id: pdfSourceVersionBId, page_number: 1, claim: "Hors matière" },
          { document_version_id: randomUUID(), page_number: 1, claim: "Inexistant" },
          { document_version_id: pdfSourceVersionAId, page_number: 99, claim: "Page 99 > 2" },
        ],
      });

    const created = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });
    const proc = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(proc.status).toBe("needs_review");

    // Only the 1 deduplicated verified citation entered ai_run_sources
    const sources = await db
      .select()
      .from(aiRunSources)
      .where(eq(aiRunSources.runId, created.runId));
    expect(sources).toHaveLength(1);
    expect(sources[0]?.documentVersionId).toBe(pdfSourceVersionAId);
    expect(sources[0]?.verificationScope).toBe("identity_and_scope_only");

    // Rejected citations are preserved cleanly in detail + events without polluting ai_run_sources
    const detail = await getAiRunDetail(db, formateurAId, created.runId);
    expect(detail.status).toBe("needs_review");
    expect(detail.verifiedSources).toHaveLength(1);
    expect(detail.rejectedCitations.map((r) => r.reason)).toEqual([
      "OUT_OF_SUBJECT_SCOPE",
      "SOURCE_NOT_FOUND",
      "PAGE_OUT_OF_BOUNDS",
    ]);
    expect(detail.warnings.some((w) => w.code === "UNVERIFIED_SOURCE_REFERENCE_REJECTED")).toBe(
      true,
    );
    expect(detail.events.filter((e) => e.event === "citation_rejected")).toHaveLength(3);

    // Terminal immutability: needs_review cannot transition in DB and cannot be retried via API
    let needsReviewErr: unknown;
    try {
      await db
        .update(aiRuns)
        .set({ status: "succeeded" })
        .where(eq(aiRuns.id, created.runId));
    } catch (err) {
      needsReviewErr = err;
    }
    const needsReviewCause =
      (needsReviewErr as { cause?: { message?: string }; message?: string })?.cause?.message ??
      (needsReviewErr as { message?: string })?.message ??
      "";
    expect(needsReviewCause).toMatch(/terminal state/i);

    const retryNeedsReview = await request(app)
      .post(`/api/ai/runs/${created.runId}/retry`)
      .set("Cookie", formateurACookie);
    expect(retryNeedsReview.status).toBe(409);

    // Non-mock (production/ollama) provider strictly rejects mockScenario at the API boundary
    const nonMockEngine: AiEngineClient = {
      async getHealth() {
        return {
          reachable: true,
          aiEngineEnabled: true,
          providerHealth: {
            status: "healthy",
            provider: "ollama",
            model: "local-benchmarked",
            isMock: false,
            runtimeVersion: null,
            detail: "OK",
          },
        };
      },
      executeWorkflow: (input) => defaultStream(input),
    };
    const prodApp = createApp({
      env,
      db,
      logger,
      parser: stubParser,
      aiQueue: queue,
      aiEngineClient: nonMockEngine,
    });
    const rejectedMockScenario = await request(prodApp)
      .post("/api/ai/runs")
      .set("Cookie", formateurACookie)
      .send({
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
        mockScenario: "mixed_citations",
      });
    expect(rejectedMockScenario.status).toBe(400);
    expect((rejectedMockScenario.body as { error: { code: string } }).error.code).toBe(
      "VALIDATION_FAILED",
    );
  });

  it("resumes from durably committed checkpoints on retry, enforces lease fencing against stale workers, and creates retry_epoch+1 on manual retry", async () => {
    const seenResumeKeys: Array<string | null> = [];
    let attemptCalls = 0;

    customStreamHandler = async function* (input) {
      attemptCalls += 1;
      seenResumeKeys.push(input.resume_checkpoint?.checkpoint_key ?? null);
      if (attemptCalls === 1) {
        // Emit context + model_output checkpoints, then fail transiently before result
        for await (const frame of defaultStream(input)) {
          if (frame.frame_type === "checkpoint" && frame.payload.checkpoint_key === "result_assembled") {
            throw new AiEngineRequestError("AI_RUN_TIMEOUT", "timeout simulé", 503, true);
          }
          yield frame;
        }
        return;
      }
      yield* defaultStream(input);
    };

    const created = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });

    // Attempt 1 commits context_validated + model_output_validated, then times out -> requeued
    const first = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(first.outcome).toBe("requeued_for_retry");

    // Attempt 2 resumes from durably committed model_output_validated checkpoint
    const second = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(second.status).toBe("succeeded");
    expect(seenResumeKeys).toEqual([null, "model_output_validated"]);

    // Now test lease fencing + reaper race on a separate run
    customStreamHandler = undefined;
    const fencedRun = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });

    // Worker 1 claims lease, stalls until lease expires, reaper reaps it before Worker 1 commits!
    const staleOutcome = await processAiRunJob(makeDeps(), {
      runId: fencedRun.runId,
      retryEpoch: 1,
      workerId: "stale-worker-1",
      hooks: {
        beforeFinalCommit: async ({ jobId }) => {
          await db
            .update(backgroundJobs)
            .set({ leaseExpiresAt: sql`now() - interval '10 seconds'` })
            .where(eq(backgroundJobs.id, jobId));
          const reaped = await reapExpiredLeases(makeDeps());
          expect(reaped.requeued).toBe(1);
        },
      },
    });
    expect(staleOutcome.outcome).toBe("lease_lost");

    // Worker 2 safely claims and completes with zero duplicate outputs
    const worker2 = await processAiRunJob(makeDeps(), {
      runId: fencedRun.runId,
      retryEpoch: 1,
      workerId: "healthy-worker-2",
    });
    expect(worker2.status).toBe("succeeded");
    const fencedOutputs = await db
      .select()
      .from(aiRunOutputs)
      .where(eq(aiRunOutputs.runId, fencedRun.runId));
    expect(fencedOutputs).toHaveLength(1);

    // Manual retry on a failed run creates retry_epoch = 2 while preserving epoch 1 history
    customStreamHandler = (input) =>
      defaultStream(input, {
        resultStatus: "failed",
        errorCode: "SCHEMA_VALIDATION_FAILED",
        errorMessage: "Schéma invalide après réparation bornée.",
      });
    const failedRun = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });
    expect((await processAiRunJob(makeDeps(), { runId: failedRun.runId, retryEpoch: 1 })).status).toBe(
      "failed",
    );

    // Manual retry via HTTP returns 202 with retryEpoch = 2
    customStreamHandler = undefined;
    const retryRes = await request(app)
      .post(`/api/ai/runs/${failedRun.runId}/retry`)
      .set("Cookie", formateurACookie);
    expect(retryRes.status).toBe(202);
    expect((retryRes.body as { retryEpoch: number }).retryEpoch).toBe(2);

    // Double retry while queued is rejected 409 RUN_NOT_RETRYABLE
    const doubleRetry = await request(app)
      .post(`/api/ai/runs/${failedRun.runId}/retry`)
      .set("Cookie", formateurACookie);
    expect(doubleRetry.status).toBe(409);

    const epoch2Result = await processAiRunJob(makeDeps(), {
      runId: failedRun.runId,
      retryEpoch: 2,
    });
    expect(epoch2Result.status).toBe("succeeded");

    const retryDetail = await getAiRunDetail(db, formateurAId, failedRun.runId);
    expect(retryDetail.retryEpoch).toBe(2);
    expect(retryDetail.outputs).toHaveLength(1);
    expect(retryDetail.outputs[0]?.retryEpoch).toBe(2);
    expect(retryDetail.events.some((e) => e.retryEpoch === 1 && e.event === "run_failed")).toBe(true);
    expect(retryDetail.events.some((e) => e.retryEpoch === 2 && e.event === "run_succeeded")).toBe(true);
  });

  it("enforces all 8 Kill Switch combinations, defers queued & mid-run jobs cleanly without failing, and keeps /parse operational", async () => {
    const combinations: Array<[boolean, boolean, boolean]> = [
      [false, false, false],
      [false, false, true],
      [false, true, false],
      [false, true, true],
      [true, false, false],
      [true, false, true],
      [true, true, false],
      [true, true, true],
    ];

    for (const [apiFlag, engFlag, dbFlag] of combinations) {
      envApiEnabledFlag = apiFlag;
      engineEnabledFlag = engFlag;
      await updateAiRuntimeToggle(db, {
        actorId: formateurAId,
        enabled: dbFlag,
        reason: `matrix-${apiFlag}-${engFlag}-${dbFlag}`,
      });

      const localApp = createApp({
        env: { ...env, AI_ENABLED: apiFlag },
        db,
        logger,
        parser: stubParser,
        aiQueue: queue,
        aiEngineClient: makeFakeEngineClient({ aiEngineEnabled: () => engFlag }),
      });

      const res = await request(localApp)
        .post("/api/ai/runs")
        .set("Cookie", formateurACookie)
        .send({
          workflow: "source_grounding_check",
          subjectId: subjectAId,
          sourceDocumentVersionIds: [pdfSourceVersionAId],
        });

      const expectedAllowed = apiFlag && engFlag && dbFlag;
      expect(res.status).toBe(expectedAllowed ? 202 : 503);
      if (!expectedAllowed) {
        expect((res.body as { error: { code: string } }).error.code).toBe("AI_DISABLED");
      }
    }

    // Verify audit trail recorded ai_kill_switch_updated events
    const killSwitchAudits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, "ai_kill_switch_updated"));
    expect(killSwitchAudits.length).toBeGreaterThanOrEqual(8);

    // Test disabling AI while a job is queued: stays durable & queued, then resumes on re-enable
    envApiEnabledFlag = true;
    engineEnabledFlag = true;
    await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: true });

    const queuedRun = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });

    await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: false, reason: "maintenance" });

    // Worker sees AI disabled before claim -> defers durably without marking failed
    const deferredPreClaim = await processAiRunJob(makeDeps(), {
      runId: queuedRun.runId,
      retryEpoch: 1,
    });
    expect(deferredPreClaim.outcome).toBe("deferred_ai_disabled");
    const runWhileOff = await getAiRunDetail(db, formateurAId, queuedRun.runId);
    expect(runWhileOff.status).toBe("queued");

    // Re-enable via PATCH /api/ai/status -> resumes and completes with zero duplicates
    const toggleOn = await request(app)
      .patch("/api/ai/status")
      .set("Cookie", formateurACookie)
      .send({ enabled: true, reason: "reprise" });
    expect(toggleOn.status).toBe(200);
    expect((toggleOn.body as { killSwitch: { effectiveEnabled: boolean } }).killSwitch.effectiveEnabled).toBe(
      true,
    );

    const resumed = await processAiRunJob(makeDeps(), { runId: queuedRun.runId, retryEpoch: 1 });
    expect(resumed.status).toBe("succeeded");

    // Test disabling AI BETWEEN workflow steps (after committing context_validated checkpoint)
    const midRun = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });
    const deferredMidRun = await processAiRunJob(makeDeps(), {
      runId: midRun.runId,
      retryEpoch: 1,
      hooks: {
        afterCheckpointCommitted: async (checkpointKey) => {
          if (checkpointKey === "context_validated") {
            await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: false });
          }
        },
      },
    });
    expect(deferredMidRun.outcome).toBe("deferred_ai_disabled");
    const midCheckpoints = await db
      .select()
      .from(aiRunCheckpoints)
      .where(eq(aiRunCheckpoints.runId, midRun.runId));
    expect(midCheckpoints.some((c) => c.checkpointKey === "context_validated")).toBe(true);
    expect((await getAiRunDetail(db, formateurAId, midRun.runId)).status).toBe("queued");

    // Re-enable -> resumes cleanly from context_validated and succeeds
    await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: true });
    const midResumed = await processAiRunJob(makeDeps(), { runId: midRun.runId, retryEpoch: 1 });
    expect(midResumed.status).toBe("succeeded");

    // Deterministic /parse (Ticket 04 extraction) stays 100% operational while AI is disabled!
    await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: false, reason: "ai-off-parse-test" });
    const pdfPayload = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");
    const uploaded = await request(app)
      .post(`/api/curriculum/subjects/${subjectAId}/sources?filename=parse-while-ai-off.pdf&category=guide_evaluation`)
      .set("Cookie", formateurACookie)
      .set("Content-Type", "application/pdf")
      .send(pdfPayload);
    expect(uploaded.status).toBe(201);
    const uploadedVersionId = (uploaded.body as { versionId: string }).versionId;

    // Also test extraction route while AI is disabled (upload already uses disk storage; verify page_count persisted!)
    // Seed physical bytes for existing pdfA + docxA so /extract parses all sources of subjectA cleanly
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync(path.join(storageRoot, "sources"), { recursive: true });
    const allVers = await db
      .select({ storageKey: sourceDocumentVersions.storageKey })
      .from(sourceDocumentVersions)
      .where(
        sql`${sourceDocumentVersions.id} IN (${pdfSourceVersionAId}, ${docxSourceVersionAId})`,
      );
    for (const v of allVers) {
      writeFileSync(path.join(storageRoot, "sources", v.storageKey), pdfPayload);
    }

    const extractRes = await request(app)
      .post(`/api/curriculum/subjects/${subjectAId}/extract`)
      .set("Cookie", formateurACookie);
    expect(extractRes.status).toBe(201);

    const [parsedVer] = await db
      .select({ pageCount: sourceDocumentVersions.pageCount })
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.id, uploadedVersionId));
    expect(parsedVer?.pageCount).toBe(2);
  });

  it("enforces 1-based retry_epoch and verifies attempt_number starts at 1 and increments only on actual execution claims", async () => {
    // 1. Fresh queued run starts at retry_epoch = 1, attempt_number = 0 (unclaimed)
    const created = await createAiRun(makeDeps(), {
      actorId: formateurAId,
      body: {
        workflow: "source_grounding_check",
        subjectId: subjectAId,
        sourceDocumentVersionIds: [pdfSourceVersionAId],
      },
    });
    expect(created.retryEpoch).toBe(1);
    const queuedDetail = await getAiRunDetail(db, formateurAId, created.runId);
    expect(queuedDetail.retryEpoch).toBe(1);
    expect(queuedDetail.attemptNumber).toBe(0);

    // 2. Pre-claim AI disablement does NOT claim or increment attempt_number
    await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: false });
    const deferred = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(deferred.outcome).toBe("deferred_ai_disabled");
    expect((await getAiRunDetail(db, formateurAId, created.runId)).attemptNumber).toBe(0);

    // 3. Re-enable AI -> 1st actual claim sets attempt_number = 1 (simulate transient timeout -> requeued)
    await updateAiRuntimeToggle(db, { actorId: formateurAId, enabled: true });
    let calls = 0;
    customStreamHandler = async function* (input) {
      calls += 1;
      if (calls === 1) {
        throw new AiEngineRequestError("AI_RUN_TIMEOUT", "timeout 1", 503, true);
      }
      yield* defaultStream(input, {
        resultStatus: "failed",
        errorCode: "SCHEMA_VALIDATION_FAILED",
        errorMessage: "échec contrôlé",
      });
    };

    const claim1 = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(claim1.outcome).toBe("requeued_for_retry");
    const afterClaim1 = await getAiRunDetail(db, formateurAId, created.runId);
    expect(afterClaim1.retryEpoch).toBe(1);
    expect(afterClaim1.attemptNumber).toBe(1);

    // 4. 2nd actual claim within same epoch increments attempt_number to 2 (ends failed)
    const claim2 = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(claim2.status).toBe("failed");
    const afterClaim2 = await getAiRunDetail(db, formateurAId, created.runId);
    expect(afterClaim2.retryEpoch).toBe(1);
    expect(afterClaim2.attemptNumber).toBe(2);

    // 5. Duplicate delivery on terminal run does NOT increment attempt_number
    const dup = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 1 });
    expect(dup.outcome).toBe("skipped_duplicate");
    expect((await getAiRunDetail(db, formateurAId, created.runId)).attemptNumber).toBe(2);

    // 6. Manual retry increments retry_epoch 1 -> 2 and resets attempt_number to 0 until claimed
    customStreamHandler = undefined;
    const retryRes = await request(app)
      .post(`/api/ai/runs/${created.runId}/retry`)
      .set("Cookie", formateurACookie);
    expect(retryRes.status).toBe(202);
    expect((retryRes.body as { retryEpoch: number }).retryEpoch).toBe(2);
    const queuedEpoch2 = await getAiRunDetail(db, formateurAId, created.runId);
    expect(queuedEpoch2.retryEpoch).toBe(2);
    expect(queuedEpoch2.attemptNumber).toBe(0);

    // 7. First actual claim of epoch 2 starts at attempt_number = 1
    const epoch2Claim1 = await processAiRunJob(makeDeps(), { runId: created.runId, retryEpoch: 2 });
    expect(epoch2Claim1.status).toBe("succeeded");
    const finalDetail = await getAiRunDetail(db, formateurAId, created.runId);
    expect(finalDetail.retryEpoch).toBe(2);
    expect(finalDetail.attemptNumber).toBe(1);
    expect(
      finalDetail.checkpoints
        .filter((c) => c.retryEpoch === 2)
        .every((c) => c.attemptNumber === 1),
    ).toBe(true);
  });
});
