import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import postgres from "postgres";
import { TEST_DATABASE_URL } from "./test-env.js";
import {
  affectedSessionRefSchema,
  amendmentCreateRequestSchema,
  amendmentRejectRequestSchema,
  amendmentRevokeCompatibilityRequestSchema,
  amendmentUpdateDraftRequestSchema,
  curriculumReReviewFlagSchema,
  type AffectedSessionRef,
  type CurriculumProposal,
} from "@ipa/contracts";
import type { Db } from "../src/db/client.js";
import {
  amendmentVersionCompatibilities,
  curriculumReReviewFlags,
  curriculumVersions,
  instructorAmendments,
  sourceDocumentVersions,
  sourceDocuments,
  subjects,
} from "../src/db/schema.js";
import {
  approveCurriculumVersion,
  createCurriculumDraft,
  createSourceDocument,
  replaceSourceDocument,
} from "../src/services/curriculum-service.js";
import { createTestDb, createTestUser } from "./fixtures.js";

const SHA_V1 = "1".repeat(64);
const SHA_V2 = "2".repeat(64);

let db: Db;
let closeDb: () => Promise<void>;
let formateurId: string;
let subjectAId: string;
let subjectBId: string;
let docAId: string;
let docAVersion1Id: string;
let docBId: string;
let docBVersion1Id: string;

function makeMinimalProposal(
  subjectId: string,
  docId: string,
  docVersionId: string,
  moduleTitle = "Maintenance matérielle",
): CurriculumProposal {
  const ref = [{ documentId: docId, documentVersionId: docVersionId, location: "p. 1" }];
  return {
    subjectId,
    modules: [
      {
        moduleNumber: { value: "01", references: ref },
        normalizedModuleNumber: "1",
        code: { value: "M01", references: ref },
        title: { value: moduleTitle, references: ref },
        plannedHours: { value: 20, references: ref },
        objectives: [],
        competencyCodes: [{ value: "C01", references: ref }],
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
        plannedHours: { value: 20, references: ref },
        objectives: [{ value: "Identifier les pannes", references: ref }],
        competencyCodes: [{ value: "C01", references: ref }],
        seances: [
          {
            title: { value: "Séance 1 — Diagnostic BIOS", references: ref },
            plannedMinutes: { value: 120, references: ref },
          },
        ],
      },
    ],
    competencies: [
      {
        code: { value: "C01", references: ref },
        description: { value: "Diagnostiquer un poste informatique", references: ref },
        origin: "official",
      },
    ],
    evaluationCriteria: [],
    conflicts: [],
    unmappedLocations: [],
    moduleOccurrences: [],
    unassignedOccurrences: [],
    approvedTotalsHours: { value: 20, references: ref },
  };
}

const SAMPLE_AFFECTED: AffectedSessionRef[] = [
  {
    scopeType: "seance",
    moduleCode: "M01",
    normalizedModuleNumber: "1",
    sequenceCode: "S01",
    seanceSortOrder: 0,
    seanceTitle: "Séance 1 — Diagnostic BIOS",
    label: "M01 · S01 · Séance 1 — Diagnostic BIOS",
  },
];

async function expectDbRejection(operation: Promise<unknown>, pattern?: RegExp): Promise<void> {
  let caught: unknown;
  try {
    await operation;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeDefined();
  if (pattern) {
    const cause =
      caught && typeof caught === "object" && "cause" in caught
        ? String((caught as { cause: unknown }).cause)
        : "";
    const text = `${String(caught)} ${cause}`;
    expect(text).toMatch(pattern);
  }
}

beforeAll(async () => {
  const handle = await createTestDb();
  db = handle.db;
  closeDb = handle.close;

  const user = await createTestUser(db, {
    username: `m0009_${randomUUID().slice(0, 8)}`,
    name: "Formateur Migration 0009",
    password: "TestPassword123!",
    role: "formateur",
  });
  formateurId = user.sub;

  const [subjectA] = await db
    .insert(subjects)
    .values({
      code: `M09A-${randomUUID().slice(0, 6).toUpperCase()}`,
      name: "Maintenance A",
      targetAudience: "BTP",
      plannedHours: 20,
      createdBy: formateurId,
    })
    .returning();
  const [subjectB] = await db
    .insert(subjects)
    .values({
      code: `M09B-${randomUUID().slice(0, 6).toUpperCase()}`,
      name: "Maintenance B",
      targetAudience: "BTP",
      plannedHours: 20,
      createdBy: formateurId,
    })
    .returning();
  subjectAId = subjectA!.id;
  subjectBId = subjectB!.id;

  const docA = await createSourceDocument(db, {
    subjectId: subjectAId,
    category: "pdm",
    title: "pdm_v1.pdf",
    originalFilename: "pdm_v1.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    sha256: SHA_V1,
    storageKey: `${randomUUID()}.pdf`,
    uploadedBy: formateurId,
  });
  docAId = docA.id;
  docAVersion1Id = docA.versionId;

  const docB = await createSourceDocument(db, {
    subjectId: subjectBId,
    category: "pdm",
    title: "pdm_b_v1.pdf",
    originalFilename: "pdm_b_v1.pdf",
    mimeType: "application/pdf",
    sizeBytes: 512,
    sha256: SHA_V1,
    storageKey: `${randomUUID()}.pdf`,
    uploadedBy: formateurId,
  });
  docBId = docB.id;
  docBVersion1Id = docB.versionId;
});

afterAll(async () => {
  await closeDb();
});

describe("Ticket 05 shared contracts (@ipa/contracts)", () => {
  it("rejects silent repinning on draft update and validates affected session scopes", () => {
    const repinAttempt = amendmentUpdateDraftRequestSchema.safeParse({
      title: "Nouveau titre",
      pinnedCurriculumVersionId: randomUUID(),
    });
    expect(repinAttempt.success).toBe(false);

    const missingSequence = affectedSessionRefSchema.safeParse({
      scopeType: "sequence",
      moduleCode: "M01",
      label: "Séquence sans code",
    });
    expect(missingSequence.success).toBe(false);

    const missingSeanceTitle = affectedSessionRefSchema.safeParse({
      scopeType: "seance",
      moduleCode: "M01",
      sequenceCode: "S01",
      label: "Séance sans titre",
    });
    expect(missingSeanceTitle.success).toBe(false);

    expect(amendmentRejectRequestSchema.safeParse({ reviewNote: "   " }).success).toBe(false);
    expect(
      amendmentRevokeCompatibilityRequestSchema.safeParse({ revocationReason: "   " }).success,
    ).toBe(false);

    const validCreate = amendmentCreateRequestSchema.safeParse({
      pinnedCurriculumVersionId: randomUUID(),
      kind: "example",
      title: "Exemple atelier BIOS",
      content: "Cas pratique sur carte mère ATX du laboratoire.",
      reason: "Adaptation au parc disponible dans la salle 2.",
      affectedSessions: SAMPLE_AFFECTED,
    });
    expect(validCreate.success).toBe(true);
    if (validCreate.success) {
      expect(validCreate.data.visibility).toBe("formateur");
    }

    // Re-review flag contract restricts targets strictly to real Ticket 05 entities.
    const fakeFutureTarget = curriculumReReviewFlagSchema.safeParse({
      id: randomUUID(),
      subjectId: randomUUID(),
      fromVersionId: randomUUID(),
      fromVersionNumber: 1,
      toVersionId: randomUUID(),
      toVersionNumber: 2,
      scopePolicy: "future_sessions_only",
      targetType: "session_template",
      targetId: randomUUID(),
      targetKey: "tpl:1",
      changeSummary: "Fake",
      diffDetails: {},
      status: "pending_re_review",
      resolutionTrigger: null,
      resolutionRefId: null,
      resolvedBy: null,
      resolvedAt: null,
      resolutionNote: null,
      createdAt: new Date().toISOString(),
    });
    expect(fakeFutureTarget.success).toBe(false);
  });
});

describe("Migration 0009 — PostgreSQL constraints & immutability triggers", () => {
  it("preserves v1 source_document_versions metadata after replacement and blocks mutation/deletion", async () => {
    const replaced = await replaceSourceDocument(db, {
      documentId: docAId,
      category: "pdm",
      originalFilename: "pdm_v2_revise.pdf",
      storageKey: `${randomUUID()}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 2048,
      sha256: SHA_V2,
      requestedBy: formateurId,
    });

    const versions = await db
      .select()
      .from(sourceDocumentVersions)
      .where(eq(sourceDocumentVersions.documentId, docAId));
    const v1 = versions.find((v) => v.versionNumber === 1);
    const v2 = versions.find((v) => v.versionNumber === 2);

    expect(v1).toBeDefined();
    expect(v1?.originalFilename).toBe("pdm_v1.pdf");
    expect(v1?.sizeBytes).toBe(1024);
    expect(v1?.sha256).toBe(SHA_V1);
    expect(v1?.uploadedBy).toBe(formateurId);

    expect(v2?.id).toBe(replaced.versionId);
    expect(v2?.originalFilename).toBe("pdm_v2_revise.pdf");
    expect(v2?.sizeBytes).toBe(2048);

    const [docRow] = await db
      .select({ currentVersionId: sourceDocuments.currentVersionId })
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, docAId));
    expect(docRow?.currentVersionId).toBe(replaced.versionId);

    // Extraction-processing fields remain updatable
    await db
      .update(sourceDocumentVersions)
      .set({ parserVersion: "1.0.0", extractionStatus: "extracted", extractedAt: sql`now()` })
      .where(eq(sourceDocumentVersions.id, docAVersion1Id));

    // File identity & upload metadata are immutable; deletion is forbidden
    await expectDbRejection(
      db
        .update(sourceDocumentVersions)
        .set({ originalFilename: "tampered.pdf" })
        .where(eq(sourceDocumentVersions.id, docAVersion1Id)),
      /immutable/i,
    );
    await expectDbRejection(
      db.delete(sourceDocumentVersions).where(eq(sourceDocumentVersions.id, docAVersion1Id)),
      /immutable/i,
    );
  });

  it("enforces curriculum_versions single-approved invariant and approved/superseded immutability", async () => {
    const v1 = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectAId, docAId, docAVersion1Id, "Maintenance v1"),
      actorId: formateurId,
    });
    await approveCurriculumVersion(db, { versionId: v1.id, actorId: formateurId });

    // Approved version cannot have proposal_json or approved_by mutated or be deleted
    await expectDbRejection(
      db
        .update(curriculumVersions)
        .set({ sourceSetHash: "tampered" })
        .where(eq(curriculumVersions.id, v1.id)),
      /immutable|only transition/i,
    );
    await expectDbRejection(
      db.delete(curriculumVersions).where(eq(curriculumVersions.id, v1.id)),
      /cannot be deleted/i,
    );

    // Partial unique index forbids two simultaneous approved versions on the same subject
    const v2 = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectAId, docAId, docAVersion1Id, "Maintenance v2"),
      actorId: formateurId,
    });
    await expectDbRejection(
      db
        .update(curriculumVersions)
        .set({ status: "approved", approvedBy: formateurId, approvedAt: sql`now()` })
        .where(eq(curriculumVersions.id, v2.id)),
      /curriculum_versions_one_approved_per_subject_idx|unique/i,
    );

    // Cross-subject supersedes_version_id is rejected
    const subjectBDraft = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectBId, docBId, docBVersion1Id, "Sujet B v1"),
      actorId: formateurId,
    });
    await expectDbRejection(
      db
        .update(curriculumVersions)
        .set({ supersedesVersionId: subjectBDraft.id })
        .where(eq(curriculumVersions.id, v2.id)),
      /curriculum_versions_supersedes_same_subject_fk|foreign key/i,
    );

    // Valid transition: v1 -> superseded, then v2 -> approved with supersedes_version_id = v1.id
    await db
      .update(curriculumVersions)
      .set({ status: "superseded", updatedAt: sql`now()` })
      .where(eq(curriculumVersions.id, v1.id));
    await db
      .update(curriculumVersions)
      .set({
        status: "approved",
        supersedesVersionId: v1.id,
        approvedBy: formateurId,
        approvedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(curriculumVersions.id, v2.id));

    // Superseded version is permanently immutable
    await expectDbRejection(
      db
        .update(curriculumVersions)
        .set({ status: "approved" })
        .where(eq(curriculumVersions.id, v1.id)),
      /superseded.*immutable/i,
    );
  });

  it("enforces instructor_amendments draft-vs-approval gating, immutability, and compatibility revocation", async () => {
    // Create a fresh subject with v1 (draft) so we can test draft-pinned approval blocking
    const [subjectC] = await db
      .insert(subjects)
      .values({
        code: `M09C-${randomUUID().slice(0, 6).toUpperCase()}`,
        name: "Maintenance C",
        targetAudience: "BTP",
        plannedHours: 20,
        createdBy: formateurId,
      })
      .returning();
    const docC = await createSourceDocument(db, {
      subjectId: subjectC!.id,
      category: "pdm",
      title: "pdm_c.pdf",
      originalFilename: "pdm_c.pdf",
      mimeType: "application/pdf",
      sizeBytes: 1024,
      sha256: SHA_V1,
      storageKey: `${randomUUID()}.pdf`,
      uploadedBy: formateurId,
    });

    const cv1 = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectC!.id, docC.id, docC.versionId, "Module C v1"),
      actorId: formateurId,
    });

    // 1. Draft amendment may be created against a draft official version and moved to in_review (Option 2A)
    const [amV1] = await db
      .insert(instructorAmendments)
      .values({
        subjectId: subjectC!.id,
        versionNumber: 1,
        pinnedCurriculumVersionId: cv1.id,
        kind: "example",
        visibility: "formateur",
        title: "Exemple local v1",
        content: "Procédure de diagnostic adaptée au matériel local.",
        reason: "Adaptation aux postes du laboratoire.",
        affectedSessions: SAMPLE_AFFECTED,
        authorId: formateurId,
      })
      .returning();
    expect(amV1?.origin).toBe("instructor_defined");

    await db
      .update(instructorAmendments)
      .set({ lifecycleStatus: "in_review", updatedAt: sql`now()` })
      .where(eq(instructorAmendments.id, amV1!.id));

    // Once in_review, content is frozen, silent repinning is forbidden, and in_review -> draft rollback is blocked at DB level
    await expectDbRejection(
      db
        .update(instructorAmendments)
        .set({ title: "Modifié après soumission" })
        .where(eq(instructorAmendments.id, amV1!.id)),
      /immutable once in_review/i,
    );
    await expectDbRejection(
      db
        .update(instructorAmendments)
        .set({ lifecycleStatus: "draft" })
        .where(eq(instructorAmendments.id, amV1!.id)),
      /in_review amendments can only transition to approved or rejected/i,
    );
    await expectDbRejection(
      db
        .update(instructorAmendments)
        .set({ affectedSessions: [{ scopeType: "module", moduleCode: "M01", label: "Altéré" }] })
        .where(eq(instructorAmendments.id, amV1!.id)),
      /immutable once in_review/i,
    );

    // Cannot transition to approved while pinned official curriculum version is still draft!
    await expectDbRejection(
      db
        .update(instructorAmendments)
        .set({
          lifecycleStatus: "approved",
          reviewedBy: formateurId,
          reviewedAt: sql`now()`,
        })
        .where(eq(instructorAmendments.id, amV1!.id)),
      /unless its pinned official curriculum version is currently approved/i,
    );

    // 2. Approve cv1 -> now amV1 can transition to approved!
    await approveCurriculumVersion(db, { versionId: cv1.id, actorId: formateurId });
    await db
      .update(instructorAmendments)
      .set({
        lifecycleStatus: "approved",
        reviewedBy: formateurId,
        reviewedAt: sql`now()`,
      })
      .where(eq(instructorAmendments.id, amV1!.id));

    // 3. Progress cv1 -> superseded and approve cv2
    const cv2 = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectC!.id, docC.id, docC.versionId, "Module C v2"),
      actorId: formateurId,
    });
    await db
      .update(curriculumVersions)
      .set({ status: "superseded", updatedAt: sql`now()` })
      .where(eq(curriculumVersions.id, cv1.id));
    await db
      .update(curriculumVersions)
      .set({
        status: "approved",
        supersedesVersionId: cv1.id,
        approvedBy: formateurId,
        approvedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(curriculumVersions.id, cv2.id));

    // Cannot create a new draft amendment pinned to superseded cv1
    await expectDbRejection(
      db.insert(instructorAmendments).values({
        subjectId: subjectC!.id,
        versionNumber: 1,
        pinnedCurriculumVersionId: cv1.id,
        kind: "addition",
        title: "Sur version remplacée",
        content: "Ne doit pas être autorisé.",
        reason: "Test garde DB.",
        affectedSessions: SAMPLE_AFFECTED,
        authorId: formateurId,
      }),
      /non-superseded/i,
    );

    // 4. Compatibility confirmation -> duplicate blocked -> one-way revocation -> cannot reactivate -> new row reconfirmation allowed
    const [compat1] = await db
      .insert(amendmentVersionCompatibilities)
      .values({
        amendmentId: amV1!.id,
        curriculumVersionId: cv2.id,
        subjectId: subjectC!.id,
        confirmedBy: formateurId,
        note: "Vérifié compatible avec v2",
      })
      .returning();

    // Duplicate active confirmation blocked by partial unique index
    await expectDbRejection(
      db.insert(amendmentVersionCompatibilities).values({
        amendmentId: amV1!.id,
        curriculumVersionId: cv2.id,
        subjectId: subjectC!.id,
        confirmedBy: formateurId,
        note: "Doublon",
      }),
      /amendment_compat_one_active_idx|unique/i,
    );

    // Original confirmation metadata is immutable and DELETE is forbidden
    await expectDbRejection(
      db
        .update(amendmentVersionCompatibilities)
        .set({ note: "Altéré" })
        .where(eq(amendmentVersionCompatibilities.id, compat1!.id)),
      /immutable/i,
    );
    await expectDbRejection(
      db
        .delete(amendmentVersionCompatibilities)
        .where(eq(amendmentVersionCompatibilities.id, compat1!.id)),
      /append-only/i,
    );

    // One-way revocation succeeds with mandatory reason
    await db
      .update(amendmentVersionCompatibilities)
      .set({
        revokedBy: formateurId,
        revokedAt: sql`now()`,
        revocationReason: "Matériel différent suite à mise à jour v2.",
      })
      .where(eq(amendmentVersionCompatibilities.id, compat1!.id));

    // Revoked confirmation can NEVER be reactivated or edited
    await expectDbRejection(
      db
        .update(amendmentVersionCompatibilities)
        .set({ revokedBy: null, revokedAt: null, revocationReason: null })
        .where(eq(amendmentVersionCompatibilities.id, compat1!.id)),
      /permanently immutable|cannot be reactivated/i,
    );

    // Reconfirmation creates a brand-new record while preserving the revoked row
    const [compat2] = await db
      .insert(amendmentVersionCompatibilities)
      .values({
        amendmentId: amV1!.id,
        curriculumVersionId: cv2.id,
        subjectId: subjectC!.id,
        confirmedBy: formateurId,
        note: "Reconfirmé après vérification atelier",
      })
      .returning();
    expect(compat2?.id).not.toBe(compat1?.id);

    // 5. Re-review flag resolution separation: structural vs amendment strictly enforced at DB level
    const [structFlag] = await db
      .insert(curriculumReReviewFlags)
      .values({
        subjectId: subjectC!.id,
        fromVersionId: cv1.id,
        toVersionId: cv2.id,
        targetType: "module",
        targetId: null,
        targetKey: "module:1",
        changeSummary: "Titre du module modifié",
      })
      .returning();

    const [amendFlag] = await db
      .insert(curriculumReReviewFlags)
      .values({
        subjectId: subjectC!.id,
        fromVersionId: cv1.id,
        toVersionId: cv2.id,
        targetType: "amendment",
        targetId: amV1!.id,
        targetKey: `amendment:${amV1!.id}`,
        changeSummary: "Confirmation de compatibilité requise pour v2",
      })
      .returning();

    // Structural flag CANNOT be resolved via compatibility_confirmed
    await expectDbRejection(
      db
        .update(curriculumReReviewFlags)
        .set({
          status: "resolved",
          resolutionTrigger: "compatibility_confirmed",
          resolutionRefId: compat2!.id,
          resolvedBy: formateurId,
          resolvedAt: sql`now()`,
        })
        .where(eq(curriculumReReviewFlags.id, structFlag!.id)),
      /re_review_flags_resolution_separation_check|check/i,
    );

    // Amendment flag CANNOT be resolved via structural_acknowledged
    await expectDbRejection(
      db
        .update(curriculumReReviewFlags)
        .set({
          status: "resolved",
          resolutionTrigger: "structural_acknowledged",
          resolvedBy: formateurId,
          resolvedAt: sql`now()`,
          resolutionNote: "Contournement refusé",
        })
        .where(eq(curriculumReReviewFlags.id, amendFlag!.id)),
      /re_review_flags_resolution_separation_check|check/i,
    );

    // Valid resolutions succeed and freeze rows forever
    await db
      .update(curriculumReReviewFlags)
      .set({
        status: "resolved",
        resolutionTrigger: "compatibility_confirmed",
        resolutionRefId: compat2!.id,
        resolvedBy: formateurId,
        resolvedAt: sql`now()`,
        resolutionNote: "Compatibilité confirmée pour v2",
      })
      .where(eq(curriculumReReviewFlags.id, amendFlag!.id));

    await expectDbRejection(
      db
        .update(curriculumReReviewFlags)
        .set({ status: "pending_re_review" })
        .where(eq(curriculumReReviewFlags.id, amendFlag!.id)),
      /permanently immutable/i,
    );

    // 6. Deferred constraint trigger: atomic v1 -> superseded_by_id = v2 + v2 -> approved succeeds,
    // while pointing superseded_by_id at an unapproved version fails at transaction COMMIT.
    const [amV2] = await db
      .insert(instructorAmendments)
      .values({
        subjectId: subjectC!.id,
        amendmentGroupId: amV1!.amendmentGroupId,
        versionNumber: 2,
        pinnedCurriculumVersionId: cv2.id,
        kind: "example",
        visibility: "formateur",
        title: "Exemple local v2",
        content: "Version révisée pour le curriculum v2.",
        reason: "Mise à jour alignée sur v2.",
        affectedSessions: SAMPLE_AFFECTED,
        authorId: formateurId,
      })
      .returning();

    await db
      .update(instructorAmendments)
      .set({ lifecycleStatus: "in_review", updatedAt: sql`now()` })
      .where(eq(instructorAmendments.id, amV2!.id));

    // Linking superseded_by_id to in_review without approving amV2 fails at COMMIT
    await expectDbRejection(
      db.transaction(async (tx) => {
        await tx
          .update(instructorAmendments)
          .set({ supersededById: amV2!.id, updatedAt: sql`now()` })
          .where(eq(instructorAmendments.id, amV1!.id));
      }),
      /must reference an approved amendment version at commit/i,
    );

    // Atomically linking v1.superseded_by_id = v2.id AND approving v2 succeeds cleanly
    await db.transaction(async (tx) => {
      await tx
        .update(instructorAmendments)
        .set({ supersededById: amV2!.id, updatedAt: sql`now()` })
        .where(eq(instructorAmendments.id, amV1!.id));
      await tx
        .update(instructorAmendments)
        .set({
          lifecycleStatus: "approved",
          reviewedBy: formateurId,
          reviewedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(instructorAmendments.id, amV2!.id));
    });

    // Superseded amV1 can no longer receive new compatibility confirmations
    const cv3 = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectC!.id, docC.id, docC.versionId, "Module C v3"),
      actorId: formateurId,
    });
    await approveCurriculumVersion(db, { versionId: cv3.id, actorId: formateurId });

    await expectDbRejection(
      db.insert(amendmentVersionCompatibilities).values({
        amendmentId: amV1!.id,
        curriculumVersionId: cv3.id,
        subjectId: subjectC!.id,
        confirmedBy: formateurId,
      }),
      /only the current approved amendment version/i,
    );

    // 7. Migration 0010 invariants: cross-document current_version_id and cross-subject amendment_group_id rejected at DB level
    await expectDbRejection(
      db
        .update(sourceDocuments)
        .set({ currentVersionId: docBVersion1Id })
        .where(eq(sourceDocuments.id, docAId)),
      /source_documents_current_version_same_doc_fk|foreign key/i,
    );

    const subjectBDraftForGroup = await createCurriculumDraft(db, {
      proposal: makeMinimalProposal(subjectBId, docBId, docBVersion1Id, "Sujet B groupe"),
      actorId: formateurId,
    });
    await expectDbRejection(
      db.insert(instructorAmendments).values({
        subjectId: subjectBId,
        amendmentGroupId: amV1!.amendmentGroupId,
        versionNumber: 3,
        pinnedCurriculumVersionId: subjectBDraftForGroup.id,
        kind: "addition",
        title: "Tentative inter-matière",
        content: "Même amendment_group_id sur une autre matière.",
        reason: "Doit être bloqué par trigger DB.",
        affectedSessions: SAMPLE_AFFECTED,
        authorId: formateurId,
      }),
      /same subject/i,
    );
  });

  it("backfills legacy replaced source_document_versions honestly without fabricating v1 size/mime", async () => {
    const schemaName = `m0009_backfill_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const migrationsDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../database/migrations",
    );
    const pg = postgres(TEST_DATABASE_URL, { max: 1 });
    try {
      await pg.unsafe(`CREATE SCHEMA ${schemaName}`);
      await pg.unsafe(`SET search_path TO ${schemaName}, public`);

      for (const file of [
        "0001_identity_subjects.sql",
        "0002_curriculum.sql",
        "0003_curriculum_corrections.sql",
        "0004_curriculum_proposal_snapshot.sql",
        "0005_curriculum_review_integrity.sql",
        "0006_curriculum_revision_integrity.sql",
        "0007_curriculum_module_identity.sql",
        "0008_subject_module_number.sql",
      ]) {
        const sqlText = await readFile(path.join(migrationsDir, file), "utf8");
        await pg.unsafe(sqlText);
      }

      // Seed a legacy pre-0009 replaced source document (v1 replaced by v2):
      // source_documents already holds v2 metadata, while audit_events holds v1 filename/actor/sha256.
      const [user] = await pg<{ id: string }[]>`
        INSERT INTO users (name, username, password_hash)
        VALUES ('Legacy Formateur', 'legacy_user', 'hash')
        RETURNING id
      `;
      const [subj] = await pg<{ id: string }[]>`
        INSERT INTO subjects (code, name, target_audience, planned_hours, created_by)
        VALUES ('LEG-01', 'Legacy', 'BTP', 30, ${user!.id})
        RETURNING id
      `;
      const [doc] = await pg<{ id: string }[]>`
        INSERT INTO source_documents (subject_id, category, title, original_filename, mime_type, size_bytes, sha256, uploaded_by)
        VALUES (${subj!.id}, 'pdm', 'pdm_v2_new.pdf', 'pdm_v2_new.pdf', 'application/pdf', 9999, ${SHA_V2}, ${user!.id})
        RETURNING id
      `;
      const [v1] = await pg<{ id: string }[]>`
        INSERT INTO source_document_versions (document_id, version_number, storage_key, sha256)
        VALUES (${doc!.id}, 1, 'legacy-v1.pdf', ${SHA_V1})
        RETURNING id
      `;
      const [v2] = await pg<{ id: string }[]>`
        INSERT INTO source_document_versions (document_id, version_number, storage_key, sha256)
        VALUES (${doc!.id}, 2, 'legacy-v2.pdf', ${SHA_V2})
        RETURNING id
      `;
      await pg`
        INSERT INTO audit_events (actor_id, action, target_type, target_id, metadata)
        VALUES (
          ${user!.id},
          'source_document_uploaded',
          'source_document',
          ${doc!.id},
          ${pg.json({ versionId: v1!.id, originalFilename: "pdm_v1_original.pdf", sha256: SHA_V1 })}
        )
      `;

      // Also seed a legacy pre-0009 subject with TWO simultaneously approved curriculum versions (v1 & v2)
      const [legacyCv1] = await pg<{ id: string }[]>`
        INSERT INTO curriculum_versions (subject_id, version_number, status, source_set_hash, approved_by, approved_at)
        VALUES (${subj!.id}, 1, 'approved', 'hash-v1', ${user!.id}, now() - interval '1 hour')
        RETURNING id
      `;
      const [legacyCv2] = await pg<{ id: string }[]>`
        INSERT INTO curriculum_versions (subject_id, version_number, status, source_set_hash, approved_by, approved_at)
        VALUES (${subj!.id}, 2, 'approved', 'hash-v2', ${user!.id}, now())
        RETURNING id
      `;

      // Now apply migrations 0009 and 0010 on the legacy schema
      for (const file of [
        "0009_amendments_version_progression.sql",
        "0010_ticket_05_invariant_hardening.sql",
      ]) {
        const sqlText = await readFile(path.join(migrationsDir, file), "utf8");
        await pg.unsafe(sqlText);
      }

      const [v1After] = await pg<
        Array<{
          original_filename: string | null;
          mime_type: string | null;
          size_bytes: number | null;
          sha256: string | null;
          uploaded_by: string | null;
        }>
      >`
        SELECT original_filename, mime_type, size_bytes, sha256, uploaded_by
        FROM source_document_versions
        WHERE id = ${v1!.id}
      `;
      const [v2After] = await pg<
        Array<{
          original_filename: string | null;
          mime_type: string | null;
          size_bytes: number | null;
          sha256: string | null;
          uploaded_by: string | null;
        }>
      >`
        SELECT original_filename, mime_type, size_bytes, sha256, uploaded_by
        FROM source_document_versions
        WHERE id = ${v2!.id}
      `;
      const [docAfter] = await pg<Array<{ current_version_id: string | null }>>`
        SELECT current_version_id FROM source_documents WHERE id = ${doc!.id}
      `;

      // v1 recovers real audit_events filename/actor/sha256, and NEVER fabricates v2's size_bytes/mime_type
      expect(v1After?.original_filename).toBe("pdm_v1_original.pdf");
      expect(v1After?.uploaded_by).toBe(user!.id);
      expect(v1After?.sha256).toBe(SHA_V1);
      expect(v1After?.size_bytes).toBeNull();
      expect(v1After?.mime_type).toBeNull();

      // Latest v2 receives exact current metadata + current_version_id pointer
      expect(v2After?.original_filename).toBe("pdm_v2_new.pdf");
      expect(v2After?.size_bytes).toBe(9999);
      expect(v2After?.mime_type).toBe("application/pdf");
      expect(docAfter?.current_version_id).toBe(v2!.id);

      // Legacy multi-approved curriculum versions reconciled: v1 -> superseded, v2 -> approved with supersedes_version_id = v1
      const [cv1After] = await pg<Array<{ status: string; supersedes_version_id: string | null }>>`
        SELECT status, supersedes_version_id FROM curriculum_versions WHERE id = ${legacyCv1!.id}
      `;
      const [cv2After] = await pg<Array<{ status: string; supersedes_version_id: string | null }>>`
        SELECT status, supersedes_version_id FROM curriculum_versions WHERE id = ${legacyCv2!.id}
      `;
      expect(cv1After).toEqual({ status: "superseded", supersedes_version_id: null });
      expect(cv2After).toEqual({ status: "approved", supersedes_version_id: legacyCv1!.id });
    } finally {
      await pg.unsafe(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
      await pg.end();
    }
  });
});
