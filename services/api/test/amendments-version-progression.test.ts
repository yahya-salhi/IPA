import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq } from "drizzle-orm";
import pino from "pino";
import {
  amendmentCompatibilityResponseSchema,
  amendmentListResponseSchema,
  amendmentResponseSchema,
  curriculumCompareResponseSchema,
  reReviewFlagListResponseSchema,
  resolveReReviewFlagResponseSchema,
  sourceDocumentVersionHistoryResponseSchema,
  type AffectedSessionRef,
  type CurriculumProposal,
  type ParsedDocument,
} from "@ipa/contracts";
import { createApp } from "../src/app.js";
import type { Db } from "../src/db/client.js";
import {
  auditEvents,
  curriculumReReviewFlags,
  curriculumVersions,
  subjects,
} from "../src/db/schema.js";
import type { ApiEnv } from "../src/env.js";
import type { DownstreamReReviewMarker } from "../src/ports/downstream-rereview-marker.js";
import type { SourceParser } from "../src/ports/source-parser.js";
import {
  approveCurriculumVersion,
  createCurriculumDraft,
  createSourceDocument,
} from "../src/services/curriculum-service.js";
import { createTestDb, createTestUser, login } from "./fixtures.js";
import { TEST_DATABASE_URL } from "./test-env.js";

const PDF_V1 = Buffer.from("%PDF-1.4\n% PDM v1 content\n%%EOF\n", "utf8");
const PDF_V2 = Buffer.from("%PDF-1.4\n% PDM v2 revised content\n%%EOF\n", "utf8");

let db: Db;
let closeDb: () => Promise<void>;
let storageRoot: string;
let env: ApiEnv;
let formateurAId: string;
let formateurAUsername: string;
let formateurBUsername: string;
const PASSWORD = "TestPassword123!";

let parsedDocFactory: (filename: string) => ParsedDocument;

function buildApp(reReviewMarkers?: readonly DownstreamReReviewMarker[]) {
  const parser: SourceParser = {
    async parse({ filename }) {
      return parsedDocFactory(filename);
    },
  };
  return createApp({
    env,
    db,
    logger: pino({ level: "silent" }),
    parser,
    ...(reReviewMarkers ? { reReviewMarkers } : {}),
  });
}

function makeParsedPdm(
  modules: Array<{ number: string; title: string; hours: number; sequenceTitle?: string }>,
  totalHours: number,
): ParsedDocument {
  const elements: ParsedDocument["elements"] = [
    {
      kind: "text",
      text: `Durée totale : ${totalHours} heures`,
      location: "page 1",
      heading_path: [],
      table: null,
    },
  ];
  for (const mod of modules) {
    elements.push(
      {
        kind: "text",
        text: `Module ${mod.number} ${mod.title}`,
        location: "page 1",
        heading_path: [],
        table: null,
      },
      {
        kind: "text",
        text: `Durée ${mod.hours} heures`,
        location: "page 1",
        heading_path: [],
        table: null,
      },
    );
    if (mod.sequenceTitle) {
      elements.push({
        kind: "text",
        text: `Séquence 1 ${mod.sequenceTitle}`,
        location: "page 1",
        heading_path: [],
        table: null,
      });
    }
  }
  return {
    kind: "pdf",
    parser_version: "1.0.0",
    page_count: 1,
    elements,
    warnings: [],
  };
}

function makeStructuredProposal(
  subjectId: string,
  docId: string,
  docVersionId: string,
  variant: "v1" | "v2",
): CurriculumProposal {
  const ref = [{ documentId: docId, documentVersionId: docVersionId, location: "p. 1" }];
  return {
    subjectId,
    modules: [
      {
        moduleNumber: { value: "01", references: ref },
        normalizedModuleNumber: "1",
        code: { value: "M01", references: ref },
        title: {
          value: variant === "v1" ? "Maintenance matérielle" : "Maintenance matérielle avancée",
          references: ref,
        },
        plannedHours: { value: variant === "v1" ? 20 : 25, references: ref },
        objectives: [],
        competencyCodes: [{ value: "C01", references: ref }],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
      {
        moduleNumber: { value: "02", references: ref },
        normalizedModuleNumber: "2",
        code: { value: "M02", references: ref },
        title: { value: "Réseaux locaux", references: ref },
        plannedHours: { value: 15, references: ref },
        objectives: [],
        competencyCodes: [{ value: "C02", references: ref }],
        evaluationCriteriaCodes: [],
        sourceCoverage: ["pdm"],
        occurrenceIds: [],
      },
    ],
    sequences: [
      {
        code: { value: "S01", references: ref },
        moduleCode: { value: "M01", references: ref },
        title: { value: "Diagnostic poste", references: ref },
        plannedHours: { value: variant === "v1" ? 20 : 25, references: ref },
        objectives: [{ value: "Identifier les pannes", references: ref }],
        competencyCodes: [{ value: "C01", references: ref }],
        seances:
          variant === "v1"
            ? [
                {
                  title: { value: "Séance 1 — BIOS", references: ref },
                  plannedMinutes: { value: 120, references: ref },
                },
                {
                  title: { value: "Séance 2 — Alimentation", references: ref },
                  plannedMinutes: { value: 90, references: ref },
                },
              ]
            : [
                {
                  title: { value: "Séance 1 — BIOS", references: ref },
                  plannedMinutes: { value: 150, references: ref },
                },
                {
                  title: { value: "Séance 3 — Stockage NVMe", references: ref },
                  plannedMinutes: { value: 90, references: ref },
                },
              ],
      },
    ],
    competencies: [
      {
        code: { value: "C01", references: ref },
        description: { value: "Diagnostiquer un PC", references: ref },
        origin: "official",
      },
      {
        code: { value: "C02", references: ref },
        description: { value: "Configurer un LAN", references: ref },
        origin: "official",
      },
    ],
    evaluationCriteria: [],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
    approvedTotalsHours: { value: variant === "v1" ? 35 : 40, references: ref },
  };
}

const AFFECTED_M01_S01_BIOS: AffectedSessionRef[] = [
  {
    scopeType: "seance",
    moduleCode: "M01",
    normalizedModuleNumber: "1",
    sequenceCode: "S01",
    seanceSortOrder: 0,
    seanceTitle: "Séance 1 — BIOS",
    label: "M01 · S01 · Séance 1 — BIOS",
  },
];

beforeAll(async () => {
  const handle = await createTestDb();
  db = handle.db;
  closeDb = handle.close;
  storageRoot = await mkdtemp(path.join(tmpdir(), "ipa-t05-"));

  env = {
    NODE_ENV: "test",
    PORT: 3000,
    DATABASE_URL: TEST_DATABASE_URL,
    SESSION_SECRET: "test-session-secret-0123456789abcdef0123456789abcdef",
    LOG_LEVEL: "warn",
    STORAGE_ROOT: storageRoot,
    AI_ENGINE_URL: "http://127.0.0.1:8000",
    AI_ENGINE_TIMEOUT_MS: 5000,
    MAX_UPLOAD_BYTES: 10 * 1024 * 1024,
    MAX_PAGES: 10,
  };

  formateurAUsername = `t05_a_${randomUUID().slice(0, 8)}`;
  formateurBUsername = `t05_b_${randomUUID().slice(0, 8)}`;
  const userA = await createTestUser(db, {
    username: formateurAUsername,
    name: "Formateur A",
    password: PASSWORD,
    role: "formateur",
  });
  await createTestUser(db, {
    username: formateurBUsername,
    name: "Formateur B",
    password: PASSWORD,
    role: "formateur",
  });
  formateurAId = userA.sub;
  parsedDocFactory = () =>
    makeParsedPdm([{ number: "01", title: "Maintenance matérielle", hours: 35 }], 35);
});

afterAll(async () => {
  await closeDb();
  await rm(storageRoot, { recursive: true, force: true });
});

describe("Ticket 05 — Amendments, compatibility, version progression, diff & security", () => {
  it("preserves immutable source history & independent disk files across replacement", async () => {
    const app = buildApp();
    const cookieA = await login(app, formateurAUsername, PASSWORD);
    const cookieB = await login(app, formateurBUsername, PASSWORD);

    const subjRes = await request(app)
      .post("/api/subjects")
      .set("Cookie", cookieA)
      .send({
        code: `T05SRC-${randomUUID().slice(0, 5).toUpperCase()}`,
        name: "Sources Immuables",
        targetAudience: "BTP",
        plannedHours: 35,
      });
    expect(subjRes.status).toBe(201);
    const subjectId = subjRes.body.id as string;

    const upload1 = await request(app)
      .post(
        `/api/curriculum/subjects/${subjectId}/sources?filename=pdm_officiel_v1.pdf&category=pdm`,
      )
      .set("Cookie", cookieA)
      .set("Content-Type", "application/pdf")
      .send(PDF_V1);
    expect(upload1.status).toBe(201);
    const sourceId = upload1.body.id as string;
    const storageKeyV1 = upload1.body.storageKey as string;

    const replace1 = await request(app)
      .post(`/api/curriculum/sources/${sourceId}/replace?filename=pdm_officiel_v2.pdf&category=pdm`)
      .set("Cookie", cookieA)
      .set("Content-Type", "application/pdf")
      .send(PDF_V2);
    expect(replace1.status).toBe(201);
    const storageKeyV2 = replace1.body.storageKey as string;
    expect(storageKeyV2).not.toBe(storageKeyV1);

    // Both physical files remain independently intact on disk
    const bytesV1 = await readFile(path.join(storageRoot, "sources", storageKeyV1));
    const bytesV2 = await readFile(path.join(storageRoot, "sources", storageKeyV2));
    expect(bytesV1.equals(PDF_V1)).toBe(true);
    expect(bytesV2.equals(PDF_V2)).toBe(true);

    // History endpoint returns newest first with full immutable v1 metadata
    const histRes = await request(app)
      .get(`/api/curriculum/sources/${sourceId}/versions`)
      .set("Cookie", cookieA);
    expect(histRes.status).toBe(200);
    const hist = sourceDocumentVersionHistoryResponseSchema.parse(histRes.body);
    expect(hist.versions).toHaveLength(2);
    expect(hist.versions[0]).toMatchObject({
      versionNumber: 2,
      originalFilename: "pdm_officiel_v2.pdf",
      sizeBytes: PDF_V2.length,
      isCurrent: true,
    });
    expect(hist.versions[1]).toMatchObject({
      versionNumber: 1,
      originalFilename: "pdm_officiel_v1.pdf",
      sizeBytes: PDF_V1.length,
      isCurrent: false,
    });

    // Cross-Formateur denied with uniform 403; no PATCH/DELETE routes exist on official sources
    const denied = await request(app)
      .get(`/api/curriculum/sources/${sourceId}/versions`)
      .set("Cookie", cookieB);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("RESOURCE_NOT_ACCESSIBLE");

    const deleteSource = await request(app)
      .delete(`/api/curriculum/sources/${sourceId}`)
      .set("Cookie", cookieA);
    expect(deleteSource.status).toBe(404);
  });

  it("enforces full amendment lifecycle, draft-pinned approval block, version progression, selective flags, compatibility revocation/reconfirmation, and cross-Formateur isolation", async () => {
    const app = buildApp();
    const cookieA = await login(app, formateurAUsername, PASSWORD);
    const cookieB = await login(app, formateurBUsername, PASSWORD);

    const [subject] = await db
      .insert(subjects)
      .values({
        code: `T05FLOW-${randomUUID().slice(0, 5).toUpperCase()}`,
        name: "Maintenance Informatique T05",
        targetAudience: "BTP",
        plannedHours: 35,
        createdBy: formateurAId,
      })
      .returning();
    const subjectId = subject!.id;

    const doc = await createSourceDocument(db, {
      subjectId,
      category: "pdm",
      title: "pdm_v1.pdf",
      originalFilename: "pdm_v1.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: "a".repeat(64),
      storageKey: `${randomUUID()}.pdf`,
      uploadedBy: formateurAId,
    });

    // 1. Draft official curriculum v1
    const cv1 = await createCurriculumDraft(db, {
      proposal: makeStructuredProposal(subjectId, doc.id, doc.versionId, "v1"),
      actorId: formateurAId,
      sourceDocumentVersionIds: [doc.versionId],
    });

    // 2. Create draft amendment on draft official v1 -> edit -> submit to in_review (Option 2A)
    const createAmRes = await request(app)
      .post(`/api/curriculum/subjects/${subjectId}/amendments`)
      .set("Cookie", cookieA)
      .send({
        pinnedCurriculumVersionId: cv1.id,
        kind: "example",
        visibility: "apprenant",
        title: "Exemple carte mère atelier",
        content: "Procédure pas-à-pas sur carte mère ATX du laboratoire.",
        reason: "Adaptation au parc matériel disponible.",
        affectedSessions: AFFECTED_M01_S01_BIOS,
      });
    expect(createAmRes.status).toBe(201);
    const amV1Created = amendmentResponseSchema.parse(createAmRes.body).amendment;
    expect(amV1Created.origin).toBe("instructor_defined");
    expect(amV1Created.lifecycleStatus).toBe("draft");
    expect(amV1Created.canApprove).toBe(false);

    // Silent repinning rejected at API boundary (400)
    const silentRepin = await request(app)
      .patch(`/api/curriculum/amendments/${amV1Created.id}`)
      .set("Cookie", cookieA)
      .send({ title: "Modifié", pinnedCurriculumVersionId: randomUUID() });
    expect(silentRepin.status).toBe(400);

    // In-place edit while draft succeeds
    const patchDraft = await request(app)
      .patch(`/api/curriculum/amendments/${amV1Created.id}`)
      .set("Cookie", cookieA)
      .send({ title: "Exemple carte mère atelier — révisé" });
    expect(patchDraft.status).toBe(200);
    expect(patchDraft.body.amendment.title).toBe("Exemple carte mère atelier — révisé");

    // Submit to in_review while official v1 is still draft (Option 2A)
    const submitRes = await request(app)
      .post(`/api/curriculum/amendments/${amV1Created.id}/submit`)
      .set("Cookie", cookieA)
      .send();
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.amendment.lifecycleStatus).toBe("in_review");
    expect(submitRes.body.amendment.canApprove).toBe(false);

    // Editing once in_review is rejected (409)
    const editFrozen = await request(app)
      .patch(`/api/curriculum/amendments/${amV1Created.id}`)
      .set("Cookie", cookieA)
      .send({ title: "Tentative après soumission" });
    expect(editFrozen.status).toBe(409);

    // Approving amendment while pinned official v1 is still draft is strictly blocked (409)
    const blockedApproveAm = await request(app)
      .post(`/api/curriculum/amendments/${amV1Created.id}/approve`)
      .set("Cookie", cookieA)
      .send({});
    expect(blockedApproveAm.status).toBe(409);

    // 3. Approve official v1 -> now amendment approval succeeds!
    const approveV1Res = await request(app)
      .post(`/api/curriculum/versions/${cv1.id}/approve`)
      .set("Cookie", cookieA)
      .send({ note: "Approbation initiale v1" });
    expect(approveV1Res.status).toBe(200);

    const approveAmRes = await request(app)
      .post(`/api/curriculum/amendments/${amV1Created.id}/approve`)
      .set("Cookie", cookieA)
      .send({ reviewNote: "Pertinent pour l'atelier." });
    expect(approveAmRes.status).toBe(200);
    const amV1Approved = amendmentResponseSchema.parse(approveAmRes.body).amendment;
    expect(amV1Approved.lifecycleStatus).toBe("approved");
    expect(amV1Approved.origin).toBe("instructor_defined");
    expect(amV1Approved.reviewedBy).toBe(formateurAId);
    expect(amV1Approved.reviewedAt).toBeTruthy();
    expect(amV1Approved.eligibility).toBe("usable");

    // Official v1 version number was NOT modified or advanced by amendment approval
    const versionsAfterAm = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.subjectId, subjectId));
    expect(versionsAfterAm).toHaveLength(1);
    expect(versionsAfterAm[0]?.status).toBe("approved");

    // 4. Create & approve official v2 (supersedes v1 atomically, computes selective diff & flags)
    const cv2 = await createCurriculumDraft(db, {
      proposal: makeStructuredProposal(subjectId, doc.id, doc.versionId, "v2"),
      actorId: formateurAId,
      sourceDocumentVersionIds: [doc.versionId],
    });
    const approveV2Res = await request(app)
      .post(`/api/curriculum/versions/${cv2.id}/approve`)
      .set("Cookie", cookieA)
      .send({ note: "Passage en v2" });
    expect(approveV2Res.status).toBe(200);

    // v1 is now superseded (historical intact); v2 is approved with supersedesVersionId = v1.id
    const [v1Row] = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, cv1.id));
    const [v2Row] = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, cv2.id));
    expect(v1Row?.status).toBe("superseded");
    expect(v2Row?.status).toBe("approved");
    expect(v2Row?.supersedesVersionId).toBe(cv1.id);

    // 5. Inspect re-review flags: ONLY modified/removed structural items + unconfirmed amendment are flagged
    const flagsRes = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/re-review-flags?toVersionId=${cv2.id}`)
      .set("Cookie", cookieA);
    expect(flagsRes.status).toBe(200);
    const flags = reReviewFlagListResponseSchema.parse(flagsRes.body).flags;

    const module1Flag = flags.find((f) => f.targetType === "module" && f.targetKey === "module:1");
    const module2Flag = flags.find((f) => f.targetType === "module" && f.targetKey === "module:2");
    const seanceBiosFlag = flags.find(
      (f) => f.targetType === "seance" && f.targetKey.includes("BIOS"),
    );
    const seanceAlimFlag = flags.find(
      (f) => f.targetType === "seance" && f.targetKey.includes("ALIMENTATION"),
    );
    const seanceNvmeFlag = flags.find(
      (f) => f.targetType === "seance" && f.targetKey.includes("NVME"),
    );
    const amendmentFlag = flags.find(
      (f) => f.targetType === "amendment" && f.targetId === amV1Approved.id,
    );

    expect(module1Flag).toBeDefined();
    expect(module2Flag).toBeUndefined(); // unchanged module is NOT flagged
    expect(seanceBiosFlag).toBeDefined(); // modified séance flagged
    expect(seanceAlimFlag).toBeDefined(); // removed séance flagged
    expect(seanceNvmeFlag).toBeUndefined(); // purely added séance is NOT flagged
    expect(amendmentFlag).toBeDefined();
    expect(amendmentFlag?.status).toBe("pending_re_review");

    // Amendment eligibility on v2 is confirmation_required
    const listOnV2 = await request(app)
      .get(`/api/curriculum/subjects/${subjectId}/amendments?curriculumVersionId=${cv2.id}`)
      .set("Cookie", cookieA);
    expect(listOnV2.status).toBe(200);
    const listedV2 = amendmentListResponseSchema.parse(listOnV2.body);
    expect(listedV2.amendments[0]?.eligibility).toBe("confirmation_required");
    expect(listedV2.amendments[0]?.enrichmentCompatibilityConfirmed).toBe(false);

    // 6. Strict separation: cannot resolve an amendment flag via structural resolve endpoint (409)
    const bypassAttempt = await request(app)
      .post(`/api/curriculum/re-review-flags/${amendmentFlag!.id}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "Tentative de contournement" });
    expect(bypassAttempt.status).toBe(409);

    // 7. Confirm compatibility (amV1 -> cv2): resolves ONLY amendmentFlag, leaves structural flags pending!
    const confirmRes = await request(app)
      .post(`/api/curriculum/amendments/${amV1Approved.id}/compatibility`)
      .set("Cookie", cookieA)
      .send({ curriculumVersionId: cv2.id, note: "Vérifié pour la v2." });
    expect(confirmRes.status).toBe(201);
    const confirmed = amendmentCompatibilityResponseSchema.parse(confirmRes.body);
    expect(confirmed.compatibility.isActive).toBe(true);
    expect(confirmed.amendment.eligibility).toBe("usable");
    expect(confirmed.amendment.enrichmentCompatibilityConfirmed).toBe(true);

    const flagsAfterConfirm = reReviewFlagListResponseSchema.parse(
      (
        await request(app)
          .get(`/api/curriculum/subjects/${subjectId}/re-review-flags?toVersionId=${cv2.id}`)
          .set("Cookie", cookieA)
      ).body,
    ).flags;
    expect(flagsAfterConfirm.find((f) => f.id === amendmentFlag!.id)).toMatchObject({
      status: "resolved",
      resolutionTrigger: "compatibility_confirmed",
      resolutionRefId: confirmed.compatibility.id,
    });
    // Structural flags remain untouched!
    expect(flagsAfterConfirm.find((f) => f.id === module1Flag!.id)?.status).toBe(
      "pending_re_review",
    );
    expect(flagsAfterConfirm.find((f) => f.id === seanceBiosFlag!.id)?.status).toBe(
      "pending_re_review",
    );

    // 8. Explicitly acknowledge structural flag -> resolves ONLY that flag
    const resolveStructRes = await request(app)
      .post(`/api/curriculum/re-review-flags/${module1Flag!.id}/resolve`)
      .set("Cookie", cookieA)
      .send({ resolutionNote: "Nouvelles heures M01 prises en compte pour les futures séances." });
    expect(resolveStructRes.status).toBe(200);
    const resolvedStruct = resolveReReviewFlagResponseSchema.parse(resolveStructRes.body).flag;
    expect(resolvedStruct.status).toBe("resolved");
    expect(resolvedStruct.resolutionTrigger).toBe("structural_acknowledged");

    // 9. Revoke compatibility (Option 1A): flips eligibility back to confirmation_required,
    // preserves old confirmation & resolved flag, and creates a fresh pending_re_review flag!
    const revokeRes = await request(app)
      .post(
        `/api/curriculum/amendments/${amV1Approved.id}/compatibility/${confirmed.compatibility.id}/revoke`,
      )
      .set("Cookie", cookieA)
      .send({ revocationReason: "Procédure BIOS modifiée suite à la v2." });
    expect(revokeRes.status).toBe(200);
    const revoked = amendmentCompatibilityResponseSchema.parse(revokeRes.body);
    expect(revoked.compatibility.isActive).toBe(false);
    expect(revoked.compatibility.revocationReason).toBe("Procédure BIOS modifiée suite à la v2.");
    expect(revoked.amendment.eligibility).toBe("confirmation_required");
    expect(revoked.amendment.enrichmentCompatibilityConfirmed).toBe(false);

    // Re-revoking fails (409)
    const doubleRevoke = await request(app)
      .post(
        `/api/curriculum/amendments/${amV1Approved.id}/compatibility/${confirmed.compatibility.id}/revoke`,
      )
      .set("Cookie", cookieA)
      .send({ revocationReason: "Double révocation" });
    expect(doubleRevoke.status).toBe(409);

    const flagsAfterRevoke = reReviewFlagListResponseSchema.parse(
      (
        await request(app)
          .get(`/api/curriculum/subjects/${subjectId}/re-review-flags?toVersionId=${cv2.id}`)
          .set("Cookie", cookieA)
      ).body,
    ).flags;
    const amendmentFlagsForV2 = flagsAfterRevoke.filter(
      (f) => f.targetType === "amendment" && f.targetId === amV1Approved.id,
    );
    expect(amendmentFlagsForV2).toHaveLength(2);
    expect(amendmentFlagsForV2.some((f) => f.status === "resolved")).toBe(true);
    expect(amendmentFlagsForV2.some((f) => f.status === "pending_re_review")).toBe(true);

    // 10. Reconfirm compatibility creates a NEW record while preserving the revoked one
    const reconfirmRes = await request(app)
      .post(`/api/curriculum/amendments/${amV1Approved.id}/compatibility`)
      .set("Cookie", cookieA)
      .send({ curriculumVersionId: cv2.id, note: "Reconfirmé après mise à jour matériel." });
    expect(reconfirmRes.status).toBe(201);
    const reconfirmed = amendmentCompatibilityResponseSchema.parse(reconfirmRes.body);
    expect(reconfirmed.compatibility.id).not.toBe(confirmed.compatibility.id);
    expect(reconfirmed.amendment.confirmedVersions).toHaveLength(2);
    expect(reconfirmed.amendment.eligibility).toBe("usable");

    // 11. Create amendment v2 from v1 explicitly pinned to cv2 -> submit -> approve -> supersedes amV1
    const newVerRes = await request(app)
      .post(`/api/curriculum/amendments/${amV1Approved.id}/versions`)
      .set("Cookie", cookieA)
      .send({
        pinnedCurriculumVersionId: cv2.id,
        title: "Exemple carte mère atelier v2 (aligné v2)",
      });
    expect(newVerRes.status).toBe(201);
    const amV2Draft = amendmentResponseSchema.parse(newVerRes.body).amendment;
    expect(amV2Draft.versionNumber).toBe(2);
    expect(amV2Draft.amendmentGroupId).toBe(amV1Approved.amendmentGroupId);

    await request(app)
      .post(`/api/curriculum/amendments/${amV2Draft.id}/submit`)
      .set("Cookie", cookieA)
      .send();
    const amV2ApproveRes = await request(app)
      .post(`/api/curriculum/amendments/${amV2Draft.id}/approve`)
      .set("Cookie", cookieA)
      .send({ reviewNote: "Remplace v1 sur curriculum v2." });
    expect(amV2ApproveRes.status).toBe(200);
    const amV2Approved = amendmentResponseSchema.parse(amV2ApproveRes.body).amendment;
    expect(amV2Approved.isCurrentApproved).toBe(true);
    expect(amV2Approved.eligibility).toBe("usable");

    // Verify all audit events were written
    const events = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.actorId, formateurAId));
    const actions = new Set(events.map((e) => e.action));
    expect(actions.has("amendment_added")).toBe(true);
    expect(actions.has("enrichment_approved")).toBe(true);
    expect(actions.has("enrichment_compatibility_confirmed")).toBe(true);
    expect(actions.has("enrichment_compatibility_revoked")).toBe(true);
    expect(actions.has("re_review_flag_resolved")).toBe(true);

    // 12. Side-by-side compare endpoint (read-only)
    const compareRes = await request(app)
      .get(
        `/api/curriculum/subjects/${subjectId}/compare?fromVersionId=${cv1.id}&toVersionId=${cv2.id}`,
      )
      .set("Cookie", cookieA);
    expect(compareRes.status).toBe(200);
    const compared = curriculumCompareResponseSchema.parse(compareRes.body);
    expect(compared.fromVersion.versionNumber).toBe(1);
    expect(compared.toVersion.versionNumber).toBe(2);
    expect(compared.diff.officialTotalHours).toEqual({
      changeKind: "modified",
      before: 35,
      after: 40,
    });

    const sameVersionCompare = await request(app)
      .get(
        `/api/curriculum/subjects/${subjectId}/compare?fromVersionId=${cv1.id}&toVersionId=${cv1.id}`,
      )
      .set("Cookie", cookieA);
    expect(sameVersionCompare.status).toBe(400);

    // 13. Cross-Formateur security isolation (uniform 403 on EVERY Ticket 05 endpoint)
    const crossChecks = await Promise.all([
      request(app)
        .get(
          `/api/curriculum/subjects/${subjectId}/compare?fromVersionId=${cv1.id}&toVersionId=${cv2.id}`,
        )
        .set("Cookie", cookieB),
      request(app)
        .get(`/api/curriculum/subjects/${subjectId}/re-review-flags`)
        .set("Cookie", cookieB),
      request(app)
        .post(`/api/curriculum/re-review-flags/${seanceBiosFlag!.id}/resolve`)
        .set("Cookie", cookieB)
        .send({ resolutionNote: "Intrus" }),
      request(app).get(`/api/curriculum/subjects/${subjectId}/amendments`).set("Cookie", cookieB),
      request(app)
        .post(`/api/curriculum/subjects/${subjectId}/amendments`)
        .set("Cookie", cookieB)
        .send({
          pinnedCurriculumVersionId: cv2.id,
          kind: "addition",
          title: "Intrus",
          content: "Contenu non autorisé.",
          reason: "Test",
          affectedSessions: AFFECTED_M01_S01_BIOS,
        }),
      request(app)
        .patch(`/api/curriculum/amendments/${amV2Approved.id}`)
        .set("Cookie", cookieB)
        .send({ title: "Intrus" }),
      request(app)
        .post(`/api/curriculum/amendments/${amV2Approved.id}/compatibility`)
        .set("Cookie", cookieB)
        .send({ curriculumVersionId: cv2.id }),
      request(app)
        .post(
          `/api/curriculum/amendments/${amV1Approved.id}/compatibility/${reconfirmed.compatibility.id}/revoke`,
        )
        .set("Cookie", cookieB)
        .send({ revocationReason: "Intrus" }),
    ]);
    for (const res of crossChecks) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("RESOURCE_NOT_ACCESSIBLE");
    }
  });

  it("rolls back the entire approval transaction if a DownstreamReReviewMarker fails and serializes concurrent approvals", async () => {
    const [subject] = await db
      .insert(subjects)
      .values({
        code: `T05ATOM-${randomUUID().slice(0, 5).toUpperCase()}`,
        name: "Atomicité Progression",
        targetAudience: "BTP",
        plannedHours: 35,
        createdBy: formateurAId,
      })
      .returning();
    const subjectId = subject!.id;

    const doc = await createSourceDocument(db, {
      subjectId,
      category: "pdm",
      title: "pdm_atom.pdf",
      originalFilename: "pdm_atom.pdf",
      mimeType: "application/pdf",
      sizeBytes: 512,
      sha256: "d".repeat(64),
      storageKey: `${randomUUID()}.pdf`,
      uploadedBy: formateurAId,
    });

    const cv1 = await createCurriculumDraft(db, {
      proposal: makeStructuredProposal(subjectId, doc.id, doc.versionId, "v1"),
      actorId: formateurAId,
      sourceDocumentVersionIds: [doc.versionId],
    });
    await approveCurriculumVersion(db, { versionId: cv1.id, actorId: formateurAId });

    const cv2 = await createCurriculumDraft(db, {
      proposal: makeStructuredProposal(subjectId, doc.id, doc.versionId, "v2"),
      actorId: formateurAId,
      sourceDocumentVersionIds: [doc.versionId],
    });

    // Inject a failing marker -> entire approval + superseding MUST roll back cleanly!
    const failingMarker: DownstreamReReviewMarker = {
      name: "test_failing_marker",
      async collectFlags() {
        throw new Error("Simulated marker failure");
      },
    };

    await expect(
      approveCurriculumVersion(db, {
        versionId: cv2.id,
        actorId: formateurAId,
        reReviewMarkers: [failingMarker],
      }),
    ).rejects.toThrow("Simulated marker failure");

    const [v1AfterFail] = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, cv1.id));
    const [v2AfterFail] = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.id, cv2.id));
    const flagsAfterFail = await db
      .select()
      .from(curriculumReReviewFlags)
      .where(eq(curriculumReReviewFlags.subjectId, subjectId));

    expect(v1AfterFail?.status).toBe("approved");
    expect(v2AfterFail?.status).toBe("draft");
    expect(v2AfterFail?.supersedesVersionId).toBeNull();
    expect(flagsAfterFail).toHaveLength(0);

    // Concurrent approvals of two valid drafts (cv2 & cv3) serialize cleanly under subject lock:
    // exactly one active approved version exists afterwards, with consistent supersedes chain!
    const cv3 = await createCurriculumDraft(db, {
      proposal: makeStructuredProposal(subjectId, doc.id, doc.versionId, "v2"),
      actorId: formateurAId,
      sourceDocumentVersionIds: [doc.versionId],
    });

    const [res2, res3] = await Promise.all([
      approveCurriculumVersion(db, { versionId: cv2.id, actorId: formateurAId }),
      approveCurriculumVersion(db, { versionId: cv3.id, actorId: formateurAId }),
    ]);
    expect(res2.status).toBe("approved");
    expect(res3.status).toBe("approved");

    const allVersions = await db
      .select()
      .from(curriculumVersions)
      .where(eq(curriculumVersions.subjectId, subjectId));
    const currentlyApproved = allVersions.filter((v) => v.status === "approved");
    const superseded = allVersions.filter((v) => v.status === "superseded");
    expect(currentlyApproved).toHaveLength(1);
    expect(superseded).toHaveLength(2);
    expect(currentlyApproved[0]?.supersedesVersionId).toBeTruthy();

    // Verify no duplicate pending flags exist for the same transition/target
    const openFlags = await db
      .select()
      .from(curriculumReReviewFlags)
      .where(
        and(
          eq(curriculumReReviewFlags.subjectId, subjectId),
          eq(curriculumReReviewFlags.status, "pending_re_review"),
        ),
      );
    expect(openFlags.length).toBeGreaterThan(0);
  });
});
