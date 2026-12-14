import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import request from "supertest";
import pino from "pino";
import {
  amendmentResponseSchema,
  curriculumApprovalResponseSchema,
  errorEnvelopeSchema,
  reReviewFlagListResponseSchema,
  resolveReReviewFlagResponseSchema,
  sourceDocumentSchema,
  subjectSchema,
  type CurriculumProposal,
  type ProvenanceReference,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import {
  auditEvents,
  curriculumReReviewFlags,
  modules,
  sequences,
  sessionTemplates,
} from "../src/db/schema.js";
import { AppError } from "../src/http/errors.js";
import type { SessionClaims } from "../src/http/session.js";
import {
  sessionTemplateReReviewMarker,
  type DownstreamReReviewMarker,
} from "../src/ports/downstream-rereview-marker.js";
import {
  approveCurriculumVersion,
  computeSourceSetHashFromRecords,
  createCurriculumDraft,
  listSourceDocuments,
  resolveReReviewFlag,
} from "../src/services/curriculum-service.js";
import {
  apiEnv,
  createFourRoleTestDbs,
  createTestUser,
  login,
  type FourRoleTestDbs,
} from "./fixtures.js";

const PDF_V1 = Buffer.from("%PDF-1.4\n% contenu marker v1\n%%EOF\n", "utf8");
const PDF_V2 = Buffer.from("%PDF-1.4\n% contenu marker v2\n%%EOF\n", "utf8");
const PDF_V3 = Buffer.from("%PDF-1.4\n% contenu marker v3\n%%EOF\n", "utf8");
const PDF_V4 = Buffer.from("%PDF-1.4\n% contenu marker v4\n%%EOF\n", "utf8");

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
let otherSubjectId: string;
let sourceId: string;
let v1Id: string;
let v1SequenceId: string;
let v2Id: string;
let v1Template1Id: string;
let v1Template2Id: string;
let otherSubjectTemplateId: string;
let amendmentId: string;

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

function buildProposal(input: {
  targetSubjectId: string;
  docId: string;
  docVersionId: string;
  sequenceTitle: string;
}): CurriculumProposal {
  const { targetSubjectId, docId, docVersionId, sequenceTitle } = input;
  const textRef = (
    value: string,
    location = "page 2",
  ): { value: string; references: ProvenanceReference[] } =>
    makeReferencedValue(docId, docVersionId, value, location);
  const numRef = (
    value: number,
    location = "page 3",
  ): { value: number; references: ProvenanceReference[] } =>
    makeReferencedValue(docId, docVersionId, value, location);

  return {
    subjectId: targetSubjectId,
    modules: [
      {
        moduleNumber: textRef("01"),
        normalizedModuleNumber: "1",
        code: textRef("M1"),
        title: textRef("Maintenance matérielle"),
        plannedHours: numRef(40),
        objectives: [textRef("Diagnostiquer une panne matérielle")],
        competencyCodes: [textRef("C01")],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: textRef("SEQ1"),
        moduleCode: textRef("M1"),
        title: textRef(sequenceTitle),
        plannedHours: numRef(40),
        objectives: [textRef("Diagnostiquer une panne matérielle")],
        competencyCodes: [textRef("C01")],
        seances: [
          {
            title: textRef("Séance 1 — Diagnostic initial", "page 4"),
            plannedMinutes: numRef(90, "page 4"),
          },
        ],
      },
    ],
    competencies: [
      {
        code: textRef("C01"),
        description: textRef("Diagnostiquer un poste informatique"),
        origin: "official",
      },
    ],
    evaluationCriteria: [],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
    approvedTotalsHours: numRef(40),
  };
}

async function resolveFirstSequenceId(curriculumVersionId: string): Promise<string> {
  const modRows = await dbs.ownerDb
    .select({ id: modules.id })
    .from(modules)
    .where(eq(modules.curriculumVersionId, curriculumVersionId))
    .orderBy(asc(modules.sortOrder));
  const firstMod = modRows[0];
  if (!firstMod) {
    throw new Error(`expected persisted module for curriculum version ${curriculumVersionId}`);
  }

  const seqRows = await dbs.ownerDb
    .select({ id: sequences.id })
    .from(sequences)
    .where(eq(sequences.moduleId, firstMod.id))
    .orderBy(asc(sequences.sortOrder));
  const firstSeq = seqRows[0];
  if (!firstSeq) {
    throw new Error(`expected persisted sequence for module ${firstMod.id}`);
  }
  return firstSeq.id;
}

async function seedSubjectWithApprovedV1(input: {
  codePrefix: string;
  sequenceTitle: string;
}): Promise<{
  subjectId: string;
  sourceId: string;
  v1Id: string;
  sequenceId: string;
}> {
  const subjectRes = await request(app)
    .post("/api/subjects")
    .set("Cookie", cookieA)
    .send({
      code: `${input.codePrefix}-${randomUUID().slice(0, 6).toUpperCase()}`,
      name: `Matière ${input.codePrefix}`,
      targetAudience: "Apprenants BTP",
      plannedHours: 40,
    });
  expect(subjectRes.status).toBe(201);
  const createdSubjectId = subjectSchema.parse(subjectRes.body).id;

  const uploadRes = await request(app)
    .post(`/api/curriculum/subjects/${createdSubjectId}/sources`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: "PDM-v1.pdf", category: "pdm" })
    .send(PDF_V1);
  expect(uploadRes.status).toBe(201);
  const uploaded = sourceDocumentSchema.parse(uploadRes.body);

  const docs = await listSourceDocuments(dbs.apiDb, createdSubjectId);
  const draft = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildProposal({
      targetSubjectId: createdSubjectId,
      docId: uploaded.id,
      docVersionId: uploaded.versionId,
      sequenceTitle: input.sequenceTitle,
    }),
    sourceSetHash: computeSourceSetHashFromRecords(docs),
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [uploaded.versionId],
  });

  const approveRes = await request(app)
    .post(`/api/curriculum/versions/${draft.id}/approve`)
    .set("Cookie", cookieA)
    .send({ note: "Approbation v1" });
  expect(approveRes.status).toBe(200);
  curriculumApprovalResponseSchema.parse(approveRes.body);

  return {
    subjectId: createdSubjectId,
    sourceId: uploaded.id,
    v1Id: draft.id,
    sequenceId: await resolveFirstSequenceId(draft.id),
  };
}

async function replaceAndApproveVersion(input: {
  targetSubjectId: string;
  targetSourceId: string;
  filename: string;
  pdfBytes: Buffer;
  sequenceTitle: string;
  approvalNote: string;
  reReviewMarkers?: readonly DownstreamReReviewMarker[];
}): Promise<string> {
  const replaceRes = await request(app)
    .post(`/api/curriculum/sources/${input.targetSourceId}/replace`)
    .set("Cookie", cookieA)
    .set("Content-Type", "application/pdf")
    .query({ filename: input.filename, category: "pdm" })
    .send(input.pdfBytes);
  expect(replaceRes.status).toBe(201);
  const replacedDoc = sourceDocumentSchema.parse(replaceRes.body);

  const docs = await listSourceDocuments(dbs.apiDb, input.targetSubjectId);
  const draft = await createCurriculumDraft(dbs.apiDb, {
    proposal: buildProposal({
      targetSubjectId: input.targetSubjectId,
      docId: input.targetSourceId,
      docVersionId: replacedDoc.versionId,
      sequenceTitle: input.sequenceTitle,
    }),
    sourceSetHash: computeSourceSetHashFromRecords(docs),
    actorId: formateurA.sub,
    sourceDocumentVersionIds: [replacedDoc.versionId],
  });

  if (input.reReviewMarkers) {
    await approveCurriculumVersion(dbs.apiDb, {
      versionId: draft.id,
      actorId: formateurA.sub,
      note: input.approvalNote,
      reReviewMarkers: input.reReviewMarkers,
    });
  } else {
    const approveRes = await request(app)
      .post(`/api/curriculum/versions/${draft.id}/approve`)
      .set("Cookie", cookieA)
      .send({ note: input.approvalNote });
    expect(approveRes.status).toBe(200);
    curriculumApprovalResponseSchema.parse(approveRes.body);
  }

  return draft.id;
}

async function insertSessionTemplate(input: {
  subjectId: string;
  curriculumVersionId: string;
  sequenceId: string;
  code: string;
  title: string;
}): Promise<string> {
  const inserted = await dbs.apiDb
    .insert(sessionTemplates)
    .values({
      subjectId: input.subjectId,
      curriculumVersionId: input.curriculumVersionId,
      sequenceId: input.sequenceId,
      sourceSeanceId: null,
      code: input.code,
      title: input.title,
      description: null,
      plannedMinutes: 90,
      deliveryType: "mixed",
      createdBy: formateurA.sub,
    })
    .returning({ id: sessionTemplates.id });
  const row = inserted[0];
  if (!row) throw new Error("failed to insert session template fixture");
  return row.id;
}

beforeAll(async () => {
  dbs = createFourRoleTestDbs();
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-4b3-rereview-"));

  const suffix = randomUUID().slice(0, 8);
  formateurA = await createTestUser(dbs.ownerDb, {
    name: "Formateur A Marker",
    username: `formateur-4b3-a-${suffix}`,
    password: "password-4b3-a",
    role: "formateur",
  });
  formateurB = await createTestUser(dbs.ownerDb, {
    name: "Formateur B Marker",
    username: `formateur-4b3-b-${suffix}`,
    password: "password-4b3-b",
    role: "formateur",
  });
  apprenant = await createTestUser(dbs.ownerDb, {
    name: "Apprenant Marker",
    username: `apprenant-4b3-${suffix}`,
    password: "password-4b3-learner",
    role: "apprenant",
  });

  app = createApp({
    env: { ...apiEnv, MAX_UPLOAD_BYTES: 8192, STORAGE_ROOT: storageRoot },
    db: dbs.apiDb,
    logger: pino({ level: "silent" }),
  });

  cookieA = await login(app, formateurA.username, "password-4b3-a");
  cookieB = await login(app, formateurB.username, "password-4b3-b");
  learnerCookie = await login(app, apprenant.username, "password-4b3-learner");

  const primary = await seedSubjectWithApprovedV1({
    codePrefix: "T08M1",
    sequenceTitle: "Séquence initiale v1",
  });
  subjectId = primary.subjectId;
  sourceId = primary.sourceId;
  v1Id = primary.v1Id;
  v1SequenceId = primary.sequenceId;

  // Seed two session templates pinned to v1 on the primary subject.
  v1Template1Id = await insertSessionTemplate({
    subjectId,
    curriculumVersionId: v1Id,
    sequenceId: v1SequenceId,
    code: "S01-DIAG",
    title: "Séance 1 — Diagnostic poste",
  });
  v1Template2Id = await insertSessionTemplate({
    subjectId,
    curriculumVersionId: v1Id,
    sequenceId: v1SequenceId,
    code: "S02-ALIM",
    title: "Séance 2 — Tests alimentation",
  });

  // Seed an independent second subject with its own v1 template to prove zero cross-subject leakage.
  const secondary = await seedSubjectWithApprovedV1({
    codePrefix: "T08M2",
    sequenceTitle: "Séquence autre matière",
  });
  otherSubjectId = secondary.subjectId;
  otherSubjectTemplateId = await insertSessionTemplate({
    subjectId: otherSubjectId,
    curriculumVersionId: secondary.v1Id,
    sequenceId: secondary.sequenceId,
    code: "OTHER-S1",
    title: "Séance autre matière",
  });

  // Create and approve an instructor amendment pinned to v1 on the primary subject.
  const createAmendRes = await request(app)
    .post(`/api/curriculum/subjects/${subjectId}/amendments`)
    .set("Cookie", cookieA)
    .send({
      pinnedCurriculumVersionId: v1Id,
      kind: "practical_activity",
      title: "Atelier pratique alimentation",
      reason: "Adapter au matériel réel du laboratoire.",
      content: "Utiliser les blocs d'alimentation de test de l'atelier B.",
      affectedSessions: [
        {
          scopeType: "sequence",
          moduleCode: "M1",
          sequenceCode: "SEQ1",
          label: "M1 — SEQ1",
        },
      ],
      visibility: "formateur",
    });
  expect(createAmendRes.status).toBe(201);
  amendmentId = amendmentResponseSchema.parse(createAmendRes.body).amendment.id;

  const submitAmendRes = await request(app)
    .post(`/api/curriculum/amendments/${amendmentId}/submit`)
    .set("Cookie", cookieA)
    .send({});
  expect(submitAmendRes.status).toBe(200);

  const approveAmendRes = await request(app)
    .post(`/api/curriculum/amendments/${amendmentId}/approve`)
    .set("Cookie", cookieA)
    .send({ reviewNote: "Approuvé pour v1" });
  expect(approveAmendRes.status).toBe(200);

  // Replace source and approve v2 (changing sequence title so structural, amendment, AND
  // session_template markers all fire atomically in the same transaction).
  v2Id = await replaceAndApproveVersion({
    targetSubjectId: subjectId,
    targetSourceId: sourceId,
    filename: "PDM-v2.pdf",
    pdfBytes: PDF_V2,
    sequenceTitle: "Séquence révisée v2",
    approvalNote: "Approbation v2",
  });
});

afterAll(async () => {
  await dbs.close();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("Slice 4B.3 — Ticket 05 sessionTemplateReReviewMarker & template_re_review_acknowledged", () => {
  it("flags v1-pinned session templates atomically on v1 -> v2 supersession while preserving original pins and Ticket 05 markers", async () => {
    const listRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
      .set("Cookie", cookieA)
      .query({ toVersionId: v2Id });
    expect(listRes.status).toBe(200);
    const { flags } = reReviewFlagListResponseSchema.parse(listRes.body);

    const templateFlags = flags.filter((flag) => flag.targetType === "session_template");
    expect(templateFlags).toHaveLength(2);
    expect(templateFlags.map((flag) => flag.sessionTemplateId).sort()).toEqual(
      [v1Template1Id, v1Template2Id].sort(),
    );

    const expectedMetaById = new Map([
      [v1Template1Id, { code: "S01-DIAG", title: "Séance 1 — Diagnostic poste" }],
      [v1Template2Id, { code: "S02-ALIM", title: "Séance 2 — Tests alimentation" }],
    ]);

    for (const flag of templateFlags) {
      expect(flag.targetId).toBeNull();
      expect(flag.targetKey).toBe(`session_template:${flag.sessionTemplateId}`);
      expect(flag.scopePolicy).toBe("future_sessions_only");
      expect(flag.status).toBe("pending_re_review");
      expect(flag.fromVersionId).toBe(v1Id);
      expect(flag.fromVersionNumber).toBe(1);
      expect(flag.toVersionId).toBe(v2Id);
      expect(flag.toVersionNumber).toBe(2);

      const expected = expectedMetaById.get(flag.sessionTemplateId ?? "");
      expect(flag.diffDetails.templateCode).toBe(expected?.code);
      expect(flag.diffDetails.templateTitle).toBe(expected?.title);
      expect(flag.diffDetails.sequenceId).toBe(v1SequenceId);
      expect(flag.diffDetails.sequenceCode).toBe("SEQ1");
      expect(flag.diffDetails.sequenceTitle).toBe("Séquence initiale v1");
      expect(flag.diffDetails.pinnedCurriculumVersionId).toBe(v1Id);
      expect(flag.diffDetails.pinnedCurriculumVersionNumber).toBe(1);
    }

    // Zero cross-subject template flags emitted.
    expect(templateFlags.some((flag) => flag.sessionTemplateId === otherSubjectTemplateId)).toBe(
      false,
    );

    // Structural and amendment flags from Ticket 05 remain intact and properly shaped.
    const structuralFlags = flags.filter((flag) => flag.targetType === "sequence");
    expect(structuralFlags).toHaveLength(1);
    expect(structuralFlags[0]?.targetId).toBeNull();
    expect(structuralFlags[0]?.sessionTemplateId).toBeNull();

    const amendmentFlags = flags.filter((flag) => flag.targetType === "amendment");
    expect(amendmentFlags).toHaveLength(1);
    expect(amendmentFlags[0]?.targetId).toBe(amendmentId);
    expect(amendmentFlags[0]?.sessionTemplateId).toBeNull();

    // Templates retain their original historical v1 curriculum_version_id pin unchanged.
    const storedTemplates = await dbs.ownerDb
      .select({
        id: sessionTemplates.id,
        curriculumVersionId: sessionTemplates.curriculumVersionId,
      })
      .from(sessionTemplates)
      .where(eq(sessionTemplates.subjectId, subjectId));
    expect(storedTemplates).toHaveLength(2);
    for (const tpl of storedTemplates) {
      expect(tpl.curriculumVersionId).toBe(v1Id);
    }
  });

  it("resolves session_template flags strictly via template_re_review_acknowledged with ADR-09 audit metadata, while keeping structural and amendment rules intact", async () => {
    const listRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
      .set("Cookie", cookieA)
      .query({ toVersionId: v2Id });
    expect(listRes.status).toBe(200);
    const { flags } = reReviewFlagListResponseSchema.parse(listRes.body);

    const templateFlag = flags.find(
      (flag) => flag.targetType === "session_template" && flag.sessionTemplateId === v1Template1Id,
    );
    const secondTemplateFlag = flags.find(
      (flag) => flag.targetType === "session_template" && flag.sessionTemplateId === v1Template2Id,
    );
    const structuralFlag = flags.find((flag) => flag.targetType === "sequence");
    const amendmentFlag = flags.find((flag) => flag.targetType === "amendment");
    if (!templateFlag || !secondTemplateFlag || !structuralFlag || !amendmentFlag) {
      throw new Error("expected template, structural, and amendment flags");
    }

    // Blank/whitespace and > 2000-char resolution notes rejected at API edge (400) and direct service call (400).
    for (const invalidNote of ["   ", "x".repeat(2001)]) {
      const invalidRes = await request(app)
        .post(`/api/curriculum/re-review-flags/${templateFlag.id}/resolve`)
        .set("Cookie", cookieA)
        .send({ resolutionNote: invalidNote });
      expect(invalidRes.status).toBe(400);
      expect(errorEnvelopeSchema.parse(invalidRes.body).error.code).toBe("VALIDATION_FAILED");

      await expect(
        resolveReReviewFlag(dbs.apiDb, {
          flagId: templateFlag.id,
          actorId: formateurA.sub,
          resolutionNote: invalidNote,
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof AppError && err.status === 400 && err.code === "VALIDATION_FAILED",
      );
    }

    // Resolve session_template flag -> template_re_review_acknowledged.
    const resolveTplRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${templateFlag.id}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "  Plan vérifié après passage en v2.  " });
    expect(resolveTplRes.status).toBe(200);
    const resolvedTpl = resolveReReviewFlagResponseSchema.parse(resolveTplRes.body).flag;
    expect(resolvedTpl.status).toBe("resolved");
    expect(resolvedTpl.targetType).toBe("session_template");
    expect(resolvedTpl.targetId).toBeNull();
    expect(resolvedTpl.sessionTemplateId).toBe(v1Template1Id);
    expect(resolvedTpl.resolutionTrigger).toBe("template_re_review_acknowledged");
    expect(resolvedTpl.resolutionRefId).toBeNull();
    expect(resolvedTpl.resolvedBy).toBe(formateurA.sub);
    expect(resolvedTpl.resolvedAt).not.toBeNull();
    expect(resolvedTpl.resolutionNote).toBe("Plan vérifié après passage en v2.");

    // Verify ADR-09 §1.2 re_review_flag_resolved audit event metadata.
    const auditRows = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "re_review_flag_resolved"),
          eq(auditEvents.targetType, "curriculum_re_review_flag"),
          eq(auditEvents.targetId, templateFlag.id),
        ),
      );
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.metadata).toEqual({
      subjectId,
      fromVersionId: v1Id,
      toVersionId: v2Id,
      targetType: "session_template",
      sessionTemplateId: v1Template1Id,
      targetKey: `session_template:${v1Template1Id}`,
      resolutionTrigger: "template_re_review_acknowledged",
      resolutionNote: "Plan vérifié après passage en v2.",
    });

    // Re-resolving an already resolved flag fails 409 CONFLICT.
    const repeatRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${templateFlag.id}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "Tentative doublon" });
    expect(repeatRes.status).toBe(409);
    expect(errorEnvelopeSchema.parse(repeatRes.body).error.code).toBe("CONFLICT");

    // DB constraint rejects resolving a session_template flag with structural_acknowledged.
    await expect(
      dbs.ownerDb
        .update(curriculumReReviewFlags)
        .set({
          status: "resolved",
          resolutionTrigger: "structural_acknowledged",
          resolvedBy: formateurA.sub,
          resolvedAt: sql`now()`,
          resolutionNote: "Tentative contournement",
        })
        .where(eq(curriculumReReviewFlags.id, secondTemplateFlag.id)),
    ).rejects.toThrow();

    // Structural flag continues resolving via structural_acknowledged (untouched Ticket 05 rule)
    // and its audit metadata does not include sessionTemplateId.
    const resolveStructRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${structuralFlag.id}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "Changement structurel pris en compte." });
    expect(resolveStructRes.status).toBe(200);
    const resolvedStruct = resolveReReviewFlagResponseSchema.parse(resolveStructRes.body).flag;
    expect(resolvedStruct.resolutionTrigger).toBe("structural_acknowledged");
    expect(resolvedStruct.sessionTemplateId).toBeNull();
    expect(resolvedStruct.targetId).toBeNull();

    const structAuditRows = await dbs.ownerDb
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, "re_review_flag_resolved"),
          eq(auditEvents.targetType, "curriculum_re_review_flag"),
          eq(auditEvents.targetId, structuralFlag.id),
        ),
      );
    expect(structAuditRows).toHaveLength(1);
    expect(structAuditRows[0]?.metadata).not.toHaveProperty("sessionTemplateId");

    // Amendment flag continues refusing manual resolution (untouched Ticket 05 rule).
    const resolveAmendRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${amendmentFlag.id}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "Ne doit pas passer" });
    expect(resolveAmendRes.status).toBe(409);
    expect(errorEnvelopeSchema.parse(resolveAmendRes.body).error.code).toBe("CONFLICT");
  });

  it("enforces authentication, guessed-ID anti-enumeration, Formateur ownership, and role isolation on template re-review flags", async () => {
    const listRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
      .set("Cookie", cookieA)
      .query({ toVersionId: v2Id });
    expect(listRes.status).toBe(200);
    const pendingTemplateFlag = reReviewFlagListResponseSchema
      .parse(listRes.body)
      .flags.find(
        (flag) => flag.targetType === "session_template" && flag.status === "pending_re_review",
      );
    if (!pendingTemplateFlag) {
      throw new Error("expected a pending session_template flag");
    }

    const unauthResolveRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${pendingTemplateFlag.id}/resolve`)
      .send({ resolutionNote: "Unauthenticated attempt" });
    expect(unauthResolveRes.status).toBe(401);
    expect(errorEnvelopeSchema.parse(unauthResolveRes.body).error.code).toBe("UNAUTHENTICATED");

    const guessedFlagRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${randomUUID()}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "Guessed flag ID" });
    expect(guessedFlagRes.status).toBe(403);
    expect(errorEnvelopeSchema.parse(guessedFlagRes.body).error.code).toBe(
      "RESOURCE_NOT_ACCESSIBLE",
    );

    const otherListRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
      .set("Cookie", cookieB);
    expect(otherListRes.status).toBe(403);
    expect(errorEnvelopeSchema.parse(otherListRes.body).error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    const otherResolveRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${pendingTemplateFlag.id}/resolve`)
      .set("Cookie", cookieB)
      .send({ resolutionNote: "IDOR attempt" });
    expect(otherResolveRes.status).toBe(403);
    expect(errorEnvelopeSchema.parse(otherResolveRes.body).error.code).toBe(
      "RESOURCE_NOT_ACCESSIBLE",
    );

    const learnerResolveRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${pendingTemplateFlag.id}/resolve`)
      .set("Cookie", learnerCookie)
      .send({ resolutionNote: "Learner attempt" });
    expect(learnerResolveRes.status).toBe(403);
    expect(errorEnvelopeSchema.parse(learnerResolveRes.body).error.code).toBe(
      "RESOURCE_NOT_ACCESSIBLE",
    );
  });

  it("flags only fromVersionId-pinned templates on v2 -> v3 supersession and deduplicates duplicate template drafts on v3 -> v4", async () => {
    const v2SequenceId = await resolveFirstSequenceId(v2Id);
    const v2TemplateId = await insertSessionTemplate({
      subjectId,
      curriculumVersionId: v2Id,
      sequenceId: v2SequenceId,
      code: "S03-V2",
      title: "Séance créée sous v2",
    });

    const v3Id = await replaceAndApproveVersion({
      targetSubjectId: subjectId,
      targetSourceId: sourceId,
      filename: "PDM-v3.pdf",
      pdfBytes: PDF_V3,
      sequenceTitle: "Séquence révisée v3",
      approvalNote: "Approbation v3",
    });

    const v3FlagsRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
      .set("Cookie", cookieA)
      .query({ toVersionId: v3Id });
    expect(v3FlagsRes.status).toBe(200);
    const v3TemplateFlags = reReviewFlagListResponseSchema
      .parse(v3FlagsRes.body)
      .flags.filter((flag) => flag.targetType === "session_template");

    expect(v3TemplateFlags).toHaveLength(1);
    expect(v3TemplateFlags[0]?.sessionTemplateId).toBe(v2TemplateId);
    expect(v3TemplateFlags[0]?.fromVersionId).toBe(v2Id);
    expect(v3TemplateFlags[0]?.toVersionId).toBe(v3Id);
    expect(v3TemplateFlags[0]?.fromVersionNumber).toBe(2);
    expect(v3TemplateFlags[0]?.toVersionNumber).toBe(3);

    // ADR-07 §4.10 deduplication: duplicate template drafts emitted in one transition collapse to 1 row.
    const v3SequenceId = await resolveFirstSequenceId(v3Id);
    const v3TemplateId = await insertSessionTemplate({
      subjectId,
      curriculumVersionId: v3Id,
      sequenceId: v3SequenceId,
      code: "S04-V3",
      title: "Séance créée sous v3",
    });

    const v4Id = await replaceAndApproveVersion({
      targetSubjectId: subjectId,
      targetSourceId: sourceId,
      filename: "PDM-v4.pdf",
      pdfBytes: PDF_V4,
      sequenceTitle: "Séquence révisée v4",
      approvalNote: "Approbation v4 (dedupe)",
      reReviewMarkers: [sessionTemplateReReviewMarker, sessionTemplateReReviewMarker],
    });

    const v4FlagsRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
      .set("Cookie", cookieA)
      .query({ toVersionId: v4Id });
    expect(v4FlagsRes.status).toBe(200);
    const v4TemplateFlags = reReviewFlagListResponseSchema
      .parse(v4FlagsRes.body)
      .flags.filter((flag) => flag.targetType === "session_template");

    expect(v4TemplateFlags).toHaveLength(1);
    expect(v4TemplateFlags[0]?.sessionTemplateId).toBe(v3TemplateId);
    expect(v4TemplateFlags[0]?.fromVersionId).toBe(v3Id);
    expect(v4TemplateFlags[0]?.toVersionId).toBe(v4Id);
  });
});
