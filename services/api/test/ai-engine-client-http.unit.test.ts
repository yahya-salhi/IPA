import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, expectTypeOf, it } from "vitest";
import type { NdjsonStreamFrame, NdjsonStreamFrameV11 } from "@ipa/contracts";
import {
  AiEngineRequestError,
  supportsPlanWorkflow,
  type AiEngineClient,
  type EngineExecuteWorkflowInput,
  type EnginePlanWorkflowInput,
  type PlanWorkflowEngineClient,
} from "../src/ports/ai-engine-client.js";
import {
  createHttpAiEngineClient,
  parseRetryAfterHeader,
} from "../src/services/ai-engine-client-http.js";
import {
  requirePlanCapableWorkerDeps,
  type AiWorkerDeps,
  type PlanCapableAiWorkerDeps,
} from "../src/services/ai-worker-service.js";
import { executePedagogicalPlanJob } from "../src/services/plan-worker-pipeline.js";

const REF_NOW_MS = Date.UTC(2026, 5, 1, 12, 0, 0); // 2026-06-01T12:00:00Z (Monday)

async function startStubServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

async function getClosedPortUrl(): Promise<string> {
  const stub = await startStubServer((_req, res) => res.end());
  const url = stub.url;
  await stub.close();
  return url;
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function makePlanWorkflowInput(
  mode: "generate" | "repair" = "generate",
): EnginePlanWorkflowInput {
  const base = {
    run_id: randomUUID(),
    retry_epoch: 1,
    attempt_number: 1,
    workflow: "pedagogical_plan_generation" as const,
    subject_id: randomUUID(),
    curriculum_version_id: randomUUID(),
    session_template_id: randomUUID(),
    requested_by: randomUUID(),
    template_context: {
      code: "S01-DIAG",
      title: "Diagnostic matériel d'un poste informatique",
      description: "Séance pratique de diagnostic des pannes courantes.",
      planned_minutes: 120,
      delivery_type: "practical" as const,
    },
    planning_baseline: {
      module_code: "M17",
      module_title: "Maintenance informatique",
      module_baseline_ref: "baseline:module:m17",
      sequence_code: "SEQ-01",
      sequence_title: "Diagnostic initial",
      sequence_baseline_ref: "baseline:sequence:seq-01",
      seance_baseline_ref: "baseline:seance:s-01",
      seance_title: "Séance 1",
      seance_planned_minutes: 120,
      official_objectives: [
        {
          baseline_ref: "baseline:objective:obj-1",
          scope: "sequence" as const,
          official_text: "Identifier les pannes matérielles courantes sur un poste de travail.",
        },
      ],
      official_competencies: [
        {
          baseline_ref: "baseline:competency:c1",
          code: "C1",
          description: "Diagnostiquer un dysfonctionnement matériel.",
        },
      ],
      official_evaluation_criteria: [
        {
          baseline_ref: "baseline:criterion:e1",
          code: "E1",
          description: "Exactitude du diagnostic établi.",
        },
      ],
    },
    retrieved_chunks: [
      {
        chunk_id: randomUUID(),
        origin: "official" as const,
        document_category: "pdm" as const,
        document_version_id: randomUUID(),
        amendment_id: null,
        location: "page:4",
        content: "Le module couvre le diagnostic matériel des postes de travail.",
      },
    ],
    retrieval_bucket_statuses: {
      pdm: "sufficient" as const,
      guide_pedagogique: "document_not_provided" as const,
      guide_evaluation: "document_not_provided" as const,
      instructor_enrichment: "excluded_by_request" as const,
    },
    plan_inputs: {
      target_learner_level: "Technicien débutant",
      local_constraints: null,
      planning_notes: null,
      include_enrichment: false,
    },
    mock_scenario: "valid_cited" as const,
  };

  if (mode === "repair") {
    return {
      ...base,
      mode: "repair",
      repair_context: {
        raw_output: '{"schema_version":"1.0"}',
        validation_error: "learning_objectives: Field required",
      },
    };
  }

  return {
    ...base,
    mode: "generate",
    repair_context: null,
  };
}

function makeDiagnosticWorkflowInput(): EngineExecuteWorkflowInput {
  return {
    run_id: randomUUID(),
    retry_epoch: 1,
    attempt_number: 1,
    workflow: "source_grounding_check",
    subject_id: randomUUID(),
    curriculum_version_id: randomUUID(),
    requested_by: randomUUID(),
    authorized_sources: [
      {
        document_id: randomUUID(),
        document_version_id: randomUUID(),
        category: "pdm",
        original_filename: "PDM.pdf",
        mime_type: "application/pdf",
        version_number: 1,
        page_count: 10,
        known_locations: ["page:1"],
      },
    ],
  };
}

function makePlanEventFrame(runId: string, seq: number): NdjsonStreamFrameV11 {
  return {
    frame_schema_version: "1.1",
    frame_type: "event",
    run_id: runId,
    retry_epoch: 1,
    attempt_number: 1,
    seq,
    dedupe_key: `e1:a1:ev:${seq}:plan_generation_started`,
    emitted_at: "2026-06-01T12:00:00.000Z",
    payload: {
      event: "plan_generation_started",
      details: { mode: "generate" },
    },
  };
}

function makePlanCheckpointFrame(runId: string, seq: number): NdjsonStreamFrameV11 {
  return {
    frame_schema_version: "1.1",
    frame_type: "checkpoint",
    run_id: runId,
    retry_epoch: 1,
    attempt_number: 1,
    seq,
    dedupe_key: `e1:cp:model_output_validated`,
    emitted_at: "2026-06-01T12:00:01.000Z",
    payload: {
      checkpoint_key: "model_output_validated",
      checkpoint_order: 3,
      state: { planOutput: { schema_version: "1.0", source_references: [] } },
    },
  };
}

function makePlanResultFrame(
  runId: string,
  seq: number,
  overrides?: {
    status?: "success" | "needs_review" | "failed";
    error_code?: string | null;
    error_message?: string | null;
    data?: Record<string, unknown>;
  },
): NdjsonStreamFrameV11 {
  return {
    frame_schema_version: "1.1",
    frame_type: "result",
    run_id: runId,
    retry_epoch: 1,
    attempt_number: 1,
    seq,
    dedupe_key: `e1:a1:res:${seq}`,
    emitted_at: "2026-06-01T12:00:02.000Z",
    payload: {
      status: overrides?.status ?? "success",
      data: overrides?.data ?? { plan_output: { schema_version: "1.0" } },
      sources: [],
      grounded_citations: [
        {
          citation_id: "cit-1",
          ref_kind: "structured_baseline",
          chunk_id: null,
          baseline_ref: "baseline:objective:obj-1",
          claim_type: "official_requirement",
          target_section: "objectives",
          claim: "Objectif issu du référentiel officiel.",
        },
      ],
      warnings: [],
      metadata: {
        workflow: "pedagogical_plan_generation",
        provider: "mock",
        model: "mock-deterministic-v1",
        runtime_version: "mock-1.0",
        is_mock: true,
        prompt_version: "plan.v1",
        schema_version: "1.0",
      },
      error_code: overrides?.error_code ?? null,
      error_message: overrides?.error_message ?? null,
    },
  };
}

describe("parseRetryAfterHeader (strict RFC 9110 §10.2.3 & §5.6.7)", () => {
  it.each<[string | null | undefined, number | null]>([
    // Unsigned ASCII delay-seconds (OWS trimmed only, 0 preserved distinct from null, unclamped)
    ["15", 15],
    ["0", 0],
    ["00", 0],
    ["120", 120],
    [" \t15\t ", 15],
    ["\t 0 \t", 0],
    // Missing / empty / OWS-only
    [null, null],
    [undefined, null],
    ["", null],
    ["   \t  ", null],
    // Non-OWS / Unicode / control whitespace rejected
    ["\u00a015", null],
    ["15\u00a0", null],
    ["15\r\n", null],
    ["15\n", null],
    ["\v15", null],
    ["\f15", null],
    ["Mon, 01 Jun 2026 12:00:15 GMT\n", null],
    // Signed / fractional / non-ASCII / garbage delay-seconds rejected
    ["+5", null],
    ["-5", null],
    ["1.5", null],
    ["5s", null],
    ["15 20", null],
    ["١٥", null],
    ["99999999999999999999999", null],
    // Valid future HTTP-dates across all 3 RFC 9110 §5.6.7 productions
    ["Mon, 01 Jun 2026 12:00:15 GMT", 15],
    [" \tMon, 01 Jun 2026 12:00:15 GMT\t ", 15],
    ["Monday, 01-Jun-26 12:00:15 GMT", 15],
    ["Mon Jun  1 12:00:15 2026", 15],
    ["Mon Jun 15 12:00:00 2026", 14 * 86400],
    // Equal or past HTTP-dates convert to 0 (non-negative remaining seconds, distinct from null)
    ["Mon, 01 Jun 2026 12:00:00 GMT", 0],
    ["Mon, 01 Jun 2026 11:59:59 GMT", 0],
    ["Monday, 01-Jun-26 12:00:00 GMT", 0],
    ["Monday, 01-Jun-26 11:59:59 GMT", 0],
    ["Mon Jun  1 12:00:00 2026", 0],
    ["Mon Jun  1 11:59:59 2026", 0],
    // Non-HTTP-date RFC 5322 extensions rejected
    ["Mon, 01 Jun 2026 14:00:15 +0200", null],
    ["Mon, 01 Jun 2026 07:00:15 EST", null],
    ["Mon, 01 Jun 2026 12:00:15 UTC", null],
    ["01 Jun 2026 12:00:15 GMT", null],
    ["Mon, 6 Jun 2026 12:00:15 GMT", null],
    ["Mon, 01 Jun 2026 12:00:15 GMT (comment)", null],
    // Calendar & clock validation
    ["Sat, 31 Feb 2026 12:00:15 GMT", null],
    ["Sat, 29 Feb 2025 12:00:15 GMT", null],
    ["Mon, 00 Jun 2026 12:00:15 GMT", null],
    ["Mon, 01 Jun 2026 25:00:00 GMT", null],
    ["Mon, 01 Jun 2026 12:60:00 GMT", null],
    ["Mon, 01 Jun 2026 12:00:60 GMT", null],
    // RFC 850 post-resolution weekday mismatch on valid future date (2026-06-01 is Monday)
    ["Tuesday, 01-Jun-26 12:00:15 GMT", null],
  ])("parses %j -> %j", (header, expected) => {
    const result = parseRetryAfterHeader(header, REF_NOW_MS);
    expect(result).toBe(expected);
    if (expected === 0) {
      expect(Object.is(result, 0)).toBe(true);
    }
  });

  it("applies RFC 9110 §5.6.7 one-sided >50y century pullback and strict post-resolution UTC weekday check", () => {
    // > 50 years in future -> pulls back 100 years to 1994-11-06 (Sunday, past -> 0)
    expect(parseRetryAfterHeader("Sunday, 06-Nov-94 08:49:37 GMT", REF_NOW_MS)).toBe(0);
    // Same pulled-back date with wrong weekday for 1994-11-06 -> null
    expect(parseRetryAfterHeader("Monday, 06-Nov-94 08:49:37 GMT", REF_NOW_MS)).toBeNull();

    // Exact 50-year boundary (2076-06-01T12:00:00Z) is NOT > 50y -> stays 2076 (Monday, future)
    const exact50y = parseRetryAfterHeader("Monday, 01-Jun-76 12:00:00 GMT", REF_NOW_MS);
    expect(exact50y).not.toBeNull();
    expect(exact50y).toBeGreaterThan(0);

    // +1s past 50-year boundary -> pulls back to 1976-06-01T12:00:01Z (Tuesday, past -> 0)
    expect(parseRetryAfterHeader("Tuesday, 01-Jun-76 12:00:01 GMT", REF_NOW_MS)).toBe(0);
    // +1s past 50-year boundary with 2076's weekday (Monday) fails post-resolution check -> null
    expect(parseRetryAfterHeader("Monday, 01-Jun-76 12:00:01 GMT", REF_NOW_MS)).toBeNull();

    // > 50 years in past -> NO symmetric +100 adjustment (2001-06-01 Friday, past -> 0)
    const ref2099Ms = Date.UTC(2099, 5, 1, 12, 0, 0);
    expect(parseRetryAfterHeader("Friday, 01-Jun-01 12:00:15 GMT", ref2099Ms)).toBe(0);

    // Leap-day now (2024-02-29T12:00:00Z) deterministic tuple cutoff
    const refLeapMs = Date.UTC(2024, 1, 29, 12, 0, 0);
    const belowCutoff = parseRetryAfterHeader("Wednesday, 28-Feb-74 23:59:59 GMT", refLeapMs);
    expect(belowCutoff).not.toBeNull();
    expect(belowCutoff).toBeGreaterThan(0);
    // 2074-03-01 > (2074, 2, 29, 12, 0, 0, 0) -> pulls back to 1974-03-01 (Friday, past -> 0)
    expect(parseRetryAfterHeader("Friday, 01-Mar-74 00:00:00 GMT", refLeapMs)).toBe(0);
  });

  it("ceils positive sub-second deltas to at least 1 second", () => {
    const nowSubsecMs = Date.UTC(2026, 5, 1, 12, 0, 14, 700);
    expect(parseRetryAfterHeader("Mon, 01 Jun 2026 12:00:15 GMT", nowSubsecMs)).toBe(1);
  });
});

describe("AiEngineRequestError", () => {
  it("defaults retryAfterSeconds to null for 4-arg callers and preserves raw 0 / 120 unclamped", () => {
    const legacy = new AiEngineRequestError("AI_ENGINE_UNREACHABLE", "Indisponible", 503, true);
    expect(legacy.retryAfterSeconds).toBeNull();

    const zero = new AiEngineRequestError("AI_PROVIDER_RATE_LIMITED", "Rate limited", 429, true, 0);
    expect(zero.retryAfterSeconds).toBe(0);
    expect(Object.is(zero.retryAfterSeconds, 0)).toBe(true);

    const large = new AiEngineRequestError(
      "AI_PROVIDER_RATE_LIMITED",
      "Rate limited",
      429,
      true,
      120,
    );
    expect(large.retryAfterSeconds).toBe(120);
  });
});

describe("createHttpAiEngineClient — HTTP 429, Retry-After & executePlanWorkflow", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()?.();
    }
  });

  it("embedTexts: parses Retry-After header first (preserving 0 and unclamped 120) and marks HTTP 429 retryable", async () => {
    let scenario = 0;
    const stub = await startStubServer((_req, res) => {
      scenario += 1;
      if (scenario === 1) {
        // Header wins over JSON body and preserves explicit 0
        res.writeHead(429, {
          "content-type": "application/json",
          "retry-after": "0",
        });
        res.end(
          JSON.stringify({
            detail: {
              code: "AI_PROVIDER_RATE_LIMITED",
              message: "Trop de requêtes.",
              retry_after_seconds: 42,
            },
          }),
        );
        return;
      }
      if (scenario === 2) {
        // Unclamped large value (> 60) propagated verbatim; missing detail.code defaults to AI_PROVIDER_RATE_LIMITED
        res.writeHead(429, {
          "content-type": "text/plain",
          "retry-after": "120",
        });
        res.end("Too Many Requests");
        return;
      }
      if (scenario === 3) {
        // Invalid header falls back to valid JSON detail.retry_after_seconds = 0
        res.writeHead(429, {
          "content-type": "application/json",
          "retry-after": "not-a-valid-header",
        });
        res.end(
          JSON.stringify({
            detail: {
              message: "Quota atteint",
              retry_after_seconds: 0,
            },
          }),
        );
        return;
      }
      // Absent header + invalid JSON detail.retry_after_seconds -> null
      res.writeHead(429, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          detail: {
            code: "AI_PROVIDER_RATE_LIMITED",
            retry_after_seconds: true,
          },
        }),
      );
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);

    await expect(client.embedTexts(["texte 1"])).rejects.toMatchObject({
      name: "AiEngineRequestError",
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      message: "Trop de requêtes.",
      retryable: true,
      retryAfterSeconds: 0,
    });

    await expect(client.embedTexts(["texte 2"])).rejects.toMatchObject({
      name: "AiEngineRequestError",
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      retryable: true,
      retryAfterSeconds: 120,
    });

    await expect(client.embedTexts(["texte 3"])).rejects.toMatchObject({
      name: "AiEngineRequestError",
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      message: "Quota atteint",
      retryable: true,
      retryAfterSeconds: 0,
    });

    await expect(client.embedTexts(["texte 4"])).rejects.toMatchObject({
      name: "AiEngineRequestError",
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      retryable: true,
      retryAfterSeconds: null,
    });
  });

  it.each<unknown>([true, false, 1.5, "15", -1, null, {}])(
    "embedTexts: rejects non-integer / negative / non-number JSON detail.retry_after_seconds (%j) as null",
    async (badValue) => {
      const stub = await startStubServer((_req, res) => {
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: { retry_after_seconds: badValue } }));
      });
      cleanups.push(stub.close);

      const client = createHttpAiEngineClient(stub.url, 5_000);
      await expect(client.embedTexts(["texte"])).rejects.toMatchObject({
        status: 429,
        code: "AI_PROVIDER_RATE_LIMITED",
        retryable: true,
        retryAfterSeconds: null,
      });
    },
  );

  it("executeWorkflow: marks HTTP 429 retryable with header-first/JSON fallback and preserves NDJSON v1.0 streaming", async () => {
    let call = 0;
    const input = makeDiagnosticWorkflowInput();
    const stub = await startStubServer((req, res) => {
      call += 1;
      if (call === 1) {
        expect(req.url).toBe("/workflows/execute");
        res.writeHead(429, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: { retry_after_seconds: 95 } }));
        return;
      }
      const frame: NdjsonStreamFrame = {
        frame_schema_version: "1.0",
        frame_type: "result",
        run_id: input.run_id,
        retry_epoch: 1,
        attempt_number: 1,
        seq: 0,
        dedupe_key: "e1:a1:res:0",
        emitted_at: "2026-06-01T12:00:00.000Z",
        payload: {
          status: "success",
          data: { ok: true },
          sources: [],
          warnings: [],
          metadata: {
            workflow: "source_grounding_check",
            provider: "mock",
            model: "mock-v1",
            runtime_version: "mock-1.0",
            is_mock: true,
            prompt_version: "diag.v1",
            schema_version: "1.0",
          },
        },
      };
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(`${JSON.stringify(frame)}\n`);
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);

    await expect(async () => {
      for await (const _frame of client.executeWorkflow(input)) {
        // unreachable
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      retryable: true,
      retryAfterSeconds: 95,
    });

    const frames: NdjsonStreamFrame[] = [];
    for await (const frame of client.executeWorkflow(input)) {
      frames.push(frame);
    }
    expect(frames).toHaveLength(1);
    expect(frames[0]?.frame_schema_version).toBe("1.0");
  });

  it("executePlanWorkflow: posts exact snake_case payload to /workflows/plan and streams chunked NDJSON v1.1 frames verbatim", async () => {
    const input = makePlanWorkflowInput("repair");
    let receivedPath = "";
    let receivedAccept = "";
    let receivedBody: unknown = null;

    const eventFrame = makePlanEventFrame(input.run_id, 0);
    const checkpointFrame = makePlanCheckpointFrame(input.run_id, 1);
    const resultFrame = makePlanResultFrame(input.run_id, 2);

    const stub = await startStubServer((req, res) => {
      receivedPath = req.url ?? "";
      receivedAccept = req.headers.accept ?? "";
      void readBody(req).then((raw) => {
        receivedBody = JSON.parse(raw);
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        const line1 = `${JSON.stringify(eventFrame)}\n`;
        const line2 = `${JSON.stringify(checkpointFrame)}\n`;
        const line3 = JSON.stringify(resultFrame); // trailing without final newline
        // Split across arbitrary chunk boundaries
        res.write(line1.slice(0, 20));
        res.write(line1.slice(20) + line2.slice(0, 15));
        res.end(line2.slice(15) + line3);
      });
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    const frames: NdjsonStreamFrameV11[] = [];
    for await (const frame of client.executePlanWorkflow(input)) {
      frames.push(frame);
    }

    expect(receivedPath).toBe("/workflows/plan");
    expect(receivedAccept).toBe("application/x-ndjson");
    expect(receivedBody).toEqual(input);
    expect(frames).toEqual([eventFrame, checkpointFrame, resultFrame]);
  });

  it("executePlanWorkflow: surfaces pre-stream HTTP 429 as retryable AiEngineRequestError with raw unclamped retryAfterSeconds", async () => {
    const input = makePlanWorkflowInput("generate");
    const stub = await startStubServer((_req, res) => {
      res.writeHead(429, {
        "content-type": "application/json",
        "retry-after": "180",
      });
      res.end(JSON.stringify({ detail: { message: "Proxy rate limit" } }));
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    await expect(async () => {
      for await (const _frame of client.executePlanWorkflow(input)) {
        // unreachable
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      message: "Proxy rate limit",
      retryable: true,
      retryAfterSeconds: 180,
    });
  });

  it("executePlanWorkflow: keeps pre-stream HTTP 503 AI_DISABLED and HTTP 400 MOCK_SCENARIO_FORBIDDEN non-retryable", async () => {
    let call = 0;
    const stub = await startStubServer((_req, res) => {
      call += 1;
      if (call === 1) {
        res.writeHead(503, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: { code: "AI_DISABLED", message: "IA désactivée." } }));
        return;
      }
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          detail: { code: "MOCK_SCENARIO_FORBIDDEN", message: "Scénario interdit." },
        }),
      );
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    const input = makePlanWorkflowInput("generate");

    await expect(async () => {
      for await (const _frame of client.executePlanWorkflow(input)) {
        // unreachable
      }
    }).rejects.toMatchObject({
      status: 503,
      code: "AI_DISABLED",
      retryable: false,
      retryAfterSeconds: null,
    });

    await expect(async () => {
      for await (const _frame of client.executePlanWorkflow(input)) {
        // unreachable
      }
    }).rejects.toMatchObject({
      status: 400,
      code: "MOCK_SCENARIO_FORBIDDEN",
      retryable: false,
      retryAfterSeconds: null,
    });
  });

  it("executePlanWorkflow: yields post-start HTTP 200 ResultFrameV11(status='failed') verbatim without reinterpreting or retrying", async () => {
    const input = makePlanWorkflowInput("generate");
    let requestCount = 0;
    const eventFrame = makePlanEventFrame(input.run_id, 0);
    const failedResult = makePlanResultFrame(input.run_id, 1, {
      status: "failed",
      error_code: "AI_PROVIDER_RATE_LIMITED",
      error_message: "Limite de débit du fournisseur IA atteinte.",
      data: { retry_after_seconds: 0 },
    });

    const stub = await startStubServer((_req, res) => {
      requestCount += 1;
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(`${JSON.stringify(eventFrame)}\n${JSON.stringify(failedResult)}\n`);
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    const frames: NdjsonStreamFrameV11[] = [];
    for await (const frame of client.executePlanWorkflow(input)) {
      frames.push(frame);
    }

    expect(requestCount).toBe(1);
    expect(frames).toEqual([eventFrame, failedResult]);
  });

  it("executePlanWorkflow: throws retryable AI_ENGINE_INCOMPLETE_STREAM when stream ends without a terminal result frame", async () => {
    const input = makePlanWorkflowInput("generate");
    const eventFrame = makePlanEventFrame(input.run_id, 0);

    const stub = await startStubServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(`${JSON.stringify(eventFrame)}\n`);
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    const yielded: NdjsonStreamFrameV11[] = [];
    let caught: unknown;
    try {
      for await (const frame of client.executePlanWorkflow(input)) {
        yielded.push(frame);
      }
    } catch (error) {
      caught = error;
    }

    expect(yielded).toEqual([eventFrame]);
    expect(caught).toBeInstanceOf(AiEngineRequestError);
    expect(caught).toMatchObject({
      code: "AI_ENGINE_INCOMPLETE_STREAM",
      status: 502,
      retryable: true,
      retryAfterSeconds: null,
    });
  });

  it("executePlanWorkflow: throws retryable AI_ENGINE_INCOMPLETE_STREAM when connection resets mid-stream", async () => {
    const input = makePlanWorkflowInput("generate");
    const eventFrame = makePlanEventFrame(input.run_id, 0);

    const stub = await startStubServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(`${JSON.stringify(eventFrame)}\n`);
      setTimeout(() => {
        res.destroy();
      }, 20);
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    let caught: unknown;
    try {
      for await (const _frame of client.executePlanWorkflow(input)) {
        // consume first frame then wait for stream reset
      }
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(AiEngineRequestError);
    expect(caught).toMatchObject({
      code: "AI_ENGINE_INCOMPLETE_STREAM",
      status: 502,
      retryable: true,
      retryAfterSeconds: null,
    });
  });

  it("executePlanWorkflow: rejects NDJSON v1.0 frames strictly under ndjsonStreamFrameV11Schema", async () => {
    const input = makePlanWorkflowInput("generate");
    const v10Frame: NdjsonStreamFrame = {
      frame_schema_version: "1.0",
      frame_type: "event",
      run_id: input.run_id,
      retry_epoch: 1,
      attempt_number: 1,
      seq: 0,
      dedupe_key: "e1:a1:ev:0",
      emitted_at: "2026-06-01T12:00:00.000Z",
      payload: { event: "started", details: {} },
    };

    const stub = await startStubServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.end(`${JSON.stringify(v10Frame)}\n`);
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);
    await expect(async () => {
      for await (const _frame of client.executePlanWorkflow(input)) {
        // unreachable
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      code: "AI_ENGINE_INVALID_STREAM",
      status: 502,
      retryable: false,
    });
  });

  it("executePlanWorkflow: throws non-retryable EXECUTION_ABORTED on pre-aborted or mid-stream external AbortSignal", async () => {
    const input = makePlanWorkflowInput("generate");
    const preAborted = new AbortController();
    preAborted.abort();

    const stub = await startStubServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(`${JSON.stringify(makePlanEventFrame(input.run_id, 0))}\n`);
      // keep open until client aborts
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);

    await expect(async () => {
      for await (const _frame of client.executePlanWorkflow(input, { signal: preAborted.signal })) {
        // unreachable
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      code: "EXECUTION_ABORTED",
      status: 499,
      retryable: false,
    });

    const midStreamAbort = new AbortController();
    await expect(async () => {
      for await (const _frame of client.executePlanWorkflow(input, {
        signal: midStreamAbort.signal,
      })) {
        midStreamAbort.abort();
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      code: "EXECUTION_ABORTED",
      status: 499,
      retryable: false,
    });
  });

  it("executePlanWorkflow: distinguishes AI_RUN_TIMEOUT from AI_ENGINE_UNREACHABLE", async () => {
    const input = makePlanWorkflowInput("generate");

    const slowStub = await startStubServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/x-ndjson" });
      res.write(`${JSON.stringify(makePlanEventFrame(input.run_id, 0))}\n`);
      // stall past timeoutMs
    });
    cleanups.push(slowStub.close);

    const slowClient = createHttpAiEngineClient(slowStub.url, 5_000);
    await expect(async () => {
      for await (const _frame of slowClient.executePlanWorkflow(input, { timeoutMs: 50 })) {
        // wait for stall timeout
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      code: "AI_RUN_TIMEOUT",
      status: 503,
      retryable: true,
    });

    const closedUrl = await getClosedPortUrl();
    const deadClient = createHttpAiEngineClient(closedUrl, 2_000);
    await expect(async () => {
      for await (const _frame of deadClient.executePlanWorkflow(input)) {
        // unreachable
      }
    }).rejects.toMatchObject({
      name: "AiEngineRequestError",
      code: "AI_ENGINE_UNREACHABLE",
      status: 503,
      retryable: true,
    });
  });

  it("handles HTTP-date Retry-After headers end-to-end (past HTTP-date -> 0 beats JSON fallback; future HTTP-date -> raw seconds) and preserves getHealth", async () => {
    const futureImf = new Date(Date.now() + 90_000).toUTCString();
    let call = 0;
    const stub = await startStubServer((req, res) => {
      if (req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ai_engine_enabled: true,
            provider_health: {
              status: "healthy",
              provider: "mock",
              model: "mock-v1",
              is_mock: true,
              runtime_version: "1.0",
              detail: "OK",
            },
          }),
        );
        return;
      }
      call += 1;
      if (call === 1) {
        // Past HTTP-date parses to 0 (valid!) and must NOT fall back to JSON 50
        res.writeHead(429, {
          "content-type": "application/json",
          "retry-after": "Mon, 01 Jan 2020 00:00:00 GMT",
        });
        res.end(JSON.stringify({ detail: { retry_after_seconds: 50 } }));
        return;
      }
      // Future HTTP-date (~90s) propagated unclamped (> 60)
      res.writeHead(429, {
        "content-type": "application/json",
        "retry-after": futureImf,
      });
      res.end(JSON.stringify({ detail: { code: "AI_PROVIDER_RATE_LIMITED" } }));
    });
    cleanups.push(stub.close);

    const client = createHttpAiEngineClient(stub.url, 5_000);

    const health = await client.getHealth();
    expect(health).toEqual({
      reachable: true,
      aiEngineEnabled: true,
      providerHealth: {
        status: "healthy",
        provider: "mock",
        model: "mock-v1",
        isMock: true,
        runtimeVersion: "1.0",
        detail: "OK",
      },
    });

    await expect(client.embedTexts(["a"])).rejects.toMatchObject({
      status: 429,
      code: "AI_PROVIDER_RATE_LIMITED",
      retryable: true,
      retryAfterSeconds: 0,
    });

    let captured: unknown;
    try {
      await client.embedTexts(["b"]);
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(AiEngineRequestError);
    if (captured instanceof AiEngineRequestError) {
      expect(captured.status).toBe(429);
      expect(captured.retryable).toBe(true);
      expect(captured.retryAfterSeconds).not.toBeNull();
      if (captured.retryAfterSeconds !== null) {
        expect(captured.retryAfterSeconds).toBeGreaterThanOrEqual(85);
        expect(captured.retryAfterSeconds).toBeLessThanOrEqual(95);
      }
    }
  });
});

describe("H2 — Interface Segregation: AiEngineClient vs PlanWorkflowEngineClient", () => {
  it("allows base AiEngineClient without executePlanWorkflow and fails closed in requirePlanCapableWorkerDeps", () => {
    const baseClient: AiEngineClient = {
      async getHealth() {
        return {
          reachable: true,
          aiEngineEnabled: true,
          providerHealth: {
            status: "healthy",
            provider: "mock",
            model: "mock-v1",
            isMock: true,
            runtimeVersion: "1.0",
            detail: "OK",
          },
        };
      },
      async embedTexts() {
        return {
          provider: "mock",
          model: "mock-embed",
          model_digest: "digest-1",
          dimensions: 1,
          is_mock: true,
          vectors: [[1]],
        };
      },
      async *executeWorkflow(_input: EngineExecuteWorkflowInput): AsyncIterable<NdjsonStreamFrame> {
        // Base Ticket 06/07 workflow only.
      },
    };

    expect(supportsPlanWorkflow(baseClient)).toBe(false);
    expect("executePlanWorkflow" in baseClient).toBe(false);

    let caught: unknown;
    try {
      requirePlanCapableWorkerDeps({ aiEngineClient: baseClient });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AiEngineRequestError);
    if (caught instanceof AiEngineRequestError) {
      expect(caught.code).toBe("PLAN_WORKFLOW_UNSUPPORTED");
      expect(caught.status).toBe(500);
      expect(caught.retryable).toBe(false);
    }
  });

  it("statically types createHttpAiEngineClient as PlanWorkflowEngineClient and executePedagogicalPlanJob as requiring PlanCapableAiWorkerDeps", () => {
    const httpClient: PlanWorkflowEngineClient = createHttpAiEngineClient("http://127.0.0.1:8000", 5_000);
    expect(supportsPlanWorkflow(httpClient)).toBe(true);
    expect(typeof httpClient.executePlanWorkflow).toBe("function");

    // Static contract assertions (compile-time verified)
    expectTypeOf(createHttpAiEngineClient).returns.toEqualTypeOf<PlanWorkflowEngineClient>();
    expectTypeOf<PlanWorkflowEngineClient>().toMatchTypeOf<AiEngineClient>();
    expectTypeOf(executePedagogicalPlanJob)
      .parameter(0)
      .toEqualTypeOf<PlanCapableAiWorkerDeps>();

    // Negative compile-time proof: base AiWorkerDeps is NOT assignable to executePedagogicalPlanJob
    const compileTimeRejectionCheck = (baseDeps: AiWorkerDeps, input: Parameters<typeof executePedagogicalPlanJob>[1]) => {
      // @ts-expect-error executePedagogicalPlanJob requires PlanCapableAiWorkerDeps, not base AiWorkerDeps
      return executePedagogicalPlanJob(baseDeps, input);
    };
    expect(typeof compileTimeRejectionCheck).toBe("function");

    const narrowed = requirePlanCapableWorkerDeps({ aiEngineClient: httpClient });
    expect(narrowed.aiEngineClient).toBe(httpClient);
    expectTypeOf(narrowed.aiEngineClient).toEqualTypeOf<PlanWorkflowEngineClient>();
  });
});
