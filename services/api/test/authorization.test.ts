import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import type { Express } from "express";
import { errorEnvelopeSchema } from "@ipa/contracts";
import { createApp } from "../src/app.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const FORMATEUR = { username: "formateur-authz-test", password: "password-formateur-authz" };
const APPRENANT = { username: "apprenant-authz-test", password: "password-apprenant-authz" };

let app: Express;
let closeDb: () => Promise<void>;
let apprenantCookie: string;
let existingSubjectId: string;

beforeAll(async () => {
  const testDb = createTestDb();
  closeDb = testDb.close;
  await createTestUser(testDb.db, {
    name: "Formateur Authz",
    username: FORMATEUR.username,
    password: FORMATEUR.password,
    role: "formateur",
  });
  await createTestUser(testDb.db, {
    name: "Apprenant Authz",
    username: APPRENANT.username,
    password: APPRENANT.password,
    role: "apprenant",
  });
  app = createApp({ env: apiEnv, db: testDb.db, logger: pino({ level: "silent" }) });
  apprenantCookie = await login(app, APPRENANT.username, APPRENANT.password);
  const formateurCookie = await login(app, FORMATEUR.username, FORMATEUR.password);
  const created = await request(app).post("/api/subjects").set("Cookie", formateurCookie).send({
    code: "AUTHZ-1",
    name: "Maintenance informatique",
    targetAudience: "Apprenants en formation initiale",
    plannedHours: 40,
  });
  if (created.status !== 201) {
    throw new Error(`subject setup failed: ${created.status}`);
  }
  existingSubjectId = (created.body as { id: string }).id;
});

afterAll(async () => {
  await closeDb();
});

const withoutRequestId = (body: unknown) => {
  const { error } = errorEnvelopeSchema.parse(body);
  return { code: error.code, message: error.message, details: error.details };
};

describe("authorization", () => {
  it("denies the subject list to a non-formateur", async () => {
    const response = await request(app).get("/api/subjects").set("Cookie", apprenantCookie);
    expect(response.status).toBe(403);
    expect(errorEnvelopeSchema.parse(response.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
  });

  it("denies subject creation to a non-formateur", async () => {
    const response = await request(app)
      .post("/api/subjects")
      .set("Cookie", apprenantCookie)
      .send({ code: "APPRENANT-1", name: "x", targetAudience: "x", plannedHours: 10 });
    expect(response.status).toBe(403);
  });

  it("does not leak subject existence through 403 responses", async () => {
    const existing = await request(app)
      .get(`/api/subjects/${existingSubjectId}`)
      .set("Cookie", apprenantCookie);
    const missing = await request(app)
      .get(`/api/subjects/${randomUUID()}`)
      .set("Cookie", apprenantCookie);
    expect(existing.status).toBe(403);
    expect(missing.status).toBe(403);
    expect(withoutRequestId(existing.body)).toEqual(withoutRequestId(missing.body));
  });
});
