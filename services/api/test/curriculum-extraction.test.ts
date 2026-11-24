import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import request from "supertest";
import pino from "pino";
import type {
  CurriculumProposal,
  ExtractionResponse,
  ParsedDocument,
  SourceDocument,
} from "@ipa/contracts";
import {
  curriculumVersionListResponseSchema,
  extractionResponseSchema,
  errorEnvelopeSchema,
  sourceDocumentSchema,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import {
  auditEvents,
  curriculumVersions,
  modules,
  sourceDocumentVersions,
  subjects,
} from "../src/db/schema.js";
import type { SourceParser } from "../src/ports/source-parser.js";
import { createHttpSourceParser } from "../src/services/ai-engine-parser.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const PDF = Buffer.from("%PDF-1.4\n% contenu\n%%EOF\n", "utf8");
const PDF_V2 = Buffer.from("%PDF-1.4\n% deuxième version\n%%EOF\n", "utf8");
const ZIP_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);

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

const emptyDocument: ParsedDocument = { ...parsedDocument, elements: [], warnings: [] };

function onlyPdm(
  elements: ParsedDocument["elements"],
  warnings: ParsedDocument["warnings"] = [],
): SourceParser {
  return {
    parse: async ({ filename }) =>
      filename.startsWith("PDM") ? { ...parsedDocument, elements, warnings } : emptyDocument,
  };
}

const workingParser: SourceParser = onlyPdm(parsedDocument.elements);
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
let currentDocument: SourceDocument;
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
  currentDocument = document;
  for (const category of ["guide_pedagogique", "guide_evaluation"] as const) {
    const other = await request(app)
      .post(sourceUrl(subjectId))
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: `${category}.pdf`, category })
      .send(PDF);
    expect(other.status).toBe(201);
  }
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

    expect(proposal.modules[0]?.moduleNumber?.value).toBe("1");
    expect(proposal.modules[0]?.code.value).toBe("1");
    expect(proposal.modules[0]?.title.value).toBe("Maintenance");
    expect(proposal.modules[0]?.plannedHours?.value).toBe(100);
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
    expect(detail.proposal.modules[0]?.code.value).toBe("1");
    expect(detail.appliedCorrections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fieldPath: "modules[0].title",
          value: "Maintenance corrigée",
        }),
      ]),
    );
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
    expect(after.status, JSON.stringify(after.body)).toBe(200);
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
      .send(PDF_V2);

    expect(response.status).toBe(201);
    currentDocument = sourceDocumentSchema.parse(response.body);
    expect(currentDocument.versionNumber).toBe(2);
    expect(currentDocument.originalFilename).toBe("PDM-v2.pdf");
    expect(currentDocument.sizeBytes).toBe(PDF_V2.length);
    expect(currentDocument.sha256).toBe(createHash("sha256").update(PDF_V2).digest("hex"));
    expect(currentDocument.sha256).not.toBe(document.sha256);
    const versionRows = await db
      .select()
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, document.id));
    expect(versionRows.find((row) => row.versionNumber === 2)?.sha256).toBe(currentDocument.sha256);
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
        {
          kind: "text",
          text: "Séquence 1 Diagnostic (40 h)",
          location: "page 1",
          heading_path: [],
          table: null,
        },
      ],
    };
    parser = onlyPdm(blocked.elements);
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
    const approvalAudit = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.targetId, result.versionId),
          eq(auditEvents.action, "curriculum_approved"),
        ),
      );
    expect(approvalAudit).toEqual([]);
    const rejected = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.targetId, result.versionId),
          eq(auditEvents.action, "curriculum_approval_rejected"),
        ),
      );
    expect(rejected).toHaveLength(1);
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
    parser = onlyPdm(clean.elements);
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
      .where(
        and(
          eq(auditEvents.targetId, result.versionId),
          eq(auditEvents.action, "curriculum_approved"),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it("bloque l'approbation d'une page scannée avec sa référence exacte", async () => {
    parser = onlyPdm(parsedDocument.elements, [
      {
        code: "empty_or_scanned_page",
        severity: "blocking",
        message: "Page scannée",
        location: "page 3",
      },
    ]);
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const result = await extract();
    const scanned = result.issues.find((issue) => issue.code === "empty_or_scanned_page");
    if (!scanned) throw new Error("page scannée attendue");
    expect(scanned.severity).toBe("blocking");
    expect(scanned.fieldPath).toBe(`${currentDocument.originalFilename}:page 3`);
    expect(scanned.references[0]?.location).toBe("page 3");
    expect(scanned.references[0]?.documentVersionId).toBe(currentDocument.versionId);

    const approval = await request(app)
      .post(`/api/curriculum/versions/${result.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(approval.status).toBe(409);
  });

  it("échoue proprement quand le moteur est indisponible", async () => {
    parser = failingParser;
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const before = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.subjectId, subjectId));
    const response = await request(app).post(extractUrl(subjectId)).set("Cookie", cookie).send();

    expect(response.status).toBe(502);
    expect(response.body.error.code).toBe("INTERNAL_ERROR");
    expect(
      await db.select().from(curriculumVersions).where(eq(curriculumVersions.subjectId, subjectId)),
    ).toHaveLength(before.length);
  });

  it("rejette un PDF au-delà de la limite de pages configurée", async () => {
    parser = { parse: async () => ({ ...parsedDocument, page_count: 3 }) };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const response = await request(app).post(extractUrl(subjectId)).set("Cookie", cookie).send();

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("PAGE_COUNT_EXCEEDED");
  });

  it("accepte un PDF exactement à la limite de pages et laisse DOCX/XLSX non affectés", async () => {
    const seenMaxPages: Array<number | undefined> = [];
    parser = {
      parse: async ({ filename, maxPages }) => {
        seenMaxPages.push(maxPages);
        if (filename.endsWith(".docx")) {
          return {
            kind: "docx",
            parser_version: "1.0.0",
            page_count: 0,
            warnings: [],
            elements: [],
          };
        }
        if (filename.endsWith(".xlsx")) {
          return {
            kind: "xlsx",
            parser_version: "1.0.0",
            page_count: 0,
            warnings: [],
            elements: [],
          };
        }
        const result = await onlyPdm(parsedDocument.elements).parse({ filename, bytes: PDF });
        return { ...result, page_count: 2 };
      },
    };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const response = await request(app).post(extractUrl(subjectId)).set("Cookie", cookie).send();

    expect(response.status).toBe(201);
    expect(seenMaxPages.every((value) => value === apiEnv.MAX_PAGES)).toBe(true);

    const mixedInserted = await db
      .insert(subjects)
      .values({
        code: `DOCX-XLSX-${randomUUID().slice(0, 6).toUpperCase()}`,
        name: "Matière DOCX/XLSX",
        targetAudience: "Apprenants",
        plannedHours: 100,
        createdBy: (
          await db
            .select({ createdBy: subjects.createdBy })
            .from(subjects)
            .where(eq(subjects.id, subjectId))
        )[0]!.createdBy,
      })
      .returning({ id: subjects.id });
    const mixedSubjectId = mixedInserted[0]!.id;
    const docxUpload = await request(app)
      .post(sourceUrl(mixedSubjectId))
      .set("Cookie", cookie)
      .set(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      )
      .query({ filename: "Guide.docx", category: "guide_pedagogique" })
      .send(ZIP_BYTES);
    expect(docxUpload.status).toBe(201);
    const xlsxUpload = await request(app)
      .post(sourceUrl(mixedSubjectId))
      .set("Cookie", cookie)
      .set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .query({ filename: "Eval.xlsx", category: "guide_evaluation" })
      .send(ZIP_BYTES);
    expect(xlsxUpload.status).toBe(201);

    const mixedExtract = await request(app)
      .post(extractUrl(mixedSubjectId))
      .set("Cookie", cookie)
      .send();
    expect(mixedExtract.status).toBe(201);
  });

  it("met à jour les métadonnées lors du remplacement et refuse un changement de catégorie", async () => {
    const owner = (
      await db
        .select({ createdBy: subjects.createdBy })
        .from(subjects)
        .where(eq(subjects.id, subjectId))
    )[0]!.createdBy;
    const inserted = await db
      .insert(subjects)
      .values({
        code: `REPLACE-${randomUUID().slice(0, 6).toUpperCase()}`,
        name: "Matière Remplacement",
        targetAudience: "Apprenants",
        plannedHours: 100,
        createdBy: owner,
      })
      .returning({ id: subjects.id });
    const localSubjectId = inserted[0]!.id;
    const upload = await request(app)
      .post(sourceUrl(localSubjectId))
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "Guide.pdf", category: "guide_pedagogique" })
      .send(PDF);
    expect(upload.status).toBe(201);
    const uploaded = sourceDocumentSchema.parse(upload.body);

    const badCategory = await request(app)
      .post(`/api/curriculum/sources/${uploaded.id}/replace`)
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(PDF_V2);
    expect(badCategory.status).toBe(400);
    expect(badCategory.body.error.code).toBe("VALIDATION_FAILED");

    const replacedDocx = await request(app)
      .post(`/api/curriculum/sources/${uploaded.id}/replace`)
      .set("Cookie", cookie)
      .set(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      )
      .query({ filename: "Guide-v2.docx", category: "guide_pedagogique" })
      .send(ZIP_BYTES);
    expect(replacedDocx.status).toBe(201);
    const updated = sourceDocumentSchema.parse(replacedDocx.body);
    expect(updated.originalFilename).toBe("Guide-v2.docx");
    expect(updated.mimeType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(updated.sizeBytes).toBe(ZIP_BYTES.length);
  });

  it("retourne tous les blocages lors d'un refus d'approbation 409", async () => {
    parser = onlyPdm([
      {
        kind: "text",
        text: "Durée totale : 150 heures",
        location: "page 1",
        heading_path: [],
        table: null,
      },
      {
        kind: "text",
        text: "Module 1 Maintenance",
        location: "page 1",
        heading_path: [],
        table: null,
      },
      { kind: "text", text: "Durée 100 heures", location: "page 1", heading_path: [], table: null },
      {
        kind: "text",
        text: "Séquence 1 Diagnostic (40 h)",
        location: "page 1",
        heading_path: [],
        table: null,
      },
    ]);
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const result = await extract();
    const response = await request(app)
      .post(`/api/curriculum/versions/${result.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(response.status).toBe(409);
    expect(response.body.error.details.length).toBeGreaterThanOrEqual(2);
  });

  it("empêche un formateur d'accéder aux ressources d'une autre matière sur tous les endpoints", async () => {
    parser = workingParser;
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const suffix = randomUUID().slice(0, 8);
    const other = await createTestUser(db, {
      name: "Autre Formateur",
      username: `autre-formateur-${suffix}`,
      password: "password-autre-formateur-api",
      role: "formateur",
    });
    const inserted = await db
      .insert(subjects)
      .values({
        code: `OTHER-API-${suffix.toUpperCase()}`,
        name: "Autre matière",
        targetAudience: "Apprenants",
        plannedHours: 100,
        createdBy: other.sub,
      })
      .returning({ id: subjects.id });
    const otherSubject = inserted[0];
    if (!otherSubject) throw new Error("fixture: matière manquante");
    const otherCookie = await login(app, other.username, "password-autre-formateur-api");
    const upload = await request(app)
      .post(sourceUrl(otherSubject.id))
      .set("Cookie", otherCookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(PDF);
    expect(upload.status).toBe(201);
    const otherDocument = sourceDocumentSchema.parse(upload.body);
    const extracted = await request(app)
      .post(extractUrl(otherSubject.id))
      .set("Cookie", otherCookie)
      .send();
    expect(extracted.status).toBe(201);
    const detail = extractionResponseSchema.parse(extracted.body);
    const issue = detail.issues[0];
    if (!issue) throw new Error("signalement attendu");

    const targetIds = [otherSubject.id, otherDocument.id, detail.versionId, issue.id];
    const auditBefore = await db
      .select()
      .from(auditEvents)
      .where(inArray(auditEvents.targetId, targetIds));
    const deniedListSources = await request(app)
      .get(sourceUrl(otherSubject.id))
      .set("Cookie", cookie);
    const deniedListVersions = await request(app)
      .get(`/api/curriculum/subjects/${otherSubject.id}/versions`)
      .set("Cookie", cookie);
    const deniedMissingVersions = await request(app)
      .get(`/api/curriculum/subjects/${randomUUID()}/versions`)
      .set("Cookie", cookie);
    const deniedUpload = await request(app)
      .post(sourceUrl(otherSubject.id))
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(Buffer.alloc(2048, 65)); // also tests 403 runs before 413 payload check
    const deniedExtract = await request(app)
      .post(extractUrl(otherSubject.id))
      .set("Cookie", cookie)
      .send();
    const deniedRead = await request(app)
      .get(`/api/curriculum/versions/${detail.versionId}`)
      .set("Cookie", cookie);
    const deniedMissingRead = await request(app)
      .get(`/api/curriculum/versions/${randomUUID()}`)
      .set("Cookie", cookie);
    const deniedCorrect = await request(app)
      .patch(`/api/curriculum/versions/${detail.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "modules[0].title", value: "Piraté" });
    const deniedResolve = await request(app)
      .post(`/api/curriculum/issues/${issue.id}/resolve`)
      .set("Cookie", cookie)
      .send({ decision: "Accès interdit" });
    const deniedApprove = await request(app)
      .post(`/api/curriculum/versions/${detail.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    const deniedReplace = await request(app)
      .post(`/api/curriculum/sources/${otherDocument.id}/replace`)
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(PDF);

    for (const denied of [
      deniedListSources,
      deniedListVersions,
      deniedMissingVersions,
      deniedUpload,
      deniedExtract,
      deniedRead,
      deniedMissingRead,
      deniedCorrect,
      deniedResolve,
      deniedApprove,
      deniedReplace,
    ]) {
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
    }

    const stripId = (body: unknown) => {
      const parsed = errorEnvelopeSchema.parse(body).error;
      return { code: parsed.code, message: parsed.message, details: parsed.details };
    };
    expect(stripId(deniedRead.body)).toEqual(stripId(deniedMissingRead.body));

    expect(
      await db.select().from(auditEvents).where(inArray(auditEvents.targetId, targetIds)),
    ).toHaveLength(auditBefore.length);
    const versions = await db
      .select()
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, otherDocument.id));
    expect(versions).toHaveLength(1);

    const allowed = await request(app)
      .get(`/api/curriculum/versions/${detail.versionId}`)
      .set("Cookie", otherCookie);
    expect(allowed.status).toBe(200);
  });

  it("extrait approvedTotalsHours avec provenance, bloque un écart des modules et avertit si différent de subjects.planned_hours", async () => {
    parser = onlyPdm([
      {
        kind: "text",
        text: "Durée totale : 100 heures",
        location: "page 1",
        heading_path: [],
        table: null,
      },
      {
        kind: "text",
        text: "Module 1 Maintenance",
        location: "page 2",
        heading_path: [],
        table: null,
      },
      { kind: "text", text: "Durée 80 heures", location: "page 2", heading_path: [], table: null },
    ]);
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const result = await extract();

    expect(result.proposal.approvedTotalsHours).toEqual({
      value: 100,
      references: [
        {
          documentId: currentDocument.id,
          documentVersionId: currentDocument.versionId,
          location: "page 1",
        },
      ],
    });
    expect(result.issues.some((issue) => issue.code === "total_hours_mismatch")).toBe(true);
    expect(
      result.issues.some(
        (issue) => issue.code === "subject_hours_discrepancy" && issue.severity === "warning",
      ),
    ).toBe(true);

    const blockedApproval = await request(app)
      .post(`/api/curriculum/versions/${result.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(blockedApproval.status).toBe(409);

    const fixModule = await request(app)
      .patch(`/api/curriculum/versions/${result.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "modules[0].plannedHours", value: 100 });
    expect(fixModule.status).toBe(200);
    const fixedBody = extractionResponseSchema.parse(fixModule.body);
    expect(fixedBody.issues.some((issue) => issue.code === "total_hours_mismatch")).toBe(false);
    expect(
      fixedBody.issues.some(
        (issue) => issue.code === "subject_hours_discrepancy" && issue.severity === "warning",
      ),
    ).toBe(true);

    // Sans total officiel extrait, subjects.planned_hours (300) n'est jamais copié ni bloquant.
    parser = onlyPdm([
      {
        kind: "text",
        text: "Module 1 Maintenance",
        location: "page 1",
        heading_path: [],
        table: null,
      },
      { kind: "text", text: "Durée 0 heures", location: "page 1", heading_path: [], table: null },
    ]);
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const noTotalResult = await extract();
    expect(noTotalResult.proposal.approvedTotalsHours).toBeUndefined();
    expect(
      noTotalResult.issues.some(
        (issue) =>
          issue.code === "total_hours_mismatch" || issue.code === "subject_hours_discrepancy",
      ),
    ).toBe(false);

    const approved = await request(app)
      .post(`/api/curriculum/versions/${noTotalResult.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("approved");
  });

  it("liste les versions avec ordre déterministe, métadonnées cohérentes et sans fuite interne", async () => {
    const suffix = randomUUID().slice(0, 8);
    const createdSubject = await db
      .insert(subjects)
      .values({
        code: `VERS-${suffix.toUpperCase()}`,
        name: "Historique versions",
        targetAudience: "Apprenants",
        plannedHours: 100,
        createdBy: (
          await db
            .select({ createdBy: subjects.createdBy })
            .from(subjects)
            .where(eq(subjects.id, subjectId))
        )[0]!.createdBy,
      })
      .returning({ id: subjects.id });
    const isoSubjectId = createdSubject[0]!.id;

    parser = onlyPdm([
      {
        kind: "text",
        text: "Module 1 Maintenance",
        location: "page 1",
        heading_path: [],
        table: null,
      },
      { kind: "text", text: "Durée 0 heures", location: "page 1", heading_path: [], table: null },
    ]);
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);

    // Historique vide avant toute extraction.
    const emptyRes = await request(app)
      .get(`/api/curriculum/subjects/${isoSubjectId}/versions`)
      .set("Cookie", cookie);
    expect(emptyRes.status).toBe(200);
    expect(curriculumVersionListResponseSchema.parse(emptyRes.body)).toEqual({ versions: [] });

    // Téléversement des 3 catégories officielles.
    const uploadedDocs: SourceDocument[] = [];
    for (const category of ["pdm", "guide_pedagogique", "guide_evaluation"] as const) {
      const filename = category === "pdm" ? "PDM.pdf" : `${category}.pdf`;
      const up = await request(app)
        .post(sourceUrl(isoSubjectId))
        .set("Cookie", cookie)
        .set("Content-Type", "application/pdf")
        .query({ filename, category })
        .send(PDF);
      expect(up.status).toBe(201);
      uploadedDocs.push(sourceDocumentSchema.parse(up.body));
    }

    // Extraction v1 -> métadonnées draft, non obsolète.
    const extractV1 = await request(app)
      .post(extractUrl(isoSubjectId))
      .set("Cookie", cookie)
      .send();
    expect(extractV1.status).toBe(201);
    const v1Body = extractionResponseSchema.parse(extractV1.body);
    expect(v1Body.version).toEqual({
      versionNumber: 1,
      status: "draft",
      staleRevision: false,
      approvedBy: null,
      approvedAt: null,
    });
    expect(Object.keys(extractV1.body.version)).toEqual([
      "versionNumber",
      "status",
      "staleRevision",
      "approvedBy",
      "approvedAt",
    ]);

    // GET et PATCH renvoient exactement les mêmes métadonnées sans exposer de champs internes.
    const getV1 = await request(app)
      .get(`/api/curriculum/versions/${v1Body.versionId}`)
      .set("Cookie", cookie);
    expect(getV1.status).toBe(200);
    expect(extractionResponseSchema.parse(getV1.body).version).toEqual(v1Body.version);
    expect(Object.keys(getV1.body)).not.toContain("revisionId");

    const patchV1 = await request(app)
      .patch(`/api/curriculum/versions/${v1Body.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "modules[0].title", value: "Module 1 Revu" });
    expect(patchV1.status).toBe(200);
    expect(extractionResponseSchema.parse(patchV1.body).version).toEqual(v1Body.version);

    // Remplacement de source -> v1 immédiatement marquée staleRevision: true dans GET versions & version detail.
    const replaceRes = await request(app)
      .post(`/api/curriculum/sources/${uploadedDocs[0]!.id}/replace`)
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM-v2.pdf", category: "pdm" })
      .send(PDF_V2);
    expect(replaceRes.status).toBe(201);

    const staleDetail = await request(app)
      .get(`/api/curriculum/versions/${v1Body.versionId}`)
      .set("Cookie", cookie);
    expect(staleDetail.status).toBe(200);
    expect(extractionResponseSchema.parse(staleDetail.body).version?.staleRevision).toBe(true);

    // v2 extraite puis approuvée ; v1 marquée superseded pour vérifier l'ordre et tous les statuts.
    const extractV2 = await request(app)
      .post(extractUrl(isoSubjectId))
      .set("Cookie", cookie)
      .send();
    expect(extractV2.status).toBe(201);
    const v2Body = extractionResponseSchema.parse(extractV2.body);
    expect(v2Body.version?.versionNumber).toBe(2);

    const approveV2 = await request(app)
      .post(`/api/curriculum/versions/${v2Body.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(approveV2.status).toBe(200);

    await db
      .update(curriculumVersions)
      .set({ status: "superseded" })
      .where(eq(curriculumVersions.id, v1Body.versionId));

    const extractV3 = await request(app)
      .post(extractUrl(isoSubjectId))
      .set("Cookie", cookie)
      .send();
    expect(extractV3.status).toBe(201);
    const v3Body = extractionResponseSchema.parse(extractV3.body);

    const listRes = await request(app)
      .get(`/api/curriculum/subjects/${isoSubjectId}/versions`)
      .set("Cookie", cookie);
    expect(listRes.status).toBe(200);
    const listed = curriculumVersionListResponseSchema.parse(listRes.body);
    expect(listed.versions.map((v) => [v.versionNumber, v.status, v.staleRevision])).toEqual([
      [3, "draft", false],
      [2, "approved", false],
      [1, "superseded", true],
    ]);
    expect(listed.versions[1]?.approvedBy).toBeTruthy();
    expect(listed.versions[1]?.approvedAt).toBeTruthy();
    expect(listed.versions[0]?.approvedBy).toBeNull();
    expect(listed.versions[0]?.approvedAt).toBeNull();

    // Aucun champ interne (revisionId, validatedRevisionId, sourceSetHash, proposalJson) exposé.
    for (const rawItem of listRes.body.versions as Record<string, unknown>[]) {
      expect(Object.keys(rawItem).sort()).toEqual([
        "approvedAt",
        "approvedBy",
        "id",
        "staleRevision",
        "status",
        "subjectId",
        "versionNumber",
      ]);
    }
    expect(v3Body.version?.versionNumber).toBe(3);
  });

  it("journalise la panne réelle du moteur une seule fois sans fuite vers la réponse frontend", async () => {
    const server = http.createServer((_req, res) => res.end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );

    const logChunks: string[] = [];
    const logStream = new Writable({
      write(chunk, _encoding, callback) {
        logChunks.push(chunk.toString("utf8"));
        callback();
      },
    });
    const observedApp = createApp({
      env: { ...apiEnv, MAX_UPLOAD_BYTES: 1024, STORAGE_ROOT: storageRoot },
      db,
      logger: pino({ level: "info" }, logStream),
      parser: createHttpSourceParser(`http://127.0.0.1:${port}`, 2000),
    });

    const localCookie = await login(observedApp, formateurUsername, formateurPassword);
    const response = await request(observedApp)
      .post(extractUrl(subjectId))
      .set("Cookie", localCookie)
      .send();

    expect(response.status).toBe(502);
    expect(response.body).toEqual({
      error: {
        code: "INTERNAL_ERROR",
        message: "Le moteur d'extraction est indisponible.",
        request_id: expect.any(String),
        details: [],
      },
    });
    const publicJson = JSON.stringify(response.body);
    expect(publicJson).not.toContain("ECONNREFUSED");
    expect(publicJson).not.toContain("connection_error");
    expect(publicJson).not.toContain(String(port));

    const records = logChunks
      .join("")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const errorLogs = records.filter(
      (entry) => entry.level === 50 && entry.request_id === response.body.error.request_id,
    );
    expect(errorLogs).toHaveLength(1);
    expect(errorLogs[0]?.parserErrorCategory).toBe("connection_error");
    expect(errorLogs[0]?.filename).toBeTruthy();
    expect(errorLogs[0]?.documentId).toBeTruthy();
    expect(JSON.stringify(errorLogs[0])).toContain("ECONNREFUSED");
    expect(JSON.stringify(errorLogs[0])).not.toContain("%PDF-1.4");
  });

  it("réconcilie 3 sources officielles (PE, GP, GE), persiste module_number/planned_hours NULL sur conflit et résout un Cas E sans altérer la source", async () => {
    parser = {
      parse: async ({ filename }) => {
        if (filename.startsWith("PDM")) {
          return {
            kind: "pdf",
            parser_version: "1.0.0",
            page_count: 2,
            warnings: [],
            elements: [
              {
                kind: "text",
                text: "DEUXIÈME PARTIE : OBJECTIFS ET STANDARDS\nMODULE N°01 : ANALYSER LA FONCTION DE TRAVAIL\nDurée : 30 h",
                location: "page 11",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N°15 : UTILISER DES OUTILS\nDurée : 75 h",
                location: "page 31",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N° : ??? : Maintenance imprimantes\nDurée : 20 h",
                location: "page 32",
                heading_path: [],
                table: null,
              },
            ],
          };
        }
        if (filename.includes("pedagogique")) {
          return {
            kind: "pdf",
            parser_version: "1.0.0",
            page_count: 2,
            warnings: [],
            elements: [
              {
                kind: "text",
                text: "MODULE N°01\nTITRE :\nMétier et formation\nDurée : 30 heures\nCOMPÉTENCE :\nAnalyser la fonction de travail",
                location: "page 18",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N° :15\nTITRE :\nMini projet\nDurée : 75 heures\nCOMPÉTENCE :\nUtiliser des outils",
                location: "page 105",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "Module N° 15 Code : EL-02-2001\nTitre : Mini projet. Durée : 90 heures\nEnoncé de compétence : Utiliser des outils",
                location: "page 108",
                heading_path: [],
                table: null,
              },
            ],
          };
        }
        return {
          kind: "pdf",
          parser_version: "1.0.0",
          page_count: 2,
          warnings: [],
          elements: [
            {
              kind: "text",
              text: "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nModule N° 01 : Métier et formation. Durée de l’évaluation : 2 h\nÉnoncée de la compétence : Analyser la fonction de travail",
              location: "page 13",
              heading_path: [],
              table: null,
            },
            {
              kind: "text",
              text: "ANALYSE DU PROGRAMME (OBJECTIF DECOMPORTEMENT)\nCompétence N° 15 : Mini projet. Durée de l’évaluation : 4.5 h\nÉnoncée de la compétence : Utiliser des outils",
              location: "page 124",
              heading_path: [],
              table: null,
            },
          ],
        };
      },
    };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);
    const extracted = await extract();

    expect(extracted.proposal.modules).toHaveLength(2);
    expect(extracted.proposal.modules[0]?.reconciliationStatus).toBe("confirmed");
    expect(extracted.proposal.modules[0]?.plannedHours?.value).toBe(30);
    expect(extracted.proposal.modules[1]?.reconciliationStatus).toBe("conflict");
    expect(extracted.proposal.modules[1]?.plannedHours).toBeUndefined();
    expect(extracted.proposal.modules[1]?.evaluationDurationHours?.value).toBe(4.5);
    expect(extracted.proposal.unassignedOccurrences).toHaveLength(1);

    // Vérification directe en base : module_number, normalized_module_number et planned_hours NULL (jamais 0).
    const dbModules = await db
      .select()
      .from(modules)
      .where(eq(modules.curriculumVersionId, extracted.versionId));
    const dbMod1 = dbModules.find((row) => row.normalizedModuleNumber === "1");
    const dbMod15 = dbModules.find((row) => row.normalizedModuleNumber === "15");
    expect(dbMod1?.moduleNumber).toBe("01");
    expect(dbMod1?.plannedHours).toBe(30);
    expect(dbMod15?.moduleNumber).toBe("15");
    expect(dbMod15?.plannedHours).toBeNull();

    // L'approbation est bloquée tant que le conflit M15 et le Cas E ne sont pas réglés.
    const blockedApprove = await request(app)
      .post(`/api/curriculum/versions/${extracted.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(blockedApprove.status).toBe(409);

    // Impossible d'inventer une durée non candidate (ex. 82 h) sur modules[1].plannedHours en conflit.
    const inventedHours = await request(app)
      .patch(`/api/curriculum/versions/${extracted.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "modules[1].plannedHours", value: 82 });
    expect(inventedHours.status).toBe(400);

    // Adopter une valeur officielle candidate (75 h) conserve la provenance officielle.
    const adoptCandidate = await request(app)
      .patch(`/api/curriculum/versions/${extracted.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "modules[1].plannedHours", value: 75 });
    expect(adoptCandidate.status).toBe(200);
    const adopted = extractionResponseSchema.parse(adoptCandidate.body);
    expect(adopted.proposal.modules[1]?.plannedHours?.value).toBe(75);
    expect(adopted.proposal.modules[1]?.plannedHours?.references[0]?.location).toBe("page 31");

    // Résoudre le conflit de durée avec décision documentée.
    const conflictIssue = adopted.issues.find(
      (i) => i.code === "unresolved_conflict" && i.fieldPath === "modules[1].plannedHours",
    );
    expect(conflictIssue?.id).toBeTruthy();
    const resolveConflict = await request(app)
      .post(`/api/curriculum/issues/${conflictIssue!.id}/resolve`)
      .set("Cookie", cookie)
      .send({ decision: "Le PDM page 31 et la fiche GP page 105 (75 h) font foi." });
    expect(resolveConflict.status).toBe(200);

    // Attribution documentée du Cas E sans modifier la preuve source (rawModuleNumber reste undefined).
    const assignCaseE = await request(app)
      .patch(`/api/curriculum/versions/${extracted.versionId}/corrections`)
      .set("Cookie", cookie)
      .send({ fieldPath: "unassignedOccurrences[0].assignedModuleNumber", value: "22" });
    expect(assignCaseE.status).toBe(200);
    const assigned = extractionResponseSchema.parse(assignCaseE.body);
    expect(assigned.proposal.unassignedOccurrences[0]?.rawModuleNumber).toBeUndefined();
    expect(assigned.proposal.unassignedOccurrences[0]?.assignedModuleNumber).toBe("22");
    expect(assigned.issues.some((i) => i.code === "unidentified_module_number")).toBe(false);
    expect(assigned.appliedCorrections?.map((c) => c.fieldPath)).toEqual([
      "modules[1].plannedHours",
      "unassignedOccurrences[0].assignedModuleNumber",
    ]);

    // Approbation désormais autorisée une fois tous les blocages résolus/corrigés.
    const approved = await request(app)
      .post(`/api/curriculum/versions/${extracted.versionId}/approve`)
      .set("Cookie", cookie)
      .send({ note: "Conflit M15 arbitré et Cas E attribué." });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe("approved");
  });

  it("cible uniquement le module configuré sur la matière (moduleNumber='17') et approuve sans subir les blocages d'autres modules", async () => {
    const suffix = randomUUID().slice(0, 6).toUpperCase();
    const createdRes = await request(app)
      .post("/api/subjects")
      .set("Cookie", cookie)
      .send({
        code: `HARD-${suffix}`,
        name: "Maintenance Hard des PC",
        moduleNumber: "17",
        targetAudience: "Apprenants BTP",
        plannedHours: 150,
      });
    expect(createdRes.status).toBe(201);
    expect(createdRes.body.moduleNumber).toBe("17");
    const targetedSubjectId = createdRes.body.id as string;

    for (const category of ["pdm", "guide_pedagogique", "guide_evaluation"] as const) {
      const up = await request(app)
        .post(sourceUrl(targetedSubjectId))
        .set("Cookie", cookie)
        .set("Content-Type", "application/pdf")
        .query({ filename: `${category}.pdf`, category })
        .send(PDF);
      expect(up.status).toBe(201);
    }

    parser = {
      parse: async ({ filename }) => {
        if (filename.startsWith("pdm")) {
          return {
            kind: "pdf",
            parser_version: "1.0.0",
            page_count: 2,
            warnings: [],
            elements: [
              {
                kind: "text",
                text: "MODULE N°15 : UTILISER DES OUTILS\nDurée : 75 h",
                location: "page 1",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N°17 : RÉALISER DES ACTIVITÉS DE DÉPANNAGE DES SYSTÈMES INFORMATIQUES\nDurée : 150 h",
                location: "page 2",
                heading_path: [],
                table: null,
              },
            ],
          };
        }
        if (filename.includes("pedagogique")) {
          return {
            kind: "pdf",
            parser_version: "1.0.0",
            page_count: 2,
            warnings: [],
            elements: [
              // Conflit 90h sur Module 15 (hors cible)
              {
                kind: "text",
                text: "Module N° 15 Code : EL-02-2001\nTitre : Mini projet. Durée : 90 heures",
                location: "page 1",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N° :17\nTITRE :\nMaintenance Hard des PC\nDurée : 150 heures\nCOMPÉTENCE :\nRéaliser des activités de dépannage des systèmes informatiques",
                location: "page 2",
                heading_path: [],
                table: null,
              },
            ],
          };
        }
        return {
          kind: "pdf",
          parser_version: "1.0.0",
          page_count: 2,
          warnings: [
            // Page vide dans Module 15 (page 1), hors Module 17 (page 2)
            { code: "empty_page", severity: "blocking", message: "Page vide", location: "page 1" },
          ],
          elements: [
            {
              kind: "text",
              text: "ANALYSE DU PROGRAMME\nCompétence N° 15 : Mini projet. Durée de l’évaluation : 4.5 h",
              location: "page 1",
              heading_path: [],
              table: null,
            },
            {
              kind: "text",
              text: "ANALYSE DU PROGRAMME\nCompétence N° 17 Durée de l’évaluation : 6 h\nÉnoncée de la compétence : Réaliser des activités de dépannage des systèmes informatiques",
              location: "page 2",
              heading_path: [],
              table: null,
            },
          ],
        };
      },
    };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);

    const extRes = await request(app)
      .post(extractUrl(targetedSubjectId))
      .set("Cookie", cookie)
      .send();
    expect(extRes.status).toBe(201);
    const extracted = extractionResponseSchema.parse(extRes.body);
    expect(extracted.proposal.targetModuleNumber).toBe("17");
    expect(extracted.proposal.modules).toHaveLength(1);
    expect(extracted.proposal.modules[0]?.moduleNumber?.value).toBe("17");
    expect(extracted.proposal.modules[0]?.plannedHours?.value).toBe(150);
    expect(extracted.issues).toEqual([]);

    const approveRes = await request(app)
      .post(`/api/curriculum/versions/${extracted.versionId}/approve`)
      .set("Cookie", cookie)
      .send({ note: "Module 17 validé" });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.status).toBe("approved");
  });

  it("invalide les brouillons lors d'un changement de moduleNumber, bloque l'approbation obsolète et garde les versions approuvées immuables", async () => {
    const suffix = randomUUID().slice(0, 6).toUpperCase();
    const createdRes = await request(app)
      .post("/api/subjects")
      .set("Cookie", cookie)
      .send({
        code: `SCOPE-${suffix}`,
        name: "Matière multi-module",
        moduleNumber: "17",
        targetAudience: "Apprenants BTP",
        plannedHours: 150,
      });
    expect(createdRes.status).toBe(201);
    const scopedSubjectId = createdRes.body.id as string;

    for (const category of ["pdm", "guide_pedagogique", "guide_evaluation"] as const) {
      const up = await request(app)
        .post(sourceUrl(scopedSubjectId))
        .set("Cookie", cookie)
        .set("Content-Type", "application/pdf")
        .query({ filename: `${category}.pdf`, category })
        .send(PDF);
      expect(up.status).toBe(201);
    }

    parser = {
      parse: async ({ filename }) => {
        if (filename.startsWith("pdm")) {
          return {
            kind: "pdf",
            parser_version: "1.0.0",
            page_count: 2,
            warnings: [],
            elements: [
              {
                kind: "text",
                text: "MODULE N°17 : Maintenance PC\nDurée : 150 h",
                location: "page 1",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N°18 : Dépannage bureautique\nDurée : 120 h",
                location: "page 2",
                heading_path: [],
                table: null,
              },
            ],
          };
        }
        if (filename.includes("pedagogique")) {
          return {
            kind: "pdf",
            parser_version: "1.0.0",
            page_count: 2,
            warnings: [],
            elements: [
              {
                kind: "text",
                text: "MODULE N° :17\nTITRE :\nMaintenance PC\nDurée : 150 heures",
                location: "page 1",
                heading_path: [],
                table: null,
              },
              {
                kind: "text",
                text: "MODULE N° :18\nTITRE :\nDépannage bureautique\nDurée : 120 heures",
                location: "page 2",
                heading_path: [],
                table: null,
              },
            ],
          };
        }
        return {
          kind: "pdf",
          parser_version: "1.0.0",
          page_count: 2,
          warnings: [],
          elements: [
            {
              kind: "text",
              text: "ANALYSE DU PROGRAMME\nCompétence N° 17 Durée de l’évaluation : 6 h",
              location: "page 1",
              heading_path: [],
              table: null,
            },
            {
              kind: "text",
              text: "ANALYSE DU PROGRAMME\nCompétence N° 18 Durée de l’évaluation : 6 h",
              location: "page 2",
              heading_path: [],
              table: null,
            },
          ],
        };
      },
    };
    app = buildApp();
    cookie = await login(app, formateurUsername, formateurPassword);

    // 1. Extraire v1 (Module 17) et l'approuver
    const v1Res = await request(app).post(extractUrl(scopedSubjectId)).set("Cookie", cookie).send();
    expect(v1Res.status).toBe(201);
    const v1 = extractionResponseSchema.parse(v1Res.body);
    expect(v1.proposal.targetModuleNumber).toBe("17");
    expect(v1.proposal.modules[0]?.moduleNumber?.value).toBe("17");

    const v1Approve = await request(app)
      .post(`/api/curriculum/versions/${v1.versionId}/approve`)
      .set("Cookie", cookie)
      .send({ note: "v1 M17 approuvée" });
    expect(v1Approve.status).toBe(200);

    // 2. Extraire un brouillon v2 (Module 17)
    const v2Res = await request(app).post(extractUrl(scopedSubjectId)).set("Cookie", cookie).send();
    expect(v2Res.status).toBe(201);
    const v2 = extractionResponseSchema.parse(v2Res.body);

    // 3. Changer subjects.module_number de "17" à "18"
    const patchRes = await request(app)
      .patch(`/api/subjects/${scopedSubjectId}`)
      .set("Cookie", cookie)
      .send({ moduleNumber: "18" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.moduleNumber).toBe("18");

    // 4. L'ancien brouillon v2 est obsolète et NE PEUT PLUS être approuvé (409)
    const v2Detail = await request(app)
      .get(`/api/curriculum/versions/${v2.versionId}`)
      .set("Cookie", cookie);
    expect(v2Detail.status).toBe(200);
    expect(v2Detail.body.version.staleRevision).toBe(true);

    const v2Approve = await request(app)
      .post(`/api/curriculum/versions/${v2.versionId}/approve`)
      .set("Cookie", cookie)
      .send({});
    expect(v2Approve.status).toBe(409);

    // 5. La nouvelle extraction v3 utilise le nouveau numéro de module ("18")
    const v3Res = await request(app).post(extractUrl(scopedSubjectId)).set("Cookie", cookie).send();
    expect(v3Res.status).toBe(201);
    const v3 = extractionResponseSchema.parse(v3Res.body);
    expect(v3.proposal.targetModuleNumber).toBe("18");
    expect(v3.proposal.modules).toHaveLength(1);
    expect(v3.proposal.modules[0]?.moduleNumber?.value).toBe("18");
    expect(v3.proposal.modules[0]?.plannedHours?.value).toBe(120);

    // 6. La version v1 approuvée d'origine reste strictement immuable (status=approved, M17, staleRevision=false)
    const v1After = await request(app)
      .get(`/api/curriculum/versions/${v1.versionId}`)
      .set("Cookie", cookie);
    expect(v1After.status).toBe(200);
    const v1AfterParsed = extractionResponseSchema.parse(v1After.body);
    expect(v1AfterParsed.version?.status).toBe("approved");
    expect(v1AfterParsed.version?.staleRevision).toBe(false);
    expect(v1AfterParsed.proposal.targetModuleNumber).toBe("17");
    expect(v1AfterParsed.proposal.modules[0]?.moduleNumber?.value).toBe("17");

    // 7. Impossible d'enregistrer un code programme ("EL-02-2001") comme moduleNumber
    const badModNum = await request(app)
      .patch(`/api/subjects/${scopedSubjectId}`)
      .set("Cookie", cookie)
      .send({ moduleNumber: "EL-02-2001" });
    expect(badModNum.status).toBe(400);
  });
});
