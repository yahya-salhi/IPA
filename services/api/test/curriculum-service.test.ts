import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { CurriculumProposal, ProvenanceReference } from "@ipa/contracts";
import type { Db } from "../src/db/client.js";
import { auditEvents, subjects } from "../src/db/schema.js";
import type { SessionClaims } from "../src/http/session.js";
import {
  approveCurriculumVersion,
  createCurriculumDraft,
  createSourceDocument,
  CurriculumApprovalBlockedError,
  getCurriculumVersion,
  listCurriculumIssues,
  listSourceDocuments,
  resolveCurriculumIssue,
} from "../src/services/curriculum-service.js";
import { createTestDb, createTestUser } from "./fixtures.js";

let db: Db;
let closeDb: () => Promise<void>;
let formateur: SessionClaims;
let subjectId: string;
let documentId: string;
let documentVersionId: string;

const SHA256 = "a".repeat(64);

function reference(location: string): ProvenanceReference {
  return { documentId, documentVersionId, location };
}

function referencedText(value: string) {
  return { value, references: [reference("page 4")] };
}

function referencedHours(value: number) {
  return { value, references: [reference("page 12")] };
}

function validProposal(): CurriculumProposal {
  return {
    subjectId,
    modules: [
      {
        code: referencedText("M1"),
        title: referencedText("Maintenance informatique"),
        plannedHours: referencedHours(100),
      },
    ],
    sequences: [
      {
        code: referencedText("S1"),
        moduleCode: referencedText("M1"),
        title: referencedText("Séquence 1"),
        plannedHours: referencedHours(100),
        objectives: [referencedText("Diagnostiquer un poste")],
        competencyCodes: [referencedText("C01")],
        seances: [],
      },
    ],
    competencies: [
      {
        code: referencedText("C01"),
        description: referencedText("Diagnostiquer un poste"),
        origin: "official",
      },
    ],
    evaluationCriteria: [],
    conflicts: [],
    approvedTotalsHours: 100,
  };
}

beforeAll(async () => {
  const testDb = createTestDb();
  db = testDb.db;
  closeDb = testDb.close;
  formateur = await createTestUser(db, {
    name: "Formateur Curriculum",
    username: "formateur-curriculum-service",
    password: "password-formateur-curriculum",
    role: "formateur",
  });
  const inserted = await db
    .insert(subjects)
    .values({
      code: "CURRICULUM-SERVICE",
      name: "Maintenance informatique",
      targetAudience: "Apprenants en maintenance",
      plannedHours: 300,
      createdBy: formateur.sub,
    })
    .returning({ id: subjects.id });
  const subject = inserted[0];
  if (!subject) throw new Error("fixture: matière non créée");
  subjectId = subject.id;

  const document = await createSourceDocument(db, {
    subjectId,
    category: "pdm",
    title: "PDM Maintenance informatique",
    originalFilename: "PDM.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1024,
    sha256: SHA256,
    storageKey: "sources/subject/pdm-v1.pdf",
    uploadedBy: formateur.sub,
  });
  documentId = document.id;
  documentVersionId = document.versionId;
});

afterAll(async () => {
  await closeDb();
});

describe("curriculum service", () => {
  it("conserve l'empreinte et la version du document source", async () => {
    const documents = await listSourceDocuments(db, subjectId);

    expect(documents).toEqual([
      expect.objectContaining({
        originalFilename: "PDM.pdf",
        category: "pdm",
        sha256: SHA256,
        versionNumber: 1,
        storageKey: "sources/subject/pdm-v1.pdf",
      }),
    ]);
  });

  it("enregistre un brouillon versionné avec ses contrôles", async () => {
    const draft = await createCurriculumDraft(db, {
      proposal: validProposal(),
      sourceSetHash: "hash-des-sources",
    });

    const version = await getCurriculumVersion(db, draft.id);
    expect(version).toMatchObject({
      subjectId,
      status: "draft",
      sourceSetHash: "hash-des-sources",
    });
    expect(await listCurriculumIssues(db, draft.id)).toEqual([]);
  });

  it("refuse l'approbation tant qu'un blocage subsiste", async () => {
    const proposal = validProposal();
    proposal.approvedTotalsHours = 120;
    const draft = await createCurriculumDraft(db, { proposal });

    await expect(
      approveCurriculumVersion(db, { versionId: draft.id, actorId: formateur.sub }),
    ).rejects.toBeInstanceOf(CurriculumApprovalBlockedError);

    expect(await getCurriculumVersion(db, draft.id)).toMatchObject({ status: "draft" });
    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.action, "curriculum_approved"), eq(auditEvents.targetId, draft.id)),
      );
    expect(audit).toEqual([]);
  });

  it("approuve après résolution documentée et écrit l'événement d'audit", async () => {
    const proposal = validProposal();
    proposal.conflicts.push({
      fieldPath: "modules[0].plannedHours",
      values: [
        { value: "100", reference: reference("page 12") },
        { value: "120", reference: reference("page 8") },
      ],
    });
    const draft = await createCurriculumDraft(db, { proposal });
    const issues = await listCurriculumIssues(db, draft.id);
    const conflict = issues.find((issue) => issue.code === "unresolved_conflict");
    if (!conflict) throw new Error("conflit attendu");

    await resolveCurriculumIssue(db, {
      issueId: conflict.id,
      decision: "La durée du PDM fait foi ; le guide est obsolète sur ce point.",
      decidedBy: formateur.sub,
    });

    const approved = await approveCurriculumVersion(db, {
      versionId: draft.id,
      actorId: formateur.sub,
      note: "Contrôles satisfaits",
    });

    expect(approved).toMatchObject({ status: "approved", approvedBy: formateur.sub });
    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.action, "curriculum_approved"), eq(auditEvents.targetId, draft.id)),
      );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.metadata).toMatchObject({ note: "Contrôles satisfaits" });
  });
});
