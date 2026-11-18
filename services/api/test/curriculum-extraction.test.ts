import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import request from "supertest";
import pino from "pino";
import type {
  CurriculumProposal,
  ExtractionResponse,
  ParsedDocument,
  SourceDocument,
} from "@ipa/contracts";
import { extractionResponseSchema, sourceDocumentSchema } from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import {
  auditEvents,
  curriculumVersions,
  sourceDocumentVersions,
  subjects,
} from "../src/db/schema.js";
import type { SourceParser } from "../src/ports/source-parser.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const PDF = Buffer.from("%PDF-1.4\n% contenu\n%%EOF\n", "utf8");

const parsedDocument: ParsedDocument = {
  kind: "pdf",
  parser_version: "1.0.0",
  page_count: 1,
  warnings: [],
  elements: [
    {
      kind: "text",
      text: "Module 1 Maintenance",
      location: "page 1",
      heading_path: [],
      table: null,
    },
    {
      kind: "text",
      text: "Séquence 1 Diagnostic",
      location: "page 1",
      heading_path: [],
      table: null,
    },
    {
      kind: "text",
      text: "Objectif : diagnostiquer un poste",
      location: "page 1",
      heading_path: [],
      table: null,
    },
    {
      kind: "text",
      text: "Compétence C01 Diagnostiquer",
      location: "page 1",
      heading_path: [],
      table: null,
    },
    { kind: "text", text: "Durée 100 heures", location: "page 1", heading_path: [], table: null },
    { kind: "text", text: "Texte non reconnu", location: "page 1", heading_path: [], table: null },
  ],
};

const workingParser: SourceParser = { parse: async () => parsedDocument };
const failingParser: SourceParser = {
  parse: async () => {
    throw new Error("moteur indisponible");
  },
};

let db: Db;
let closeDb: () => Promise<void>;
let subjectId: string;
let cookie: string;
let storageRoot: string;
let parser: SourceParser;
let app: ReturnType<typeof createApp>;
let document: SourceDocument;
let formateurUsername: string;
let formateurPassword: string;

const sourceUrl = (id: string) => `/api/curriculum/subjects/${id}/sources`;
const extractUrl = (id: string) => `/api/curriculum/subjects/${id}/extract`;

function buildApp(): ReturnType<typeof createApp> {
  return createApp({
    env: { ...apiEnv, MAX_UPLOAD_BYTES: 1024, STORAGE_ROOT: storageRoot },
    db,
    logger: pino({ level: "silent" }),
    parser,
  });
}

beforeAll(async () => {
  const testDb = createTestDb();
  db = testDb.db;
  closeDb = testDb.close;
  const suffix = randomUUID().slice(0, 8);
  formateurUsername = `formateur-extraction-${suffix}`;
  formateurPassword = "password-formateur-extraction";
  const formateur = await createTestUser(db, {
    name: "Formateur Extraction",
    username: formateurUsername,
    password: formateurPassword,
    role: "formateur",
  });
  const inserted = await db
    .insert(subjects)
    .values({
      code: `EXTRACT-${suffix.toUpperCase()}`,
      name: "Maintenance informatique",
      targetAudience: "Apprenants en maintenance",
      plannedHours: 300,
      createdBy: formateur.sub,
    })
    .returning({ id: subjects.id });
  const subject = inserted[0];
  if (!subject) throw new Error("fixture: matière non créée");
  subjectId = subject.id;
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-extract-"));
  parser = workingParser;
  app = buildApp();
  cookie = await login(app, formateur.username, formateurPassword);
  const upload = await request(app)
    .post(sourceUrl(subjectId))
    .set("Cookie", cookie)
    .set("Content-Type", "application/pdf")
    .query({ filename: "PDM.pdf", category: "pdm" })
    .send(PDF);
  expect(upload.status).toBe(201);
  document = sourceDocumentSchema.parse(upload.body);
});

afterAll(async () => {
  await closeDb();
  await rm(storageRoot, { recursive: true, force: true });
});

async function extract(): Promise<ExtractionResponse> {
  const response = await request(app).post(extractUrl(subjectId)).set("Cookie", cookie).send();
  expect(response.status).toBe(201);
  return extractionResponseSchema.parse(response.body);
}

describe("curriculum extraction and review API", () => {
  it("propose une structure traçable et signale le contenu non reconnu", async () => {
    const result = await extract();
    const proposal: CurriculumProposal = result.proposal;

    expect(proposal.modules[0]?.code.value).toBe("Module 1 Maintenance");
    expect(proposal.modules[0]?.plannedHours.value).toBe(100);
    expect(proposal.sequences[0]?.title.value).toBe("Séquence 1 Diagnostic");
    expect(proposal.competencies[0]?.code.value).toBe("C01");
    expect(proposal.modules[0]?.code.references[0]?.documentVersionId).toBe(document.versionId);
    expect(result.issues.some((issue) => issue.code === "unmapped_content")).toBe(true);
  });

  it("applique une correction sans perdre la proposition extraite", async () => {
    const result = await extract();
    const response = await request(app)
      .patch(`/api/curriculum/versions/${result.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "modules[0].title", value: "Maintenance corrigée" });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const after = await request(app)
      .get(`/api/curriculum/versions/${result.versionId}`)
      .set("Cookie", cookie);
    expect(after.status).toBe(200);
    const detail = extractionResponseSchema.parse(after.body);
    expect(detail.proposal.modules[0]?.title.value).toBe("Maintenance corrigée");
    expect(detail.proposal.modules[0]?.code.value).toBe("Module 1 Maintenance");
  });

  it("enregistre la décision documentée sur un signalement", async () => {
    const result = await extract();
    const issue = result.issues.find((item) => item.code === "unmapped_content");
    if (!issue) throw new Error("signalement attendu");
    const response = await request(app)
      .post(`/api/curriculum/issues/${issue.id}/resolve`)
      .set("Cookie", cookie)
      .send({ decision: "Contenu ignoré volontairement, hors programme." });

    expect(response.status).toBe(200);
    const after = await request(app)
      .get(`/api/curriculum/versions/${result.versionId}`)
      .set("Cookie", cookie);
    const detail = extractionResponseSchema.parse(after.body);
    const resolved = detail.issues.find((item) => item.id === issue.id);
    expect(resolved?.resolution?.decision).toBe("Contenu ignoré volontairement, hors programme.");
  });

  it("remplace une source par une nouvelle version sans effacer l'ancienne", async () => {
    const response = await request(app)
      .post(`/api/curriculum/sources/${document.id}/replace`)
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM-v2.pdf", category: "pdm" })
      .send(PDF);

    expect(response.status).toBe(201);
    expect(sourceDocumentSchema.parse(response.body).versionNumber).toBe(2);
    const versions = await db
      .select()
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, document.id));
    expect(versions.map((version) => version.versionNumber)).toEqual([1, 2]);
  });

  it("refuse l'approbation d'une version avec un blocage", async () => {
    const blocked: ParsedDocument = {
      ...parsedDocument,
      elements: [
        {
          kind: "text",
          text: "Module 1 Maintenance",
          location: "page 1",
          heading_path: [],
          table: null,
        },
        {
          kind: "text",
          text: "Durée 100 heures",
          location: "page 1",
          heading_path: [],
          table: null,
        },
      ],
    };
    parser = { parse: async () => blocked };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const result = await extract();
    expect(result.issues.some((issue) => issue.code === "module_hours_mismatch")).toBe(true);

    const response = await request(app)
      .post(`/api/curriculum/versions/${result.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("CONFLICT");
    expect(
      await db.select().from(auditEvents).where(eq(auditEvents.targetId, result.versionId)),
    ).toEqual([]);
  });

  it("approuve une version propre et journalise la décision", async () => {
    const clean: ParsedDocument = {
      ...parsedDocument,
      elements: [
        {
          kind: "text",
          text: "Module 1 Maintenance",
          location: "page 1",
          heading_path: [],
          table: null,
        },
        { kind: "text", text: "Durée 0 heures", location: "page 1", heading_path: [], table: null },
      ],
    };
    parser = { parse: async () => clean };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const result = await extract();
    expect(result.issues).toEqual([]);

    const response = await request(app)
      .post(`/api/curriculum/versions/${result.versionId}/approve`)
      .set("Cookie", cookie)
      .send({ note: "Dossier complet" });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe("approved");
    const audit = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.targetId, result.versionId));
    expect(audit).toHaveLength(1);
  });

  it("échoue proprement quand le moteur est indisponible", async () => {
    parser = failingParser;
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const before = await db.select().from(curriculumVersions);
    const response = await request(app).post(extractUrl(subjectId)).set("Cookie", cookie).send();

    expect(response.status).toBe(502);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(await db.select().from(curriculumVersions)).toHaveLength(before.length);
  });
});
