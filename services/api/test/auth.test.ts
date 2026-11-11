import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import pino from "pino";
import type { Express } from "express";
import { errorEnvelopeSchema } from "@ipa/contracts";
import { createApp } from "../src/app.js";
import { apiEnv, createTestDb, createTestUser, login } from "./fixtures.js";

const USERNAME = "formateur-auth-test";
const PASSWORD = "password-formateur-auth";

let app: Express;
let closeDb: () => Promise<void>;
let cookie: string;

beforeAll(async () => {
  const testDb = createTestDb();
  closeDb = testDb.close;
  await createTestUser(testDb.db, {
    name: "Formateur Auth",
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

describe("authentication", () => {
  it("rejects unauthenticated access with the standard envelope", async () => {
    const response = await request(app).get("/api/subjects");
    expect(response.status).toBe(401);
    const envelope = errorEnvelopeSchema.parse(response.body);
    expect(envelope.error.code).toBe("UNAUTHENTICATED");
  });

  it("logs in with valid credentials and sets the httpOnly session cookie", async () => {
    const response = await request(app)
      .post("/api/auth/login")
      .send({ username: USERNAME, password: PASSWORD });
    expect(response.status).toBe(200);
    expect(response.body.user.username).toBe(USERNAME);
    expect(response.body.user.roles).toContain("formateur");
    const setCookie = response.headers["set-cookie"];
    const cookieHeader = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(cookieHeader).toContain("ipa_session=");
    expect(cookieHeader).toContain("HttpOnly");
  });

  it("returns the identical envelope for unknown username and wrong password", async () => {
    const unknownUser = await request(app)
      .post("/api/auth/login")
      .send({ username: "ghost-user", password: "irrelevant-value" });
    const wrongPassword = await request(app)
      .post("/api/auth/login")
      .send({ username: USERNAME, password: "wrong-password" });
    expect(unknownUser.status).toBe(401);
    expect(wrongPassword.status).toBe(401);
    const withoutRequestId = (body: unknown) => {
      const { error } = errorEnvelopeSchema.parse(body);
      return { code: error.code, message: error.message, details: error.details };
    };
    expect(withoutRequestId(unknownUser.body)).toEqual(withoutRequestId(wrongPassword.body));
  });

  it("serves /me from session claims", async () => {
    const response = await request(app).get("/api/auth/me").set("Cookie", cookie);
    expect(response.status).toBe(200);
    expect(response.body.user.username).toBe(USERNAME);
  });

  it("rejects /me without a session", async () => {
    const response = await request(app).get("/api/auth/me");
    expect(response.status).toBe(401);
  });

  it("logout clears the session", async () => {
    const response = await request(app).post("/api/auth/logout").set("Cookie", cookie);
    expect(response.status).toBe(204);
  });
});
