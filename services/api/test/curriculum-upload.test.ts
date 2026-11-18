import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import request from "supertest";
import pino from "pino";
import { createHash } from "node:crypto";
import { sourceDocumentSchema } from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { auditEvents, sourceDocuments, subjects } from "../src/db/schema.js";
import type { SessionClaims } from "../src/http/session.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const PDF = Buffer.from("%PDF-1.4\n% contenu de test\n%%EOF\n", "utf8");

let db: Db;
let closeDb: () => Promise<void>;
let formateur: SessionClaims;
let apprenant: SessionClaims;
let subjectId: string;
let cookie: string;
let learnerCookie: string;
let storageRoot: string;
let testApp: ReturnType<typeof createApp>;

const url = (id: string) => `/api/curriculum/subjects/${id}/sources`;

beforeAll(async () => {
  const testDb = createTestDb();
  db = testDb.db;
  closeDb = testDb.close;
  const suffix = randomUUID().slice(0, 8);
  formateur = await createTestUser(db, {
    name: "Formateur Upload",
    username: `formateur-upload-${suffix}`,
    password: "password-formateur-upload",
    role: "formateur",
  });
  apprenant = await createTestUser(db, {
    name: "Apprenant Upload",
    username: `apprenant-upload-${suffix}`,
    password: "password-apprenant-upload",
    role: "apprenant",
  });
  const inserted = await db
    .insert(subjects)
    .values({
      code: `UPLOAD-${suffix.toUpperCase()}`,
      name: "Maintenance informatique",
      targetAudience: "Apprenants en maintenance",
      plannedHours: 300,
      createdBy: formateur.sub,
    })
    .returning({ id: subjects.id });
  const subject = inserted[0];
  if (!subject) throw new Error("fixture: matière non créée");
  subjectId = subject.id;

  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-sources-"));
  testApp = createApp({
    env: { ...apiEnv, MAX_UPLOAD_BYTES: 1024, STORAGE_ROOT: storageRoot },
    db,
    logger: pino({ level: "silent" }),
  });
  cookie = await login(testApp, formateur.username, "password-formateur-upload");
  learnerCookie = await login(testApp, apprenant.username, "password-apprenant-upload");
});

afterAll(async () => {
  await closeDb();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("source upload API", () => {
  it("conserve l'original sous une clé générée, hachée et hors du web root", async () => {
    const response = await request(testApp)
      .post(url(subjectId))
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM Maintenance.pdf", category: "pdm" })
      .send(PDF);

    expect(response.status).toBe(201);
    const document = sourceDocumentSchema.parse(response.body);
    expect(document.sha256).toBe(createHash("sha256").update(PDF).digest("hex"));
    expect(document.originalFilename).toBe("PDM Maintenance.pdf");
    expect(document.storageKey).toMatch(/^[0-9a-f-]{36}\.pdf$/i);
    expect(document.storageKey).not.toContain("PDM");

    const stored = await readFile(path.join(storageRoot, "sources", document.storageKey));
    expect(stored).toEqual(PDF);
    const rows = await db.select().from(sourceDocuments).where(eq(sourceDocuments.id, document.id));
    expect(rows).toHaveLength(1);
    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "source_document_uploaded"),
          eq(auditEvents.targetId, document.id),
        ),
      );
    expect(audit).toHaveLength(1);
  });

  it("refuse un appel non authentifié et un apprenant", async () => {
    const anonymous = await request(testApp)
      .post(url(subjectId))
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(PDF);
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe("UNAUTHENTICATED");

    const learner = await request(testApp)
      .post(url(subjectId))
      .set("Cookie", learnerCookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(PDF);
    expect(learner.status).toBe(403);
    expect(learner.body.error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
  });

  it("rejette un type déclaré incohérent avec l'extension", async () => {
    const response = await request(testApp)
      .post(url(subjectId))
      .set("Cookie", cookie)
      .set("Content-Type", "text/plain")
      .query({ filename: "PDM.pdf", category: "pdm" })
      .send(PDF);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_FAILED");
  });

  it("rejette un fichier trop volumineux sans rien stocker", async () => {
    const before = await db.select().from(sourceDocuments);
    const response = await request(testApp)
      .post(url(subjectId))
      .set("Cookie", cookie)
      .set("Content-Type", "application/pdf")
      .query({ filename: "Gros.pdf", category: "pdm" })
      .send(Buffer.alloc(2048, 65));

    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe("UPLOAD_TOO_LARGE");
    expect(await db.select().from(sourceDocuments)).toHaveLength(before.length);
  });
});
