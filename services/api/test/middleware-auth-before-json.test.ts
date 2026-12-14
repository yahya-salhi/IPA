import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import { z } from "zod";
import {
  errorEnvelopeSchema,
  sourceDocumentSchema,
  subjectSchema,
  type ErrorEnvelope,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { SessionClaims } from "../src/http/session.js";
import {
  apiEnv,
  createFourRoleTestDbs,
  createTestUser,
  login,
  type FourRoleTestDbs,
} from "./fixtures.js";

const PDF_BYTES = Buffer.from("%PDF-1.4\n% contenu de test D4\n%%EOF\n", "utf8");
const MALFORMED_JSON = "{broken";
const OVERSIZED_JSON = JSON.stringify({ pad: "a".repeat(120 * 1024) });
const UUID_SCHEMA = z.uuid();

const capturedLogLineSchema = z.object({
  msg: z.string().optional(),
  request_id: z.string().optional(),
  status: z.number().optional(),
  method: z.string().optional(),
  url: z.string().optional(),
});

type CapturedLogLine = z.infer<typeof capturedLogLineSchema>;

type MutationTarget = {
  method: "post" | "patch";
  url: string;
};

let dbs: FourRoleTestDbs;
let storageRoot: string;
let app: ReturnType<typeof createApp>;
let formateur: SessionClaims;
let apprenant: SessionClaims;
let formateurCookie: string;
let learnerCookie: string;
let subjectId: string;
let sourceId: string;
const capturedLogs: CapturedLogLine[] = [];

const dummyRunId = randomUUID();
const dummySessionId = randomUUID();
const dummyVersionId = randomUUID();
const dummyIssueId = randomUUID();
const dummyFlagId = randomUUID();
const dummyAmendmentId = randomUUID();
const dummyCompatibilityId = randomUUID();

beforeAll(async () => {
  dbs = createFourRoleTestDbs();
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-d4-middleware-"));

  const logStream = new Writable({
    write(chunk, _encoding, callback) {
      const lines = chunk.toString("utf8").split("\n").filter(Boolean);
      for (const line of lines) {
        try {
          const parsed = capturedLogLineSchema.safeParse(JSON.parse(line));
          if (parsed.success) {
            capturedLogs.push(parsed.data);
          }
        } catch {
          // ignore non-JSON chunks
        }
      }
      callback();
    },
  });

  const suffix = randomUUID().slice(0, 8);
  formateur = await createTestUser(dbs.ownerDb, {
    name: "Formateur D4",
    username: `formateur-d4-${suffix}`,
    password: "password-formateur-d4",
    role: "formateur",
  });
  apprenant = await createTestUser(dbs.ownerDb, {
    name: "Apprenant D4",
    username: `apprenant-d4-${suffix}`,
    password: "password-apprenant-d4",
    role: "apprenant",
  });

  app = createApp({
    env: { ...apiEnv, MAX_UPLOAD_BYTES: 4096, STORAGE_ROOT: storageRoot },
    db: dbs.apiDb,
    logger: pino({ level: "info" }, logStream),
  });

  formateurCookie = await login(app, formateur.username, "password-formateur-d4");
  learnerCookie = await login(app, apprenant.username, "password-apprenant-d4");

  const subjectRes = await request(app)
    .post("/api/subjects")
    .set("Cookie", formateurCookie)
    .send({
      code: `D4-${suffix.toUpperCase()}`,
      name: "Matière D4 Middleware",
      targetAudience: "Apprenants test",
      plannedHours: 120,
    });
  expect(subjectRes.status).toBe(201);
  subjectId = subjectSchema.parse(subjectRes.body).id;

  const uploadRes = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/sources`)
    .set("Cookie", formateurCookie)
    .set("Content-Type", "application/pdf")
    .query({ filename: "PDM-D4.pdf", category: "pdm" })
    .send(PDF_BYTES);
  expect(uploadRes.status).toBe(201);
  sourceId = sourceDocumentSchema.parse(uploadRes.body).id;
});

afterAll(async () => {
  await dbs.close();
  await rm(storageRoot, { recursive: true, force: true });
});

function expectUuidRequestId(body: unknown): ErrorEnvelope {
  const envelope = errorEnvelopeSchema.parse(body);
  expect(envelope.error.request_id).not.toBe("unknown");
  expect(() => UUID_SCHEMA.parse(envelope.error.request_id)).not.toThrow();
  return envelope;
}

function expectCompletionLogged(requestId: string, status: number): void {
  expect(
    capturedLogs.some(
      (entry) =>
        entry.msg === "request completed" &&
        entry.request_id === requestId &&
        entry.status === status,
    ),
    `expected completion log for request_id=${requestId} status=${status}`,
  ).toBe(true);
}

function getProtectedMutationTargets(): MutationTarget[] {
  return [
    // /api/subjects
    { method: "post", url: "/api/subjects" },
    { method: "patch", url: `/api/subjects/${subjectId}` },
    // /api/ai
    { method: "patch", url: "/api/ai/status" },
    { method: "post", url: "/api/ai/runs" },
    { method: "post", url: `/api/ai/runs/${dummyRunId}/retry` },
    { method: "post", url: `/api/ai/subjects/${subjectId}/retrieval/reindex` },
    { method: "post", url: `/api/ai/subjects/${subjectId}/retrieval/query` },
    // /api/curriculum JSON mutation routes
    { method: "post", url: `/api/curriculum/subjects/${subjectId}/extract` },
    { method: "patch", url: `/api/curriculum/versions/${dummyVersionId}/corrections` },
    { method: "post", url: `/api/curriculum/issues/${dummyIssueId}/resolve` },
    { method: "post", url: `/api/curriculum/versions/${dummyVersionId}/approve` },
    { method: "post", url: `/api/curriculum/re-review-flags/${dummyFlagId}/resolve` },
    { method: "post", url: `/api/curriculum/subjects/${subjectId}/amendments` },
    { method: "patch", url: `/api/curriculum/amendments/${dummyAmendmentId}` },
    { method: "post", url: `/api/curriculum/amendments/${dummyAmendmentId}/versions` },
    { method: "post", url: `/api/curriculum/amendments/${dummyAmendmentId}/submit` },
    { method: "post", url: `/api/curriculum/amendments/${dummyAmendmentId}/approve` },
    { method: "post", url: `/api/curriculum/amendments/${dummyAmendmentId}/reject` },
    { method: "post", url: `/api/curriculum/amendments/${dummyAmendmentId}/compatibility` },
    {
      method: "post",
      url: `/api/curriculum/amendments/${dummyAmendmentId}/compatibility/${dummyCompatibilityId}/revoke`,
    },
    // /api/session-templates (Ticket 08 — Slice 4B.4: all 11 mutation routes)
    { method: "post", url: "/api/session-templates" },
    { method: "patch", url: `/api/session-templates/${dummySessionId}` },
    { method: "post", url: `/api/session-templates/${dummySessionId}/versions` },
    {
      method: "patch",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}`,
    },
    {
      method: "post",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/clone`,
    },
    {
      method: "post",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/submit-review`,
    },
    {
      method: "post",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/revalidate`,
    },
    {
      method: "post",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/approve`,
    },
    {
      method: "post",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/reject`,
    },
    {
      method: "post",
      url: `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/archive`,
    },
    { method: "post", url: `/api/session-templates/${dummySessionId}/generate-plan` },
    // /api/curriculum binary upload/replace routes with forged JSON content-type
    {
      method: "post",
      url: `/api/curriculum/subjects/${subjectId}/sources?filename=PDM.pdf&category=pdm`,
    },
    {
      method: "post",
      url: `/api/curriculum/sources/${sourceId}/replace?filename=PDM-v2.pdf&category=pdm`,
    },
  ];
}

function getOversizedJsonTargets(): string[] {
  return [
    "/api/subjects",
    "/api/ai/runs",
    `/api/curriculum/subjects/${subjectId}/amendments`,
    "/api/session-templates",
  ];
}

describe("Slice 4B.1 (D4) — requestContext before parsers & auth-before-JSON isolation", () => {
  it("assigns a real UUID request_id and logs completion on malformed and oversized JSON at /api/auth/login", async () => {
    const malformed = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send(MALFORMED_JSON);
    expect(malformed.status).toBe(400);
    const malformedEnv = expectUuidRequestId(malformed.body);
    expect(malformedEnv.error.code).toBe("VALIDATION_FAILED");
    expect(malformedEnv.error.message).toBe("Corps de requête invalide (JSON).");
    expectCompletionLogged(malformedEnv.error.request_id, 400);

    const oversized = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send(OVERSIZED_JSON);
    expect(oversized.status).toBe(413);
    const oversizedEnv = expectUuidRequestId(oversized.body);
    expect(oversizedEnv.error.code).toBe("UPLOAD_TOO_LARGE");
    expectCompletionLogged(oversizedEnv.error.request_id, 413);
  });

  it("keeps public health/ready, bodyless auth routes, and /api/curriculum GET routes parser-free", async () => {
    const health = await request(app).get("/api/health");
    expect(health.status).toBe(200);

    const ready = await request(app).get("/api/ready");
    expect(ready.status).toBe(200);

    const me = await request(app).get("/api/auth/me").set("Cookie", formateurCookie);
    expect(me.status).toBe(200);

    // POST /api/auth/logout mounts no JSON parser, so malformed JSON does not cause 400.
    const logout = await request(app)
      .post("/api/auth/logout")
      .set("Content-Type", "application/json")
      .send(MALFORMED_JSON);
    expect(logout.status).toBe(204);

    // /api/curriculum GET routes mount no JSON parser; forged JSON content-type never yields 400.
    for (const url of [
      `/api/curriculum/subjects/${subjectId}/versions`,
      `/api/curriculum/subjects/${subjectId}/sources`,
      `/api/curriculum/sources/${sourceId}/versions`,
      `/api/curriculum/subjects/${subjectId}/re-review-flags`,
      `/api/curriculum/subjects/${subjectId}/amendments`,
    ]) {
      const response = await request(app)
        .get(url)
        .set("Cookie", formateurCookie)
        .set("Content-Type", "application/json")
        .send(MALFORMED_JSON);
      expect(response.status, `GET ${url} should stay parser-free`).toBe(200);
    }

    // /api/session-templates GET routes (all 5) also mount no JSON parser; forged JSON never yields 400.
    const listTemplates = await request(app)
      .get("/api/session-templates")
      .set("Cookie", formateurCookie)
      .set("Content-Type", "application/json")
      .send(MALFORMED_JSON);
    expect(listTemplates.status, "GET /api/session-templates should stay parser-free").toBe(200);

    for (const url of [
      `/api/session-templates/${dummySessionId}`,
      `/api/session-templates/${dummySessionId}/versions`,
      `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}`,
      `/api/session-templates/${dummySessionId}/versions/${dummyVersionId}/history`,
    ]) {
      const response = await request(app)
        .get(url)
        .set("Cookie", formateurCookie)
        .set("Content-Type", "application/json")
        .send(MALFORMED_JSON);
      // Anti-enumeration 403 proves the request bypassed JSON parsing and reached the handler.
      expect(response.status, `GET ${url} should stay parser-free (not 400)`).toBe(403);
    }
  });

  it("rejects unauthenticated malformed and oversized JSON with 401 UNAUTHENTICATED before JSON parsing across all protected routers", async () => {
    for (const target of getProtectedMutationTargets()) {
      const response = await request(app)
        [target.method](target.url)
        .set("Content-Type", "application/json")
        .send(MALFORMED_JSON);
      expect(response.status, `${target.method.toUpperCase()} ${target.url}`).toBe(401);
      const envelope = expectUuidRequestId(response.body);
      expect(envelope.error.code, `${target.method.toUpperCase()} ${target.url}`).toBe(
        "UNAUTHENTICATED",
      );
      expectCompletionLogged(envelope.error.request_id, 401);
    }

    for (const url of getOversizedJsonTargets()) {
      const response = await request(app)
        .post(url)
        .set("Content-Type", "application/json")
        .send(OVERSIZED_JSON);
      expect(response.status, `oversized unauth POST ${url}`).toBe(401);
      const envelope = expectUuidRequestId(response.body);
      expect(envelope.error.code).toBe("UNAUTHENTICATED");
      expectCompletionLogged(envelope.error.request_id, 401);
    }
  });

  it("rejects non-Formateur (apprenant) malformed and oversized JSON with 403 RESOURCE_NOT_ACCESSIBLE before JSON parsing", async () => {
    for (const target of getProtectedMutationTargets()) {
      const response = await request(app)
        [target.method](target.url)
        .set("Cookie", learnerCookie)
        .set("Content-Type", "application/json")
        .send(MALFORMED_JSON);
      expect(response.status, `${target.method.toUpperCase()} ${target.url}`).toBe(403);
      const envelope = expectUuidRequestId(response.body);
      expect(envelope.error.code, `${target.method.toUpperCase()} ${target.url}`).toBe(
        "RESOURCE_NOT_ACCESSIBLE",
      );
      expectCompletionLogged(envelope.error.request_id, 403);
    }

    for (const url of getOversizedJsonTargets()) {
      const response = await request(app)
        .post(url)
        .set("Cookie", learnerCookie)
        .set("Content-Type", "application/json")
        .send(OVERSIZED_JSON);
      expect(response.status, `oversized learner POST ${url}`).toBe(403);
      const envelope = expectUuidRequestId(response.body);
      expect(envelope.error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
      expectCompletionLogged(envelope.error.request_id, 403);
    }
  });

  it("parses JSON and enforces 100kb limit with UUID request_id and completion logging after Formateur auth/role on protected JSON routes", async () => {
    const malformedTargets: MutationTarget[] = [
      { method: "post", url: "/api/subjects" },
      { method: "post", url: "/api/ai/runs" },
      { method: "post", url: "/api/session-templates" },
      { method: "post", url: `/api/curriculum/subjects/${subjectId}/extract` },
      { method: "patch", url: `/api/curriculum/versions/${dummyVersionId}/corrections` },
      { method: "post", url: `/api/curriculum/subjects/${subjectId}/amendments` },
    ];

    for (const target of malformedTargets) {
      const response = await request(app)
        [target.method](target.url)
        .set("Cookie", formateurCookie)
        .set("Content-Type", "application/json")
        .send(MALFORMED_JSON);
      expect(response.status, `formateur malformed ${target.method.toUpperCase()} ${target.url}`).toBe(
        400,
      );
      const envelope = expectUuidRequestId(response.body);
      expect(envelope.error.code).toBe("VALIDATION_FAILED");
      expect(envelope.error.message).toBe("Corps de requête invalide (JSON).");
      expectCompletionLogged(envelope.error.request_id, 400);
    }

    for (const url of getOversizedJsonTargets()) {
      const oversized = await request(app)
        .post(url)
        .set("Cookie", formateurCookie)
        .set("Content-Type", "application/json")
        .send(OVERSIZED_JSON);
      expect(oversized.status, `formateur oversized POST ${url}`).toBe(413);
      const oversizedEnv = expectUuidRequestId(oversized.body);
      expect(oversizedEnv.error.code).toBe("UPLOAD_TOO_LARGE");
      expectCompletionLogged(oversizedEnv.error.request_id, 413);
    }
  });

  it("isolates /api/curriculum binary upload and replace routes from express.json even with forged Content-Type: application/json", async () => {
    const rawTargets = [
      `/api/curriculum/subjects/${subjectId}/sources?filename=PDM.pdf&category=pdm`,
      `/api/curriculum/sources/${sourceId}/replace?filename=PDM-v2.pdf&category=pdm`,
    ];

    // Forged Content-Type: application/json with malformed JSON bytes, valid JSON bytes,
    // and valid PDF bytes must all reach express.raw() + validateSourceUpload() and fail
    // MIME validation — NEVER JSON syntax error and NEVER missing-buffer error.
    for (const url of rawTargets) {
      for (const payload of [MALFORMED_JSON, JSON.stringify({ forged: true }), PDF_BYTES]) {
        const response = await request(app)
          .post(url)
          .set("Cookie", formateurCookie)
          .set("Content-Type", "application/json")
          .send(payload);
        expect(response.status, `forged JSON Content-Type on ${url}`).toBe(400);
        const envelope = expectUuidRequestId(response.body);
        expect(envelope.error.code).toBe("VALIDATION_FAILED");
        expect(envelope.error.message).not.toBe("Corps de requête invalide (JSON).");
        expect(envelope.error.message).not.toBe("Fichier manquant.");
        expect(envelope.error.details.some((d) => d.field === "mimeType")).toBe(true);
        expectCompletionLogged(envelope.error.request_id, 400);
      }
    }

    // Legitimate PDF replacement continues to work end-to-end.
    const replaceRes = await request(app)
      .post(`/api/curriculum/sources/${sourceId}/replace`)
      .set("Cookie", formateurCookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM-D4-v2.pdf", category: "pdm" })
      .send(Buffer.from("%PDF-1.4\n% contenu remplace D4\n%%EOF\n", "utf8"));
    expect(replaceRes.status).toBe(201);
    expect(sourceDocumentSchema.parse(replaceRes.body).id).toBe(sourceId);
  });
});
