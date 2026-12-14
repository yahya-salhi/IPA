import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asc, eq, inArray } from "drizzle-orm";
import request from "supertest";
import pino from "pino";
import { z } from "zod";
import {
  curriculumVersionHierarchyResponseSchema,
  errorEnvelopeSchema,
  extractionResponseSchema,
  sourceDocumentSchema,
  subjectSchema,
  type CurriculumProposal,
  type ErrorEnvelope,
  type ProvenanceReference,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import { modules, seances, sequences } from "../src/db/schema.js";
import { AppError } from "../src/http/errors.js";
import type { SessionClaims } from "../src/http/session.js";
import { getCurriculumVersionHierarchy } from "../src/services/curriculum-hierarchy-service.js";
import {
  approveCurriculumVersion,
  computeSourceSetHashFromRecords,
  createCurriculumDraft,
  listSourceDocuments,
} from "../src/services/curriculum-service.js";
import {
  apiEnv,
  createFourRoleTestDbs,
  createTestUser,
  login,
  type FourRoleTestDbs,
} from "./fixtures.js";

const PDF_V1 = Buffer.from("%PDF-1.4\n% contenu curriculum hierarchy v1\n%%EOF\n", "utf8");
const PDF_V2 = Buffer.from("%PDF-1.4\n% contenu curriculum hierarchy v2\n%%EOF\n", "utf8");
const UUID_SCHEMA = z.uuid();

let dbs: FourRoleTestDbs;
let storageRoot: string;
let app: ReturnType<typeof createApp>;
let formateurA: SessionClaims;
let formateurB: SessionClaims;
let apprenant: SessionClaims;
let cookieA: string;
let cookieB: string;
let learnerCookie: string;

let subjectId: string;
let sourceId: string;
let sourceVersionV1Id: string;
let v1Id: string;
let draftVersionId: string;

function makeRef(docId: string, docVersionId: string, location: string): ProvenanceReference {
  return { documentId: docId, documentVersionId: docVersionId, location };
}

function makeReferencedValue<T>(
  docId: string,
  docVersionId: string,
  value: T,
  location: string,
): { value: T; references: ProvenanceReference[] } {
  return { value, references: [makeRef(docId, docVersionId, location)] };
}

function buildHierarchyProposal(input: {
  targetSubjectId: string;
  docId: string;
  docVersionId: string;
  labelSuffix?: string;
}): CurriculumProposal {
  const { targetSubjectId, docId, docVersionId, labelSuffix = "" } = input;
  const textRef = (
    value: string,
    location = "page 4",
  ): { value: string; references: ProvenanceReference[] } =>
    makeReferencedValue(docId, docVersionId, value, location);
  const numRef = (
    value: number,
    location = "page 5",
  ): { value: number; references: ProvenanceReference[] } =>
    makeReferencedValue(docId, docVersionId, value, location);

  // Deliberately non-alphabetical codes & titles to prove sort_order ordering
  // rather than lexicographical ordering, including a module with 0 sequences
  // (nullable plannedHours) and a sequence with 0 séances.
  return {
    subjectId: targetSubjectId,
    modules: [
      {
        moduleNumber: textRef("02"),
        normalizedModuleNumber: "2",
        code: textRef(`M2${labelSuffix}`),
        title: textRef(`Maintenance préventive${labelSuffix}`),
        plannedHours: numRef(60),
        objectives: [textRef(`Réaliser un diagnostic matériel${labelSuffix}`)],
        competencyCodes: [textRef("C01")],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
      {
        code: textRef(`M1${labelSuffix}`),
        title: textRef(`Architecture des postes${labelSuffix}`),
        plannedHours: numRef(40),
        objectives: [textRef(`Identifier les composants internes${labelSuffix}`)],
        competencyCodes: [textRef("C02")],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
      {
        code: textRef(`M0${labelSuffix}`),
        title: textRef(`Module sans séquences${labelSuffix}`),
        objectives: [],
        competencyCodes: [],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: textRef("SEQ-Z"),
        moduleCode: textRef(`M2${labelSuffix}`),
        title: textRef("Séquence première par ordre"),
        plannedHours: numRef(40),
        objectives: [textRef("Diagnostiquer une panne matérielle")],
        competencyCodes: [textRef("C01")],
        seances: [
          {
            title: textRef("Séance Z — Inspection visuelle", "page 6"),
            plannedMinutes: numRef(90, "page 6"),
          },
          {
            title: textRef("Séance A — Tests multimètre", "page 6"),
            plannedMinutes: numRef(60, "page 6"),
          },
        ],
      },
      {
        code: textRef("SEQ-A"),
        moduleCode: textRef(`M2${labelSuffix}`),
        title: textRef("Séquence sans séances officielles"),
        plannedHours: numRef(20),
        objectives: [textRef("Documenter une intervention")],
        competencyCodes: [textRef("C01")],
        seances: [],
      },
      {
        code: textRef("SEQ-M1"),
        moduleCode: textRef(`M1${labelSuffix}`),
        title: textRef("Séquence du second module"),
        plannedHours: numRef(40),
        objectives: [textRef("Assembler un poste de travail")],
        competencyCodes: [textRef("C02")],
        seances: [
          {
            title: textRef("Séance unique M1", "page 6"),
            plannedMinutes: numRef(120, "page 6"),
          },
        ],
      },
    ],
    competencies: [
      {
        code: textRef("C01"),
        description: textRef("Diagnostiquer et réparer un poste informatique"),
        origin: "official",
      },
      {
        code: textRef("C02"),
        description: textRef("Assembler et configurer un poste informatique"),
        origin: "official",
      },
    ],
    evaluationCriteria: [],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
  };
}

function expectErrorEnvelope(body: unknown): ErrorEnvelope {
  const parsed = errorEnvelopeSchema.parse(body);
  expect(parsed.error.request_id).not.toBe("unknown");
  expect(() => UUID_SCHEMA.parse(parsed.error.request_id)).not.toThrow();
  return parsed;
}

/**
 * Minimal Drizzle-shaped read stub to verify ADR-10 D4 §4.2 fail-closed behavior
 * on unknown future `curriculum_versions.status` values (which PG CHECK constraints
 * block in live rows) and empty `modules: []` versions.
 */
function createStubHierarchyDb(input: {
  actorId: string;
  subjectId: string;
  versionId: string;
  status: string;
}): Db {
  let selectCall = 0;
  const stub = {
    select: () => {
      selectCall += 1;
      const callIndex = selectCall;
      const builder = {
        from: () => builder,
        innerJoin: () => builder,
        where: () => {
          if (callIndex === 1) {
            return Promise.resolve([{ subjectId: input.subjectId, createdBy: input.actorId }]);
          }
          if (callIndex === 2) {
            return {
              limit: () =>
                Promise.resolve([
                  {
                    id: input.versionId,
                    subjectId: input.subjectId,
                    versionNumber: 1,
                    status: input.status,
                  },
                ]),
            };
          }
          return {
            orderBy: () => Promise.resolve([]),
          };
        },
      };
      return builder;
    },
  };
  // Justification: narrow read-only query stub supplying only the select chain exercised
  // by getCurriculumVersionHierarchy for synthetic future-status and empty-module unit cases.
  return stub as unknown as Db;
}

beforeAll(async () => {
  dbs = createFourRoleTestDbs();
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-c1-hierarchy-"));

  const suffix = randomUUID().slice(0, 8);
  formateurA = await createTestUser(dbs.ownerDb, {
    name: "Formateur A Hierarchy",
    username: `formateur-c1-a-${suffix}`,
    password: "password-c1-a",
    role: "formateur",
  });
  formateurB = await createTestUser(dbs.ownerDb, {
    name: "Formateur B Hierarchy",
    username: `formateur-c1-b-${suffix}`,
    password: "password-c1-b",
    role: "formateur",
  });
  apprenant = await createTestUser(dbs.ownerDb, {
    name: "Apprenant Hierarchy",
    username: `apprenant-c1-${suffix}`,
    password: "password-c1-learner",
    role: "apprenant",
  });

  app = createApp({
    env: { ...apiEnv, MAX_UPLOAD_BYTES: 8192, STORAGE_ROOT: storageRoot },
    db: dbs.apiDb,
    logger: pino({ level: "silent" }),
  });

  cookieA = await login(app, formateurA.username, "password-c1-a");
  cookieB = await login(app, formateurB.username, "password-c1-b");
  learnerCookie = await login(app, apprenant.username, "password-c1-learner");

  const subjectRes = await request(app)
    .post("/api/subjects")
    .set("Cookie", cookieA)
    .send({
      code: `C1-${suffix.toUpperCase()}`,
      name: "Maintenance C1 Hierarchy",
      targetAudience: "Apprenants BTP",
      plannedHours: 100,
    });
  expect(subjectRes.status).toBe(201);
  subjectId = subjectSchema.parse(subjectRes.body).id;

  const uploadRes = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/sources`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: "PDM-C1.pdf", category: "pdm" })
    .send(PDF_V1);
  expect(uploadRes.status).toBe(201);
  const uploaded = sourceDocumentSchema.parse(uploadRes.body);
  sourceId = uploaded.id;
  sourceVersionV1Id = uploaded.versionId;

  // Create and approve curriculum version 1 (using ipa_api connection).
  const docsV1 = await listSourceDocuments(dbs.apiDb, subjectId);
  const hashV1 = computeSourceSetHashFromRecords(docsV1);
  const createdV1 = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildHierarchyProposal({
      targetSubjectId: subjectId,
      docId: sourceId,
      docVersionId: sourceVersionV1Id,
    }),
    sourceSetHash: hashV1,
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [sourceVersionV1Id],
  });
  v1Id = createdV1.id;

  await approveCurriculumVersion(dbs.apiDb, {
    versionId: v1Id,
    actorId: formateurA.sub,
    note: "Validation v1 C1",
  });

  // Create a separate draft version on the same subject to test draft fail-closed behavior.
  const createdDraft = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildHierarchyProposal({
      targetSubjectId: subjectId,
      docId: sourceId,
      docVersionId: sourceVersionV1Id,
      labelSuffix: "-DRAFT",
    }),
    sourceSetHash: hashV1,
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [sourceVersionV1Id],
  });
  draftVersionId = createdDraft.id;
});

afterAll(async () => {
  await dbs.close();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("Slice 4B.2 (C1) — GET /api/curriculum/versions/:versionId/hierarchy", () => {
  it("enforces authentication, Formateur role, UUID param validation, and parser-free GET semantics", async () => {
    const unauth = await request(app).get(`/api/curriculum/versions/${v1Id}/hierarchy`);
    expect(unauth.status).toBe(401);
    expect(expectErrorEnvelope(unauth.body).error.code).toBe("UNAUTHENTICATED");

    const learner = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", learnerCookie);
    expect(learner.status).toBe(403);
    expect(expectErrorEnvelope(learner.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    const badUuid = await request(app)
      .get("/api/curriculum/versions/not-a-uuid/hierarchy")
      .set("Cookie", cookieA);
    expect(badUuid.status).toBe(400);
    expect(expectErrorEnvelope(badUuid.body).error.code).toBe("VALIDATION_FAILED");

    // GET route stays parser-free per D4: forged JSON content-type with malformed payload still succeeds.
    const forgedJson = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", cookieA)
      .set("Content-Type", "application/json")
      .send("{broken");
    expect(forgedJson.status).toBe(200);
    curriculumVersionHierarchyResponseSchema.parse(forgedJson.body);
  });

  it("denies missing and cross-Formateur versions uniformly with 403 RESOURCE_NOT_ACCESSIBLE before status checks", async () => {
    const unknown = await request(app)
      .get(`/api/curriculum/versions/${randomUUID()}/hierarchy`)
      .set("Cookie", cookieA);
    expect(unknown.status).toBe(403);
    expect(expectErrorEnvelope(unknown.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    const otherApproved = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", cookieB);
    expect(otherApproved.status).toBe(403);
    expect(expectErrorEnvelope(otherApproved.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    // Ownership runs strictly before status check: Formateur B gets 403, NOT 409, on Formateur A's draft.
    const otherDraft = await request(app)
      .get(`/api/curriculum/versions/${draftVersionId}/hierarchy`)
      .set("Cookie", cookieB);
    expect(otherDraft.status).toBe(403);
    expect(expectErrorEnvelope(otherDraft.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
  });

  it("fails closed with 409 CURRICULUM_NOT_APPROVED on draft and unknown future statuses while leaving GET /versions/:versionId untouched", async () => {
    const draftHierarchy = await request(app)
      .get(`/api/curriculum/versions/${draftVersionId}/hierarchy`)
      .set("Cookie", cookieA);
    expect(draftHierarchy.status).toBe(409);
    expect(expectErrorEnvelope(draftHierarchy.body).error.code).toBe("CURRICULUM_NOT_APPROVED");

    // ADR-10 D4 §4.2: any future non-approved, non-superseded status must fail closed.
    const futureStatusDb = createStubHierarchyDb({
      actorId: formateurA.sub,
      subjectId,
      versionId: v1Id,
      status: "archived_future",
    });
    await expect(
      getCurriculumVersionHierarchy(futureStatusDb, formateurA.sub, v1Id),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError && err.status === 409 && err.code === "CURRICULUM_NOT_APPROVED",
    );

    // Approved version with 0 persisted modules returns modules: [] cleanly without issuing inArray([]).
    const emptyModulesDb = createStubHierarchyDb({
      actorId: formateurA.sub,
      subjectId,
      versionId: v1Id,
      status: "approved",
    });
    const emptyResult = await getCurriculumVersionHierarchy(emptyModulesDb, formateurA.sub, v1Id);
    expect(curriculumVersionHierarchyResponseSchema.parse(emptyResult).modules).toEqual([]);

    // Existing Ticket 04/05 extraction endpoint stays untouched for draft versions.
    const draftExtraction = await request(app)
      .get(`/api/curriculum/versions/${draftVersionId}`)
      .set("Cookie", cookieA);
    expect(draftExtraction.status).toBe(200);
    const parsedExtraction = extractionResponseSchema.parse(draftExtraction.body);
    expect(parsedExtraction.versionId).toBe(draftVersionId);
    expect(parsedExtraction.version?.status).toBe("draft");
  });

  it("returns exact persisted PostgreSQL UUIDs ordered by sort_order for an approved version without altering GET /versions/:versionId", async () => {
    const response = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", cookieA);
    expect(response.status).toBe(200);
    const dto = curriculumVersionHierarchyResponseSchema.parse(response.body);

    expect(dto.curriculumVersionId).toBe(v1Id);
    expect(dto.subjectId).toBe(subjectId);
    expect(dto.versionNumber).toBe(1);
    expect(dto.status).toBe("approved");

    // Query persisted PostgreSQL rows directly to prove exact UUID & sort_order parity.
    const dbModules = await dbs.ownerDb
      .select()
      .from(modules)
      .where(eq(modules.curriculumVersionId, v1Id))
      .orderBy(asc(modules.sortOrder), asc(modules.id));
    const dbSequences = await dbs.ownerDb
      .select()
      .from(sequences)
      .where(
        inArray(
          sequences.moduleId,
          dbModules.map((m) => m.id),
        ),
      )
      .orderBy(asc(sequences.sortOrder), asc(sequences.id));
    const dbSeances = await dbs.ownerDb
      .select()
      .from(seances)
      .where(
        inArray(
          seances.sequenceId,
          dbSequences.map((s) => s.id),
        ),
      )
      .orderBy(asc(seances.sortOrder), asc(seances.id));

    expect(dto.modules).toHaveLength(3);
    expect(dto.modules.map((m) => m.id)).toEqual(dbModules.map((m) => m.id));
    expect(dto.modules.map((m) => m.code)).toEqual(["M2", "M1", "M0"]);
    expect(dto.modules.map((m) => m.sortOrder)).toEqual([0, 1, 2]);
    expect(dto.modules.map((m) => m.plannedHours)).toEqual([60, 40, null]);
    expect(dto.modules[0]?.moduleNumber).toBe("02");
    expect(dto.modules[0]?.normalizedModuleNumber).toBe("2");
    expect(dto.modules[1]?.moduleNumber).toBe(dbModules[1]?.moduleNumber ?? null);
    expect(dto.modules[1]?.normalizedModuleNumber).toBe(
      dbModules[1]?.normalizedModuleNumber ?? null,
    );
    expect(dto.modules[2]?.sequences).toEqual([]);

    const mod0Sequences = dbSequences.filter((s) => s.moduleId === dbModules[0]?.id);
    expect(dto.modules[0]?.sequences.map((s) => s.id)).toEqual(mod0Sequences.map((s) => s.id));
    expect(dto.modules[0]?.sequences.map((s) => s.code)).toEqual(["SEQ-Z", "SEQ-A"]);
    expect(dto.modules[0]?.sequences.map((s) => s.sortOrder)).toEqual([0, 1]);
    expect(dto.modules[0]?.sequences.map((s) => s.plannedHours)).toEqual([40, 20]);

    const seq0Seances = dbSeances.filter((se) => se.sequenceId === mod0Sequences[0]?.id);
    expect(dto.modules[0]?.sequences[0]?.seances.map((se) => se.id)).toEqual(
      seq0Seances.map((se) => se.id),
    );
    expect(dto.modules[0]?.sequences[0]?.seances.map((se) => se.sortOrder)).toEqual([0, 1]);
    expect(dto.modules[0]?.sequences[0]?.seances.map((se) => se.title)).toEqual([
      "Séance Z — Inspection visuelle",
      "Séance A — Tests multimètre",
    ]);
    expect(dto.modules[0]?.sequences[0]?.seances.map((se) => se.plannedMinutes)).toEqual([90, 60]);
    expect(dto.modules[0]?.sequences[1]?.seances).toEqual([]);

    const mod1Sequences = dbSequences.filter((s) => s.moduleId === dbModules[1]?.id);
    expect(dto.modules[1]?.sequences.map((s) => s.id)).toEqual(mod1Sequences.map((s) => s.id));
    expect(dto.modules[1]?.sequences[0]?.plannedHours).toBe(40);
    expect(dto.modules[1]?.sequences[0]?.seances).toHaveLength(1);

    // Existing Ticket 04/05 extraction DTO remains untouched.
    const extractionRes = await request(app)
      .get(`/api/curriculum/versions/${v1Id}`)
      .set("Cookie", cookieA);
    expect(extractionRes.status).toBe(200);
    const extraction = extractionResponseSchema.parse(extractionRes.body);
    expect(extraction.version?.status).toBe("approved");
  });

  it("preserves read-only historical inspection with identical frozen UUIDs after curriculum supersession", async () => {
    const beforeSupersession = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", cookieA);
    expect(beforeSupersession.status).toBe(200);
    const v1Before = curriculumVersionHierarchyResponseSchema.parse(beforeSupersession.body);

    // Replace source and approve a new version v2 (superseding v1).
    const replaceRes = await request(app)
      .post(`/api/curriculum/sources/${sourceId}/replace`)
      .set("Cookie", cookieA)
      .set("Content-Type", "application/pdf")
      .query({ filename: "PDM-C1-v2.pdf", category: "pdm" })
      .send(PDF_V2);
    expect(replaceRes.status).toBe(201);
    const replacedDoc = sourceDocumentSchema.parse(replaceRes.body);

    const docsV2 = await listSourceDocuments(dbs.apiDb, subjectId);
    const createdV2 = await createCurriculumDraft(dbs.apiDb, {
      proposal: buildHierarchyProposal({
        targetSubjectId: subjectId,
        docId: sourceId,
        docVersionId: replacedDoc.versionId,
        labelSuffix: "-V2",
      }),
      sourceSetHash: computeSourceSetHashFromRecords(docsV2),
      actorId: formateurA.sub,
      sourceDocumentVersionIds: [replacedDoc.versionId],
    });

    await approveCurriculumVersion(dbs.apiDb, {
      versionId: createdV2.id,
      actorId: formateurA.sub,
      note: "Validation v2 C1",
    });

    // Historical v1 is now superseded and remains readable with exact frozen UUIDs.
    const v1AfterRes = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", cookieA);
    expect(v1AfterRes.status).toBe(200);
    const v1After = curriculumVersionHierarchyResponseSchema.parse(v1AfterRes.body);
    expect(v1After.status).toBe("superseded");
    expect(v1After.versionNumber).toBe(1);
    expect(v1After.modules).toEqual(v1Before.modules);

    // Formateur B is still denied 403 on superseded v1.
    const otherSuperseded = await request(app)
      .get(`/api/curriculum/versions/${v1Id}/hierarchy`)
      .set("Cookie", cookieB);
    expect(otherSuperseded.status).toBe(403);
    expect(expectErrorEnvelope(otherSuperseded.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    // Approved v2 returns its own distinct persisted UUIDs.
    const v2Res = await request(app)
      .get(`/api/curriculum/versions/${createdV2.id}/hierarchy`)
      .set("Cookie", cookieA);
    expect(v2Res.status).toBe(200);
    const v2Dto = curriculumVersionHierarchyResponseSchema.parse(v2Res.body);
    expect(v2Dto.status).toBe("approved");
    expect(v2Dto.versionNumber).toBe(createdV2.versionNumber);
    expect(v2Dto.modules.map((m) => m.code)).toEqual(["M2-V2", "M1-V2", "M0-V2"]);
    expect(v2Dto.modules[0]?.id).not.toBe(v1Before.modules[0]?.id);
  });
});
