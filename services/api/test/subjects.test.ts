import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import type { Express } from "express";
import { eq } from "drizzle-orm";
import { errorEnvelopeSchema, subjectDeleteResponseSchema, subjectSchema } from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { auditEvents, sourceDocuments, subjects } from "../src/db/schema.js";
import type { SessionClaims } from "../src/http/session.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const USERNAME = "formateur-subjects-test";
const PASSWORD = "password-formateur-subjects";

let app: Express;
let db: Db;
let closeDb: () => Promise<void>;
let cookie: string;
let formateur: SessionClaims;

beforeAll(async () => {
  const testDb = createTestDb();
  db = testDb.db;
  closeDb = testDb.close;
  formateur = await createTestUser(testDb.db, {
    name: "Formateur Subjects",
    username: USERNAME,
    password: PASSWORD,
    role: "formateur",
  });
  app = createApp({ env: apiEnv, db: testDb.db, logger: pino({ level: "silent" }) });
  cookie = await login(app, USERNAME, PASSWORD);
});

afterAll(async () => {
  await closeDb();
});

async function createSubject(code: string) {
  return request(app)
    .post("/api/subjects")
    .set("Cookie", cookie)
    .send({
      code,
      name: `Matière ${code}`,
      targetAudience: "Apprenants en formation initiale",
      plannedHours: 40,
    });
}

describe("subjects CRUD", () => {
  it("creates a subject in the contract shape", async () => {
    const response = await createSubject("SUBJ-A");
    expect(response.status).toBe(201);
    const subject = subjectSchema.parse(response.body);
    expect(subject.code).toBe("SUBJ-A");
    expect(subject.status).toBe("active");
    expect(subject.description).toBeNull();
  });

  it("stores codes uppercase regardless of input case", async () => {
    const response = await createSubject("subj-b");
    expect(response.status).toBe(201);
    expect((response.body as { code: string }).code).toBe("SUBJ-B");
  });

  it("rejects a duplicate code with a 409 envelope", async () => {
    await createSubject("SUBJ-C");
    const duplicate = await createSubject("SUBJ-C");
    expect(duplicate.status).toBe(409);
    expect(errorEnvelopeSchema.parse(duplicate.body).error.code).toBe("CONFLICT");
  });

  it("rejects an invalid payload with field details", async () => {
    const response = await request(app)
      .post("/api/subjects")
      .set("Cookie", cookie)
      .send({ code: "SUBJ-D", name: "x", targetAudience: "x", plannedHours: 0 });
    expect(response.status).toBe(400);
    const envelope = errorEnvelopeSchema.parse(response.body);
    expect(envelope.error.code).toBe("VALIDATION_FAILED");
    expect(envelope.error.details.some((detail) => detail.field === "plannedHours")).toBe(true);
  });

  it("lists subjects with pagination", async () => {
    const all = await request(app).get("/api/subjects?limit=200&offset=0").set("Cookie", cookie);
    expect(all.status).toBe(200);
    const allCodes = (all.body.subjects as Array<{ code: string }>).map((subject) => subject.code);
    expect(allCodes).toContain("SUBJ-A");
    expect(allCodes).toContain("SUBJ-B");

    const page1 = await request(app).get("/api/subjects?limit=1&offset=0").set("Cookie", cookie);
    const page2 = await request(app).get("/api/subjects?limit=1&offset=1").set("Cookie", cookie);
    expect(page1.status).toBe(200);
    expect(page2.status).toBe(200);
    const firstPage = page1.body.subjects as Array<{ id: string }>;
    const secondPage = page2.body.subjects as Array<{ id: string }>;
    expect(firstPage.length).toBe(1);
    expect(secondPage.length).toBe(1);
    expect(firstPage[0]?.id).not.toBe(secondPage[0]?.id);
  });

  it("returns a subject by id", async () => {
    const created = await createSubject("SUBJ-E");
    const id = (created.body as { id: string }).id;
    const response = await request(app).get(`/api/subjects/${id}`).set("Cookie", cookie);
    expect(response.status).toBe(200);
    expect(subjectSchema.parse(response.body).id).toBe(id);
  });

  it("returns uniform 403 for an unknown subject id", async () => {
    const response = await request(app).get(`/api/subjects/${randomUUID()}`).set("Cookie", cookie);
    expect(response.status).toBe(403);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
  });

  it("enforces created_by ownership across list, get and patch without leaking existence", async () => {
    const own = await createSubject("SUBJ-OWN");
    const ownId = (own.body as { id: string }).id;

    const otherUsername = `other-subj-${randomUUID().slice(0, 8)}`;
    const otherPassword = "password-other-subjects";
    await createTestUser(db, {
      name: "Autre Formateur",
      username: otherUsername,
      password: otherPassword,
      role: "formateur",
    });
    const otherCookie = await login(app, otherUsername, otherPassword);

    const otherList = await request(app)
      .get("/api/subjects?limit=200&offset=0")
      .set("Cookie", otherCookie);
    expect(otherList.status).toBe(200);
    expect(otherList.body.subjects).toEqual([]);

    const deniedGetExisting = await request(app)
      .get(`/api/subjects/${ownId}`)
      .set("Cookie", otherCookie);
    const deniedGetMissing = await request(app)
      .get(`/api/subjects/${randomUUID()}`)
      .set("Cookie", otherCookie);
    expect(deniedGetExisting.status).toBe(403);
    expect(deniedGetMissing.status).toBe(403);
    const stripId = (body: unknown) => {
      const parsed = errorEnvelopeSchema.parse(body).error;
      return { code: parsed.code, message: parsed.message, details: parsed.details };
    };
    expect(stripId(deniedGetExisting.body)).toEqual(stripId(deniedGetMissing.body));

    const auditBefore = await db.select().from(auditEvents).where(eq(auditEvents.targetId, ownId));
    const deniedPatchExisting = await request(app)
      .patch(`/api/subjects/${ownId}`)
      .set("Cookie", otherCookie)
      .send({ name: "Piraté" });
    const deniedPatchMissing = await request(app)
      .patch(`/api/subjects/${randomUUID()}`)
      .set("Cookie", otherCookie)
      .send({ name: "Piraté" });
    expect(deniedPatchExisting.status).toBe(403);
    expect(deniedPatchMissing.status).toBe(403);
    expect(stripId(deniedPatchExisting.body)).toEqual(stripId(deniedPatchMissing.body));

    const unchanged = await request(app).get(`/api/subjects/${ownId}`).set("Cookie", cookie);
    expect(unchanged.status).toBe(200);
    expect((unchanged.body as { name: string }).name).toBe("Matière SUBJ-OWN");
    const auditAfter = await db.select().from(auditEvents).where(eq(auditEvents.targetId, ownId));
    expect(auditAfter).toHaveLength(auditBefore.length);
  });

  it("returns 400 for a malformed subject id", async () => {
    const response = await request(app).get("/api/subjects/not-a-uuid").set("Cookie", cookie);
    expect(response.status).toBe(400);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe("VALIDATION_FAILED");
  });

  it("patches fields and moves updatedAt", async () => {
    const created = await createSubject("SUBJ-F");
    const id = (created.body as { id: string }).id;
    const before = subjectSchema.parse(created.body);
    const response = await request(app)
      .patch(`/api/subjects/${id}`)
      .set("Cookie", cookie)
      .send({ name: "Matière mise à jour", plannedHours: 60 });
    expect(response.status).toBe(200);
    const subject = subjectSchema.parse(response.body);
    expect(subject.name).toBe("Matière mise à jour");
    expect(subject.plannedHours).toBe(60);
    expect(subject.targetAudience).toBe(before.targetAudience); // untouched
    expect(new Date(subject.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(before.updatedAt).getTime(),
    );
  });

  it("rejects an empty patch", async () => {
    const created = await createSubject("SUBJ-G");
    const id = (created.body as { id: string }).id;
    const response = await request(app).patch(`/api/subjects/${id}`).set("Cookie", cookie).send({});
    expect(response.status).toBe(400);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe("VALIDATION_FAILED");
  });

  it("rejects an invalid status", async () => {
    const created = await createSubject("SUBJ-H");
    const id = (created.body as { id: string }).id;
    const response = await request(app)
      .patch(`/api/subjects/${id}`)
      .set("Cookie", cookie)
      .send({ status: "deleted" });
    expect(response.status).toBe(400);
  });

  it("archives a subject via status patch", async () => {
    const created = await createSubject("SUBJ-I");
    const id = (created.body as { id: string }).id;
    const response = await request(app)
      .patch(`/api/subjects/${id}`)
      .set("Cookie", cookie)
      .send({ status: "archived" });
    expect(response.status).toBe(200);
    expect(subjectSchema.parse(response.body).status).toBe("archived");
  });

  it("deletes an empty subject with audit logging and blocks deletion once official sources exist", async () => {
    const emptyRes = await createSubject("SUBJ-DEL-EMPTY");
    expect(emptyRes.status).toBe(201);
    const emptySubject = subjectSchema.parse(emptyRes.body);
    expect(emptySubject.canDelete).toBe(true);

    // Cross-Formateur delete is rejected with uniform 403 without deleting the subject
    const otherUsername = `other-del-${randomUUID().slice(0, 8)}`;
    const otherPassword = "password-other-delete";
    await createTestUser(db, {
      name: "Autre Formateur Suppression",
      username: otherUsername,
      password: otherPassword,
      role: "formateur",
    });
    const otherCookie = await login(app, otherUsername, otherPassword);
    const deniedDelete = await request(app)
      .delete(`/api/subjects/${emptySubject.id}`)
      .set("Cookie", otherCookie);
    expect(deniedDelete.status).toBe(403);
    expect(errorEnvelopeSchema.parse(deniedDelete.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    // Owner deletes empty subject -> 200 + subject_deleted audit event
    const delRes = await request(app)
      .delete(`/api/subjects/${emptySubject.id}`)
      .set("Cookie", cookie);
    expect(delRes.status).toBe(200);
    expect(subjectDeleteResponseSchema.parse(delRes.body).deletedId).toBe(emptySubject.id);

    const afterGet = await request(app)
      .get(`/api/subjects/${emptySubject.id}`)
      .set("Cookie", cookie);
    expect(afterGet.status).toBe(403);

    const auditRows = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.targetId, emptySubject.id));
    expect(auditRows.some((e) => e.action === "subject_deleted")).toBe(true);

    // Non-empty subject (with a linked source document) reports canDelete=false and rejects DELETE with 409
    const nonEmptyRes = await createSubject("SUBJ-DEL-USED");
    const nonEmptyId = subjectSchema.parse(nonEmptyRes.body).id;
    await db.insert(sourceDocuments).values({
      subjectId: nonEmptyId,
      category: "pdm",
      title: "PDM officiel",
      originalFilename: "pdm.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "a".repeat(64),
      uploadedBy: formateur.sub,
    });

    const fetchedUsed = await request(app).get(`/api/subjects/${nonEmptyId}`).set("Cookie", cookie);
    expect(fetchedUsed.status).toBe(200);
    expect(subjectSchema.parse(fetchedUsed.body).canDelete).toBe(false);

    const blockedDelete = await request(app)
      .delete(`/api/subjects/${nonEmptyId}`)
      .set("Cookie", cookie);
    expect(blockedDelete.status).toBe(409);
    expect(errorEnvelopeSchema.parse(blockedDelete.body).error.code).toBe("CONFLICT");
  });
});

describe("audit trail", () => {
  it("writes subject_created and subject_updated events with the acting user", async () => {
    const created = await createSubject("SUBJ-J");
    const id = (created.body as { id: string }).id;
    await request(app)
      .patch(`/api/subjects/${id}`)
      .set("Cookie", cookie)
      .send({ name: "Matière auditée" });

    const events = await db.select().from(auditEvents).where(eq(auditEvents.targetId, id));
    const actions = events.map((event) => event.action).sort();
    expect(actions).toEqual(["subject_created", "subject_updated"]);
    expect(events.every((event) => event.actorId === formateur.sub)).toBe(true);
  });

  it("keeps audit_events append-only", async () => {
    const rows = await db.select({ id: auditEvents.id }).from(auditEvents).limit(1);
    const eventId = rows[0]?.id;
    if (!eventId) {
      throw new Error("no audit event available to test");
    }
    await expectAppendOnlyRejection(
      db.update(auditEvents).set({ action: "tampered" }).where(eq(auditEvents.id, eventId)),
    );
    await expectAppendOnlyRejection(db.delete(auditEvents).where(eq(auditEvents.id, eventId)));
  });

  /** The driver wraps the trigger error, so walk the cause chain for the message. */
  async function expectAppendOnlyRejection(promise: Promise<unknown>): Promise<void> {
    try {
      await promise;
      expect.unreachable("audit mutation should have been rejected");
    } catch (error) {
      const messages: string[] = [];
      let current: unknown = error;
      for (let depth = 0; depth < 5; depth += 1) {
        if (typeof current !== "object" || current === null) {
          break;
        }
        const message = (current as { message?: unknown }).message;
        if (typeof message === "string") {
          messages.push(message);
        }
        current = (current as { cause?: unknown }).cause;
      }
      expect(messages.join(" ")).toMatch(/append-only/);
    }
  }

  it("enforces the planned_hours check at the database level", async () => {
    await expect(
      db.insert(subjects).values({
        code: "SUBJ-CHECK",
        name: "x",
        targetAudience: "x",
        plannedHours: 0,
        createdBy: formateur.sub,
      }),
    ).rejects.toThrow();
  });
});
