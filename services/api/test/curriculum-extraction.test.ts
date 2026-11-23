import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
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
  extractionResponseSchema,
  errorEnvelopeSchema,
  sourceDocumentSchema,
} from "@ipa/contracts";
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
        text: "Module 1 Maintenance",
        location: "page 1",
        heading_path: [],
        table: null,
      },
      { kind: "text", text: "Durée 100 heures", location: "page 1", heading_path: [], table: null },
      {
        kind: "text",
        text: "Séquence 1 Diagnostic",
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
});
